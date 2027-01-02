import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { API, nextStep } from "../core/contract.ts";
import { buildApp, type Role } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import { appErrors, auditEvents, changes, companies, dailyMetrics, deals, jobs, metricSnapshots, pipelines, signups, sources, syncCursors, user, workspace } from "../db/schema.ts";
import { job } from "../modules/connections/job.ts";
import { output } from "../modules/connections/output.ts";
import { getToken, tidyGoogleKey } from "./google/key.ts";
import { buildConnectionRoutes, type ConnectionHelpers } from "./routes.ts";
import { openSettings, RETIRED_KEY_KIND, RETIRED_ROUTE, sealSettings } from "./settings.ts";
import { answerWith, GOOGLE_EMAIL, googleFile, json, oldSource, OUTLOOK_LINK, SLACK_ADDRESS, TEAMS_ADDRESS } from "./test-helpers.ts";
import { TryAgain, type Choice, type ConnectionSettings, type SourceRow, type Status } from "./types.ts";

const ORIGIN = "https://hub.example";
const db = openDb(env);
const FILE = await googleFile();
const SITES: Choice[] = [{ id: "site-1", label: "harborlane.example" }, { id: "site-2", label: "docs.harborlane.example" }];

/** The outside world, as the tests set it. */
let outside: { status: Status; choices: Choice[]; fail: Error | null; endFails: Error | null; noteSent: boolean; noteTo: string | null };
let calls: { did: string; route: SourceRow["route"]; settings: ConnectionSettings }[];
const startSync = vi.fn<ConnectionHelpers["startSync"]>();
const startDelete = vi.fn<ConnectionHelpers["startDelete"]>();

const helpers: ConnectionHelpers = {
  openConnector: async (context, source) => {
    const settings = await openSettings(context.env, source);
    const did = (what: string) => { calls.push({ did: what, route: source.route, settings }); if (outside.fail) throw outside.fail; };
    return {
      connect: async () => { did("connect"); },
      status: async () => { did("status"); return outside.status; },
      read: async () => { did("choices"); return outside.choices as never; },
      describeAccess: () => ({ reads: [], wider: null, passesThrough: [] }),
      disconnect: async () => { did("disconnect"); if (outside.endFails) throw outside.endFails; },
    };
  },
  startSync, startDelete,
  postNote: async (_context, _text, options) => { outside.noteTo = options?.only ?? null; return outside.noteSent; },
  postChannelNotice: async (_settings, channel) => { calls.push({ did: `notice ${channel}`, route: "direct", settings: {} }); if (outside.fail) throw outside.fail; },
  openWarehouse: () => ({
    check: async () => {}, rows: async () => { throw new Error("a page never reads rows"); },
    columns: async (table) => { calls.push({ did: `columns ${table}`, route: "direct", settings: {} }); if (outside.fail) throw outside.fail; return ["id", "name", "stage", "created_at", "my_amount"].map((name) => ({ name, type: "STRING" })); },
  }),
  suggestNames: async (_context, choiceId, own) => ({ names: [choiceId, own], note: null }),
};
const app = (role: Role) => buildApp(buildConnectionRoutes(helpers), { getActor: async () => ({ id: `u-${role}`, name: "Maya", email: "maya@harborlane.example", role, sessionId: "s", twoStep: true }) });
async function send(method: string, path: string, body?: object, role: Role = "owner") {
  const ctx = createExecutionContext();
  const response = await app(role).fetch(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}
const connect = (kind: string, route: string, key?: string) => send("POST", "/api/connections", { kind, route, key });
const share = (kind: string) => send("POST", "/api/connections", { kind, route: "direct", sharedKey: true });
const choose = (id: string, choiceId: string, brandWords?: string[]) => send("POST", `/api/connections/${id}/choice`, { choiceId, brandWords });
const codeOf = async (answer: ReturnType<typeof send>) => (await answer).body.error?.code;
const only = async () => { const rows = await db.select().from(sources); expect(rows).toHaveLength(1); return { row: rows[0]!, settings: await openSettings(env, rows[0]!) }; };
const actions = async () => (await db.select().from(auditEvents).orderBy(sql`rowid`)).map(({ action, result }) => (result === "ok" ? action : `${action} ${result}`));
const shown = async (kind: string) => output.parse(await job.read({ db, env, now: new Date(), workspace: { timeZone: "America/New_York" } as never, role: "owner" })).tools.find((tool) => tool.kind === kind)!.connection;
async function existing(kind: string, route: SourceRow["route"], settings: ConnectionSettings, more: Partial<typeof sources.$inferInsert> = {}) {
  await db.insert(sources).values({ id: "s1", kind, route, label: kind, status: "connected", allowedActions: [], lastOkAt: new Date(), secretEncrypted: await sealSettings(env, "s1", settings), ...more });
}
const addDay = (id: string) => db.insert(dailyMetrics).values({ id, sourceId: "s1", externalId: id, day: "2027-02-01", source: "x", metric: "sessions", dimensionsJson: {}, value: 1, isFinal: true });
const lock = (name: string) => db.insert(jobs).values({ id: name, name, lockToken: "t", lockedUntil: new Date(Date.now() + 60_000) });

afterEach(() => void vi.restoreAllMocks());
beforeEach(async () => {
  outside = { status: { state: "connected" }, choices: SITES, fail: null, endFails: null, noteSent: true, noteTo: null };
  calls = [];
  startSync.mockReset().mockResolvedValue(true);
  startDelete.mockReset().mockResolvedValue();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `u-${role}`, name: "Maya", email: `${role}@harborlane.example`, role })));
});

