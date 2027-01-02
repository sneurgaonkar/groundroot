import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { sampleView } from "../src/core/contract.ts";
import { decryptText, emailFingerprint } from "../src/core/crypto.ts";
import { buildApp, type Role } from "../src/core/http.ts";
import { STORIES } from "./answer-key.ts";
import { loadSample, removeSample, sampleRoutes } from "./index.ts";

const EASTERN = { timeZone: "America/New_York" };
const NOW = new Date("2026-12-29T15:00:00Z");
const all = async (sql: string) => (await env.DB.prepare(sql).all<Record<string, any>>()).results;
const one = async (sql: string) => (await env.DB.prepare(sql).first<any>("n"));
const tables = async () => (await all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'd1_%' AND name <> 'attempts'")).map((row) => row.name as string);
const sampleRowsLeft = async () => (await Promise.all((await tables()).map((name) => one(`SELECT count(*) AS n FROM "${name}" WHERE id GLOB 'smp_*'`)))).reduce((a, b) => a + b, 0);

/** The real database, but every batch() fails in its last statement. */
const failing = { ...env, DB: new Proxy(env.DB, { get: (db, key) => key === "batch" ? (list: D1PreparedStatement[]) => db.batch([...list, db.prepare("INSERT INTO sources (id) VALUES ('x')")]) : (Reflect.get(db, key) as (...args: unknown[]) => unknown).bind(db) }) } as Env;

test("loading saves every row, sealed and connected", async () => {
  const view = await loadSample(env, EASTERN, NOW);
  expect(view).toEqual({ loaded: true, counts: { companies: 220, people: 330, leads: 1221, deals: 160, calls: 125, meetings: 20, campaigns: 7, facts: 52, documents: 6, quotes: view.counts.quotes } });
  expect(() => sampleView.parse(view)).not.toThrow();
  expect(await all("PRAGMA foreign_key_check")).toEqual([]);
  expect((await all("SELECT kind, route, label, status, last_ok_at FROM sources"))).toEqual([{ kind: "sample", route: "sample", label: "Sample data", status: "connected", last_ok_at: NOW.getTime() }]);

  const person = (await all("SELECT id, email_hash, email_encrypted, is_internal FROM people WHERE id = 'smp_staff_01'"))[0]!;
  const email = await decryptText(env.ENCRYPTION_SECRET, `person:${person.id}`, person.email_encrypted);
  expect(email).toMatch(/@quillmere\.example$/);
  expect([person.email_hash, person.is_internal]).toEqual([await emailFingerprint(env.ENCRYPTION_SECRET, email), 1]);
  // Emails typed two ways are the same person to a fingerprint.
  expect(await one("SELECT count(*) AS n FROM (SELECT email_hash FROM people GROUP BY email_hash HAVING count(*) = 2)")).toBe(10);
  // An owner is a colleague, known by the same fingerprint, and the address itself isn't kept.
  expect(await one("SELECT count(*) AS n FROM owners JOIN people ON people.email_hash = owners.email_hash AND people.is_internal")).toBe(8);
  expect(await one("SELECT count(*) AS n FROM activities JOIN deals ON deals.id = activities.deal_id WHERE deals.owner_id = activities.owner_id")).toBeGreaterThan(1_000);
  // A guest's fingerprint finds the contact, and nothing holds a plain address.
  expect(await one("SELECT count(*) AS n FROM meetings, json_each(guests_hash_json) WHERE value IN (SELECT email_hash FROM people)")).toBe(40);
  expect(await one("SELECT count(*) AS n FROM people WHERE email_encrypted LIKE '%example%' OR email_hash LIKE '%@%'")).toBe(0);
  // Each value has the type its column promises.
  expect(await all("SELECT typeof(value) t, typeof(is_final) f, json_type(dimensions_json) d FROM daily_metrics GROUP BY 1, 2, 3")).toEqual([{ t: "real", f: "integer", d: "object" }]);
  expect(await one("SELECT value_json ->> 'equals' AS n FROM facts WHERE key = 'definition.won'")).toBe("Closed won");
  expect(await one(`SELECT count(*) AS n FROM utterances WHERE call_id = '${STORIES.noConsent.callId}'`)).toBe(0);
});

test("loading again on the same day changes nothing, not even the audit log", async () => {
  await loadSample(env, EASTERN, NOW, { actorId: "u1" });
  await env.DB.prepare("UPDATE quotes SET approved_for_use = 1 WHERE id = 'smp_quote_0001'").run();
  const again = await loadSample(env, EASTERN, new Date("2026-12-29T20:00:00Z"), { actorId: "u1" });
  expect(again.loaded).toBe(true);
  expect(await one("SELECT approved_for_use AS n FROM quotes WHERE id = 'smp_quote_0001'")).toBe(1);
  expect(await all("SELECT action, actor_id, target_id, result FROM audit_events")).toEqual([{ action: "sample.load", actor_id: "u1", target_id: "smp_source", result: "ok" }]);
});

test("loading on a later day brings the sample up to date without doubling it", async () => {
  const first = await loadSample(env, EASTERN, NOW);
  const later = await loadSample(env, EASTERN, new Date("2027-01-05T15:00:00Z"));
  expect(later.counts).toEqual(first.counts);
  expect(await one("SELECT max(day) AS n FROM daily_metrics")).toBe("2027-01-03");
});

test("a load that stops halfway leaves nothing, and trying again works", async () => {
  await expect(loadSample(failing, EASTERN, NOW)).rejects.toThrow();
  expect(await sampleRowsLeft()).toBe(0);
  expect(await one("SELECT count(*) AS n FROM audit_events")).toBe(0);
  expect((await loadSample(env, EASTERN, NOW)).loaded).toBe(true);

  await expect(removeSample(failing)).rejects.toThrow();
  expect((await loadSample(env, EASTERN, NOW)).counts.deals).toBe(160);
  expect((await removeSample(env)).loaded).toBe(false);
});

test("two loads at once end with one sample", async () => {
  const [a, b] = await Promise.all([loadSample(env, EASTERN, NOW), loadSample(env, EASTERN, NOW)]);
  expect(a).toEqual(b);
  expect(a.counts.deals).toBe(160);
});

test("removing takes every sample row and leaves what people made", async () => {
  await loadSample(env, EASTERN, NOW);
  await env.DB.batch([
    "INSERT INTO sources (id, kind, route, label, status, allowed_actions) VALUES ('mine', 'contacts', 'csv', 'My file', 'connected', '[]')",
    "INSERT INTO companies (id, source_id, external_id, name) VALUES ('mine', 'mine', '1', 'Mine')",
    "INSERT INTO companies (id, source_id, external_id, name) VALUES ('smpXnot', 'mine', '2', 'Only looks like ours')",
    "INSERT INTO people (id, source_id, external_id, company_id) VALUES ('mine', 'mine', '1', 'smp_company_0001')",
    "INSERT INTO deals (id, source_id, external_id, company_id, name, stage, created_on, is_open, is_won) VALUES ('mine', 'mine', '1', 'smp_company_0001', 'Mine', 'Demo', 0, 1, 0)",
    "INSERT INTO activities (id, source_id, external_id, kind, happened_at, owner_id, deal_id) VALUES ('mine', 'mine', '1', 'note', 0, 'smp_owner_01', 'smp_deal_0001')",
    "INSERT INTO calls (id, source_id, external_id, deal_id, title, started_at) VALUES ('mine', 'mine', '1', 'smp_deal_0001', 'Mine', 0)",
    "INSERT INTO quotes (id, utterance_id, company_id, topic, text) VALUES ('mine', 'smp_call_0001_01', 'smp_company_0001', 'price', 'Mine')",
    "INSERT INTO facts (id, key, type, statement, status, supersedes_id) VALUES ('mine', 'tone.mine', 'tone', 'Mine', 'approved', 'smp_fact_01')",
    "INSERT INTO sync_runs (id, source_id, started, status) VALUES ('nightly', 'smp_source', 0, 'ok')",
    "INSERT INTO outputs (id, module, kind, body_json, sources_json, status) VALUES ('smp_output', 'voices', 'x', '{}', '[]', 'draft')",
    "INSERT INTO findings (id, output_id, metric, direction, noise_check, contributors_json) VALUES ('smp_finding', 'smp_output', 'leads', 'up', 'ok', '[]')",
  ].map((sql) => env.DB.prepare(sql)));

  const view = await removeSample(env, { actorId: "u1" });
  expect(view.loaded).toBe(false);
  expect(new Set(Object.values(view.counts))).toEqual(new Set([0]));
  expect(await sampleRowsLeft()).toBe(0);
  for (const table of ["sources", "people", "deals", "calls", "quotes", "facts", "activities"]) expect(await one(`SELECT count(*) AS n FROM ${table}`), table).toBe(1);
  expect(await one("SELECT count(*) AS n FROM companies")).toBe(2);
  expect(await one("SELECT count(*) AS n FROM sync_runs")).toBe(0);
  expect(await one("SELECT (SELECT company_id FROM people) IS NULL AND (SELECT company_id FROM deals) IS NULL AND (SELECT deal_id FROM calls) IS NULL AND (SELECT company_id FROM quotes) IS NULL AS n")).toBe(1);
  expect(await all("PRAGMA foreign_key_check")).toEqual([]);

  // Removing twice is fine, and only the real removal is recorded.
  expect((await removeSample(env, { actorId: "u1" })).loaded).toBe(false);
  expect(await one("SELECT count(*) AS n FROM audit_events WHERE action = 'sample.remove'")).toBe(1);
});

test("a fact someone approved themselves stands, and the sample's version comes in as a draft", async () => {
  await env.DB.prepare("INSERT INTO facts (id, key, type, statement, status) VALUES ('mine', 'definition.won', 'definition', 'Mine', 'approved')").run();
  await loadSample(env, EASTERN, NOW);
  expect(await all("SELECT id, status, approved_at FROM facts WHERE key = 'definition.won' ORDER BY id")).toEqual([{ id: "mine", status: "approved", approved_at: null }, { id: expect.stringMatching(/^smp_/), status: "draft", approved_at: null }]);
});

test("loading stays far below D1's limits", async () => {
  let statements = 0, batches = 0, largest = 0, most = 0, longest = 0;
  const DB = new Proxy(env.DB, { get(db, key) {
    if (key === "batch") return (list: D1PreparedStatement[]) => { batches++; statements += list.length; return db.batch(list); };
    if (key === "prepare") return (sql: string) => { const made = db.prepare(sql); longest = Math.max(longest, sql.length); const bind = made.bind.bind(made); made.bind = (...values) => { most = Math.max(most, values.length); for (const value of values) if (typeof value === "string") largest = Math.max(largest, value.length); return bind(...values); }; return made; };
    return (Reflect.get(db, key) as (...args: unknown[]) => unknown).bind(db);
  } });
  await loadSample({ ...env, DB }, EASTERN, NOW);
  expect(batches).toBe(1);
  // All of them go in one batch, which D1 counts as one question. Each table of the sample adds one or two.
  expect(statements).toBeLessThan(140);
  expect(most).toBeLessThan(20);
  expect(largest).toBeGreaterThan(10_000);
  expect(largest).toBeLessThan(500_000);
  expect(longest).toBeLessThan(5_000);
});

const ORIGIN = "https://hub.example";
async function call(method: "POST" | "DELETE", role: Role | null) {
  const ctx = createExecutionContext();
  const app = buildApp(sampleRoutes, { getActor: async () => role && { id: "u1", name: "Maya", email: "maya@quillmere.example", role, sessionId: "s1", twoStep: true } });
  const response = await app.fetch(new Request(`${ORIGIN}/api/sample`, { method, headers: { origin: ORIGIN } }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}

test("only an owner can load or remove the sample", async () => {
  await env.DB.prepare("INSERT INTO workspace (id, name, time_zone) VALUES ('workspace', 'Quillmere Shifts', 'America/Los_Angeles')").run();
  for (const method of ["POST", "DELETE"] as const) {
    for (const role of ["editor", "reader"] as const) expect((await call(method, role)).body.error.code).toBe("no_access");
    expect((await call(method, null)).body.error.code).toBe("signed_out");
  }
  expect(await sampleRowsLeft()).toBe(0);

  const loaded = await call("POST", "owner");
  expect([loaded.status, loaded.body.loaded, loaded.body.counts.deals]).toEqual([200, true, 160]);
  expect(await one("SELECT position AS n FROM sync_cursors")).toContain("America/Los_Angeles");
  const removed = await call("DELETE", "owner");
  expect([removed.status, removed.body.loaded, removed.body.counts.deals]).toEqual([200, false, 0]);
  expect(await all("SELECT action, actor_id, ip_hash IS NOT NULL AS ip FROM audit_events ORDER BY happened_at, action")).toEqual([{ action: "sample.load", actor_id: "u1", ip: 1 }, { action: "sample.remove", actor_id: "u1", ip: 1 }]);
});

test("without a workspace the answer says what to do", async () => {
  const answer = await call("POST", "owner");
  expect(answer.status).toBe(409);
  expect(answer.body.error).toMatchObject({ code: "sample_needs_workspace", next: expect.stringContaining("setup") });
});
