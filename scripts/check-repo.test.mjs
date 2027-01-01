import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_FILES, checkConfig, checkMigration, checkModules, checkRetiredName, checkRemovals, checkRepo, checkWorkflow, findBrokenLinks } from "./check-repo.mjs";
import { parseJsonc, readConfig } from "./config.mjs";
import { MODULE_FILES } from "./generate.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHA = "a".repeat(40);

function copyOfRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of REQUIRED_FILES) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(repo, file), join(root, file));
  }
  cpSync(join(repo, "docs"), join(root, "docs"), { recursive: true });
  return root;
}

test("an untouched copy passes", (t) => {
  assert.deepEqual(checkRepo(copyOfRepo(t)), []);
});

test("a missing file is reported", (t) => {
  const root = copyOfRepo(t);
  rmSync(join(root, "SUPPORT.md"));
  assert.ok(checkRepo(root).includes("SUPPORT.md is missing."));
});

test("an edited license is reported", (t) => {
  const root = copyOfRepo(t);
  appendFileSync(join(root, "LICENSE"), "extra\n");
  assert.deepEqual(checkRepo(root), ["LICENSE was changed. Put the original back."]);
});

test("a new unsafe workflow is found", (t) => {
  const root = copyOfRepo(t);
  writeFileSync(join(root, ".github/workflows/extra.yaml"), "on: pull_request_target\n");
  assert.equal(checkRepo(root).length, 1);
});

test("triggers that hand secrets to outside code are refused", () => {
  assert.equal(checkWorkflow("x.yml", "on:\n  pull_request_target:\n").length, 1);
  assert.equal(checkWorkflow("x.yml", "on: [workflow_run]\n").length, 1);
  assert.deepEqual(checkWorkflow("x.yml", "on: pull_request # not pull_request_target\n"), []);
});

test("outside actions must be locked to a commit", () => {
  assert.equal(checkWorkflow("x.yml", "      - uses: actions/checkout@v7\n").length, 1);
  assert.equal(checkWorkflow("x.yml", "        uses: actions/checkout@main\n").length, 1);
  assert.deepEqual(checkWorkflow("x.yml", `      - uses: actions/checkout@${SHA} # v7\n`), []);
  assert.deepEqual(checkWorkflow("x.yml", "      - uses: ./.github/actions/local\n"), []);
});

test("CI may not use secrets", () => {
  const line = "  KEY: ${{ secrets.KEY }}\n";
  const jobs = "jobs:\n  ci:\n";
  const ci = ".github/workflows/ci.yml";
  assert.equal(checkWorkflow(ci, jobs + line).length, 1);
  assert.equal(checkWorkflow(ci, `${jobs}  ALL: \${{ toJSON(secrets) }}\n`).length, 1);
  assert.equal(checkWorkflow(ci, `${jobs}    secrets: inherit\n`).length, 1);
  assert.deepEqual(checkWorkflow(ci, `${jobs}      - name: Scan for secrets\n`), []);
  assert.deepEqual(checkWorkflow(".github/workflows/deploy-staging.yml", line), []);
});

test("the required job waits for every other one", () => {
  const ci = (needs, name = "ci") => checkWorkflow(".github/workflows/ci.yml", `jobs:\n  unit:\n    name: x\n  browser:\n    name: y\n  ${name}:\n    needs: [${needs}]\n`);
  assert.deepEqual(ci("unit, browser"), []);
  assert.match(ci("unit")[0], /must also wait for "browser"/);
  assert.match(ci("unit, browser", "all")[0], /job "ci" is missing/);
});

test("broken links are found, and web links and code are ignored", () => {
  const text = "[a](LICENSE) [b](nope.md) [c](https://example.com) [d](#top) `[e](no.md)`\n```\n[f](no.md)\n```\n";
  assert.deepEqual(findBrokenLinks(repo, "README.md", text), [
    'README.md: the link to "nope.md" goes nowhere.',
  ]);
});

test("the real settings pass, and comments don't get in the way", () => {
  assert.deepEqual(checkConfig(readConfig(join(repo, "wrangler.jsonc"))), []);
  assert.deepEqual(parseJsonc('{ // a, }\n "a": "http://x // y", /* b */ "b": [1, "}, ]", ], }'), { a: "http://x // y", b: [1, "}, ]"] });
});

