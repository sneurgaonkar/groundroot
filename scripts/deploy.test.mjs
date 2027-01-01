import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readConfig } from "./config.mjs";
import { DeployError, checkHealth, deploy, explain, liveAddress, UPGRADE_FAILED, UPGRADE_WORKED, VECTORS } from "./deploy.mjs";

const URL_LIVE = "https://groundroot.team.workers.dev";
const PLACEHOLDER = "00000000-0000-0000-0000-00000000000";
const database = (binding, name, id) => ({ binding, database_name: name, database_id: id, migrations_dir: "migrations" });
const DENIED = { code: 1, output: "✘ [ERROR] A request to the Cloudflare API failed.\n  Authentication error [code: 10000]" };
const groundroot = (secrets = ["SETUP_CODE", "ENCRYPTION_SECRET"]) => ({ resources: { bindings: [{ type: "d1", name: "DB" }, ...secrets.map((name) => ({ type: "secret_text", name }))] } });

/**
 * A pretend Cloudflare. `versions` lists what has run, oldest first. `fail`
 * maps the start of a command to the answer it should give instead.
 */
function world(t, { installed = true, placeholders = false, versions = installed ? { old: groundroot() } : {}, fail = {}, healthy = { old: "0.0.1", new: "0.0.2" }, databases = [], indexes = {}, vectorize } = {}) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-deploy-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = (n) => (placeholders ? `${PLACEHOLDER}${n}` : `1234567${n}-1111-4111-8111-111111111111`);
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.0.2" }));
  writeFileSync(join(root, "wrangler.jsonc"), JSON.stringify({
    name: "groundroot",
    d1_databases: [database("DB", "groundroot-db", id(1)), database("SEARCH", "groundroot-search", id(2))],
    queues: { consumers: [{ queue: "groundroot-jobs", dead_letter_queue: "groundroot-jobs-failed" }] },
    ...(vectorize && { vectorize }),
    env: { staging: { name: "groundroot-staging", d1_databases: [database("DB", "groundroot-staging-db", id(3)), database("SEARCH", "groundroot-staging-search", id(4))] } },
  }));
  const state = { live: Object.keys(versions).at(-1), versions: { ...versions }, databases: [...databases], indexes: { ...indexes }, commands: [], said: [], configs: [], secretFile: null };
  const json = (value) => ({ code: 0, stdout: `a notice first\n${JSON.stringify(value)}`, output: "" });
  const run = async (command, args, { env } = {}) => {
    const line = [command, ...args].join(" ");
    state.commands.push(line);
    if (command === "wrangler") {
      const file = args[args.indexOf("--config") + 1];
      state.configs.push(JSON.parse(readFileSync(file, "utf8")));
    }
    if (args.includes("--secrets-file")) state.secretFile = JSON.parse(readFileSync(args[args.indexOf("--secrets-file") + 1], "utf8"));
    const planned = Object.entries(fail).find(([start]) => line.startsWith(start));
    if (planned) {
      if (planned[1].goesLive) state.live = "new";
      return { stdout: "", output: "", ...planned[1] };
    }
    if (line.startsWith("wrangler deployments list")) {
      if (!state.live) return { code: 1, stdout: "", output: "This Worker does not exist on your account. [code: 10007]" };
      return json([{ created_on: "2027-01-01", versions: [{ version_id: "ancient", percentage: 100 }] }, { created_on: "2027-02-01", versions: [{ version_id: state.live, percentage: 100 }] }]);
    }
    if (line.startsWith("wrangler versions view")) return json(state.versions[args[2]] ?? groundroot());
    if (line.startsWith("wrangler d1 list")) return json(state.databases.map((name) => ({ name, uuid: `uuid-of-${name}` })));
    if (line.startsWith("wrangler d1 create")) state.databases.push(args[2]);
    if (line.startsWith("wrangler vectorize get")) return state.indexes[args[2]] ? json({ name: args[2], config: state.indexes[args[2]] }) : { code: 1, stdout: "", output: "index not found [code: 3000]" };
    if (line.startsWith("wrangler vectorize create")) state.indexes[args[2]] = { ...VECTORS };
    if (line.startsWith("wrangler d1 time-travel")) return json({ bookmark: "bookmark-1" });
    if (line.startsWith("wrangler rollback")) state.live = args[1];
    if (line.startsWith("wrangler deploy ")) {
      state.live = "new";
      writeFileSync(env.WRANGLER_OUTPUT_FILE_PATH, `${JSON.stringify({ type: "wrangler-session" })}\n${JSON.stringify({ type: "deploy", targets: [URL_LIVE, "Producer for groundroot-jobs", "schedule: */15 * * * *"] })}\n`);
    }
    return { code: 0, stdout: "", output: "" };
  };
  const fetch = async (address) => {
    assert.equal(new URL(address).origin, URL_LIVE);
    const version = healthy[state.live];
    if (typeof version === "function") return version(String(address));
    return version ? Response.json({ ok: true, version }) : Response.json({ error: { what: "It broke.", next: "Fix it." } }, { status: 500 });
  };
  const start = (options = {}) => deploy({ root, run, fetch, sleep: async () => {}, say: (text) => state.said.push(text), ...options });
  const ran = (text) => state.commands.some((line) => line.includes(text));
  return { root, state, start, ran };
}