test("only an owner may use any of it", async () => {
  await existing("hubspot", "direct", { key: "k" });
  const mine = ["connect", "connectionChoices", "suggestNames", "choose", "calendars", "saveCalendars", "channels", "saveChannels", "postNotice", "signupRules", "saveSignupRules", "tables", "tableColumns", "saveTables", "sheet", "sheetTabs", "sheetColumns", "saveSheet", "saveActivityKinds", "crmFields", "saveCrmFields", "syncNow", "reloadDays", "disconnect", "sendTestNote", "syncSettings", "previewCounting", "saveSyncSettings"] as const;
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
  expect(await codeOf(connect("google_ads", "csv"))).toBe("bad_input");
  expect(await codeOf(connect("hubspot", RETIRED_ROUTE, "k"))).toBe("bad_input");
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

test("changing route keeps the row, its data and the choices", async () => {
  const matches = { companies: { name: "Company" } };
  await existing("hubspot", "csv", { matches });
  await db.insert(companies).values({ id: "c1", sourceId: "s1", externalId: "1", name: "Harbor Lane" });
  await db.insert(syncCursors).values({ id: "p1", sourceId: "s1", object: "companies", position: "page-9" });
  expect((await connect("hubspot", "direct", "good")).body.next).toBe("syncing");
  // The file is let go of only once the key works.
  expect(calls.map((call) => `${call.route} ${call.did}`)).toEqual(["direct connect", "direct status", "csv disconnect"]);
  const { row, settings } = await only();
  expect(row).toMatchObject({ id: "s1", route: "direct", status: "connected" });
  expect(settings).toEqual({ key: "good", matches });
  expect(await db.select().from(companies)).toHaveLength(1);
  // A place in the old route's pages means nothing to the new one.
  expect(await db.select().from(syncCursors)).toMatchObject([{ position: null, updatedThrough: null }]);
});

test("if the old file can't be deleted, the switch stands and it is recorded", async () => {
  await existing("hubspot", "csv", {});
  outside.endFails = new TryAgain("tool_unavailable");
  expect((await connect("hubspot", "direct", "good")).body.next).toBe("syncing");
  expect((await only()).row).toMatchObject({ route: "direct", status: "connected" });
  expect((await db.select().from(appErrors)).map((row) => row.code)).toEqual(["old_file_not_deleted"]);
});

test("a tool from an early version is connected again with a key, and keeps its data and choices", async () => {
  await db.insert(sources).values({ ...(await oldSource("search_console", { tenant: "t", choice: SITES[0], brandWords: ["harbor"] }, "s1")), lastOkAt: new Date() });
  await addDay("d1");
  for (const answer of [send("POST", "/api/connections/s1/sync"), send("GET", "/api/connections/s1/choices")]) expect((await answer).status).toBe(409);
  expect(await codeOf(send("POST", "/api/connections/s1/sync"))).toBe("connection_retired");
  // The new key sees the same website, so nothing has to be picked.
  expect((await connect("search_console", "direct", FILE)).body).toEqual({ next: "syncing", id: "s1" });
  const { row, settings } = await only();
  expect(row).toMatchObject({ id: "s1", route: "direct", status: "connected" });
  expect(settings).toEqual({ key: expect.any(String), choice: SITES[0], brandWords: ["harbor"] });
  expect(await db.select().from(dailyMetrics)).toHaveLength(1);
});

test("a tool from an early version can be disconnected, with or without its data", async () => {
  await db.insert(sources).values({ ...(await oldSource("hubspot", { tenant: "t" }, "s1")), lastOkAt: new Date() });
  expect((await send("DELETE", "/api/connections/s1?data=keep")).status).toBe(200);
  expect(await shown("hubspot")).toMatchObject({ state: "disconnected", problem: null });
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
  expect(startDelete).toHaveBeenCalledOnce();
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
  await existing("hubspot", "csv", {});
  await lock("sync:s1");
  expect(await codeOf(connect("hubspot", "direct", "new"))).toBe("connection_busy");
  expect((await only()).row.route).toBe("csv");
  await db.delete(jobs);
  await lock("delete:s1");
  expect(await codeOf(connect("hubspot", "csv"))).toBe("connection_busy");
  expect(await codeOf(connect("hubspot", "direct", "new"))).toBe("connection_busy");
  expect(await shown("hubspot")).toMatchObject({ sync: { status: "running", progress: [] } });
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
});

test("a Google key: it is checked, then waits for a website, and the page names its account", async () => {
  const { body } = await connect("search_console", "direct", FILE);
  const { id } = body;
  expect(nextStep.parse(body)).toEqual({ next: "choose", id });
  // Only what is needed of the file was kept, and nothing loads yet.
  expect(Object.keys(JSON.parse((await only()).settings.waiting!.key)).sort()).toEqual(["client_email", "private_key", "private_key_id"]);
  expect((await only()).row).toMatchObject({ status: "disconnected" });
  expect(await shown("search_console")).toMatchObject({ state: "needs_choice", email: GOOGLE_EMAIL });
  expect(startSync).not.toHaveBeenCalled();
  expect((await send("GET", `/api/connections/${id}/choices`)).body).toEqual({ choices: SITES, email: GOOGLE_EMAIL });
  expect(await codeOf(choose(id, "someone-elses", ["harbor"]))).toBe("choice_gone");
  expect((await choose(id, "site-1")).body.error.fields).toHaveProperty("brandWords");
  // Names are only looked up for a website from that list, and nothing is saved.
  const names = (choiceId: string) => send("POST", `/api/connections/${id}/names`, { choiceId });
  expect((await names("site-1")).body).toEqual({ names: ["site-1", "hub.example"], note: null });
  expect(await codeOf(names("https://elsewhere.example/"))).toBe("choice_gone");
  expect((await only()).settings.brandWords).toBeUndefined();
  // The website is really read once before it is saved.
  outside.status = { state: "broken", code: "google_no_access_search" };
  expect(await codeOf(choose(id, "site-1", ["harbor"]))).toBe("google_no_access_search");
  expect((await only()).row.status).toBe("disconnected");
  outside.status = { state: "connected" };
  expect((await choose(id, "site-1", ["Harbor Lane", "harbor lane", "HLS"])).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect(row).toMatchObject({ route: "direct", status: "connected" });
  expect(settings).toEqual({ key: expect.any(String), choice: SITES[0], brandWords: ["harbor lane", "hls"] });
  expect(await actions()).toEqual(["connection.connect", "connection.choose failed", "connection.choose"]);
});

test("a key that sees nothing yet is kept, so that the owner can let it in and look again", async () => {
  outside.choices = [];
  const { body } = await connect("google_analytics", "direct", FILE);
  expect(body.next).toBe("choose");
  expect((await send("GET", `/api/connections/${body.id}/choices`)).body).toEqual({ choices: [], email: GOOGLE_EMAIL });
  outside.choices = SITES;
  expect((await send("GET", `/api/connections/${body.id}/choices`)).body.choices).toEqual(SITES);
});

test("a wrong file or address is refused before anything is sent, and the answer never repeats it", async () => {
  for (const [kind, text, code] of [["google_analytics", '{"type":"authorized_user","note":"planted"}', "google_key_form"], ["search_console", "planted", "google_key_form"], ["slack", "https://hooks.slack.com.planted.example/services/T0/B0/x", "slack_address_form"], ["teams", "https://x.environment.api.powerplatform.com.planted.example/workflows/1", "teams_address_form"], ["outlook_calendar", "https://outlook.office365.com.planted.example/owa/calendar/x/y/calendar.ics", "outlook_link_form"]] as const) {
    const { body } = await connect(kind, "direct", text);
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain("planted");
  }
  expect(calls).toEqual([]);
  expect(await db.select().from(sources)).toEqual([]);
});

test("only an owner sees the account's address, and nobody ever gets the key", async () => {
  await connect("google_analytics", "direct", FILE);
  const asRole = async (role: Role) => JSON.stringify(await job.read({ db, env, now: new Date(), workspace: { timeZone: "America/New_York" } as never, role }));
  expect(await asRole("owner")).toContain(GOOGLE_EMAIL);
  for (const role of ["editor", "reader"] as const) expect(await asRole(role)).not.toContain(GOOGLE_EMAIL);
  expect(await asRole("owner")).not.toContain("PRIVATE");
});

test("the other Google tool can use the same key without pasting it again", async () => {
  expect(await codeOf(share("search_console"))).toBe("key_not_shared");
  expect(await codeOf(share("hubspot"))).toBe("key_not_shared");
  const { id } = (await connect("google_analytics", "direct", FILE)).body;
  await choose(id, "site-1");
  const { body } = await share("search_console");
  expect(body.next).toBe("choose");
  const [one, two] = await Promise.all(["google_analytics", "search_console"].map(async (kind) => openSettings(env, (await db.select().from(sources).where(eq(sources.kind, kind)))[0]!)));
  expect(two!.waiting!.key).toBe(one!.key);
});

test("a new key that can't see the old website changes nothing until another one is picked", async () => {
  await existing("google_analytics", "direct", { key: "old", choice: SITES[0] });
  outside.choices = [SITES[1]!];
  expect((await connect("google_analytics", "direct", FILE)).body.next).toBe("choose");
  // The old one is still in use and still named.
  expect((await only()).row.status).toBe("connected");
  expect((await only()).settings).toMatchObject({ key: "old", choice: SITES[0] });
  expect(await shown("google_analytics")).toMatchObject({ state: "needs_choice", choice: "harborlane.example" });
  expect((await choose("s1", "site-2")).body.next).toBe("syncing");
  const { settings } = await only();
  expect(settings).toEqual({ key: expect.stringContaining(GOOGLE_EMAIL), choice: SITES[1] });
});

test("Slack: the address is checked with one first note and then it is done", async () => {
  expect((await connect("slack", "direct", SLACK_ADDRESS)).body.next).toBe("done");
  expect(calls.map((call) => call.did)).toEqual(["connect", "status"]);
  expect((await only()).settings).toEqual({ key: SLACK_ADDRESS });
  expect(await shown("slack")).toMatchObject({ state: "connected", choice: null, email: null });
  expect(JSON.stringify(await shown("slack"))).not.toContain("hooks");
});

test("Teams: the same, and its address never comes back", async () => {
  expect((await connect("teams", "direct", TEAMS_ADDRESS)).body.next).toBe("done");
  expect((await only()).settings).toEqual({ key: TEAMS_ADDRESS });
  expect(await shown("teams")).toMatchObject({ state: "connected", choice: null, email: null });
  expect(JSON.stringify(await shown("teams"))).not.toMatch(/powerplatform|sig=/);
});

test("Outlook: starts loading once its links work, and they never come back", async () => {
  const second = OUTLOOK_LINK.replaceAll("2c", "4d");
  expect((await connect("outlook_calendar", "direct", `${OUTLOOK_LINK}\n${second}`)).body.next).toBe("syncing");
  expect((await only()).settings).toEqual({ key: `${OUTLOOK_LINK} ${second}` });
  const seen = await shown("outlook_calendar");
  expect(seen).toMatchObject({ choice: null, email: null });
  expect(JSON.stringify(seen)).not.toMatch(/owa|calendar\.ics/);
});

test("Google's own reasons reach the page in words", async () => {
  answerWith(() => json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, 400));
  const key = tidyGoogleKey(FILE);
  outside.fail = await getToken(key, "scope").then(() => null, (error: Error) => error);
  const { body } = await connect("google_analytics", "direct", FILE);
  expect(body.error).toMatchObject({ code: "google_key_revoked", what: expect.any(String), next: expect.any(String) });
});

test("another website: its numbers replace the old ones, in one step", async () => {
  await existing("search_console", "direct", { key: "k", choice: SITES[0], brandWords: ["harbor"] });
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
  await existing("search_console", "direct", { key: "k", choice: SITES[0], brandWords: ["harbor"] });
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

test("an owner can have more days read again, and only where a tool adds to days that are over", async () => {
  const set = (days: unknown) => send("PATCH", "/api/connections/s1/reload-days", { days });
  await existing("google_analytics", "direct", { key: "k" });
  expect(await shown("google_analytics")).toMatchObject({ reloadDays: 5, newestDay: null });
  for (const days of [4, 91, 7.5, "30", null]) expect(await codeOf(set(days))).toBe("bad_input");
  expect((await set(30)).body).toEqual({ ok: true });
  await set(30);
  expect((await only()).row.reloadDays).toBe(30);
  expect((await shown("google_analytics"))!.reloadDays).toBe(30);
  await set(5);
  expect((await only()).row.reloadDays).toBeNull();
  expect(await actions()).toEqual(["connection.reload_days", "connection.reload_days"]);

  await db.update(sources).set({ status: "disconnected" });
  expect(await codeOf(set(30))).toBe("not_connected");
  expect((await shown("google_analytics"))!.reloadDays).toBeNull();
  await db.update(sources).set({ status: "connected", route: "csv" });
  expect(await codeOf(set(30))).toBe("reload_not_here");
  await db.update(sources).set({ kind: "hubspot", route: "direct" });
  expect(await codeOf(set(30))).toBe("reload_not_here");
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
  await existing("search_console", "direct", { key: "k", choice: SITES[0], brandWords: ["harbor"] });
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

test.each(["fireflies", "fathom", "granola"] as const)("%s connects only after an owner confirmed consent for calls", async (kind) => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  expect(await codeOf(connect(kind, "direct", "k"))).toBe("calls_no_consent");
  expect(calls).toEqual([]);
  expect(await db.select().from(sources)).toHaveLength(0);
  await db.update(workspace).set({ callsConsentAt: new Date(), callsConsentBy: "u-owner" });
  expect((await connect(kind, "direct", "k")).status).toBe(200);
  expect(await shown(kind)).toMatchObject({ state: "connected" });
});

test("uploaded calls are deleted as a whole, and no single file is touched before that", async () => {
  await existing("call_files", "csv", {});
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
  expect(calls).toEqual([]);
  expect(startDelete).toHaveBeenCalledOnce();
});

test("if the stored file can't be deleted, reading still stops, and the answer says so", async () => {
  await existing("hubspot", "csv", {});
  outside.endFails = new TryAgain("tool_timeout");
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=keep"))).toBe("file_not_deleted");
  expect((await only()).row.status).toBe("disconnected");
  outside.endFails = null;
  expect((await send("DELETE", "/api/connections/s1?data=delete")).status).toBe(200);
  expect(startDelete).toHaveBeenCalledOnce();
});

test("a source whose settings can't be opened any more can still be seen and disconnected", async () => {
  await existing("hubspot", "direct", {}, { secretEncrypted: "sealed-with-another-password" });
  expect(await shown("hubspot")).toMatchObject({ state: "needs_attention", problem: { what: expect.stringContaining("can't be opened") } });
  expect((await send("DELETE", "/api/connections/s1?data=keep")).status).toBe(200);
});

test("the sample, the old key's own row and unknown ids can't be reached", async () => {
  await existing("sample", "sample", {});
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=delete"))).toBe("not_found");
  await db.update(sources).set({ kind: RETIRED_KEY_KIND, route: RETIRED_ROUTE });
  expect(await codeOf(send("DELETE", "/api/connections/s1?data=delete"))).toBe("not_found");
  expect(await codeOf(send("GET", "/api/connections/nope/choices"))).toBe("not_found");
});

test("a tool that doesn't answer is said in words, and changes nothing", async () => {
  outside.fail = new TryAgain("tool_slow_down", 30);
  expect(await codeOf(connect("hubspot", "direct", "k"))).toBe("tool_no_answer");
  expect(await codeOf(connect("google_analytics", "direct", FILE))).toBe("tool_no_answer");
  expect(await db.select().from(sources)).toEqual([]);
});

test("a test note needs a working address", async () => {
  await existing("slack", "direct", { key: SLACK_ADDRESS });
  expect((await send("POST", "/api/connections/s1/test-note")).body).toEqual({ ok: true });
  // With two chats connected, only the one whose button was pressed.
  expect(outside.noteTo).toBe("s1");
  outside.noteSent = false;
  expect(await codeOf(send("POST", "/api/connections/s1/test-note"))).toBe("not_connected");
  expect(await actions()).toEqual(["connection.test_note"]);
});

test("tries with keys are limited", async () => {
  outside.status = { state: "broken", code: "no_access" };
  const codes: string[] = [];
  for (let i = 0; i < 21; i++) codes.push(await codeOf(connect("hubspot", "direct", "guess")));
  expect(codes.at(-1)).toBe("too_many_tries");
});

const MAYA = "maya@harborlane.example", DEV = "dev@harborlane.example";
const saveCalendars = (...calendars: string[]) => send("POST", "/api/connections/s1/calendars", { calendars });
const shared = (...addresses: string[]) => { outside.choices = addresses.map((id) => ({ id, label: id })); };

test("calendars are added by address, and only once each one is shared", async () => {
  const file = tidyGoogleKey(FILE);
  await existing("google_calendar", "direct", { waiting: { key: file, startedAt: new Date().toISOString() } }, { status: "disconnected" });
  expect((await send("GET", "/api/connections/s1/calendars")).body).toEqual({ email: GOOGLE_EMAIL, calendars: [] });
  shared(MAYA);
  const refused = await saveCalendars(MAYA, DEV);
  expect(refused.body.error).toMatchObject({ code: "calendar_not_shared", fields: { calendars: "Not shared yet: number 2 in your list." } });
  expect(JSON.stringify(refused.body)).not.toContain(DEV);
  expect((await only()).row.status).toBe("disconnected");
  shared(MAYA, DEV);
  expect((await saveCalendars("Maya@Harborlane.example", DEV, MAYA)).body).toEqual({ next: "syncing", id: "s1" });
  const { row, settings } = await only();
  expect([row.status, row.route, settings.choice, settings.key]).toEqual(["connected", "direct", { id: `${MAYA} ${DEV}`, label: "2 calendars" }, file]);
  expect(startSync).toHaveBeenCalledOnce();
  expect(await actions()).toEqual(["connection.choose failed", "connection.choose"]);
  // Someone who stops sharing shows as such, and the page never shows the addresses.
  shared(MAYA);
  expect((await send("GET", "/api/connections/s1/calendars")).body.calendars).toEqual([{ address: MAYA, shared: true }, { address: DEV, shared: false }]);
  expect(JSON.stringify(await shown("google_calendar"))).not.toContain("harborlane");
});

test("a new key for the same calendars keeps the list, and no other tool can use this way in", async () => {
  await existing("google_calendar", "direct", { key: "old", choice: { id: `${MAYA} ${DEV}`, label: "2 calendars" } });
  shared(MAYA);
  expect((await connect("google_calendar", "direct", FILE)).body.next).toBe("syncing");
  expect((await only()).settings.choice?.label).toBe("2 calendars");
  expect(await codeOf(choose("s1", MAYA))).toBe("not_found");
  await db.update(sources).set({ kind: "search_console" });
  expect(await codeOf(saveCalendars(MAYA))).toBe("not_found");
});

test("an owner picks the kinds of activity: saved, noted in the log, and copying starts at once", async () => {
  await existing("hubspot", "direct", { key: "k" });
  const pick = (kinds: string[]) => send("POST", "/api/connections/s1/activity", { kinds });
  expect((await pick(["note", "email", "email"])).status).toBe(200);
  expect((await only()).row).toMatchObject({ activityKinds: ["email", "note"], status: "connected" });
  expect((await only()).settings).toEqual({ key: "k" });
  expect(startSync).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "s1", expect.any(Date), "activity");
  expect((await pick([])).status).toBe(200);
  expect((await only()).row.activityKinds).toBeNull();
  // What was copied has to go, so this starts one too.
  expect(startSync).toHaveBeenCalledTimes(2);
  expect(await actions()).toEqual(["connection.activity", "connection.activity"]);
  expect((await pick(["secrets"])).status).toBe(400);
  startSync.mockRejectedValue(new Error("down"));
  expect(await codeOf(pick(["call"]))).toBe("activity_not_started");
  expect((await only()).row.activityKinds).toEqual(["call"]);
});

test("an owner turns on what was written for one kind at a time, and it is noted in the log by itself", async () => {
  await existing("hubspot", "direct", { key: "k" });
  const pick = (body: object) => send("POST", "/api/connections/s1/activity", body);
  const saved = async () => (await only()).row.activityKinds;
  // Off until someone says so.
  await pick({ kinds: ["note", "email"] });
  expect(await saved()).toEqual(["email", "note"]);
  await pick({ kinds: ["note", "email"], texts: ["note"] });
  expect(await saved()).toEqual(["email", "note", "note_text"]);
  // A page from before an update doesn't know about texts, so they stay as they are.
  await pick({ kinds: ["note", "call"] });
  expect(await saved()).toEqual(["call", "note", "note_text"]);
  await pick({ kinds: ["call"] });
  expect(await saved()).toEqual(["call"]);
  expect(await actions()).toEqual(["connection.activity", "connection.activity", "connection.activity_text", "connection.activity", "connection.activity", "connection.activity_text"]);
  // Turned on again, all of it is read again.
  await db.insert(syncCursors).values(["note", "call"].map((kind) => ({ id: kind, sourceId: "s1", object: `activity_${kind}:text`, position: "all" })));
  await pick({ kinds: ["call"], texts: [] });
  expect(await db.select().from(syncCursors)).toHaveLength(2);
  await pick({ kinds: ["call"], texts: ["call"] });
  expect((await db.select().from(syncCursors)).map(({ id }) => id)).toEqual(["note"]);
  await pick({ kinds: ["call"], texts: [] });
  // Never the text of a kind that isn't copied, and never of a task.
  for (const wrong of [{ kinds: ["call"], texts: ["email"] }, { kinds: ["task"], texts: ["task"] }, { kinds: ["note"], texts: "note" }]) expect((await pick(wrong)).status).toBe(400);
  expect(await saved()).toEqual(["call"]);
});

test("Salesforce has no notes to pick, and nothing that was written", async () => {
  await existing("salesforce", "direct", { key: "k" });
  const pick = (body: object) => send("POST", "/api/connections/s1/activity", body);
  for (const wrong of [{ kinds: ["note"] }, { kinds: ["email", "note"] }, { kinds: ["email"], texts: ["email"] }]) expect((await pick(wrong)).status, JSON.stringify(wrong)).toBe(400);
  expect((await only()).row.activityKinds).toBeNull();
  expect((await pick({ kinds: ["task", "email", "call", "meeting"], texts: [] })).status).toBe(200);
  expect((await only()).row.activityKinds).toEqual(["email", "call", "meeting", "task"]);
});

test("Salesforce's three parts are saved as one key, and only by an owner", async () => {
  const parts = { kind: "salesforce", route: "direct", key: "A1".repeat(32), clientId: `3MVG${"9a".repeat(40)}`, address: "https://Harborlane.lightning.force.com/lightning/page/home" };
  for (const role of ["editor", "reader"] as const) expect((await send("POST", "/api/connections", parts, role)).status).toBe(403);
  for (const wrong of [{ ...parts, clientId: undefined }, { ...parts, address: undefined }, { ...parts, address: "https://harborlane.my.salesforce.com.other.example" }, { ...parts, clientId: "two words" }, { ...parts, clientId: "a".repeat(501) }]) expect((await send("POST", "/api/connections", wrong)).status, JSON.stringify(wrong)).toBe(400);
  expect([await db.select().from(sources), calls]).toEqual([[], []]);
  expect((await send("POST", "/api/connections", parts)).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect([row.kind, row.status, JSON.parse(settings.key!)]).toEqual(["salesforce", "connected", { host: "harborlane.my.salesforce.com", id: parts.clientId, secret: parts.key }]);
  expect(JSON.stringify(await shown("salesforce"))).not.toContain(parts.key);
});

test("Zoom takes the three parts of an app, and keeps none of them in sight", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  const parts = { kind: "zoom", route: "direct", key: "made-up-secret", clientId: "made-up-client", address: "made-up-account" };
  expect(await codeOf(send("POST", "/api/connections", parts))).toBe("calls_no_consent");
  await db.update(workspace).set({ callsConsentAt: new Date(), callsConsentBy: "u-owner" });
  for (const role of ["editor", "reader"] as const) expect((await send("POST", "/api/connections", parts, role)).status).toBe(403);
  for (const wrong of [{ ...parts, clientId: undefined }, { ...parts, address: undefined }, { ...parts, address: "https://zoom.us/account" }, { ...parts, clientId: parts.key }]) expect(await codeOf(send("POST", "/api/connections", wrong)), JSON.stringify(wrong)).toBe("zoom_key_form");
  expect([await db.select().from(sources), calls]).toEqual([[], []]);
  expect((await send("POST", "/api/connections", parts)).body.next).toBe("syncing");
  const { row, settings } = await only();
  expect([row.kind, row.status, JSON.parse(settings.key!)]).toEqual(["zoom", "connected", { account: "made-up-account", id: "made-up-client", secret: "made-up-secret" }]);
  expect(JSON.stringify(await shown("zoom"))).not.toMatch(/made-up-(secret|client|account)/);
});

test("only a CRM with a key has activity to pick", async () => {
  await existing("hubspot", "csv", {});
  const pick = () => codeOf(send("POST", "/api/connections/s1/activity", { kinds: ["email"] }));
  expect(await pick()).toBe("not_connected");
  await db.update(sources).set({ route: "direct", status: "disconnected" });
  expect(await pick()).toBe("not_connected");
  await db.update(sources).set({ kind: "fathom", status: "connected" });
  expect(await pick()).toBe("not_found");
  expect(startSync).not.toHaveBeenCalled();
});

describe("Slack channels", () => {
  const LIST: Choice[] = [{ id: "C0PRODUCT1", label: "#product" }, { id: "G0SALES001", label: "#sales (private)" }];
  const begin = async () => { outside.choices = LIST; await existing("slack_channels", "direct", { key: "k" }); };
  const pick = (...channels: string[]) => send("POST", "/api/connections/s1/channels", { channels });
  const notice = (channel: string, more: object = {}) => send("POST", "/api/connections/s1/notice", { channel, ...more });
  const states = async () => Object.fromEntries(Object.entries((await only()).settings.channels ?? {}).map(([id, one]) => [id, one.notice]));

  test("nothing is read until the notice is posted, and it is posted once", async () => {
    await begin();
    expect((await send("GET", "/api/connections/s1/channels")).body.channels).toEqual(LIST.map((one) => ({ ...one, picked: false })));
    expect((await pick("C0PRODUCT1", "G0SALES001")).body.next).toBe("done");
    expect(startSync).not.toHaveBeenCalled();
    expect(await notice("C0PRODUCT1")).toMatchObject({ status: 200 });
    expect(await notice("C0PRODUCT1")).toMatchObject({ status: 200 });
    expect(calls.filter(({ did }) => did.startsWith("notice"))).toHaveLength(1);
    expect(await states()).toEqual({ C0PRODUCT1: "posted", G0SALES001: "none" });
    expect((await shown("slack_channels"))!.channels).toEqual([{ id: "C0PRODUCT1", label: "#product", notice: "posted" }, { id: "G0SALES001", label: "#sales (private)", notice: "none" }]);
    expect(await actions()).toEqual(["connection.choose", "connection.notice"]);
  });

  test("a channel that isn't in the list, or a direct message, can't be picked or posted to", async () => {
    await begin();
    expect(await codeOf(pick("C0SOMEWHERE"))).toBe("channel_gone");
    expect(await codeOf(pick("D0PRIVATE1"))).toBe("bad_input");
    expect(await codeOf(pick())).toBe("bad_input");
    await pick("C0PRODUCT1");
    expect(await codeOf(notice("G0SALES001"))).toBe("channel_gone");
    expect(await codeOf(notice("C0PRODUCT1", { there: true }))).toBe("connection_changed");
    expect(calls.some(({ did }) => did.startsWith("notice"))).toBe(false);
  });

  test("no answer means that a person looks: it is never posted again by itself", async () => {
    await begin();
    await pick("C0PRODUCT1");
    outside.fail = new TryAgain("tool_timeout");
    expect(await codeOf(notice("C0PRODUCT1"))).toBe("slack_notice_unsure");
    expect(await states()).toEqual({ C0PRODUCT1: "unsure" });
    outside.fail = null;
    expect(await notice("C0PRODUCT1", { there: true })).toMatchObject({ status: 200 });
    expect(await states()).toEqual({ C0PRODUCT1: "posted" });
    expect(calls.filter(({ did }) => did.startsWith("notice"))).toHaveLength(1);
    expect(await actions()).toEqual(["connection.choose", "connection.notice failed", "connection.notice"]);
  });

  test("a clear no leaves it as not posted", async () => {
    await begin();
    await pick("C0PRODUCT1");
    outside.fail = new TryAgain("tool_slow_down");
    expect(await codeOf(notice("C0PRODUCT1"))).toBe("tool_no_answer");
    expect(await states()).toEqual({ C0PRODUCT1: "none" });
  });

  test("picking again, or connecting again after disconnecting, needs a new notice", async () => {
    await begin();
    await pick("C0PRODUCT1");
    await notice("C0PRODUCT1");
    await pick("G0SALES001");
    await pick("C0PRODUCT1", "G0SALES001");
    expect(await states()).toEqual({ C0PRODUCT1: "none", G0SALES001: "none" });
    await notice("C0PRODUCT1");
    expect((await send("DELETE", "/api/connections/s1?data=keep")).status).toBe(200);
    expect(await states()).toEqual({ C0PRODUCT1: "none", G0SALES001: "none" });
    expect(await codeOf(notice("C0PRODUCT1"))).toBe("not_connected");
  });

  test("the other tools have no channels, and a channel isn't picked like a website", async () => {
    await begin();
    expect(await codeOf(choose("s1", "C0PRODUCT1"))).toBe("not_found");
    await db.update(sources).set({ kind: "slack" });
    expect(await codeOf(pick("C0PRODUCT1"))).toBe("not_found");
    expect(await codeOf(notice("C0PRODUCT1"))).toBe("not_found");
  });
});

describe("what counts as a signup", () => {
  const PH = JSON.stringify({ key: `phx_${"made".repeat(8)}`, region: "eu", project: "12" });
  const EVENTS: Choice[] = ["signed_up", "staff_added", "rota_shared"].map((id) => ({ id, label: id }));
  const RULES = { signup: "signed_up", steps: [{ name: "Added staff", event: "staff_added" }], use: "rota_shared", domains: ["Agency.example"], testers: ["Tess@quillmere.example"] };
  const FILE_RULES = { ...RULES, signup: null, use: null, steps: [{ name: "Added staff", event: null }] };
  const save = (body: object, role: Role = "owner", id = "s1") => send("POST", `/api/connections/${id}/signup-rules`, body, role);
  const read = (role: Role = "owner", id = "s1") => send("GET", `/api/connections/${id}/signup-rules`, undefined, role);
  const kept = async () => (await db.select().from(workspace))[0]!.signupRulesJson as Record<string, unknown>;
  const addSignup = () => db.insert(signups).values({ id: "g1", sourceId: "s1", externalId: "x|", signedUpAt: new Date(), stepsJson: {} });
  const begin = async (status: SourceRow["status"] = "disconnected") => {
    outside.choices = EVENTS;
    await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane" }).onConflictDoNothing();
    await existing("posthog", "direct", status === "connected" ? { key: PH, choice: { id: "eu:12", label: "1 setup step" } } : { waiting: { key: PH, startedAt: new Date().toISOString() } }, { status });
  };

  test("only an owner reads or changes them, and testers are never shown", async () => {
    await begin();
    for (const role of ["editor", "reader"] as const) expect([(await read(role)).status, (await save(RULES, role)).status]).toEqual([403, 403]);
    expect(await save(RULES)).toMatchObject({ status: 200, body: { next: "syncing" } });
    const { body } = await read();
    expect(body).toEqual({ rules: { signup: "signed_up", steps: RULES.steps, use: "rota_shared", domains: ["agency.example"], dailyTotals: false }, testers: 1, ownDomains: ["harborlane.example"], events: EVENTS.map(({ id }) => id) });
    expect(JSON.stringify(await kept())).not.toMatch(/tess/i);
    expect(await actions()).toEqual(["connection.choose"]);
  });

  test("a change starts over, the same again doesn't, and an empty list of testers is a choice", async () => {
    await begin("connected");
    await save(RULES);
    await addSignup();
    startSync.mockClear();
    expect((await save({ ...RULES, testers: null })).body).toEqual({ next: "done", id: "s1" });
    expect(await db.select().from(signups)).toHaveLength(1);
    expect(startSync).not.toHaveBeenCalled();
    expect((await save({ ...RULES, testers: [] })).status).toBe(200);
    expect(await db.select().from(signups)).toEqual([]);
    expect(await kept()).toMatchObject({ testers: [] });
    expect(startSync).toHaveBeenCalled();
  });

  test("daily totals are off until an owner turns them on, stay as they are if nobody says, and leave the signups alone", async () => {
    await begin("connected");
    await save(RULES);
    expect(await kept()).toMatchObject({ dailyTotals: false });
    await addSignup();
    startSync.mockClear();
    expect((await save({ ...RULES, testers: null, dailyTotals: true })).body.next).toBe("syncing");
    expect(startSync).toHaveBeenCalledOnce();
    expect([(await db.select().from(signups)).length, await kept(), (await only()).settings.choice!.label]).toMatchObject([1, { dailyTotals: true }, "1 setup step, daily totals of all events"]);
    // A page that was open since before this version doesn't send it.
    expect((await save({ ...RULES, testers: null })).body.next).toBe("done");
    expect(await kept()).toMatchObject({ dailyTotals: true });
    expect((await save({ ...RULES, testers: null, dailyTotals: false })).body.next).toBe("syncing");
    expect([(await db.select().from(signups)).length, await kept()]).toMatchObject([1, { dailyTotals: false }]);
  });

  test("what can't be right is refused, and nothing changes", async () => {
    await begin();
    for (const wrong of [{ steps: [{ name: "Added staff", event: null }] }, { steps: [{ name: "", event: "staff_added" }] }, { steps: Array(7).fill(RULES.steps[0]) }, { signup: "it's odd" }, { signup: "a; DROP" }, { domains: ["not a domain"] }, { testers: ["tess"] }]) expect(await codeOf(save({ ...RULES, ...wrong })), JSON.stringify(wrong)).toBe("bad_input");
    expect(await kept()).toBeNull();
    await db.update(sources).set({ kind: "hubspot" });
    expect([await codeOf(save(RULES)), await codeOf(read()), await codeOf(save(RULES, "owner", "nothing"))]).toEqual(["not_found", "not_found", "not_found"]);
  });

  test("a product without these events yet can go on, and gets a start of its own once it has them", async () => {
    await begin();
    const none = { ...RULES, signup: null, use: null, steps: [], testers: null };
    expect(await save(none)).toMatchObject({ status: 200, body: { next: "syncing" } });
    const { row, settings } = await only();
    expect([row.status, settings.choice]).toEqual(["connected", { id: "eu:12", label: "No signup event yet" }]);
    expect((await save(none)).body.next).toBe("done");
    expect((await save({ ...none, signup: "signed_up" })).body.next).toBe("syncing");
    expect((await only()).settings.choice).toMatchObject({ label: "No setup steps" });
    // Taking the event away again takes along whom it counted.
    await addSignup();
    expect((await save(none)).status).toBe(200);
    expect(await db.select().from(signups)).toEqual([]);
  });

  test("a file has names for its steps and no events, and waits its turn behind PostHog", async () => {
    await begin("connected");
    await db.insert(sources).values({ id: "s2", kind: "other_product", route: "csv", label: "File", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "s2", {}) });
    expect((await read("owner", "s2")).body.events).toBeNull();
    expect(await codeOf(save(FILE_RULES, "owner", "s2"))).toBe("signups_at_posthog");
    // Also while its key needs attention: the file's rules have no events, and would empty it.
    await db.update(sources).set({ status: "needs_attention" }).where(sql`id = 's1'`);
    expect(await codeOf(save(FILE_RULES, "owner", "s2"))).toBe("signups_at_posthog");
    await db.update(sources).set({ status: "disconnected" }).where(sql`id = 's1'`);
    expect((await save(FILE_RULES, "owner", "s2")).status).toBe(200);
    expect(await kept()).toMatchObject({ signup: null, use: null, steps: FILE_RULES.steps });
  });

  test("the project belongs to the connection: another one is refused, and its address is needed", async () => {
    await begin("connected");
    await save(RULES);
    const again = (address?: string) => send("POST", "/api/connections", { kind: "posthog", route: "direct", key: JSON.parse(PH).key, ...(address && { address }) });
    expect((await again()).body.error?.code).toBe("posthog_address");
    expect((await again("https://eu.posthog.com/project/99")).status).toBe(409);
    expect((await again("https://eu.posthog.com/project/12")).body).toMatchObject({ next: "syncing" });
  });
});

describe("the tables of a warehouse", () => {
  const [DEALS, OTHER] = ["harborlane-data.sales.deals", "harborlane-data.sales.old_deals"];
  const MATCH = { externalId: "id", name: "name", stage: "stage", createdAt: "created_at" };
  const save = (tables: object[], role: Role = "owner") => send("POST", "/api/connections/s1/tables", { tables }, role);
  const look = (table: string, role: Role = "owner", object = "deals") => send("GET", `/api/connections/s1/table-columns?object=${object}&table=${encodeURIComponent(table)}`, undefined, role);
  const begin = () => existing("bigquery", "direct", { waiting: { key: FILE, startedAt: new Date().toISOString() } }, { status: "disconnected" });

  test("only an owner sees, looks up or allows a table", async () => {
    await begin();
    for (const role of ["editor", "reader"] as const) expect([(await send("GET", "/api/connections/s1/tables", undefined, role)).status, (await look(DEALS, role)).status, (await save([{ object: "deals", table: DEALS, match: MATCH }], role)).status]).toEqual([403, 403, 403]);
    expect(calls).toEqual([]);
    expect((await look(` \`${DEALS}\``)).body).toEqual({ table: DEALS, columns: ["id", "name", "stage", "created_at", "my_amount"], match: MATCH });
    expect((await save([{ object: "deals", table: DEALS, match: { ...MATCH, amount: "my_amount" } }])).body).toMatchObject({ next: "syncing" });
    expect((await send("GET", "/api/connections/s1/tables")).body).toMatchObject({ email: GOOGLE_EMAIL, tables: [{ object: "deals", table: DEALS, match: { amount: "my_amount" } }] });
    expect((await shown("bigquery"))!.choice).toBe("1 table");
    expect(await actions()).toEqual(["connection.choose"]);
  });

  test("what isn't one table, or a column that isn't there, is refused by name", async () => {
    await begin();
    for (const wrong of ["deals", "harborlane-data.sales.*", "harborlane-data.sales.INFORMATION_SCHEMA", "harborlane-data.sales.a` JOIN `x"]) expect(await codeOf(look(wrong)), wrong).toBe("bad_input");
    for (const tables of [[], [{ object: "days", table: DEALS, match: MATCH }], [{ object: "deals", table: DEALS, match: { ...MATCH, name: "a` FROM `b" } }], [1, 2].map(() => ({ object: "deals", table: DEALS, match: MATCH }))]) expect(await codeOf(save(tables))).toBe("bad_input");
    const { body } = await save([{ object: "deals", table: DEALS, match: { externalId: "id", name: "gone", createdAt: "created_at" } }]);
    expect(Object.keys(body.error.fields).sort()).toEqual(["deals-name", "deals-stage"]);
    expect((await only()).settings.tables).toBeUndefined();
    await db.update(sources).set({ kind: "hubspot" });
    expect([await codeOf(look(DEALS)), await codeOf(save([{ object: "deals", table: DEALS, match: MATCH }]))]).toEqual(["not_found", "not_found"]);
  });

  test("a table that was read can't be swapped, and other columns or one more table can be added", async () => {
    await begin();
    await save([{ object: "deals", table: OTHER, match: MATCH }]);
    expect((await save([{ object: "deals", table: DEALS, match: MATCH }])).status).toBe(200); // nothing was read yet
    await db.insert(syncCursors).values({ id: "c", sourceId: "s1", object: "deals" });
    expect(await codeOf(save([{ object: "deals", table: OTHER, match: MATCH }]))).toBe("warehouse_other_table");
    expect(await codeOf(save([{ object: "companies", table: OTHER, match: { externalId: "id", name: "name" } }]))).toBe("warehouse_other_table");
    expect((await save([{ object: "deals", table: DEALS, match: { ...MATCH, amount: "my_amount" } }, { object: "companies", table: OTHER, match: { externalId: "id", name: "name" } }])).body).toMatchObject({ next: "syncing" });
  });

  test("a warehouse takes no file", async () => {
    await begin();
    expect(await codeOf(connect("bigquery", "csv"))).toBe("bad_input");
  });
});

test("the ad account of Google Ads is picked like a website, and a new key that can't see it asks again", async () => {
  await existing("google_ads", "direct", { key: "k" });
  outside.choices = [SITES[0]!];
  expect((await choose("s1", SITES[0]!.id)).status).toBe(200);
  expect((await only()).settings.choice).toMatchObject({ id: SITES[0]!.id });
  outside.choices = [SITES[1]!];
  expect(await connect("google_ads", "direct", FILE)).toMatchObject({ status: 200, body: { next: "choose" } });
});

test("an AI company: the key, then the model, and nothing is loaded or asked. Disconnecting switches the questions off", async () => {
  outside.choices = [{ id: "model-a", label: "Model A" }, { id: "model-b", label: "Model B" }];
  outside.status = { state: "connected" };
  const { status, body } = await connect("openai", "direct", ["made", "up", "key", "1234567890"].join("-"));
  expect([status, body.next]).toEqual([200, "choose"]);
  const { row } = await only();
  expect((await choose(row.id, "model-c")).body.error.code).toBe("choice_gone");
  expect((await choose(row.id, "model-a")).status).toBe(200);
  expect(startSync).not.toHaveBeenCalled();
  expect(await only()).toMatchObject({ row: { status: "connected", allowedActions: ["choices"] }, settings: { choice: { id: "model-a" } } });
  await db.update(sources).set({ allowedActions: ["choices", "ask"] });
  expect((await choose(row.id, "model-b")).status).toBe(200);
  expect((await only()).row.allowedActions).toEqual(["choices", "ask"]);
  expect(await codeOf(send("POST", `/api/connections/${row.id}/sync`))).toBe("nothing_to_sync");
  expect((await send("DELETE", `/api/connections/${row.id}?data=keep`)).status).toBe(200);
  expect((await db.select().from(sources))[0]).toMatchObject({ status: "disconnected", allowedActions: ["choices"] });
});

describe("fields of the company's own", () => {
  const one = (name: string, type: string, warning: string | null = null) => ({ name, label: name.toUpperCase(), type, warning });
  const LIST = { companies: [one("area", "choice"), one("ends", "date"), one("boss_email", "text", "personal"), ...Array.from({ length: 21 }, (_, i) => one(`c${i}`, "number"))], deals: [one("why", "text"), one("seats", "number")] };
  const save = (body: object) => send("POST", "/api/connections/s1/fields", { uses: {}, companies: [], deals: [], sure: false, ...body });
  const rules = async () => { const { rev, ...rest } = (await only()).row.syncRulesJson as Record<string, unknown>; return { rev: typeof rev, rest }; };
  beforeEach(() => { outside.choices = LIST as never; });

  test("an owner sees what the CRM has and where each value comes from now", async () => {
    await existing("hubspot", "direct", { key: "k" });
    const { body } = await send("GET", "/api/connections/s1/fields");
    expect(body.uses).toMatchObject([{ use: "region", picked: "", auto: "The country of the company" }, { use: "contractStart", picked: "-", auto: null, fitsTypes: ["date"] }, { use: "renewal", picked: "-" }, { use: "lostReason", of: "deals", picked: "" }, { use: "wonReason", picked: "" }]);
    expect(body.companies).toHaveLength(LIST.companies.length);
  });

  test("a choice is checked against the CRM's own list, saved with a new version, noted in the log, and a sync starts", async () => {
    await existing("hubspot", "direct", { key: "k" });
    expect((await save({ uses: { region: "area", renewal: "ends", contractStart: "-", wonReason: "-" }, companies: ["c1"], deals: ["seats", "seats"] })).status).toBe(200);
    const picked = (name: string, type: string) => ({ name, label: name.toUpperCase(), type });
    expect(await rules()).toEqual({ rev: "string", rest: { companies: { region: picked("area", "choice"), renewal: picked("ends", "date") }, deals: { wonReason: null }, extra: { companies: [picked("c1", "number")], deals: [picked("seats", "number")] } } });
    expect(startSync).toHaveBeenCalledTimes(1);
    expect(await actions()).toEqual(["connection.fields"]);
    expect((await shown("hubspot"))!.fields).toEqual({ names: ["AREA", "ENDS", "C1", "SEATS"], gone: false });
    const before = (await only()).row.syncRulesJson as { rev: string };
    // No field for the renewal any more: what it brought has to go, so that is saved as "none".
    expect((await save({ uses: { renewal: "-" } })).body).toEqual({ ok: true });
    expect((await rules()).rest).toEqual({ companies: { renewal: null }, deals: {}, extra: { companies: [], deals: [] } });
    expect(((await only()).row.syncRulesJson as { rev: string }).rev).not.toBe(before.rev);
  });

  test("what doesn't fit is refused and nothing is saved", async () => {
    await existing("hubspot", "direct", { key: "k" });
    expect(await codeOf(save({ companies: ["made_up"] }))).toBe("field_gone");
    expect(await codeOf(save({ companies: ["why"] }))).toBe("field_gone");
    expect((await save({ uses: { renewal: "area" } })).body.error.fields).toEqual({ renewal: "Pick a field that holds a date." });
    expect((await save({ uses: { lostReason: "seats" } })).body.error.fields).toEqual({ lostReason: "Pick a field that holds text or a list." });
    expect((await save({ companies: ["area; DROP"] })).status).toBe(400);
    expect((await save({ companies: LIST.companies.slice(3).map(({ name }) => name) })).status).toBe(400);
    expect((await save({ companies: ["boss_email"] })).body.error).toMatchObject({ code: "field_is_private", fields: { sure: expect.any(String) } });
    expect([(await only()).row.syncRulesJson, startSync.mock.calls.length]).toEqual([null, 0]);
    expect((await save({ companies: ["boss_email"], sure: true })).status).toBe(200);
  });

  test("a field that is taken away goes from every record at once, and the others stay", async () => {
    await existing("hubspot", "direct", { key: "k" });
    await save({ companies: ["c1", "c2"] });
    await db.insert(companies).values([{ id: "a", sourceId: "s1", externalId: "1", name: "Alder", extraJson: { c1: 1, c2: 2 }, updatedAt: new Date() }, { id: "b", sourceId: "s1", externalId: "2", name: "Birch", extraJson: { c1: 1 }, updatedAt: new Date() }]);
    await save({ companies: ["c2"] });
    expect((await db.select({ extra: companies.extraJson }).from(companies).orderBy(companies.id)).map(({ extra }) => extra)).toEqual([{ c2: 2 }, null]);
  });

  test("only for a CRM that is connected with a key, and a sync that can't start is said", async () => {
    await existing("ad_spend", "csv", {});
    expect([await codeOf(send("GET", "/api/connections/s1/fields")), await codeOf(save({}))]).toEqual(["not_found", "not_found"]);
    await db.update(sources).set({ kind: "attio" });
    expect(await codeOf(save({}))).toBe("not_connected");
    await db.update(sources).set({ route: "direct" });
    startSync.mockRejectedValue(new Error("down"));
    expect(await codeOf(save({ deals: ["seats"] }))).toBe("sync_choice_not_started");
    expect((await rules()).rest).toMatchObject({ extra: { deals: [{ name: "seats" }] } });
  });
});

describe("how a tool syncs", () => {
  const PATH = "/api/connections/s1/syncing";
  const EVERYTHING = { leads: true, deals: true, leaveOut: [] as string[], from: null as string | null };
  const save = (hours: number | null, counting: typeof EVERYTHING | null = null, role: Role = "owner") => send("POST", PATH, { hours, counting }, role);
  const look = async () => (await send("GET", PATH)).body;
  beforeEach(async () => {
    await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
    await existing("hubspot", "direct", { key: "k" }, { label: "HubSpot" });
    await db.insert(pipelines).values([{ id: "pl1", sourceId: "s1", externalId: "direct", name: "Direct", position: 0 }, { id: "pl2", sourceId: "s1", externalId: "partners", name: "Partners", position: 1 }] as never);
    await db.insert(deals).values([1, 2, 3].map((n) => ({ id: `d${n}`, sourceId: "s1", externalId: `d${n}`, name: `Deal ${n}`, stage: "Demo", currency: "USD", amount: 100, createdOn: new Date("2026-12-01T12:00:00Z"), isOpen: true, isWon: false, pipelineId: n === 1 ? "pl1" : "pl2" })) as never);
  });

  test("it shows what is set, what can be picked, and the pipelines with their deals", async () => {
    expect(await look()).toMatchObject({ hours: null, last: null, next: expect.any(String), counting: EVERYTHING, pipelines: [{ id: "direct", name: "Direct", deals: 1 }, { id: "partners", name: "Partners", deals: 2 }], options: [{ hours: null, reason: null }, { hours: 4, reason: null }, { hours: 1, reason: null }, { hours: 0, reason: null }] });
  });

  test("leaving a pipeline out is counted first, saved with one line in the list of changes, and can be taken back", async () => {
    const counting = { ...EVERYTHING, leaveOut: ["partners"] };
    expect((await send("POST", `${PATH}/preview`, counting)).body.changes).toEqual(["2 deals from the pipeline Partners will no longer count."]);
    expect([await db.select().from(changes), (await only()).row.syncRulesJson]).toEqual([[], null]);
    expect((await save(null, counting)).status).toBe(200);
    // A second press changes nothing, and writes nothing.
    await save(null, counting);
    expect((await db.select().from(changes)).map(({ title, kind, origin }) => ({ title, kind, origin }))).toEqual([{ title: "What counts of HubSpot was changed. 2 deals from the pipeline Partners no longer count.", kind: "other", origin: "connections" }]);
    expect((await look()).counting).toEqual(counting);
    expect((await shown("hubspot"))!.leftOut[0]).toContain("the pipeline Partners");
    await save(null, EVERYTHING);
    expect([(await only()).row.syncRulesJson, (await db.select().from(deals)).every((row) => row.deletedAt === null), (await db.select().from(changes)).length]).toEqual([null, true, 2]);
    expect(await actions()).toEqual(["connection.counting", "connection.counting"]);
    // Nothing has to be read again for it.
    expect(startSync).not.toHaveBeenCalled();
  });

  test("the day keeps its first moment when someone saves again, and a pipeline that isn't there is refused", async () => {
    await save(null, { ...EVERYTHING, from: "2027-01-01" });
    const rules = (await only()).row.syncRulesJson;
    expect(rules).toEqual({ counts: { from: { day: "2027-01-01", at: Date.parse("2027-01-01T05:00:00Z") } } });
    await db.update(workspace).set({ timeZone: "America/Los_Angeles" });
    await save(4, { ...EVERYTHING, from: "2027-01-01" });
    expect((await only()).row).toMatchObject({ syncRulesJson: rules, syncHours: 4 });
    expect((await send("POST", `${PATH}/preview`, { ...EVERYTHING, leaveOut: ["elsewhere"] })).body.error.code).toBe("sync_pipeline_gone");
    expect((await send("POST", `${PATH}/preview`, { ...EVERYTHING, from: "1999-01-01" })).body.error.fields.from).toBe("Enter a day after 1999.");
  });

  test("hours that the tool doesn't allow are refused, also without the page", async () => {
    expect((await save(1)).status).toBe(200);
    expect([(await only()).row.syncHours, await actions()]).toEqual([1, ["connection.sync_hours"]]);
    await db.update(sources).set({ kind: "google_analytics" });
    expect(await codeOf(save(4))).toBe("sync_too_often");
    expect((await look()).options[1].reason).toContain("one total for each day");
    expect((await look()).counting).toBeNull();
    expect(await codeOf(save(0, EVERYTHING))).toBe("bad_input");
    expect((await save(0)).status).toBe(200);
    expect(await look()).toMatchObject({ hours: 0, next: null });
  });

  test("an owner who lost that role a moment ago changes nothing", async () => {
    await db.update(user).set({ role: "editor" }).where(eq(user.id, "u-owner"));
    expect(await codeOf(save(1, { ...EVERYTHING, deals: false }))).toBe("no_access");
    expect([(await only()).row.syncHours, await db.select().from(changes), (await db.select().from(deals)).some((row) => row.deletedAt !== null)]).toEqual([null, [], false]);
  });
});