test("two environments may not share anything", () => {
  const changes = {
    "database name": (staging, top) => { staging.d1_databases[0].database_name = top.d1_databases[0].database_name; },
    "database ID": (staging, top) => { staging.d1_databases[1].database_id = top.d1_databases[0].database_id; },
    bucket: (staging, top) => { staging.r2_buckets[0].bucket_name = top.r2_buckets[0].bucket_name; },
    queue: (staging, top) => { staging.queues.consumers[0].dead_letter_queue = top.queues.producers[0].queue; },
    workflow: (staging, top) => { staging.workflows[0].name = top.workflows[0].name; },
    "Worker name": (staging, top) => { staging.name = top.name; },
  };
  for (const [kind, change] of Object.entries(changes)) {
    const config = readConfig(join(repo, "wrangler.jsonc"));
    change(config.env.staging, config);
    const problems = checkConfig(config);
    assert.equal(problems.length, 1, `${kind}: ${problems}`);
    assert.match(problems[0], new RegExp(`the top level and staging share the ${kind}`));
  }
});

test("a binding missing from staging, a real ID and a missing staging are reported", () => {
  const load = () => readConfig(join(repo, "wrangler.jsonc"));
  const noBucket = load();
  delete noBucket.env.staging.r2_buckets;
  assert.match(checkConfig(noBucket)[0], /"FILES" is in r2_buckets at the top level but not in staging/);
  const noConsumer = load();
  delete noConsumer.env.staging.queues.consumers;
  assert.equal(checkConfig(noConsumer).length, 1);
  const newVariable = load();
  newVariable.vars = { MODE: "x" };
  assert.match(checkConfig(newVariable)[0], /"MODE"/);
  const real = load();
  real.d1_databases[0].database_id = "12345678-1111-4111-8111-111111111111";
  assert.match(checkConfig(real)[0], /holds a real database ID for DB/);
  const none = load();
  delete none.env;
  assert.match(checkConfig(none)[0], /env\.staging is missing/);
});

test("search tables and transactions are kept out of the main migrations", () => {
  const search = "CREATE VIRTUAL TABLE t USING fts5(body);";
  assert.equal(checkMigration("migrations/0002_x.sql", search).length, 1);
  assert.deepEqual(checkMigration("migrations-search/0002_x.sql", search), []);
  for (const sql of ["BEGIN;\nDELETE FROM a;\nCOMMIT;", "delete from a;\n commit ;", "begin transaction; select 1;"]) {
    assert.equal(checkMigration("migrations/0002_x.sql", sql).length, 1, sql);
  }
  const trigger = "-- BEGIN; COMMIT;\nCREATE TRIGGER t BEFORE UPDATE ON a\nBEGIN\n  SELECT RAISE(ABORT, 'x; COMMIT; y');\nEND;\n--> statement-breakpoint\nSELECT 1;";
  assert.deepEqual(checkMigration("migrations/0002_x.sql", trigger), []);
});

test("the connection service of early versions is named nowhere but in two lines", (t) => {
  const name = ["cor", "sair"].join("");
  assert.match(checkRetiredName("src/core/a.ts", `const x = 1;\n// ${name.toUpperCase()} is nice`)[0], /^src\/core\/a\.ts:2: names the connection service/);
  for (const file of ["src/db/schema.ts", "src/connectors/settings.ts"]) {
    assert.deepEqual(checkRetiredName(file, readFileSync(join(repo, file), "utf8")), []);
    assert.equal(checkRetiredName(file, `  // ${name}`).length, 1, "the exception is one line, not the file");
  }
  const root = copyOfRepo(t);
  for (const folder of ["src/connectors/x", "src/core", "test", "sample"]) {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "a.ts"), `// ${name}\n`);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.0.1", dependencies: { [name]: "1.0.0" } }));
  assert.deepEqual(checkRepo(root).map((problem) => problem.split(":")[0]).sort(), ["package.json", "sample/a.ts", "src/connectors/x/a.ts", "src/core/a.ts", "test/a.ts"]);
});

test("something is removed only two releases after its last use", () => {
  const changelog = "## 0.0.3 (Unreleased)\n\nx\n\n## 0.0.2 - 2027-02-01\n\nx\n\n## 0.0.1 - 2027-01-01\n\nx\n";
  const removal = (lastUsedIn) => checkRemovals([{ table: "deals", column: "old", lastUsedIn }], changelog, "0.0.3");
  assert.deepEqual(removal("0.0.1"), []);
  assert.match(removal("0.0.2")[0], /deals\.old was last used in 0\.0\.2\. Wait two releases/);
  assert.match(removal("9.9.9")[0], /isn't in CHANGELOG\.md/);
});

test("a module without its five files is reported", (t) => {
  const root = mkdtempSync(join(tmpdir(), "groundroot-modules-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(checkModules(root), []);
  const folder = join(root, "src/modules/_template");
  mkdirSync(folder, { recursive: true });
  for (const file of MODULE_FILES.slice(1)) writeFileSync(join(folder, file), "");
  assert.deepEqual(checkModules(root), [`src/modules/_template: ${MODULE_FILES[0]} is missing. Every module has the same five files.`]);
});
