import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DeployError } from "./deploy.mjs";
import { install, keysIn, readOptions } from "./install.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const missing = async () => { throw Object.assign(new Error("no"), { code: "ENOTFOUND" }); };
const ONE = [{ id: "acc-1", name: "Quillmere" }];

/** A pretend Cloudflare, and a person who answers `answers` in order. */
function world(t, { accounts = ONE, signedIn = true, live = false, databases = [], taken = [], answers = [], docsFail = false, appFail = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "groundroot-install-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const state = { live, databases: [...databases], signedIn, said: [], asked: [], app: [], docs: [], env: {}, logins: 0 };
  const json = (value) => ({ code: 0, stdout: `a notice\n${JSON.stringify(value)}`, output: "" });
  const person = [...answers];
  const go = (options = { yes: false }, env = {}) => {
    state.env = { ...env };
    return install({
      root: repo, home, options, env: state.env, sleep: async () => {}, say: (line) => state.said.push(line),
      login: async () => { state.logins += 1; state.signedIn = true; },
      ask: async (question) => { state.asked.push(question); assert.ok(person.length > 0, `nobody expected: ${question}`); return person.shift(); },
      fetch: async () => new Response("A shop"),
      resolver: { resolve4: async (host) => (taken.includes(host) ? ["192.0.2.1"] : missing()), resolve6: missing, resolveCname: missing, resolveNs: async (host) => (host === "example.com" ? ["ada.ns.cloudflare.com"] : host === "elsewhere.example" ? ["ns1.other.example"] : missing()) },
      run: async (_command, args) => {
        const line = args.join(" ");
        if (line.startsWith("whoami")) return state.signedIn ? json({ loggedIn: true, accounts }) : { ...json({ loggedIn: false }), code: 1 };
        if (line.startsWith("deployments list")) return state.live ? json([]) : { code: 1, stdout: "", output: "This Worker does not exist on your account. [code: 10007]" };
        if (line.startsWith("d1 list")) return json(state.databases.map((name) => ({ name })));
        throw new Error(`unexpected: ${line}`);
      },
      parts: {
        deploy: async ({ secrets, region, domain, older, mayReplace }) => {
          state.app.push({ secrets, region, domain, older, mayReplace });
          state.databases.push("groundroot-db");
          if (appFail && state.app.length === 1) { state.live = true; throw new DeployError("The deploy failed."); }
          state.live = true;
          return { url: domain ? `https://${domain}` : "https://groundroot.team.workers.dev", version: "0.1.0", checked: true };
        },
        deployDocs: async ({ domain, mayReplace }) => {
          state.docs.push({ domain, mayReplace });
          if (docsFail && state.docs.length === 1) throw new DeployError("No docs today.");
          return { url: domain ? `https://${domain}` : "https://groundroot-docs.team.workers.dev" };
        },
      },
    });
  };
  return { home, state, go, person, last: () => state.said.at(-1) };
}

test("a first install asks little, makes the keys, and says what to do next", async (t) => {
  const { home, state, go, last } = world(t, { signedIn: false, answers: ["3", "groundroot.example.com", "y", "docs.example.com", ""] });
  const done = await go();
  assert.equal(state.logins, 1);
  assert.equal(state.env.CLOUDFLARE_ACCOUNT_ID, "acc-1");
  assert.deepEqual([done.url, done.docsUrl], ["https://groundroot.example.com", "https://docs.example.com"]);
  const [{ secrets, region }] = state.app;
  assert.equal(region, "weur");
  assert.ok(secrets.SETUP_CODE.length >= 12 && secrets.ENCRYPTION_SECRET.length >= 32);
  if (process.platform !== "win32") assert.equal(statSync(join(home, "keys.txt")).mode & 0o777, 0o600);
  assert.ok(last().includes(secrets.SETUP_CODE));
  assert.ok(!state.said.join("\n").includes(secrets.ENCRYPTION_SECRET), "the long key is in the file, not on the screen");
});

test("a second run upgrades with the same keys and addresses, and asks once", async (t) => {
  const { state, go, person, last } = world(t, { answers: ["", "groundroot.example.com", "y", "", ""] });
  await go();
  person.push("");
  await go();
  assert.match(state.asked.at(-1), /already in Quillmere\. Upgrade it/);
  assert.deepEqual(state.app[1].secrets, state.app[0].secrets);
  assert.equal(state.app[1].domain, "groundroot.example.com");
  assert.deepEqual(state.docs.map(({ domain }) => domain), [null, null]);
  assert.doesNotMatch(last(), /setup code/);
});

test("after a move the old address keeps working, until someone says that it may go", async (t) => {
  const { state, go } = world(t);
  await go({ yes: true, domain: "groundroot.example.com" });
  await go({ yes: true, domain: "hub.example.com" });
  assert.match(state.said.at(-2), /still answers at groundroot\.example\.com too/);
  // An upgrade in between forgets nothing.
  await go({ yes: true });
  await go({ ...readOptions(["--yes", "--only-this-address"]) });
  await go({ yes: true });
  assert.deepEqual(state.app.map(({ domain, older }) => [domain, older]), [
    ["groundroot.example.com", []], ["hub.example.com", ["groundroot.example.com"]], ["hub.example.com", ["groundroot.example.com"]], ["hub.example.com", []], ["hub.example.com", []],
  ]);
});

test("with --yes nobody is asked, and no docs are made public unless the command says so", async (t) => {
  const { state, go } = world(t);
  await go({ yes: true });
  assert.deepEqual(state.docs, []);
  await go({ yes: true, docs: "docs.example.com" });
  assert.deepEqual(state.docs, [{ domain: "docs.example.com", mayReplace: false }]);
  await assert.rejects(world(t, { signedIn: false }).go({ yes: true }), /aren't signed in/);
  await assert.rejects(world(t, { taken: ["app.example.com"] }).go({ yes: true, domain: "app.example.com" }), /already leads to something else/);
});

test("an address that is in use is taken only after the word replace", async (t) => {
  const kept = world(t, { taken: ["www.example.com"], answers: ["", "www.example.com", "y", "groundroot.example.com", "n", ""] });
  await kept.go();
  assert.deepEqual([kept.state.app[0].domain, kept.state.app[0].mayReplace], ["groundroot.example.com", false]);
  const replaced = world(t, { taken: ["www.example.com"], answers: ["", "www.example.com", "replace", "n", ""] });
  await replaced.go();
  assert.deepEqual([replaced.state.app[0].domain, replaced.state.app[0].mayReplace], ["www.example.com", true]);
});

test("a wrong address, or one that isn't on Cloudflare, is asked again", async (t) => {
  const { state, go } = world(t, { answers: ["", "not an address", "app.elsewhere.example", "", "", ""] });
  await go();
  assert.equal(state.app[0].domain, null);
  assert.ok(state.said.some((line) => /isn't on a domain that Cloudflare looks after/.test(line)));
  await assert.rejects(world(t).go({ yes: true, domain: "a.example.com", docs: "a.example.com" }), /two different addresses/);
});

test("old data without its key stops the install, and the right key goes on", async (t) => {
  const wrong = world(t, { databases: ["groundroot-db"], answers: ["", "n", ""] });
  await assert.rejects(wrong.go(), /isn't an ENCRYPTION_SECRET/);
  assert.ok(!existsSync(join(wrong.home, "keys.txt")));
  const old = "k".repeat(40);
  const right = world(t, { databases: ["groundroot-db"], answers: ["", "n", old, ""] });
  await right.go();
  assert.equal(right.state.app[0].secrets.ENCRYPTION_SECRET, old);
  await assert.rejects(world(t, { databases: ["groundroot-db"] }).go({ yes: true }), /one on each line/);
});

test("a Worker with our name that isn't Groundroot is left alone", async (t) => {
  const { state, go } = world(t, { live: true });
  await assert.rejects(go({ yes: true }), /isn't a Groundroot/);
  assert.equal(state.app.length, 0);
});

test("a try that breaks off keeps its keys, and the next one still shows the setup code", async (t) => {
  const { state, go, last } = world(t, { appFail: true });
  await assert.rejects(go({ yes: true }), /The deploy failed/);
  await go({ yes: true });
  assert.deepEqual(state.app[1].secrets, state.app[0].secrets);
  assert.ok(last().includes(state.app[0].secrets.SETUP_CODE));
});

test("docs that fail don't hide that the app is fine, and the next run tries them again", async (t) => {
  const { state, go, last } = world(t, { docsFail: true });
  const done = await go({ yes: true, docs: "free" });
  assert.equal(done.docsProblem, "No docs today.");
  assert.match(last(), /app is fine, but the docs aren't online/);
  assert.match((await go({ yes: true, docs: "free" })).docsUrl, /groundroot-docs/);
  await go({ yes: true });
  assert.equal(state.docs.length, 3, "and from then on they are upgraded with the app");
});

test("more than one Cloudflare account: the person picks, and it is remembered", async (t) => {
  const accounts = [...ONE, { id: "acc-2", name: "Second" }];
  const { state, go } = world(t, { accounts, answers: ["5", "2", "", "", "", ""] });
  await go();
  assert.equal(state.env.CLOUDFLARE_ACCOUNT_ID, "acc-2");
  await go({ yes: true });
  assert.equal(state.env.CLOUDFLARE_ACCOUNT_ID, "acc-2");
  await assert.rejects(world(t, { accounts }).go({ yes: true }), /more than one Cloudflare account/);
  await assert.rejects(world(t).go({ yes: true }, { CLOUDFLARE_ACCOUNT_ID: "other" }), /not to the account/);
});

test("where the team works is asked once, before the database is made", async (t) => {
  const { state, go, person } = world(t, { answers: ["9", "Europe", "6", "", "", ""] });
  await go();
  assert.equal(state.app[0].region, "oc");
  assert.match(state.asked[0], /Where does most of your team work\?/);
  assert.equal(state.said.filter((line) => /isn't one of the numbers/.test(line)).length, 2);
  const asked = state.asked.length;
  person.push("");
  await go();
  assert.deepEqual(state.asked.slice(asked).filter((question) => /team work/.test(question)), []);

  const quiet = world(t);
  await quiet.go({ yes: true, region: "apac" });
  assert.equal(quiet.state.app[0].region, "apac");
  await quiet.go({ yes: true, region: "weur" });
  assert.ok(quiet.state.said.some((line) => /stays in its region/.test(line)));
  const unsure = world(t);
  await unsure.go({ yes: true });
  assert.equal(unsure.state.app[0].region, null);
});

test("an install whose database was moved is still found", async (t) => {
  const { state, go } = world(t, { live: true, databases: ["groundroot-db-weur"] });
  await go({ yes: true });
  assert.equal(state.app.length, 1);
});

test("options and the key file are checked", (t) => {
  assert.deepEqual(readOptions(["--yes", "--domain", "https://App.example.com", "--docs", "free"]), { yes: true, domain: "app.example.com", docs: "free" });
  assert.deepEqual(readOptions(["--no-docs"]), { yes: false, docs: null });
  assert.deepEqual(readOptions(["--region", "Western Europe"]), { yes: false, region: "weur" });
  assert.deepEqual(readOptions(["--region", "not sure"]), { yes: false, region: null });
  for (const wrong of [["--region"], ["--region", "the moon"], ["--domain"], ["--domain", "--yes"], ["--docs", "no spaces"], ["--force"]]) assert.throws(() => readOptions(wrong), DeployError);
  const home = mkdtempSync(join(tmpdir(), "groundroot-install-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, "keys.txt"), "SETUP_CODE=abc\n");
  assert.throws(() => keysIn(join(home, "keys.txt")), /should hold SETUP_CODE and ENCRYPTION_SECRET/);
});

// The shell script, with pretend curl and npm. It needs bash.
const noBash = process.platform === "win32" || spawnSync("bash", ["--version"]).status !== 0;
test("install.sh downloads the newest release and starts the installer there", { skip: noBash }, (t) => {
  const box = mkdtempSync(join(tmpdir(), "groundroot-sh-test-"));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  mkdirSync(join(box, "bin"));
  mkdirSync(join(box, "release/groundroot-0.1.0/scripts"), { recursive: true });
  writeFileSync(join(box, "release/groundroot-0.1.0/scripts/install.mjs"), 'console.log("INSTALLER", process.argv.slice(2).join(" "), process.env.GROUNDROOT_HOME);\n');
  execFileSync("tar", ["-czf", join(box, "app.tgz"), "-C", join(box, "release"), "groundroot-0.1.0"]);
  const tool = (name, text) => { writeFileSync(join(box, "bin", name), `#!/usr/bin/env bash\n${text}\n`); chmodSync(join(box, "bin", name), 0o755); };
  tool("curl", 'echo "$*" >> "$BOX/curl.log"\ncase "$*" in *api.github.com*) printf %s "$RELEASES" ;; *) [ -z "${BROKEN:-}" ] || { head -c 40 "$BOX/app.tgz"; exit 22; }; cat "$BOX/app.tgz" ;; esac');
  tool("npm", "exit 0");
  const home = join(box, "home");
  const start = (env = {}, args = ["--yes", "--docs", "free"]) => spawnSync("bash", ["-s", "--", ...args], {
    input: readFileSync(join(repo, "install.sh")), encoding: "utf8",
    env: { ...process.env, PATH: `${join(box, "bin")}:${process.env.PATH}`, BOX: box, GROUNDROOT_HOME: home, GROUNDROOT_REF: "", RELEASES: '[{ "tag_name": "v0.1.0" }]', ...env },
  });
  const first = start();
  assert.equal(first.status, 0, first.stderr);
  assert.ok(first.stdout.includes(`INSTALLER --yes --docs free ${home}`));
  assert.match(readFileSync(join(box, "curl.log"), "utf8"), /tar\.gz\/refs\/tags\/v0\.1\.0/);

  writeFileSync(join(home, "keys.txt"), "kept");
  const broken = start({ BROKEN: "1" });
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /download didn't finish/);
  assert.ok(existsSync(join(home, "app/scripts/install.mjs")), "the version from before is still there");
  assert.equal(start().status, 0);
  assert.equal(readFileSync(join(home, "keys.txt"), "utf8"), "kept");

  for (const releases of ["[]", '[{ "tag_name": "v1; rm -rf /" }]']) assert.match(start({ RELEASES: releases }).stderr, /no release to install yet/);
  assert.match(start({ RELEASES: "sorry" }).stderr, /GitHub didn't answer/);
});
