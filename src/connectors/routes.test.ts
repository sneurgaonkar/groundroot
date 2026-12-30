import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { API, nextStep } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { buildApp, type Role } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import { appErrors, auditEvents, companies, dailyMetrics, jobs, metricSnapshots, sources, syncCursors, user } from "../db/schema.ts";
import { job } from "../modules/connections/job.ts";
import { output } from "../modules/connections/output.ts";
import { buildConnectionRoutes, type ConnectionHelpers } from "./routes.ts";
import { openSettings, sealSettings } from "./settings.ts";
import { TryAgain, type Choice, type ConnectionSettings, type SourceRow, type Status } from "./types.ts";

const ORIGIN = "https://hub.example";
const db = openDb(env);
const SITES: Choice[] = [{ id: "site-1", label: "harborlane.example" }, { id: "site-2", label: "docs.harborlane.example" }];

/** The outside world, as the tests set it. */
let outside: { status: Status; signIn: string | null; choices: Choice[]; keySaved: boolean; fail: Error | null; endFails: Error | null; noteSent: boolean };
let calls: { did: string; route: SourceRow["route"]; settings: ConnectionSettings }[];
const startSync = vi.fn<ConnectionHelpers["startSync"]>();
const startDelete = vi.fn<ConnectionHelpers["startDelete"]>();

const helpers: ConnectionHelpers = {
  openConnector: async (context, source) => {
    const settings = await openSettings(context.env, source);
    const did = (what: string) => { calls.push({ did: what, route: source.route, settings }); if (outside.fail) throw outside.fail; };
    return {
      connect: async () => { did(`connect ${context.returnTo ?? ""}`.trim()); return outside.signIn && source.route !== "direct" ? { next: "sign_in", url: outside.signIn } : { next: "ready" }; },
      status: async () => { did("status"); return outside.status; },
      read: async () => { did("choices"); return outside.choices as never; },
      describeAccess: () => ({ reads: [], wider: null, passesThrough: [] }),
      disconnect: async () => { did("disconnect"); if (outside.endFails) throw outside.endFails; },
    };
  },
  savePlatformKey: async (context, key, alongside = []) => {
    if (key === "wrong") throw new AppError("bad_input", { key: "That key doesn't work." });
    outside.keySaved = true;
    await context.db.batch(alongside as [never]);
  },
  platformView: async () => ({ name: "The platform", saved: outside.keySaved, why: "", steps: [], link: "https://platform.example" }),
  startSync, startDelete,
  postNote: async () => outside.noteSent,
};
const app = (role: Role) => buildApp(buildConnectionRoutes(helpers), { getActor: async () => ({ id: `u-${role}`, name: "Maya", email: "maya@harborlane.example", role, sessionId: "s", twoStep: true }) });
async function send(method: string, path: string, body?: object, role: Role = "owner") {
  const ctx = createExecutionContext();
  const response = await app(role).fetch(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}
const connect = (kind: string, route: string, key?: string) => send("POST", "/api/connections", { kind, route, key });
const finish = (id: string) => send("POST", `/api/connections/${id}/finish`);
const choose = (id: string, choiceId: string, brandWords?: string[]) => send("POST", `/api/connections/${id}/choice`, { choiceId, brandWords });
const codeOf = async (answer: ReturnType<typeof send>) => (await answer).body.error?.code;
const only = async () => { const rows = await db.select().from(sources); expect(rows).toHaveLength(1); return { row: rows[0]!, settings: await openSettings(env, rows[0]!) }; };
const actions = async () => (await db.select().from(auditEvents).orderBy(sql`rowid`)).map(({ action, result }) => (result === "ok" ? action : `${action} ${result}`));
const shown = async (kind: string) => output.parse(await job.read({ db, env, now: new Date(), workspace: null as never, role: "owner" })).tools.find((tool) => tool.kind === kind)!.connection;
async function existing(kind: string, route: SourceRow["route"], settings: ConnectionSettings, more: Partial<typeof sources.$inferInsert> = {}) {
  await db.insert(sources).values({ id: "s1", kind, route, label: kind, status: "connected", allowedActions: [], lastOkAt: new Date(), secretEncrypted: await sealSettings(env, "s1", settings), ...more });
}
const addDay = (id: string) => db.insert(dailyMetrics).values({ id, sourceId: "s1", externalId: id, day: "2027-02-01", source: "x", metric: "sessions", dimensionsJson: {}, value: 1, isFinal: true });
const lock = (name: string) => db.insert(jobs).values({ id: name, name, lockToken: "t", lockedUntil: new Date(Date.now() + 60_000) });

beforeEach(async () => {
  outside = { status: { state: "connected" }, signIn: "https://sign-in.example/abc", choices: SITES, keySaved: true, fail: null, endFails: null, noteSent: true };
  calls = [];
  startSync.mockReset().mockResolvedValue(true);
  startDelete.mockReset().mockResolvedValue();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `u-${role}`, name: "Maya", email: `${role}@harborlane.example`, role })));
});