test("a redirect that only mentions Cloudflare Access isn't taken for it", async (t) => {
  for (const location of ["https://other.example/?from=team.cloudflareaccess.com", "https://cloudflareaccess.com.other.example/", "http://["]) {
    const { start } = world(t, { healthy: { old: "0.0.1", new: () => new Response(null, { status: 302, headers: { location } }) } });
    await assert.rejects(start(), /failed its health check/);
  }
});

test("an upgrade goes: build, restore point, databases, deploy, health check", async (t) => {
  const { root, state, start } = world(t);
  assert.deepEqual(await start(), { url: URL_LIVE, version: "0.0.2", checked: true });
  const order = ["npm run build", "deployments list", "time-travel info DB", "migrations apply DB --remote", "migrations apply SEARCH --remote", "queues create groundroot-jobs-failed", "wrangler deploy "];
  const places = order.map((part) => state.commands.findIndex((line) => line.includes(part)));
  assert.ok(places.every((place) => place >= 0), String(places));
  assert.deepEqual(places, [...places].sort((a, b) => a - b));
  assert.ok(state.said.some((line) => line.includes("bookmark-1")));
  assert.ok(!state.commands.some((line) => line.includes("d1 list")), "an install with real IDs keeps them");
  assert.ok(!existsSync(join(root, "wrangler.deploy.jsonc")));
});

test("a failed build or database change puts nothing live", async (t) => {
  const build = world(t, { fail: { "npm run build": { code: 1, output: "type error" } } });
  await assert.rejects(build.start(), /build failed, so nothing changed/);
  assert.ok(!build.ran("migrations apply") && !build.ran("wrangler deploy "));
  assert.ok(build.ran("'upgrade_failed'"), "the owner hears about it");

  const change = world(t, { fail: { "wrangler d1 migrations apply SEARCH": { code: 1, output: "near \"CREAT\": syntax error" } } });
  await assert.rejects(change.start(), (error) => error instanceof DeployError && /not put live\. The previous version keeps running/.test(error.message) && /syntax error/.test(error.message));
  assert.ok(!change.ran("wrangler deploy "));
});

test("a failed upgrade opens one alert in the app, and the next good one closes it", async (t) => {
  const sick = world(t, { healthy: { old: "0.0.1", new: null } });
  await assert.rejects(sick.start(), /previous version is back/);
  assert.ok(sick.ran(UPGRADE_FAILED) && !sick.ran(UPGRADE_WORKED));
  const fine = world(t);
  await fine.start();
  assert.ok(fine.ran(UPGRADE_WORKED) && !fine.ran(UPGRADE_FAILED));
  const first = world(t, { installed: false, healthy: { new: null } });
  await assert.rejects(first.start(), /first install/);
  assert.ok(!first.ran(UPGRADE_FAILED), "nobody can see an alert yet");

  // The alert itself can fail. Then the message about the deploy still comes through, and a good deploy stays good.
  const fail = { "wrangler d1 execute": { code: 1, output: "boom" } };
  await assert.rejects(world(t, { healthy: { old: "0.0.1", new: null }, fail }).start(), /failed its health check/);
  assert.equal((await world(t, { fail }).start()).checked, true);

  const db = new DatabaseSync(":memory:");
  const folder = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(file, folder), "utf8"));
  const open = () => db.prepare("SELECT count(*) AS n FROM alerts WHERE kind = 'upgrade_failed' AND closed_at IS NULL AND abs(opened_at - ?) < 60000").get(Date.now()).n;
  db.exec(UPGRADE_FAILED); db.exec(UPGRADE_FAILED);
  assert.equal(open(), 1);
  db.exec(UPGRADE_WORKED); db.exec(UPGRADE_WORKED);
  assert.equal(open(), 0);
  db.exec(UPGRADE_FAILED);
  assert.equal(open(), 1);
});

