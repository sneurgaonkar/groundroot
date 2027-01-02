// A made-up spreadsheet at a stand-in for Google, from connecting it to what is
// in the database. Nothing here has met the real Google Sheets.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Role } from "../../core/http.ts";
import { auditEvents, dailyMetrics, leads, signups, sources, user, workspace } from "../../db/schema.ts";
import { job } from "../../modules/connections/job.ts";
import { output } from "../../modules/connections/output.ts";
import { syncAll } from "../../sync/index.ts";
import { runOf, sourceOf, sync as runIt, syncUntil } from "../../sync/test-kit.ts";
import { addPrints, emailPrint } from "../../your-data/forgotten.ts";
import { importRoute, uploadRoutes } from "../csv/routes.ts";
import { listStored, SHEET_COPY } from "../csv/store.ts";
import { openConnector, openSettings } from "../index.ts";
import { buildConnectionRoutes, type ConnectionHelpers } from "../routes.ts";
import { addWorkspace, db, GOOGLE_EMAIL, googleFile, json, onGoogle, type Sent } from "../test-helpers.ts";
import { readAddress } from "./api.ts";

const ORIGIN = "https://hub.example";
const ID = "1MadeUpSheetForTests0001";
const ADDRESS = `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=7#gid=7`;
const NOW = new Date("2027-01-12T08:00:00Z");
const DAYS = [
  ["Day", "Platform", "Campaign", "Spend", "Notes"],
  ["2027-01-04", "LinkedIn Ads", "Clinics", "$1,200.50", "only for us"],
  ["2027-01-05", "LinkedIn Ads", "Clinics", "$80"],
];
type Book = { title: string; tabs: Record<string, { id: number; cells: string[][] }> };
let book: Book;
let refusal: { status: number; message: string } | null;
let sent: Sent[];

/** Google as its guide describes it: empty cells at the end are left out, and a tab that isn't there is a wrong range. */
function google({ url, path }: Sent): Response {
  if (refusal) return json({ error: { code: refusal.status, message: refusal.message } }, refusal.status);
  const [, , , id, , range] = path.split("/");
  if (id !== ID) return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
  if (range === undefined) {
    expect(url.searchParams.get("fields")).toContain("properties.title");
    return json({ properties: { title: book.title }, sheets: [...Object.entries(book.tabs).map(([title, { id: sheetId, cells }]) => ({ properties: { ...(sheetId && { sheetId }), title, sheetType: "GRID", gridProperties: { rowCount: Math.max(cells.length, 1) } } })), { properties: { sheetId: 99, title: "A chart", sheetType: "OBJECT" } }] });
  }
  const [, name, last] = /^'(.+)'(?:!1:(\d+))?$/.exec(decodeURIComponent(range))!;
  const tab = book.tabs[name!.replaceAll("''", "'")];
  if (!tab || (last && Number(last) > Math.max(tab.cells.length, 1))) return json({ error: { code: 400, message: `Unable to parse range: ${name}` } }, 400);
  const cells = last ? tab.cells.slice(0, Number(last)) : tab.cells;
  return json({ range: `${name}!A1:Z1000`, majorDimension: "ROWS", ...(cells.length > 0 && { values: cells }) });
}

const startSync = vi.fn<ConnectionHelpers["startSync"]>();
const never = async (): Promise<never> => { throw new Error("not in these tests"); };
const routes = [
  ...buildConnectionRoutes({ openConnector, startSync, startDelete: async () => {}, postNote: never, postChannelNotice: never, suggestNames: never, openWarehouse: () => { throw new Error("not in these tests"); } }),
  ...uploadRoutes.filter(({ path }) => !path.endsWith("/imports")), importRoute(startSync),
];
async function send(method: string, path: string, body?: object | string, role: Role = "owner") {
  const ctx = createExecutionContext();
  const text = typeof body === "string";
  const response = await buildApp(routes, { getActor: async () => ({ id: `u-${role}`, name: "Maya", email: "maya@harborlane.example", role, sessionId: "s", twoStep: true }) })
    .fetch(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, "content-type": text ? "text/csv" : "application/json" }, ...(body && { body: text ? body : JSON.stringify(body) }) }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}
