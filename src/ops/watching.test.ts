// Alerts, health and the audit log.
import { env } from "cloudflare:workers";
import { and, isNull } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { alertView, auditView, healthView } from "../core/contract.ts";
import { TryAgain } from "../connectors/types.ts";
import { VERSION } from "../core/version.ts";
import { aiRuns, alerts, appErrors, auditEvents, dailyMetrics, deals, jobs, sources, syncRuns, user } from "../db/schema.ts";
import { checkAlerts, closeAlert, DATABASE_LIMIT_BYTES, openAlert, sendAlerts } from "./alerts.ts";
import { csvCell } from "./audit.ts";
import { recordError } from "./errors.ts";
import { addWorkspace, call, db, request, ROLES_AND_NOBODY } from "./test-helpers.ts";

const NOW = new Date("2027-01-05T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const HOUR = 60;
const open = async () => (await db.select().from(alerts).where(and(isNull(alerts.closedAt)))).map((alert) => (alert.subject ? `${alert.kind}:${alert.subject}` : alert.kind)).sort();
const signIn = (id: string, happenedAt: Date, result: "ok" | "refused" = "refused") => ({ id, happenedAt, action: "sign_in", result });

test("only an owner can read alerts, health and the audit log, and healthz is open to all", async () => {
  await addWorkspace();
  for (const role of ROLES_AND_NOBODY) {
    for (const path of ["/api/alerts", "/api/health", "/api/audit", "/api/audit/export", "/healthz"]) {
      const response = await request("GET", path, role);
      await response.text();
      expect([path, role, response.status]).toEqual([path, role, path === "/healthz" || role === "owner" ? 200 : role ? 403 : 401]);
    }
  }
});

test("an alert is open once per kind and subject, and can open again after it closed", async () => {
  for (let i = 0; i < 2; i++) await openAlert(db, "new_owner", "u1", NOW);
  await openAlert(db, "new_owner", "u2", NOW);
  expect(await open()).toEqual(["new_owner:u1", "new_owner:u2"]);
  for (let i = 0; i < 2; i++) await closeAlert(db, "new_owner", "u1", NOW);
  expect(await open()).toEqual(["new_owner:u2"]);
  await openAlert(db, "new_owner", "u1", NOW);
  expect(await db.select().from(alerts)).toHaveLength(3);
});

test("the banner names what an alert is about in plain words", async () => {
  await db.insert(user).values({ id: "u1", name: "Leo Park", email: "leo@quillmere.example", role: "owner" });
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  await openAlert(db, "new_owner", "u1", ago(4));
  await openAlert(db, "new_owner", "gone", ago(3));
  await openAlert(db, "sync_failed", "s1", ago(2));
  await openAlert(db, "job_failed", "tidy_up", ago(1));
  const { body } = await call("GET", "/api/alerts", "owner");
  for (const alert of body.alerts) alertView.parse(alert);
  expect(body.alerts.map((alert: any) => alert.what)).toEqual([
    'The scheduled job "Nightly tidy-up" failed three times in a row.', "The last sync of HubSpot failed.", "Someone is now an owner.", "Leo Park is now an owner.",
  ]);
});

test("ten refused sign-ins within 15 minutes open an alert, for a day", async () => {
  await addWorkspace();
  const nine = Array.from({ length: 9 }, (_, i) => signIn(`a${i}`, ago(60 + i)));
  await db.insert(auditEvents).values([...nine, signIn("fine", ago(60), "ok"), signIn("long-before", ago(60 + 24))]);
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual([]);
  await db.insert(auditEvents).values(signIn("tenth", ago(74)));
  await checkAlerts(env, db, NOW);
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["failed_sign_ins"]);
  await checkAlerts(env, db, new Date(NOW.getTime() + 24 * HOUR * 60_000));
  expect(await open()).toEqual([]);
});

test("a source is late after 26 hours without a good sync, unless it doesn't sync by itself", async () => {
  await addWorkspace();
  const source = (id: string, values: Partial<typeof sources.$inferInsert>) => ({ id, kind: "hubspot", route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], createdAt: ago(100 * HOUR), lastOkAt: ago(27 * HOUR), ...values });
  await db.insert(sources).values([
    source("late", {}), source("never", { lastOkAt: null }), source("in-time", { lastOkAt: ago(26 * HOUR) }), source("new", { lastOkAt: null, createdAt: ago(5) }),
    source("sample", { route: "sample" }), source("csv", { route: "csv" }), source("off", { status: "disconnected" }),
  ]);
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["sync_late:late", "sync_late:never"]);
  await db.update(sources).set({ lastOkAt: NOW });
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual([]);
});

