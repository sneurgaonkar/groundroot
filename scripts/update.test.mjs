import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkConfig } from "./check-repo.mjs";
import { parseJsonc } from "./config.mjs";
import { mergeConfig, newestTag, openPullRequest, prepareUpdate, pullRequestText } from "./update.mjs";

const git = (folder, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.example", "-c", "commit.gpgsign=false", ...args], { cwd: folder, encoding: "utf8" }).trim();

function write(folder, files) {
  for (const [file, text] of Object.entries(files)) {
    if (text === null) rmSync(join(folder, file));
    else {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), typeof text === "string" ? text : JSON.stringify(text));
    }
  }
}
function commit(folder, files) {
  write(folder, files);
  git(folder, "add", "-A");
  git(folder, "commit", "-qm", "change");
}

const settings = (extra = {}) => ({
  name: "groundroot", main: "src/worker.ts",
  d1_databases: [{ binding: "DB", database_name: "groundroot-db", database_id: "placeholder" }],
  r2_buckets: [{ binding: "FILES", bucket_name: "groundroot-files" }],
  queues: { producers: [{ binding: "JOBS", queue: "groundroot-jobs" }], consumers: [{ queue: "groundroot-jobs", max_retries: 5, dead_letter_queue: "groundroot-jobs-failed" }] },
  workflows: [{ binding: "BACKUP", name: "groundroot-backup", class_name: "BackupWorkflow" }],
  ...extra,
});
const installed = () => {
  const mine = settings({ name: "acme-hub", vars: { MODE: "mine" }, routes: [{ pattern: "hub.acme.example", custom_domain: true }], workers_dev: false });
  mine.d1_databases[0].database_id = "real-id";
  return mine;
};

/** The source repo with two releases, and a copy of the first one with its own history. */
function repos(t) {
  const top = mkdtempSync(join(tmpdir(), "groundroot-update-"));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const [source, copy] = [join(top, "source"), join(top, "copy")];
  for (const folder of [source, copy]) {
    mkdirSync(folder);
    git(folder, "init", "-q", "-b", "main");
  }
  const first = {
    "package.json": { version: "0.0.1" }, "CHANGELOG.md": "# Changelog\n\n## 0.0.1 - 2027-01-10\n\n- First\n",
    "wrangler.jsonc": settings(), "src/a.ts": "a1", "src/old.ts": "old", "src/edited.ts": "e1", ".github/workflows/ci.yml": "ci1", ".github/workflows/gone.yml": "gone",
  };
  commit(source, first);
  git(source, "tag", "v0.0.1");
  commit(copy, { ...first, "wrangler.jsonc": installed(), "src/edited.ts": "my own words", "notes/mine.md": "keep me" });
  commit(source, {
    "package.json": { version: "0.0.2" }, "CHANGELOG.md": "# Changelog\n\n## 0.0.2 - 2027-02-01\n\n- Better numbers\n\n## 0.0.1 - 2027-01-10\n\n- First\n",
    "wrangler.jsonc": settings({ compatibility_date: "2027-01-01", kv_namespaces: [{ binding: "CACHE" }] }), "src/a.ts": "a2", "src/old.ts": null, "src/new file.ts": "new", "src/edited.ts": "e2", ".github/workflows/ci.yml": "ci2", ".github/workflows/gone.yml": null,
  });
  git(source, "tag", "v0.0.2");
  return { source, copy };
}
const read = (folder, file) => readFileSync(join(folder, file), "utf8");