test("no restore point means no database change, except on a new install", async (t) => {
  const fail = { "wrangler d1 time-travel": { code: 1, output: "unavailable" } };
  const upgrade = world(t, { fail });
  await assert.rejects(upgrade.start(), /stopped before changing it/);
  assert.ok(!upgrade.ran("migrations apply"));
  const first = world(t, { installed: false, fail });
  assert.equal((await first.start()).checked, true);
});

test("an unhealthy version is replaced by the one before", async (t) => {
  const { state, start } = world(t, { healthy: { old: "0.0.1", new: null } });
  await assert.rejects(start(), (error) => /failed its health check\. It said: It broke\. Fix it\./.test(error.message) && /previous version is back and healthy/.test(error.message) && /data was not touched/.test(error.message));
  assert.equal(state.live, "old");
});

test("a version that never shows its own number counts as unhealthy", async (t) => {
  const { state, start } = world(t, { healthy: { old: "0.0.1", new: "0.0.1" } });
  await assert.rejects(start(), /still answers as version 0\.0\.1, not 0\.0\.2/);
  assert.equal(state.live, "old");
});

test("it doesn't claim a rollback worked when it didn't", async (t) => {
  const refused = world(t, { healthy: { new: null }, fail: { "wrangler rollback": { code: 1, output: "boom" } } });
  await assert.rejects(refused.start(), /Putting the previous version back failed too/);
  const stillSick = world(t, { healthy: { old: null, new: null } });
  await assert.rejects(stillSick.start(), /couldn't confirm that it's healthy/);
});

test("an unhealthy first install has nothing to go back to, and says so", async (t) => {
  const none = world(t, { installed: false, healthy: { new: null } });
  await assert.rejects(none.start(), /first install, so there is no earlier version/);
  assert.ok(!none.ran("rollback"));
  // The Deploy button leaves an empty Worker behind before the first deploy.
  const empty = world(t, { versions: { old: { resources: { bindings: [] } } }, healthy: { new: null } });
  await assert.rejects(empty.start(), /first install, so there is no earlier version/);
  assert.ok(!empty.ran("rollback"));
});

test("a deploy that fails after going live is rolled back, and one that fails before isn't", async (t) => {
  const late = world(t, { fail: { "wrangler deploy ": { code: 1, output: "queue trouble", goesLive: true } } });
  await assert.rejects(late.start(), /queue trouble/);
  assert.equal(late.state.live, "old");
  const early = world(t, { fail: { "wrangler deploy ": { code: 1, output: "too large" } } });
  await assert.rejects(early.start(), /too large\nThe previous version keeps running/);
  assert.ok(!early.ran("rollback"));
});

test("a missing permission says exactly what to add, wherever it shows up", async (t) => {
  for (const command of ["wrangler deployments list", "wrangler d1 time-travel", "wrangler d1 migrations apply DB", "wrangler deploy "]) {
    const { start } = world(t, { fail: { [command]: DENIED } });
    await assert.rejects(start(), /D1 \(Edit\)/, command);
  }
  const list = world(t, { placeholders: true, fail: { "wrangler d1 list": DENIED } });
  await assert.rejects(list.start(), /D1 \(Edit\)/);
});

test("the failed-message queue is a second chance, so a refusal doesn't stop the deploy", async (t) => {
  const refused = world(t, { fail: { "wrangler queues create": DENIED } });
  assert.equal((await refused.start()).checked, true);
  assert.ok(refused.state.said.some((line) => line.includes("groundroot-jobs-failed")));
  const exists = world(t, { fail: { "wrangler queues create": { code: 1, output: "Queue name already taken [code: 11009]" } } });
  await exists.start();
  assert.ok(!exists.state.said.some((line) => line.includes("groundroot-jobs-failed")));
});