test("syncs that work and bring no new days open an alert, and the next new day closes it", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "ga", kind: "google_analytics", route: "direct", label: "Google Analytics", status: "connected", allowedActions: [], lastOkAt: NOW });
  const visits = (n: number) => { const day = new Date(NOW.getTime() - n * 24 * HOUR * 60_000).toISOString().slice(0, 10); return { id: `d${n}`, sourceId: "ga", externalId: `d${n}`, day, source: "google_analytics", metric: "sessions", dimensionsJson: {}, value: 9, isFinal: true }; };
  for (let start = 7; start < 70; start += 9) await db.insert(dailyMetrics).values(Array.from({ length: 9 }, (_, i) => visits(i + start)));
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["sync_no_new_days:ga"]);
  expect((await call("GET", "/api/alerts", "owner")).body.alerts[0].what).toBe("Google Analytics syncs without an error, but it has brought no new days for longer than usual.");
  await db.insert(dailyMetrics).values(visits(2));
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual([]);
});

test("a failed sync opens an alert until a later one works", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW });
  const run = (id: string, minutes: number, status: "ok" | "failed" | "running" | "partial") => ({ id, sourceId: "s", started: ago(minutes), status });
  await db.insert(syncRuns).values([run("1", 40, "ok"), run("2", 30, "failed"), run("3", 1, "running")]);
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["sync_failed:s"]);
  await db.update(syncRuns).set({ status: "partial" }).where(isNull(syncRuns.finished));
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual([]);
});

test("repeated errors, a missing backup and a week-old new owner open and close by themselves", async () => {
  await addWorkspace({ createdAt: ago(9 * 24 * HOUR) });
  const seen = { fingerprint: "f", code: "internal", route: "/", version: "1", firstSeen: ago(1), lastSeen: ago(1) };
  await db.insert(appErrors).values({ id: "e", ...seen, times: 9 });
  await openAlert(db, "new_owner", "old", ago(8 * 24 * HOUR));
  await openAlert(db, "new_owner", "recent", ago(6 * 24 * HOUR));
  await openAlert(db, "two_step_reset", "old", ago(8 * 24 * HOUR));
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["backup_failed", "new_owner:recent"]);
  await db.update(appErrors).set({ times: 10 });
  await db.insert(jobs).values({ id: "j", name: "backup", lastOkAt: ago(60) });
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["new_owner:recent", "repeated_errors"]);
  await db.update(jobs).set({ failuresInARow: 1 });
  await db.update(appErrors).set({ lastSeen: ago(25 * HOUR) });
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["backup_failed", "new_owner:recent"]);
});

test("a database at 70% of its limit opens an alert", async () => {
  await addWorkspace();
  const withSize = (bytes: number) => new Proxy(db, { get: (target, name) => (name === "run" ? async () => ({ meta: { size_after: bytes } }) : (target as any)[name].bind?.(target) ?? (target as any)[name]) });
  await checkAlerts(env, withSize(0.69 * DATABASE_LIMIT_BYTES), NOW);
  expect(await open()).toEqual([]);
  await checkAlerts(env, withSize(0.7 * DATABASE_LIMIT_BYTES), NOW);
  expect(await open()).toEqual(["database_size"]);
});

test("80% of the AI limit opens an alert, which closes with the new month or a higher limit", async () => {
  await addWorkspace();
  const limited = (usd: string) => ({ ...env, AI_MONTHLY_LIMIT_USD: usd }) as Env;
  const run = (id: string, costEstimate: number) => ({ id, module: "ask", model: "m", tokensIn: 1, tokensOut: 1, status: "ok" as const, costEstimate, createdAt: ago(60) });
  await db.insert(aiRuns).values(run("a", 7.99));
  await checkAlerts(limited("10"), db, NOW);
  expect(await open()).toEqual([]);
  await db.insert(aiRuns).values(run("b", 0.01));
  await checkAlerts(limited("0"), db, NOW); // turned off
  expect(await open()).toEqual([]);
  await checkAlerts(limited("10"), db, NOW);
  expect(await open()).toEqual(["ai_limit"]);
  await checkAlerts(limited("20"), db, NOW);
  expect(await open()).toEqual([]);
  await checkAlerts(limited("10"), db, NOW);
  expect(await open()).toEqual(["ai_limit"]);
  await db.update(jobs).set({ lastOkAt: new Date("2027-02-01T12:00:00Z") });
  await checkAlerts(limited("10"), db, new Date("2027-02-01T12:00:00Z"));
  expect(await open()).not.toContain("ai_limit");
});