test("only an owner may use any of it", async () => {
  await existing("hubspot", "direct", { key: "k" });
  const mine = ["savePlatformKey", "connect", "finishSignIn", "connectionChoices", "choose", "syncNow", "disconnect", "sendTestNote"] as const;
  expect(buildConnectionRoutes(helpers).map((item) => item.path + item.method).sort()).toEqual(mine.map((key) => API[key].path + API[key].method).sort());
  for (const role of ["editor", "reader"] as const) {
    for (const key of mine) expect((await send(API[key].method, API[key].path.replace(":id", "s1"), API[key].method === "GET" ? undefined : {}, role)).body.error.code).toBe("no_access");
  }
  expect(calls).toEqual([]);
});

test("someone who stopped being an owner a moment ago changes nothing", async () => {
  await db.update(user).set({ role: "reader" }).where(eq(user.id, "u-owner"));
  expect(await codeOf(connect("ad_spend", "csv"))).toBe("no_access");
  expect(await db.select().from(sources)).toEqual([]);
});

test("the platform key is saved with its line in the log, and a wrong one is refused", async () => {
  expect(await codeOf(send("POST", "/api/platform-key", { key: "wrong" }))).toBe("bad_input");
  expect((await send("POST", "/api/platform-key", { key: "right" })).body).toEqual({ ok: true });
  expect(await actions()).toEqual(["platform_key.save failed", "platform_key.save"]);
});

test("a first sign-in: link, waiting, confirmed, loading", async () => {
  outside.keySaved = false;
  expect(await codeOf(connect("hubspot", "platform"))).toBe("platform_key_needed");
  outside.keySaved = true;
  const { body } = await connect("hubspot", "platform");
  expect(nextStep.parse(body)).toEqual({ next: "sign_in", id: body.id, url: "https://sign-in.example/abc" });
  expect(calls[0]!.did).toBe(`connect ${ORIGIN}/m/connections?signed-in=${body.id}`);
  expect((await only()).row).toMatchObject({ kind: "hubspot", status: "disconnected" });
  expect(await shown("hubspot")).toMatchObject({ state: "needs_sign_in" });

  outside.status = { state: "waiting" };
  expect(await codeOf(finish(body.id))).toBe("sign_in_waiting");
  outside.status = { state: "connected" };
  expect((await finish(body.id)).body).toEqual({ next: "syncing", id: body.id });
  const { row, settings } = await only();
  expect(row).toMatchObject({ route: "corsair", status: "connected" });
  expect(settings).toEqual({ tenant: calls[0]!.settings.tenant });
  expect(settings.tenant).toMatch(/^[0-9a-f]{32}$/);
  expect(startSync).toHaveBeenCalledOnce();
  // The other tab asks as well.
  expect((await finish(body.id)).body).toEqual({ next: "syncing", id: body.id });
  expect(startSync).toHaveBeenCalledOnce();
  expect(await actions()).toEqual(["connection.connect", "connection.sign_in"]);
});

test("an old link says that it has expired, and a refused sign-in says why", async () => {
  const { body } = await connect("hubspot", "platform");
  outside.status = { state: "waiting" };
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
  try { expect(await codeOf(finish(body.id))).toBe("sign_in_expired"); } finally { vi.useRealTimers(); }
  outside.status = { state: "broken", code: "decrypt_failed" };
  expect(await codeOf(finish(body.id))).toBe("decrypt_failed");
  expect(await actions()).toContain("connection.sign_in failed");
});

test("a sign-in address that isn't https is never handed out", async () => {
  for (const address of ["http://sign-in.example/abc", "javascript:alert(1)", "nonsense"]) {
    outside.signIn = address;
    const answer = await connect("hubspot", "platform");
    expect(answer.body.error.code).toBe("sign_in_address");
    expect(JSON.stringify(answer.body)).not.toContain(address);
  }
  expect(await db.select().from(sources)).toEqual([]);
});