const connect = async (kind: string) => (await send("POST", "/api/connections", { kind, route: "direct", key: await googleFile() })).body;
const columns = (id: string, tab: string, object: string) => send("POST", `/api/connections/${id}/sheet/columns`, { address: ADDRESS, tab, object });
/** Connects a tool with the match that Groundroot suggests. */
async function use(kind: string, tab: string, object: string, more: object = {}): Promise<{ id: string; saved: any }> {
  const { id } = await connect(kind);
  const { match, fixed } = (await columns(id, tab, object)).body;
  return { id, saved: (await send("POST", `/api/connections/${id}/sheet`, { address: ADDRESS, tab, object, match, fixed, ...more })).body };
}
const sync = (id: string, minutes = 0) => runIt({ open: openConnector, reads: [] }, { id, now: new Date(NOW.getTime() + minutes * 60_000) });
/** In cents, as it is stored. */
const spend = async () => (await db.select().from(dailyMetrics).where(eq(dailyMetrics.metric, "ad_spend")).orderBy(dailyMetrics.day)).map(({ day, value }) => [day, value]);
const shown = async (kind: string, role: "owner" | "editor" = "owner") => output.parse(await job.read({ db, env, now: NOW, workspace: { timeZone: "America/New_York" } as never, role })).tools.find((tool) => tool.kind === kind)!.connection;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  book = { title: "Ad costs", tabs: { Spend: { id: 7, cells: DAYS.map((row) => [...row]) }, "Maya's notes": { id: 0, cells: [["private"]] } } };
  refusal = null;
  startSync.mockReset().mockResolvedValue(true);
  sent = onGoogle(google);
  await addWorkspace();
  await db.insert(user).values((["owner", "editor"] as const).map((role) => ({ id: `u-${role}`, name: "Maya", email: `${role}@harborlane.example`, role })));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("the address", () => {
  test.each([
    [ADDRESS, 7], [`https://docs.google.com/spreadsheets/d/${ID}/edit`, null], [`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit#gid=0`, 0], [`https://docs.google.com/a/harborlane.example/spreadsheets/d/${ID}`, null], [` ${ID} `, null],
  ])("%s leads to the sheet and the tab", (address, tab) => expect(readAddress(address)).toEqual({ id: ID, tab }));
  test.each(["", "Ad costs", `https://docs.google.com/document/d/${ID}/edit`, `https://evil.example/spreadsheets/d/${ID}/edit`, `https://docs.google.com.evil.example/spreadsheets/d/${ID}`, "https://docs.google.com/spreadsheets/d/e/2PACX-1vMadeUpPublishedToTheWeb/pubhtml", `https://docs.google.com/spreadsheets/d/${ID}%2F..%2Fx/edit`])("%j is no sheet", (address) => {
    expect(() => readAddress(address)).toThrow(expect.objectContaining({ code: "sheet_address" }));
  });
});