test("an alert that a newer version left behind is shown, and breaks nothing", async () => {
  await addWorkspace();
  await db.insert(alerts).values({ id: "x", kind: "from_the_future", subject: "", openedAt: NOW });
  const { status, body } = await call("GET", "/api/alerts", "owner");
  expect(status).toBe(200);
  expect(body.alerts[0].what).toContain("newer version");
  const sent: string[] = [];
  await sendAlerts(env, db, NOW, async (_, text) => (sent.push(text), true));
  expect(sent.join()).toContain("newer version");
});

test("healthz says ok and the version, and nothing about why it isn't", async () => {
  expect(await call("GET", "/healthz", null)).toEqual({ status: 200, body: { ok: true, version: VERSION } });
  await env.DB.prepare("DELETE FROM d1_migrations WHERE id = (SELECT max(id) FROM d1_migrations)").run();
  const lines: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  expect(await call("GET", "/healthz", null)).toEqual({ status: 503, body: { ok: false, version: VERSION } });
  const broken = { ...env, DB: { prepare: () => { throw new Error("secret detail"); } } } as unknown as Env;
  expect(await call("GET", "/healthz", null, undefined, broken)).toEqual({ status: 503, body: { ok: false, version: VERSION } });
  spy.mockRestore();
  expect(lines.join()).toContain("migrations_missing");
  expect(lines.join()).toContain("database_unavailable");
  expect(lines.join()).not.toContain("secret");
});

test("health shows the owner jobs, sources, errors, size and this month's AI spend", async () => {
  await addWorkspace();
  const fine = (await call("GET", "/api/health", "owner")).body;
  expect(healthView.parse(fine)).toMatchObject({ ok: true, version: VERSION, databaseLimitBytes: 10_000_000_000, aiSpendUsd: 0 });
  expect(fine.databaseBytes).toBeGreaterThan(100_000);
  await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: ago(1_000_000) });
  await db.insert(deals).values([1, 2].map((n) => ({ id: `d${n}`, sourceId: "s", externalId: `${n}`, name: "Deal", stage: "open", createdOn: new Date(), isOpen: true, isWon: false, deletedAt: n === 2 ? new Date() : null })));
  await db.insert(jobs).values({ id: "j", name: "tidy_up", lastErrorCode: "internal", failuresInARow: 3 });
  const ai = { module: "ask", model: "m", tokensIn: 1, tokensOut: 1, status: "ok" as const };
  await db.insert(aiRuns).values([{ id: "a", ...ai, costEstimate: 0.25 }, { id: "b", ...ai, costEstimate: 0.5 }, { id: "c", ...ai, costEstimate: 9, createdAt: new Date(Date.now() - 32 * 24 * HOUR * 60_000) }]);
  await recordError(db, "internal", "/api/people");
  await openAlert(db, "job_failed", "tidy_up");
  expect(healthView.parse((await call("GET", "/api/health", "owner")).body)).toMatchObject({
    ok: false, aiSpendUsd: 0.75,
    stored: [{ kind: "deals", rows: 1 }], // One was deleted in the source, and kinds without rows are left out.
    jobs: [{ name: "tidy_up", lastErrorCode: "internal", failuresInARow: 3 }],
    sources: [{ label: "HubSpot", late: true }],
    errors: [{ code: "internal", route: "/api/people", times: 1 }],
  });
});

/** The database, saying where it is as it does on Cloudflare. */
const kept = (served_by_region: string) => ({ ...env, DB: new Proxy(env.DB, { get: (real, key) => {
  if (key === "batch") return async (list: D1PreparedStatement[]) => (await real.batch(list)).map((one) => ({ ...one, meta: { ...one.meta, served_by_region, served_by_primary: true } }));
  const value = Reflect.get(real, key) as unknown;
  return typeof value === "function" ? value.bind(real) : value;
} }) });

test("health says where the database is, and only what Cloudflare told it", async () => {
  await addWorkspace();
  const here = healthView.parse((await call("GET", "/api/health", "owner")).body).place;
  expect(here).toMatchObject({ region: null, isFarFromYou: false });
  expect(here.answerMs).toBeLessThan(1_000);
  expect(healthView.parse((await call("GET", "/api/health", "owner", undefined, kept("WEUR"))).body).place).toMatchObject({ region: "weur", isFarFromYou: false });
});

