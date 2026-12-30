// Alerts, health and the audit log.
import { env } from "cloudflare:workers";
import { and, isNull } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { alertView, auditView, healthView } from "../core/contract.ts";
import { VERSION } from "../core/version.ts";
import { aiRuns, alerts, appErrors, auditEvents, jobs, sources, syncRuns, user } from "../db/schema.ts";
import { checkAlerts, closeAlert, DATABASE_LIMIT_BYTES, openAlert } from "./alerts.ts";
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
  await checkAlerts(db, NOW);
  expect(await open()).toEqual([]);
  await db.insert(auditEvents).values(signIn("tenth", ago(74)));
  await checkAlerts(db, NOW);
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["failed_sign_ins"]);
  await checkAlerts(db, new Date(NOW.getTime() + 24 * HOUR * 60_000));
  expect(await open()).toEqual([]);
});

test("a source is late after 26 hours without a good sync, unless it doesn't sync by itself", async () => {
  await addWorkspace();
  const source = (id: string, values: Partial<typeof sources.$inferInsert>) => ({ id, kind: "hubspot", route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], createdAt: ago(100 * HOUR), lastOkAt: ago(27 * HOUR), ...values });
  await db.insert(sources).values([
    source("late", {}), source("never", { lastOkAt: null }), source("in-time", { lastOkAt: ago(26 * HOUR) }), source("new", { lastOkAt: null, createdAt: ago(5) }),
    source("sample", { route: "sample" }), source("csv", { route: "csv" }), source("off", { status: "disconnected" }),
  ]);
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["sync_late:late", "sync_late:never"]);
  await db.update(sources).set({ lastOkAt: NOW });
  await checkAlerts(db, NOW);
  expect(await open()).toEqual([]);
});

test("a failed sync opens an alert until a later one works", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW });
  const run = (id: string, minutes: number, status: "ok" | "failed" | "running" | "partial") => ({ id, sourceId: "s", started: ago(minutes), status });
  await db.insert(syncRuns).values([run("1", 40, "ok"), run("2", 30, "failed"), run("3", 1, "running")]);
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["sync_failed:s"]);
  await db.update(syncRuns).set({ status: "partial" }).where(isNull(syncRuns.finished));
  await checkAlerts(db, NOW);
  expect(await open()).toEqual([]);
});

test("repeated errors, a missing backup and a week-old new owner open and close by themselves", async () => {
  await addWorkspace({ createdAt: ago(9 * 24 * HOUR) });
  const seen = { fingerprint: "f", code: "internal", route: "/", version: "1", firstSeen: ago(1), lastSeen: ago(1) };
  await db.insert(appErrors).values({ id: "e", ...seen, times: 9 });
  await openAlert(db, "new_owner", "old", ago(8 * 24 * HOUR));
  await openAlert(db, "new_owner", "recent", ago(6 * 24 * HOUR));
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["backup_failed", "new_owner:recent"]);
  await db.update(appErrors).set({ times: 10 });
  await db.insert(jobs).values({ id: "j", name: "backup", lastOkAt: ago(60) });
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["new_owner:recent", "repeated_errors"]);
  await db.update(jobs).set({ failuresInARow: 1 });
  await db.update(appErrors).set({ lastSeen: ago(25 * HOUR) });
  await checkAlerts(db, NOW);
  expect(await open()).toEqual(["backup_failed", "new_owner:recent"]);
});

test("a database at 70% of its limit opens an alert", async () => {
  await addWorkspace();
  const withSize = (bytes: number) => new Proxy(db, { get: (target, name) => (name === "run" ? async () => ({ meta: { size_after: bytes } }) : (target as any)[name].bind?.(target) ?? (target as any)[name]) });
  await checkAlerts(withSize(0.69 * DATABASE_LIMIT_BYTES), NOW);
  expect(await open()).toEqual([]);
  await checkAlerts(withSize(0.7 * DATABASE_LIMIT_BYTES), NOW);
  expect(await open()).toEqual(["database_size"]);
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
  await db.insert(jobs).values({ id: "j", name: "tidy_up", lastErrorCode: "internal", failuresInARow: 3 });
  const ai = { module: "ask", model: "m", tokensIn: 1, tokensOut: 1, status: "ok" as const };
  await db.insert(aiRuns).values([{ id: "a", ...ai, costEstimate: 0.25 }, { id: "b", ...ai, costEstimate: 0.5 }, { id: "c", ...ai, costEstimate: 9, createdAt: new Date(Date.now() - 32 * 24 * HOUR * 60_000) }]);
  await recordError(db, "internal", "/api/people");
  await openAlert(db, "job_failed", "tidy_up");
  expect(healthView.parse((await call("GET", "/api/health", "owner")).body)).toMatchObject({
    ok: false, aiSpendUsd: 0.75,
    jobs: [{ name: "tidy_up", lastErrorCode: "internal", failuresInARow: 3 }],
    sources: [{ label: "HubSpot", late: true }],
    errors: [{ code: "internal", route: "/api/people", times: 1 }],
  });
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