test("a pasted key is tried first, and only a working one is saved", async () => {
  expect((await connect("hubspot", "direct")).body.error.fields).toEqual({ key: "Paste the key." });
  outside.status = { state: "broken", code: "no_access" };
  expect(await codeOf(connect("hubspot", "direct", "bad-key"))).toBe("no_access");
  expect(await db.select().from(sources)).toEqual([]);
  outside.status = { state: "connected" };
  expect((await connect("hubspot", "direct", "good-key")).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect(row).toMatchObject({ route: "direct", status: "connected" });
  expect(row.secretEncrypted).not.toContain("good-key");
  expect(settings).toEqual({ key: "good-key" });
  expect(await actions()).toEqual(["connection.connect failed", "connection.connect"]);
});

test("a way that a tool doesn't offer is refused", async () => {
  expect(await codeOf(connect("ad_spend", "platform"))).toBe("bad_input");
  expect(await codeOf(connect("slack", "csv"))).toBe("bad_input");
});

test("a new key replaces the old one only once it works", async () => {
  await existing("hubspot", "direct", { key: "old" });
  outside.status = { state: "broken", code: "no_access" };
  await connect("hubspot", "direct", "new");
  expect((await only()).settings.key).toBe("old");
  outside.status = { state: "connected" };
  await connect("hubspot", "direct", "new");
  expect((await only()).settings.key).toBe("new");
});

test("changing route keeps the row, its data and the choices, and an unfinished sign-in disturbs nothing", async () => {
  const matches = { companies: { name: "Company" } };
  await existing("hubspot", "direct", { key: "old", matches });
  await db.insert(companies).values({ id: "c1", sourceId: "s1", externalId: "1", name: "Harbor Lane" });
  await db.insert(syncCursors).values({ id: "p1", sourceId: "s1", object: "companies", position: "page-9" });

  await connect("hubspot", "platform");
  expect((await only()).row).toMatchObject({ route: "direct", status: "connected" });
  expect((await only()).settings).toMatchObject({ key: "old", matches });
  expect(await shown("hubspot")).toMatchObject({ state: "connected", route: "direct" });

  expect((await finish("s1")).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect(row).toMatchObject({ id: "s1", route: "corsair", status: "connected" });
  expect(settings).toEqual({ matches, tenant: expect.any(String) });
  expect(await db.select().from(companies)).toHaveLength(1);
  // A place in the old route's pages means nothing to the new one.
  expect(await db.select().from(syncCursors)).toMatchObject([{ position: null, updatedThrough: null }]);
});

test("from the platform to a key: the old access is ended after the new key works", async () => {
  await existing("hubspot", "corsair", { tenant: "t1" });
  await connect("hubspot", "direct", "good");
  expect(calls.map((call) => call.did)).toEqual(["connect", "status", "disconnect"]);
  expect(calls[2]).toMatchObject({ route: "corsair", settings: { tenant: "t1" } });
  expect((await only()).settings).toEqual({ key: "good" });
});

test("if the old access can't be ended, the switch stands, it is recorded, and disconnecting tries again", async () => {
  await existing("hubspot", "corsair", { tenant: "t1" });
  outside.endFails = new TryAgain("tool_unavailable");
  expect((await connect("hubspot", "direct", "good")).body.next).toBe("syncing");
  expect((await only()).settings).toEqual({ key: "good", tenant: "t1" });
  expect((await db.select().from(appErrors)).map((row) => row.code)).toEqual(["old_access_not_ended"]);
  outside.endFails = null;
  await send("DELETE", "/api/connections/s1?data=keep");
  expect((await only()).settings).toEqual({});
});

test("a file: nothing changes until it is imported", async () => {
  const { body } = await connect("ad_spend", "csv");
  expect(body.next).toBe("upload");
  expect(await shown("ad_spend")).toMatchObject({ state: "needs_file", route: "csv" });
  await existing("hubspot", "direct", { key: "k" });
  expect((await connect("hubspot", "csv")).body).toEqual({ next: "upload", id: "s1" });
  expect(await shown("hubspot")).toMatchObject({ state: "connected", route: "direct" });
});

test("two people connecting the same tool at once make one row", async () => {
  const answers = await Promise.all([connect("ad_spend", "csv"), connect("ad_spend", "csv")]);
  expect(await db.select().from(sources)).toHaveLength(1);
  for (const { body } of answers) expect(body.next ?? body.error.code).toMatch(/^(upload|connection_changed)$/);
});

test("a route can't change while a sync runs, and nothing but disconnecting works during a removal", async () => {
  await existing("hubspot", "direct", { key: "old" });
  await connect("hubspot", "platform");
  await lock("sync:s1");
  expect(await codeOf(finish("s1"))).toBe("connection_busy");
  expect((await only()).row.route).toBe("direct");
  await db.delete(jobs);
  await lock("delete:s1");
  expect(await codeOf(connect("hubspot", "platform"))).toBe("connection_busy");
  expect(await codeOf(connect("hubspot", "direct", "new"))).toBe("connection_busy");
  expect(await shown("hubspot")).toMatchObject({ sync: { status: "running", progress: [] } });
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
});

test("picking a website: only a real one, with search words", async () => {
  const { body: { id } } = await connect("search_console", "platform");
  expect(await codeOf(send("GET", `/api/connections/${id}/choices`))).toBe("not_connected");
  expect((await finish(id)).body).toEqual({ next: "choose", id });
  expect(await shown("search_console")).toMatchObject({ state: "needs_choice" });
  expect(startSync).not.toHaveBeenCalled();
  expect((await send("GET", `/api/connections/${id}/choices`)).body).toEqual({ choices: SITES });
  expect(await codeOf(choose(id, "someone-elses", ["harbor"]))).toBe("choice_gone");
  expect((await choose(id, "site-1")).body.error.fields).toHaveProperty("brandWords");
  expect((await choose(id, "site-1", ["Harbor Lane", "harbor lane", "HLS"])).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect(row).toMatchObject({ route: "corsair", status: "connected" });
  expect(settings).toMatchObject({ choice: SITES[0], brandWords: ["harbor lane", "hls"] });
  expect(settings.pending).toBeUndefined();
  expect(await actions()).toEqual(["connection.connect", "connection.sign_in", "connection.choose"]);
});

test("another website: its numbers replace the old ones, in one step", async () => {
  await existing("search_console", "corsair", { tenant: "t", choice: SITES[0], brandWords: ["harbor"] });
  await addDay("d1");
  await db.insert(syncCursors).values({ id: "p1", sourceId: "s1", object: "days", position: "page-2" });
  // Pressing Save without a change does nothing.
  expect((await choose("s1", "site-1", ["harbor"])).body.next).toBe("done");
  expect(startSync).not.toHaveBeenCalled();

  // Other words: everything is read again, and the sync replaces it day by day.
  expect((await choose("s1", "site-1", ["harbor", "lane"])).body.next).toBe("syncing");
  expect(await db.select().from(dailyMetrics)).toHaveLength(1);
  expect(await db.select().from(syncCursors)).toMatchObject([{ position: null, updatedThrough: null }]);

  // While a sync runs, it could still write the old site's days after they were removed.
  await lock("sync:s1");
  expect(await codeOf(choose("s1", "site-2", ["harbor"]))).toBe("connection_busy");
  expect(await db.select().from(dailyMetrics)).toHaveLength(1);
  await db.delete(jobs);
  expect((await choose("s1", "site-2", ["harbor"])).body.next).toBe("syncing");
  expect(await db.select().from(dailyMetrics)).toEqual([]);
  expect((await only()).settings.choice).toEqual(SITES[1]);
});

test("another website, or other words for your own name, also drops the weeks saved from the old ones", async () => {
  await existing("search_console", "corsair", { tenant: "t", choice: SITES[0], brandWords: ["harbor"] });
  const saveWeek = () => db.insert(metricSnapshots).values({ id: "w1", weekStart: "2027-02-22", metric: "brand_clicks", dimensionsJson: { source: "s1" }, value: 7, definitionVersion: 1, complete: true });
  await saveWeek();
  expect((await choose("s1", "site-1", ["harbor"])).body.next).toBe("done");
  expect(await db.select().from(metricSnapshots)).toHaveLength(1);
  await choose("s1", "site-1", ["harbor", "lane"]);
  expect(await db.select().from(metricSnapshots)).toEqual([]);
  await saveWeek();
  await choose("s1", "site-2", ["harbor", "lane"]);
  expect(await db.select().from(metricSnapshots)).toEqual([]);
});

test("signing in again keeps the choice if the account still has it, and asks if not", async () => {
  await existing("google_analytics", "corsair", { tenant: "t", choice: SITES[0] }, { status: "needs_attention" });
  await connect("google_analytics", "platform");
  expect((await finish("s1")).body.next).toBe("syncing");
  expect((await only()).settings).toEqual({ tenant: "t", choice: SITES[0] });
  outside.choices = [SITES[1]!];
  await connect("google_analytics", "platform");
  expect((await finish("s1")).body.next).toBe("choose");
  // The old one is still in use and still named.
  expect((await only()).row.status).toBe("connected");
  expect(await shown("google_analytics")).toMatchObject({ state: "needs_choice", choice: "harborlane.example" });
});

test("sync now starts one, and says so when there is nothing to sync", async () => {
  await existing("hubspot", "direct", { key: "k" });
  expect((await send("POST", "/api/connections/s1/sync")).body.next).toBe("syncing");
  startSync.mockResolvedValue(false);
  await send("POST", "/api/connections/s1/sync");
  expect(await actions()).toEqual(["connection.sync"]);
  await db.update(sources).set({ status: "disconnected" });
  expect(await codeOf(send("POST", "/api/connections/s1/sync"))).toBe("not_connected");
  await db.update(sources).set({ route: "csv" });
  expect(await codeOf(send("POST", "/api/connections/s1/sync"))).toBe("nothing_to_sync");
  startSync.mockRejectedValue(new Error("no workflow"));
  expect(await codeOf(connect("hubspot", "direct", "k"))).toBe("load_not_started");
});

test("disconnecting keeps the history and erases the key", async () => {
  await existing("search_console", "corsair", { tenant: "t", choice: SITES[0], brandWords: ["harbor"] });
  await addDay("d1");
  expect((await send("DELETE", "/api/connections/s1?data=keep")).body).toEqual({ ok: true });
  const { row, settings } = await only();
  expect(row.status).toBe("disconnected");
  expect(settings).toEqual({ choice: SITES[0], brandWords: ["harbor"] });
  expect(await db.select().from(dailyMetrics)).toHaveLength(1);
  expect(startDelete).not.toHaveBeenCalled();
  expect(await actions()).toEqual(["connection.disconnect"]);
  expect(await shown("search_console")).toMatchObject({ state: "disconnected", problem: null });
  // Doing it twice is fine, and deleting later works too.
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
  expect(startDelete).toHaveBeenCalledOnce();
  expect(await actions()).toContain("connection.delete");
});

test("if the other side can't be reached, reading still stops, and the page says what is left", async () => {
  await existing("hubspot", "corsair", { tenant: "t" });
  outside.endFails = new TryAgain("tool_timeout");
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=keep"))).toBe("access_not_ended");
  expect((await only()).row.status).toBe("disconnected");
  expect((await shown("hubspot"))!.problem!.next).toContain("Press Disconnect again");
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=delete"))).toBe("access_not_ended_deleting");
  expect(startDelete).toHaveBeenCalledOnce();
  outside.endFails = null;
  expect((await send("DELETE", "/api/connections/s1?data=keep")).status).toBe(200);
  expect((await only()).settings).toEqual({});
});

test("a source whose settings can't be opened any more can still be seen and disconnected", async () => {
  await existing("hubspot", "direct", {}, { secretEncrypted: "sealed-with-another-password" });
  expect(await shown("hubspot")).toMatchObject({ state: "needs_attention", problem: { what: expect.stringContaining("can't be opened") } });
  expect((await send("DELETE", "/api/connections/s1?data=keep")).status).toBe(200);
});

test("the sample, the platform's own row and unknown ids can't be reached", async () => {
  await existing("sample", "sample", {});
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=delete"))).toBe("not_found");
  await db.update(sources).set({ kind: "platform", route: "corsair" });
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=delete"))).toBe("not_found");
  expect(await codeOf(finish("nope"))).toBe("not_found");
});

test("a tool that doesn't answer is said in words, and changes nothing", async () => {
  outside.fail = new TryAgain("tool_slow_down", 30);
  expect(await codeOf(connect("hubspot", "direct", "k"))).toBe("tool_no_answer");
  expect(await codeOf(connect("hubspot", "platform"))).toBe("tool_no_answer");
  expect(await db.select().from(sources)).toEqual([]);
});

test("a test note needs a channel", async () => {
  await existing("slack", "corsair", { tenant: "t", choice: { id: "C1", label: "#growth" } });
  expect((await send("POST", "/api/connections/s1/test-note")).body).toEqual({ ok: true });
  outside.noteSent = false;
  expect(await codeOf(send("POST", "/api/connections/s1/test-note"))).toBe("note_no_channel");
});

test("tries with keys are limited", async () => {
  outside.status = { state: "broken", code: "no_access" };
  const codes: string[] = [];
  for (let i = 0; i < 21; i++) codes.push(await codeOf(connect("hubspot", "direct", "guess")));
  expect(codes.at(-1)).toBe("too_many_tries");
});