test("the audit log pages newest first without skipping or repeating rows that share a time", async () => {
  await db.insert(user).values({ id: "u1", name: "Leo Park", email: "leo@quillmere.example" });
  // 130 rows in only three different milliseconds.
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 130)
    INSERT INTO audit_events (id, happened_at, actor_id, action, result) SELECT 'e' || i, 1800000000000 + i % 3, CASE i % 2 WHEN 0 THEN 'u1' ELSE 'gone' END, 'role.change', 'ok' FROM n`).run();
  const seen: any[] = [];
  let before: string | null = null;
  let pages = 0;
  do {
    const { body }: { body: any } = await call("GET", `/api/audit${before ? `?before=${before}` : ""}`, "owner");
    seen.push(...body.events.map((event: unknown) => auditView.parse(event)));
    before = body.before;
    // Something new at the top must not move the pages below it.
    await db.insert(auditEvents).values({ id: `new${pages}`, happenedAt: new Date(1_900_000_000_000), action: "sign_in", result: "ok" });
    pages++;
  } while (before);
  expect(pages).toBe(3);
  expect(new Set(seen.map((event) => event.id)).size).toBe(130);
  expect(seen).toHaveLength(130);
  const times = seen.map((event) => event.happenedAt);
  expect(times).toEqual([...times].sort().reverse());
  expect(new Set(seen.map((event) => event.actorName))).toEqual(new Set(["Leo Park", null]));
  for (const bad of ["nope", "1.", "1.a'b"]) expect((await call("GET", `/api/audit?before=${encodeURIComponent(bad)}`, "owner")).body.error.code).toBe("bad_input");
});

test("the audit log downloads as a spreadsheet, whole, and the download is in the log", async () => {
  await db.insert(user).values({ id: "u1", name: '=HYPERLINK("https://evil.example")', email: "leo@quillmere.example" });
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
    INSERT INTO audit_events (id, happened_at, actor_id, action, result) SELECT 'e' || i, 1700000000000, 'u1', 'role.change', 'ok' FROM n`).run();
  const response = await request("GET", "/api/audit/export", "owner");
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("content-disposition")).toContain("attachment");
  const lines = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer()).trimEnd().split("\r\n");
  expect(lines).toHaveLength(1 + 1 + 1000);
  expect(lines[0]).toMatch(/^\ufeff"Time \(UTC\)","Person",/);
  expect(lines[1]).toContain('"audit.export"');
  expect(lines[2]).toContain(`"'=HYPERLINK(""https://evil.example"")"`);
  expect(await db.select().from(auditEvents).where(isNull(auditEvents.targetId))).toHaveLength(1001);
});

test("a cell can't act as a formula", () => {
  for (const start of ["=", "+", "-", "@", "\t=", " =", "\r"]) expect(csvCell(`${start}1`)).toBe(`"'${start}1"`);
  expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
  expect(csvCell(null)).toBe('""');
});

test("downloads and backup starts are limited per person", async () => {
  await addWorkspace();
  const using = { ...env, BACKUP: { create: async () => ({}) } } as unknown as Env;
  for (const [method, path, max] of [["GET", "/api/audit/export", 10], ["POST", "/api/backups", 5]] as const) {
    for (let n = 1; n <= max + 1; n++) {
      const response = await request(method, path, "owner", undefined, using);
      await response.text();
      expect([path, n, response.status]).toEqual([path, n, n > max ? 429 : 200]);
    }
  }
});

const tool = (id: string, values: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind: "hubspot", route: "direct" as const, label: "Odalys's CRM", status: "connected" as const, allowedActions: [], createdAt: ago(100 * HOUR), lastOkAt: NOW, ...values });

test("Slack and the old key's own row are never late or failed, and aren't on the Health page", async () => {
  await addWorkspace();
  await db.insert(sources).values([tool("chat", { kind: "slack", lastOkAt: null }), tool("key", { kind: "platform", lastOkAt: null }), tool("crm")]);
  await db.insert(syncRuns).values({ id: "r", sourceId: "chat", started: ago(5), status: "failed" });
  await db.insert(jobs).values([{ id: "1", name: "sync:crm" }, { id: "2", name: "delete:crm" }, { id: "3", name: "tidy_up" }]);
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual([]);
  const { body } = await call("GET", "/api/health", "owner");
  expect(body.sources.map((source: any) => source.id)).toEqual(["crm"]);
  expect(body.jobs.map((job: any) => job.name)).toEqual(["tidy_up"]);
});