describe("connecting", () => {
  test("a key, an address, a tab and the columns, and then it loads", async () => {
    const { next, id } = await connect("ad_spend");
    expect(next).toBe("choose");
    expect(await shown("ad_spend")).toMatchObject({ state: "needs_choice", email: GOOGLE_EMAIL, sheet: null });
    expect((await send("GET", `/api/connections/${id}/sheet`)).body).toEqual({ email: GOOGLE_EMAIL, sheet: null });
    expect((await send("POST", `/api/connections/${id}/sheet/tabs`, { address: ADDRESS })).body).toEqual({ name: "Ad costs", tabs: ["Spend", "Maya's notes"], picked: "Spend" });
    const read = (await columns(id, "Spend", "days")).body;
    expect(read).toMatchObject({ columns: DAYS[0], match: { day: "Day", platform: "Platform", campaign: "Campaign", spend: "Spend" } });
    expect(read.examples[0]).toEqual(DAYS[1]);
    // Looking leaves nothing behind.
    expect(await listStored(env, id)).toEqual([]);
    expect((await send("POST", `/api/connections/${id}/sheet`, { address: ADDRESS, tab: "Spend", object: "days", match: read.match })).body).toEqual({ next: "syncing", id });
    expect(await listStored(env, id)).toEqual([]);
    expect(await sourceOf(id)).toMatchObject({ route: "direct", status: "connected" });
    expect(await shown("ad_spend")).toMatchObject({ state: "connected", sheet: { name: "Ad costs", tab: "Spend" } });
    expect((await shown("ad_spend", "editor"))!).toMatchObject({ sheet: null, email: null });
    expect((await db.select().from(auditEvents).orderBy(sql`rowid`)).map((one) => one.action)).toEqual(["connection.connect", "connection.choose"]);
  });

  test("it asks Google for the right to read sheets, and for nothing else", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    await sync(id);
    const tokens = sent.filter(({ url }) => url.host === "oauth2.googleapis.com");
    expect(tokens.length).toBeGreaterThan(0);
    for (const { body } of tokens) expect(JSON.parse(atob(body.assertion.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"))).scope).toBe("https://www.googleapis.com/auth/spreadsheets.readonly");
    const asked = sent.filter(({ url }) => url.host !== "oauth2.googleapis.com");
    for (const { method, url } of asked) expect([method, url.host]).toEqual(["GET", "sheets.googleapis.com"]);
    // Of the other tab, never a cell.
    expect(asked.filter(({ path }) => decodeURIComponent(path).includes("notes"))).toEqual([]);
  });

  test.each([
    [{ status: 403, message: "The caller does not have permission" }, "sheet_not_shared"],
    [{ status: 403, message: "Google Sheets API has not been used in project 1 before or it is disabled." }, "google_api_off_sheets"],
    [{ status: 404, message: "Requested entity was not found." }, "sheet_not_found"],
    [{ status: 400, message: "This operation is not supported for this document" }, "sheet_is_excel"],
    [{ status: 429, message: "Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute'" }, "tool_no_answer"],
  ])("what Google refuses is said in plain words: %j", async (said, code) => {
    const { id } = await connect("ad_spend");
    refusal = said;
    expect((await send("POST", `/api/connections/${id}/sheet/tabs`, { address: ADDRESS })).body.error.code).toBe(code);
  });

  test("a date or a number that can be read in two ways stops it at its column, in words for a sheet", async () => {
    book.tabs.Spend!.cells[1]![0] = "25/12/2026";
    book.tabs.Spend!.cells[1]![3] = "1.200,50";
    const { id, saved } = await use("ad_spend", "Spend", "days");
    expect(saved.error).toMatchObject({ code: "sheet_unclear", fields: { day: expect.stringContaining("In the sheet, select the column"), spend: expect.stringContaining("Row 2 uses a comma") } });
    expect(JSON.stringify(saved)).not.toContain("file");
    expect(await listStored(env, id)).toEqual([]);
    expect((await sourceOf(id)).status).toBe("disconnected");
  });

  test("a match without a needed column is refused, and so is a kind of record the tool doesn't have", async () => {
    const { id, saved } = await use("ad_spend", "Spend", "days", { match: { day: "Day", spend: "Cost" } });
    expect(saved.error).toMatchObject({ code: "sheet_column_gone" });
    expect((await send("POST", `/api/connections/${id}/sheet`, { address: ADDRESS, tab: "Spend", object: "days", match: { day: "Day" } })).body.error).toMatchObject({ code: "sheet_match", fields: { platform: expect.any(String), spend: expect.any(String) } });
    expect((await columns(id, "Spend", "contacts")).body.error.code).toBe("upload_wrong_kind");
    expect((await columns(id, "Spending", "days")).body.error.code).toBe("sheet_tab_gone");
    expect((await columns("nope", "Spend", "days")).status).toBe(404);
  });

  test("a new key keeps the sheet if that one opens with it, and asks for a sheet if not", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    expect(await connect("ad_spend")).toEqual({ next: "syncing", id });
    refusal = { status: 403, message: "The caller does not have permission" };
    expect(await connect("ad_spend")).toEqual({ next: "choose", id });
    // What works now keeps working until then.
    expect(await sourceOf(id)).toMatchObject({ status: "connected" });
    expect((await openSettings(env, await sourceOf(id))).sheet?.tab).toBe("Spend");
  });
});

describe("each night", () => {
  test("rows go through the checks of a file, and the same row counts once however often it is read", async () => {
    book.tabs.Spend!.cells.push([], ["yesterday-ish", "LinkedIn Ads", "Clinics", "5"]);
    const { id } = await use("ad_spend", "Spend", "days");
    const ran = await sync(id);
    expect(ran.status).toBe("partial");
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 8000]]);
    // The numbers of the rows are those of the sheet, also below an empty one.
    expect((await send("GET", `/api/connections/${id}/rejected`)).body.rows).toEqual([{ ref: "Row 5", why: expect.stringMatching(/^Day: /) }]);
    await sync(id, 60);
    await sync(id, 120);
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 8000]]);
    // A column that nobody matched isn't kept.
    expect((await listStored(env, id)).map(({ fileId, name }) => `${fileId}/${name}`).sort()).toEqual(["page-0", "ready", "rejected"].map((name) => `${SHEET_COPY}/${name}`));
  });

  test("a changed row is updated, and one that is gone from the sheet stays, as with a newer file", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    await sync(id);
    book.tabs.Spend!.cells = [DAYS[0]!, ["2027-01-05", "LinkedIn Ads", "Clinics", "$95"]];
    expect((await sync(id, 60)).status).toBe("ok");
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 9500]]);
  });

  test("a sheet and a file with the same row count it once, whichever came first", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    await sync(id);
    await send("POST", "/api/connections", { kind: "ad_spend", route: "csv" });
    const { fileId, match } = (await send("POST", `/api/connections/${id}/files?object=days`, "Day,Platform,Campaign,Spend\n2027-01-05,LinkedIn Ads,Clinics,81\n")).body;
    // Until the import, the sheet stays in use, with its rows.
    expect((await listStored(env, id)).some((one) => one.fileId === SHEET_COPY)).toBe(true);
    expect((await send("POST", `/api/connections/${id}/imports`, { fileId, object: "days", match })).body.next).toBe("syncing");
    await sync(id, 60);
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 8100]]);
    // The key is forgotten, and the copy of the sheet is gone.
    expect((await openSettings(env, await sourceOf(id))).key).toBeUndefined();
    expect((await listStored(env, id)).filter((one) => one.fileId === SHEET_COPY)).toEqual([]);
    expect((await use("ad_spend", "Spend", "days")).saved.next).toBe("syncing");
    expect(await listStored(env, id)).toEqual([]);
    await sync(id, 120);
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 8000]]);
  });

  test("more than one page comes from one reading, also after a stop halfway", async () => {
    book.tabs.People = { id: 8, cells: [["Record ID", "Email", "Created"], ...Array.from({ length: 1201 }, (_, i) => [`c${i}`, `p${i}@brightdesk.example`, "2027-01-04"])] };
    const { id, saved } = await use("other_crm", "People", "contacts");
    expect(saved.next).toBe("syncing");
    const before = sent.length;
    await syncUntil(3, { open: openConnector, reads: [] }, { id, now: NOW });
    await sync(id, 120);
    expect(await db.$count(leads)).toBe(1201);
    expect(sent.slice(before).filter(({ path }) => path.includes("/values/"))).toHaveLength(1);
    await sync(id, 180);
    expect(await db.$count(leads)).toBe(1201);
  });

  test.each<[string, () => void, string, string]>([
    ["isn't shared any more", () => { refusal = { status: 403, message: "The caller does not have permission" }; }, "needs_attention", "isn't shared with the service account"],
    ["was deleted", () => { refusal = { status: 404, message: "Requested entity was not found." }; }, "needs_attention", "no Google Sheet at this address"],
    ["has its tab renamed", () => { book.tabs = { Costs: book.tabs.Spend! }; }, "needs_attention", "The tab we read"],
    ["lost a column", () => { for (const row of book.tabs.Spend!.cells) row.splice(3, 1); }, "needs_attention", "A column we read"],
    ["was emptied", () => { book.tabs.Spend!.cells = [DAYS[0]!]; }, "connected", "has no rows"],
    ["has dates in another style", () => { book.tabs.Spend!.cells[1]![0] = "25/12/2026"; }, "connected", "read in two ways"],
    ["holds too many rows", () => { book.tabs.Spend!.cells = [DAYS[0]!, ...Array.from({ length: 100_001 }, () => ["2027-01-04", "x", "y", "1"])]; }, "connected", "more than we can read at once"],
  ])("when the sheet %s, it says so, and nothing that came in is lost", async (_what, change, state, words) => {
    const { id } = await use("ad_spend", "Spend", "days");
    await sync(id);
    change();
    const failed = await sync(id, 60);
    expect(failed.status).toBe("failed");
    expect((await runOf(failed.runId)).errorPlain).toContain(words);
    const connection = (await shown("ad_spend"))!;
    expect(connection.state).toBe(state);
    if (state === "needs_attention") expect(connection.problem!.what).toContain(words);
    expect(await spend()).toEqual([["2027-01-04", 120_050], ["2027-01-05", 8000]]);
    // Put right in the sheet, Sync now is all it takes.
    book.tabs = { Spend: { id: 7, cells: DAYS.map((row) => [...row]) } };
    refusal = null;
    expect((await sync(id, 120)).status).toBe("ok");
    expect((await shown("ad_spend"))!.state).toBe("connected");
  }, 30_000);

  test("an answer of more than 12 MB is refused with a way out", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    book.tabs.Spend!.cells.push(["2027-01-06", "x", "y", "1", "x".repeat(12_100_000)]);
    const failed = await sync(id);
    expect((await runOf(failed.runId)).errorPlain).toContain("more than we can read at once");
  });

  test("the night starts it, as it does for a tool with a key", async () => {
    const { id } = await use("ad_spend", "Spend", "days");
    const started: string[] = [];
    await syncAll({ ...env, SYNC: { create: async ({ params }: any) => { started.push(params.sourceId); return {}; } } } as unknown as Env, db, NOW);
    expect(started).toEqual([id]);
  });
});