test("an update brings the release's files and keeps what belongs to the installer", (t) => {
  const { source, copy } = repos(t);
  const base = git(copy, "rev-parse", "HEAD");
  const update = prepareUpdate({ folder: copy, source });
  assert.equal(update.tag, "v0.0.2");
  assert.equal(git(copy, "rev-parse", "--abbrev-ref", "HEAD"), "groundroot-update/v0.0.2");
  assert.equal(git(copy, "rev-parse", "HEAD~1"), base, "one commit on top of their own main");
  assert.equal(git(copy, "status", "--porcelain"), "");
  assert.deepEqual([read(copy, "src/a.ts"), read(copy, "src/new file.ts"), read(copy, "src/edited.ts"), read(copy, "notes/mine.md")], ["a2", "new", "e2", "keep me"]);
  assert.ok(!existsSync(join(copy, "src/old.ts")));
  assert.deepEqual(update.replaced, ["src/edited.ts"]);

  // GitHub refuses a push that changes these, so they must be untouched.
  assert.equal(git(copy, "diff", "--name-only", base, "HEAD", "--", ".github/workflows"), "");
  assert.deepEqual(update.workflows, [".github/workflows/ci.yml", ".github/workflows/gone.yml"]);

  const config = parseJsonc(read(copy, "wrangler.jsonc"));
  assert.deepEqual([config.name, config.d1_databases[0].database_id, config.vars.MODE, config.compatibility_date, config.kv_namespaces[0].binding], ["acme-hub", "real-id", "mine", "2027-01-01", "CACHE"]);

  const text = pullRequestText(update);
  for (const part of ["from 0.0.1 to 0.0.2", "Better numbers", "`src/edited.ts`", "`.github/workflows/ci.yml`"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("- First"), "notes of the installed version are left out");
});

test("nothing happens when the copy is up to date, or when there's no release", (t) => {
  const { source, copy } = repos(t);
  commit(copy, { "package.json": { version: "0.0.2" } });
  assert.equal(prepareUpdate({ folder: copy, source }), null);
  git(source, "tag", "-d", "v0.0.1");
  git(source, "tag", "-d", "v0.0.2");
  assert.equal(prepareUpdate({ folder: copy, source }), null);
});

test("a tag outside the source's main branch is refused", (t) => {
  const { source, copy } = repos(t);
  git(source, "checkout", "-qb", "side");
  commit(source, { "src/a.ts": "bad", "package.json": { version: "0.0.3" } });
  git(source, "tag", "v0.0.3");
  assert.throws(() => prepareUpdate({ folder: copy, source }), /isn't on the main branch/);
  assert.equal(read(copy, "src/a.ts"), "a1");
});

test("only real version tags count, and 0.0.10 is newer than 0.0.9", () => {
  assert.equal(newestTag(["v0.0.9", "v0.0.10", "v9", "v1.0.0-beta.1", "nightly"]), "v0.0.10");
  assert.equal(newestTag([]), null);
});

test("an install keeps its database, its answer and its own place, and a release brings none", () => {
  const theirs = { ...installed(), placement: { mode: "off" }, vars: { TEAM_REGION: "Western Europe" } };
  const merged = mergeConfig(theirs, settings({ vars: { TEAM_REGION: "Not sure" } }));
  assert.deepEqual([merged.placement, merged.vars], [{ mode: "off" }, { TEAM_REGION: "Western Europe" }]);
  assert.deepEqual(merged.d1_databases.map((one) => one.database_id), theirs.d1_databases.map((one) => one.database_id));
  assert.equal(mergeConfig(installed(), settings()).placement, undefined, "the next deploy looks where the database is");
});

test("new resources in a release get the install's own name, and its other settings stay", () => {
  const release = settings({ vars: { MODE: "default", NEW: "1" }, workers_dev: true, env: { staging: {} } });
  release.d1_databases.push({ binding: "EXTRA", database_name: "groundroot-extra", database_id: "placeholder" });
  release.vectorize = [{ binding: "VECTORS", index_name: "groundroot-voices" }];
  release.r2_buckets.push({ binding: "ARCHIVE", bucket_name: "groundroot-archive" });
  release.queues.producers.push({ binding: "MAIL", queue: "groundroot-mail" });
  release.queues.consumers.push({ queue: "groundroot-mail", dead_letter_queue: "groundroot-mail-failed" });
  release.queues.consumers[0].max_retries = 9;
  const theirs = installed();
  theirs.kv_namespaces = [];
  theirs.queues.producers[0].queue = "acme-jobs";
  Object.assign(theirs.queues.consumers[0], { queue: "acme-jobs", dead_letter_queue: "acme-jobs-lost" });
  theirs.r2_buckets.push({ binding: "MINE", bucket_name: "acme-own" });

  const merged = mergeConfig(theirs, release);
  assert.deepEqual(merged.d1_databases.map((item) => [item.database_name, item.database_id]), [["groundroot-db", "real-id"], ["acme-hub-extra", "placeholder"]]);
  assert.deepEqual(merged.r2_buckets.map((item) => item.bucket_name), ["groundroot-files", "acme-hub-archive", "acme-own"]);
  assert.deepEqual(merged.vectorize, [{ binding: "VECTORS", index_name: "acme-hub-voices" }]);
  assert.deepEqual(mergeConfig({ ...theirs, vectorize: [{ binding: "VECTORS", index_name: "mine" }] }, release).vectorize, [{ binding: "VECTORS", index_name: "mine" }]);
  assert.deepEqual(merged.queues.producers.map((item) => item.queue), ["acme-jobs", "acme-hub-mail"]);
  assert.deepEqual(merged.queues.consumers, [{ queue: "acme-jobs", max_retries: 9, dead_letter_queue: "acme-jobs-lost" }, { queue: "acme-hub-mail", dead_letter_queue: "acme-hub-mail-failed" }]);
  assert.deepEqual(merged.vars, { MODE: "mine", NEW: "1" });
  assert.equal(merged.workers_dev, false);
  assert.equal(merged.routes[0].pattern, "hub.acme.example");
});

test("our real settings survive a merge with an install made from them", () => {
  const real = parseJsonc(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../wrangler.jsonc"), "utf8"));
  const theirs = structuredClone(real);
  theirs.name = "acme-hub";
  theirs.d1_databases.forEach((item, i) => { item.database_id = `1111111${i}-1111-4111-8111-111111111111`; });
  assert.deepEqual(mergeConfig(theirs, real), theirs);
  assert.ok(checkConfig(theirs).every((problem) => problem.includes("real database ID")));
});

const update = { tag: "v0.0.2", installed: "0.0.1", branch: "groundroot-update/v0.0.2", replaced: [], workflows: [], notes: [] };
function github(answers) {
  const calls = [];
  const pushed = [];
  const gh = (...args) => {
    calls.push(args);
    const answer = answers[`${args[0]} ${args[1]}`] ?? "[]";
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, pushed, open: () => openPullRequest({ update, repo: "acme/hub", gh, push: (branch) => pushed.push(branch) }) };
}

test("the pull request goes to the installer's own main, once", () => {
  const first = github({ "pr create": "https://github.com/acme/hub/pull/1\n" });
  assert.match(first.open(), /ready to read and merge: .*pull\/1$/);
  const create = first.calls.find((args) => args[1] === "create");
  assert.deepEqual(create.slice(2, 8), ["--repo", "acme/hub", "--base", "main", "--head", update.branch]);
  assert.deepEqual(first.pushed, [update.branch]);

  const again = github({ "pr list": JSON.stringify([{ url: "https://github.com/acme/hub/pull/1", state: "CLOSED" }]) });
  assert.match(again.open(), /already offered/);
  assert.deepEqual(again.pushed, []);
});

test("when Actions may not open pull requests, an issue with a link does the job", () => {
  const denied = new Error("GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)");
  const first = github({ "pr create": denied, "issue create": "https://github.com/acme/hub/issues/2" });
  assert.match(first.open(), /opened an issue with a link instead: .*issues\/2/);
  const body = first.calls.at(-1).at(-1);
  assert.match(body, /compare\/main\.\.\.groundroot-update\/v0\.0\.2\?expand=1/);
  assert.match(body, /Allow GitHub Actions to create and approve pull requests/);
  const again = github({ "pr create": denied, "issue list": JSON.stringify([{ title: "Update Groundroot to v0.0.2", url: "https://github.com/acme/hub/issues/2" }]) });
  assert.match(again.open(), /already offered/);
  assert.throws(() => github({ "pr create": new Error("network down") }).open(), /network down/);
});