test("a source has one alert at a time, the one that says the most", async () => {
  await addWorkspace();
  await db.insert(sources).values(tool("s", { lastOkAt: ago(27 * HOUR) }));
  await db.insert(syncRuns).values({ id: "r", sourceId: "s", started: ago(5), status: "failed" });
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["sync_failed:s"]);
  await db.update(sources).set({ status: "needs_attention" });
  await checkAlerts(env, db, NOW);
  expect(await open()).toEqual(["sync_stopped:s"]);
  const said = (await call("GET", "/api/alerts", "owner")).body.alerts[0];
  expect(said.what).toBe("Groundroot can't read Odalys's CRM any more, so it stopped syncing it.");
  expect(said.next).toContain("Open Connections");
});

test("Slack hears about each problem once and once when it is over, in our words only", async () => {
  await addWorkspace();
  const sent: string[] = [];
  const post = async (_context: unknown, text: string) => { sent.push(text); return true; };
  const send = () => sendAlerts(env, db, NOW, post);
  await db.insert(user).values({ id: "u1", name: "Leo Park", email: "leo@quillmere.example", role: "owner" });
  await db.insert(sources).values(tool("s", { lastOkAt: ago(27 * HOUR) }));
  await openAlert(db, "new_owner", "u1", ago(3));
  await openAlert(db, "sync_failed", "s", ago(2));
  await openAlert(db, "job_failed", "tidy_up", ago(1));
  await send();
  await send();
  expect(sent).toEqual([
    "Someone is now an owner. If you didn't expect this, open People and change their role. This note goes away after a week.",
    "The last sync of HubSpot failed. Open Connections, check that it is still connected, and try the sync again.",
    expect.stringMatching(/^The scheduled job "Nightly tidy-up" failed three times in a row\. /),
  ]);
  sent.length = 0;
  // Failed became late: another alert takes over, so this isn't the end of the problem. A new owner's note just goes away.
  await closeAlert(db, "new_owner", "u1", NOW);
  await closeAlert(db, "job_failed", "tidy_up", NOW);
  await checkAlerts(env, db, NOW);
  await db.delete(alerts).where(isNull(alerts.sentTo));
  await send();
  await send();
  expect(sent).toEqual(['No longer a problem: The scheduled job "Nightly tidy-up" failed three times in a row.']);
});

test("a note that can't be sent is tried again, and doesn't hold up the others", async () => {
  const texts: string[] = [];
  let down = true;
  const post = async (_context: unknown, text: string) => { if (down && text.includes("backup")) throw new Error("leo@quillmere.example"); texts.push(text); return true; };
  await openAlert(db, "backup_failed", "", ago(2));
  await openAlert(db, "database_size", "", ago(1));
  await sendAlerts(env, db, NOW, post);
  await sendAlerts(env, db, NOW, post);
  expect(texts).toHaveLength(1);
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "internal", route: "job:send_alerts", times: 2 }]);
  down = false;
  await sendAlerts(env, db, NOW, post);
  await sendAlerts(env, db, NOW, post);
  expect(texts).toHaveLength(2);
});

test("without a channel nothing is marked as sent, and a problem that ended before anyone heard of it stays quiet", async () => {
  await openAlert(db, "backup_failed", "", ago(2));
  await openAlert(db, "database_size", "", ago(1));
  let asked = 0;
  await sendAlerts(env, db, NOW, async () => { asked++; return false; });
  expect(asked).toBe(1);
  await closeAlert(db, "backup_failed", "", NOW);
  const sent: string[] = [];
  await sendAlerts(env, db, NOW, async (_context, text) => { sent.push(text); return true; });
  expect(sent).toEqual([expect.stringMatching(/^The database is more than 70% full\./)]);
});

test("a note that may have arrived is sent once more, never for ever", async () => {
  let tries = 0;
  const post = async () => { tries++; throw new TryAgain("tool_timeout"); };
  await openAlert(db, "backup_failed", "", ago(2));
  for (let n = 0; n < 4; n++) await sendAlerts(env, db, NOW, post);
  expect(tries).toBe(2);
  await closeAlert(db, "backup_failed", "", NOW);
  for (let n = 0; n < 4; n++) await sendAlerts(env, db, NOW, post);
  expect(tries).toBe(3);
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "tool_timeout", times: 3 }]);
});