test("placeholder IDs are replaced by found or new databases, and never deployed or saved", async (t) => {
  const { root, state, start } = world(t, { placeholders: true, installed: false, databases: ["groundroot-staging-db"] });
  const before = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  await start({ environment: "staging" });
  assert.deepEqual(state.commands.filter((line) => line.includes("d1 create")).length, 1);
  assert.deepEqual(state.configs.at(-1).env.staging.d1_databases.map((item) => item.database_id), ["uuid-of-groundroot-staging-db", "uuid-of-groundroot-staging-search"]);
  assert.ok(state.commands.filter((line) => line.startsWith("wrangler")).every((line) => line.includes("--env staging")));
  assert.equal(readFileSync(join(root, "wrangler.jsonc"), "utf8"), before);
  assert.deepEqual(readdirSync(root).sort(), ["package.json", "wrangler.jsonc"]);

  const lost = world(t, { placeholders: true, fail: { "wrangler d1 create": { code: 0 } } });
  await assert.rejects(lost.start(), /couldn't find the ID/);
  assert.ok(!lost.ran("wrangler deploy "));
});

test("a secret that the app would refuse stops the deploy before anything changes, and is never shown", async (t) => {
  const first = world(t, { installed: false });
  await assert.rejects(first.start({ secrets: { SETUP_CODE: "tooshort-11", ENCRYPTION_SECRET: "made-up-but-one-letter-too-few!" } }), (error) => {
    assert.match(error.message, /SETUP_CODE is too short: it needs at least 12 characters\.\nENCRYPTION_SECRET is too short: it needs at least 32/);
    assert.doesNotMatch(error.message + first.state.said.join(), /tooshort|made-up-but/);
    return true;
  });
  assert.equal(first.state.secretFile, null);
  for (const change of ["d1 create", "d1 migrations", "wrangler deploy "]) assert.ok(!first.ran(change), change);
  // A Worker that has its own is left alone, whatever GitHub holds.
  await world(t).start({ secrets: { SETUP_CODE: "tooshort-11" } });
});

test("secrets are sent only when the Worker doesn't have them", async (t) => {
  const secrets = { SETUP_CODE: "made-up-code-1", ENCRYPTION_SECRET: "made-up-secret-that-is-long-enough" };
  const first = world(t, { installed: false });
  await first.start({ secrets });
  assert.deepEqual(first.state.secretFile, secrets);
  const half = world(t, { versions: { old: groundroot(["ENCRYPTION_SECRET"]) } });
  await half.start({ secrets });
  assert.deepEqual(half.state.secretFile, { SETUP_CODE: "made-up-code-1" });
  const full = world(t);
  await full.start({ secrets });
  assert.equal(full.state.secretFile, null);
  assert.ok(!first.state.commands.join().includes("made-up"));
});

test("behind Cloudflare Access it says that nothing was checked", async (t) => {
  const { state, start } = world(t, { healthy: { new: () => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } }) } });
  assert.equal((await start()).checked, false);
  assert.ok(state.said.at(-1).includes("NOT checked"));
  assert.equal(state.live, "new");
  await assert.rejects(start({ withSmoke: true }), /live test couldn't run/);
});

test("a failed live test rolls back too", async (t) => {
  const { state, start } = world(t);
  await assert.rejects(start({ withSmoke: true }), /failed the live test\.\n- /);
  assert.equal(state.live, "old");
});