describe("people", () => {
  const PEOPLE = [["Record ID", "Email", "Created"], ["c1", "ava@brightdesk.example", "2027-01-04"], ["c2", "ben@brightdesk.example", "2027-01-05"], ["c2", "ben@brightdesk.example", "2027-01-06"]];
  test("someone who asked to be forgotten doesn't come back with the sheet", async () => {
    await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "ava@brightdesk.example")]));
    book.tabs.People = { id: 8, cells: PEOPLE };
    const { id } = await use("other_crm", "People", "contacts");
    expect(JSON.stringify((await columns(id, "People", "contacts")).body)).not.toContain("ava@");
    await sync(id);
    expect((await db.select().from(leads)).map((one) => one.externalId)).toEqual(["c2"]);
    // The same record twice: the last row counts.
    expect((await send("GET", `/api/connections/${id}/rejected`)).body.rows).toContainEqual({ ref: "Row 3", why: expect.stringContaining("comes again in row 4") });
  });

  test("disconnecting ends the reading and deletes the copy, and keeps what came in", async () => {
    book.tabs.People = { id: 8, cells: PEOPLE };
    const { id } = await use("other_crm", "People", "contacts");
    await sync(id);
    expect(await listStored(env, id)).not.toEqual([]);
    expect((await send("DELETE", `/api/connections/${id}?data=keep`)).body).toEqual({ ok: true });
    expect(await listStored(env, id)).toEqual([]);
    expect((await openSettings(env, await sourceOf(id))).key).toBeUndefined();
    expect(await db.$count(leads)).toBe(2);
    expect((await shown("other_crm"))!).toMatchObject({ state: "disconnected", sheet: null });
  });

  test("a sheet of signups is read again when the steps change", async () => {
    book.tabs.Signups = { id: 9, cells: [["User ID", "Email", "Signed up on"], ["u1", "ava@brightdesk.example", "2027-01-04"]] };
    const { id, saved } = await use("other_product", "Signups", "signups");
    expect(saved.next).toBe("syncing");
    await sync(id);
    expect(await db.$count(signups)).toBe(1);
    startSync.mockClear();
    expect((await send("POST", `/api/connections/${id}/signup-rules`, { signup: null, use: null, steps: [{ name: "Invited a colleague", event: null }], domains: [], testers: [] })).body).toEqual({ next: "syncing", id });
    expect(startSync).toHaveBeenCalledTimes(1);
    expect((await openSettings(env, await sourceOf(id))).sheet?.tab).toBe("Signups");
    expect(await db.$count(workspace)).toBe(1);
  });
});

test("only an owner may look at a sheet or save one, and only for a tool that reads sheets", async () => {
  const { id } = await use("ad_spend", "Spend", "days");
  const all: [string, string, object?][] = [["GET", "sheet"], ["POST", "sheet/tabs", { address: ADDRESS }], ["POST", "sheet/columns", { address: ADDRESS, tab: "Spend", object: "days" }], ["POST", "sheet", { address: ADDRESS, tab: "Spend", object: "days", match: {} }]];
  for (const [method, path, body] of all) expect((await send(method, `/api/connections/${id}/${path}`, body, "editor")).body.error.code, path).toBe("no_access");
  await db.insert(sources).values({ id: "hub", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  for (const [method, path, body] of all) expect((await send(method, `/api/connections/hub/${path}`, body)).body.error.code, path).toBe("not_found");
});