test("health needs three good answers in a row", async () => {
  const answers = [true, true, false, true, true, true];
  let asked = 0;
  const fetch = async () => (answers[asked++] ? Response.json({ ok: true, version: "1.0.0" }) : new Response("", { status: 502 }));
  assert.equal((await checkHealth({ url: "https://x.example", version: "1.0.0", fetch, sleep: async () => {}, tries: 10 })).ok, true);
  assert.equal(asked, 6);
  const silent = await checkHealth({ url: "https://x.example", version: "1.0.0", fetch: async () => { throw new TypeError("no"); }, sleep: async () => {}, tries: 2 });
  assert.match(silent.reason, /didn't answer/);
});

test("the address comes from what Wrangler connected", () => {
  assert.equal(liveAddress(["Producer for x", "schedule: * * * * *", "hub.example.com (custom domain)"]), "https://hub.example.com");
  assert.equal(liveAddress(["hub.example.com (custom domain)", URL_LIVE]), URL_LIVE);
  assert.equal(liveAddress(["hub.example.com/* (zone name: example.com)"]), "https://hub.example.com");
  assert.equal(liveAddress(["*.example.com/* (zone name: example.com)", "workflow: groundroot-backup"]), null);
});

test("known problems get plain advice", () => {
  assert.match(explain("Please enable R2 through the Cloudflare Dashboard. [code: 10042]"), /turn it on/);
  assert.match(explain("You need a workers.dev subdomain [code: 10063]"), /workers\.dev address/);
  assert.equal(explain("lots of output\n\x1b[31m✘ [ERROR]\x1b[0m something new\n\n🪵  Logs were written to x"), "Cloudflare's tool said:\n[ERROR] something new");
});

const MEANING = [{ binding: "VECTORS", index_name: "groundroot-voices" }];
/** The settings that the version went live with. */
const liveWith = ({ state }) => state.configs[state.commands.filter((line) => line.startsWith("wrangler")).findLastIndex((line) => line.startsWith("wrangler deploy "))].vectorize;

test("the index for the search by meaning is made once and then found", async (t) => {
  const first = world(t, { vectorize: MEANING });
  await first.start();
  assert.ok(first.ran("vectorize create groundroot-voices --dimensions=256 --metric=cosine"));
  assert.deepEqual(liveWith(first), MEANING);
  await first.start();
  assert.equal(first.state.commands.filter((line) => line.includes("vectorize create")).length, 1);
  assert.ok(!world(t).ran("vectorize"));
});

test("without a right to make the index the deploy goes on without it, and says so", async (t) => {
  for (const fail of [{ "wrangler vectorize": DENIED }, { "wrangler vectorize create": DENIED }, { "wrangler vectorize": { code: 0, stdout: "not what we expect" } }]) {
    const refused = world(t, { vectorize: MEANING, fail });
    assert.equal((await refused.start()).checked, true);
    assert.deepEqual(liveWith(refused), []);
    assert.ok(refused.state.said.some((line) => /by word only.*Vectorize \(Edit\)/.test(line)));
    assert.deepEqual(readdirSync(refused.root).sort(), ["package.json", "wrangler.jsonc"]);
  }
});

test("an index of another shape stays, and ours goes beside it", async (t) => {
  const other = world(t, { vectorize: MEANING, indexes: { "groundroot-voices": { dimensions: 768, metric: "cosine" } } });
  await other.start();
  assert.deepEqual(liveWith(other), [{ binding: "VECTORS", index_name: "groundroot-voices-256" }]);
  assert.deepEqual(other.state.indexes["groundroot-voices"], { dimensions: 768, metric: "cosine" });
});

test("if Cloudflare refuses the index at the last step, the version goes live without it", async (t) => {
  const { state, start } = world(t, { vectorize: MEANING, fail: { "wrangler deploy ": { code: 1, output: "Vectorize binding 'VECTORS' references an index that doesn't exist" } } });
  await assert.rejects(start(), /The deploy failed/);
  const tries = state.commands.filter((line) => line.startsWith("wrangler")).flatMap((line, i) => (line.startsWith("wrangler deploy ") ? [state.configs[i].vectorize] : []));
  assert.deepEqual(tries, [MEANING, []]);
});

test("the index fits what the app's model gives", () => {
  const text = readFileSync(new URL("../src/ai/models.ts", import.meta.url), "utf8");
  assert.equal(Number(/dimensions: (\d+)/.exec(text)[1]), VECTORS.dimensions);
});

test("an address of their own is connected, and one in use is never taken over", async (t) => {
  const missing = async () => { throw Object.assign(new Error("no"), { code: "ENOTFOUND" }); };
  const resolver = (taken) => ({ resolve4: taken ? async () => ["192.0.2.1"] : missing, resolve6: missing, resolveCname: missing });
  const domain = "groundroot.example.com", routes = [{ pattern: domain, custom_domain: true }];
  const shop = (fetch) => async (address) => (String(address).startsWith(`https://${domain}`) ? new Response("A shop") : fetch(address));
  const live = async () => Response.json({ ok: true, version: "0.0.2" });

  const free = world(t, { installed: false });
  assert.equal((await free.start({ domain, resolver: resolver(false) })).url, `https://${domain}`);
  assert.deepEqual(free.state.configs.at(-1).routes, routes);

  const first = world(t, { installed: false });
  await assert.rejects(first.start({ domain, resolver: resolver(true), fetch: shop(live) }), /so we stopped\. Nothing changed/);
  assert.ok(!first.ran("migrations apply") && !first.ran("wrangler deploy "));

  // An upgrade may be what repairs the app behind that address, so it goes on and leaves the addresses alone.
  const upgrade = world(t);
  assert.equal((await upgrade.start({ domain, resolver: resolver(true), fetch: shop(live) })).url, URL_LIVE);
  assert.ok(upgrade.state.configs.every((config) => config.routes === undefined));

  const said = world(t, { installed: false });
  await said.start({ domain, mayReplace: true, resolver: resolver(true) });
  assert.deepEqual(said.state.configs.at(-1).routes, routes);
});

test("only staging says where it runs, because only its database has a known place", () => {
  const config = readConfig(new URL("../wrangler.jsonc", import.meta.url));
  assert.deepEqual(config.env.staging.placement, { region: "aws:us-west-2" });
  assert.equal(config.placement, undefined, "an install's database can be anywhere");
});
