// What connected tools do that the sample doesn't.
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { openDb } from "../db/index.ts";
import { campaigns, companies, dailyMetrics, dealEvents, deals, facts, leads, metricSnapshots, sources, workspace } from "../db/schema.ts";
import { definitions, METRICS, presetPeriod, readBoard, readBridge, readBridgeRows, readMetric, readRows, readWeeks, type Bridge, type MetricId, type MetricsContext, type Period } from "./index.ts";
import { saveWeeks } from "./snapshots.ts";

const db = openDb(env);
const NOW = new Date("2027-03-16T15:00:00Z"); // a Tuesday, two days after the clocks went forward
const WEEK: Period = { from: "2027-03-08", to: "2027-03-14" };
const at = (day: string, time = "15:00") => new Date(`${day}T${time}:00Z`);

async function open(more: Partial<typeof workspace.$inferInsert> = {}, now = NOW): Promise<MetricsContext> {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", ...more });
  const [settings] = await db.select().from(workspace);
  return { db, workspace: settings!, now };
}
const source = (id: string, kind = "hubspot", more: Partial<typeof sources.$inferInsert> = {}) =>
  db.insert(sources).values({ id, kind, route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: at("2026-01-01"), ...more });

type Change = [day: string, field: "stage" | "amount" | "close_date", value: string | null, old?: string | null, origin?: string];
let made = 0;
async function deal(id: string, created: string, row: Partial<typeof deals.$inferInsert>, changes: Change[], sourceId = "HubSpot") {
  await db.insert(deals).values({ id, sourceId, externalId: id, name: `Deal ${id}`, stage: "s-open", createdOn: at(created), isOpen: true, isWon: false, ...row });
  if (changes.length > 0) await db.insert(dealEvents).values([
    { id: `e${++made}`, sourceId, externalId: `e${made}`, dealId: id, field: "created", oldValue: null, newValue: null, happenedAt: at(created), origin: changes[0]![4] ?? "crm" },
    ...changes.map(([day, field, newValue, oldValue = null, origin = "crm"]) => ({ id: `e${++made}`, sourceId, externalId: `e${made}`, dealId: id, field, oldValue, newValue, happenedAt: at(day), origin })),
  ]);
}
const start: Change[] = [["2027-02-01", "stage", "s-open"], ["2027-02-01", "amount", "10000"]];
const WON = { stage: "s-won", isOpen: false, isWon: true };
const LOST = { stage: "s-lost", isOpen: false, isWon: false };
const parts = ({ openAtStart, new: added, raised, lowered, won, lost, openAtEnd }: Bridge) => ({ openAtStart, added, raised, lowered, won, lost, openAtEnd });
/** Adds up in every one of the weeks around, and in the whole of them at once. */
async function addsUp(ctx: MetricsContext) {
  const periods = [...Array.from({ length: 6 }, (_, i) => presetPeriod({ ...ctx, now: new Date(NOW.getTime() - i * 7 * 86_400_000) }, "last_week")), presetPeriod(ctx, "quarter_to_date")];
  for (const period of periods) {
    const bridge = await readBridge(ctx, period);
    expect(bridge.openAtStart + bridge.new + bridge.raised - bridge.lowered - bridge.won - bridge.lost, JSON.stringify(period)).toBe(bridge.openAtEnd);
    for (const part of ["new", "raised", "lowered", "won", "lost"] as const) {
      expect(bridge[part]).toBeGreaterThanOrEqual(0);
      expect((await readBridgeRows(ctx, part, period)).rows.reduce((sum, row) => sum + row.value, 0), part).toBe(bridge[part]);
    }
  }
}

describe("deals from a real CRM", () => {
  let ctx: MetricsContext;
  beforeEach(async () => { ctx = await open(); await source("HubSpot"); });

  test("stages that are plain ids are read from is_open and is_won", async () => {
    await deal("a", "2027-02-01", WON, [...start, ["2027-03-09", "stage", "s-won", "s-open"]]);
    await deal("b", "2027-02-01", LOST, [...start, ["2027-03-10", "stage", "s-lost", "s-open"]]);
    // Its won stage in between is known only from deal "a". No label says "Closed".
    await deal("c", "2027-02-01", {}, [...start, ["2027-02-20", "stage", "s-won", "s-open"], ["2027-03-09", "stage", "s-open", "s-won"]]);
    expect(parts(await readBridge(ctx, WEEK))).toEqual({ openAtStart: 20000, added: 0, raised: 10000, lowered: 0, won: 10000, lost: 10000, openAtEnd: 10000 });
    expect((await readMetric(ctx, "win_rate", WEEK)).value).toBe(0.5);
    await addsUp(ctx);
  });

  test("a deal won and reopened in the same week was not won, and one won earlier comes back through raised", async () => {
    await deal("a", "2027-02-01", {}, [...start, ["2027-03-09", "stage", "closedwon", "s-open"], ["2027-03-11", "stage", "s-open", "closedwon"]]);
    await deal("b", "2027-02-01", {}, [...start, ["2027-03-02", "stage", "closedwon", "s-open"], ["2027-03-11", "stage", "s-open", "closedwon"]]);
    const bridge = await readBridge(ctx, WEEK);
    expect(parts(bridge)).toEqual({ openAtStart: 10000, added: 0, raised: 10000, lowered: 0, won: 0, lost: 0, openAtEnd: 20000 });
    expect(bridge.notes).toContain('"Raised" includes 2 deals that were closed and opened again.');
    expect((await readMetric(ctx, "won_revenue", WEEK)).value).toBe(0);
    // The week it was won in still says so.
    expect((await readMetric(ctx, "won_revenue", { from: "2027-03-01", to: "2027-03-07" })).value).toBe(10000);
    expect((await readBridgeRows(ctx, "raised", WEEK)).rows).toMatchObject([{ id: "b", detail: "Opened again", value: 10000 }]);
    await addsUp(ctx);
  });

  test("a deal won twice in a period counts once, and won changed to lost is lost", async () => {
    await deal("a", "2027-02-01", WON, [...start, ["2027-03-08", "stage", "s-won", "s-open"], ["2027-03-09", "stage", "s-open", "s-won"], ["2027-03-10", "amount", "12000", "10000"], ["2027-03-11", "stage", "s-won", "s-open"]]);
    await deal("b", "2027-02-01", LOST, [...start, ["2027-03-02", "stage", "s-won", "s-open"], ["2027-03-11", "stage", "s-lost", "s-won"]]);
    expect(parts(await readBridge(ctx, WEEK))).toEqual({ openAtStart: 10000, added: 0, raised: 12000, lowered: 0, won: 12000, lost: 10000, openAtEnd: 0 });
    expect((await readMetric(ctx, "won_revenue", WEEK)).value).toBe(12000);
    await addsUp(ctx);
  });

  test("a deleted or merged deal leaves the pipeline on the day it was deleted, and isn't lost", async () => {
    await deal("kept", "2027-02-01", { amount: 25000 }, [...start, ["2027-03-10", "amount", "25000", "10000"]]);
    await deal("merged", "2027-02-01", { deletedAt: at("2027-03-10") }, start);
    // Its last changes come after the deletion, in the same sync.
    await deal("both", "2027-03-09", { deletedAt: at("2027-03-10") }, [["2027-03-09", "stage", "s-open"], ["2027-03-09", "amount", "700"], ["2027-03-11", "amount", "900", "700"]]);
    const bridge = await readBridge(ctx, WEEK);
    expect(parts(bridge)).toEqual({ openAtStart: 20000, added: 0, raised: 15000, lowered: 10000, won: 0, lost: 0, openAtEnd: 25000 });
    expect(bridge.notes).toContain('"Lowered" includes 1 open deal that was deleted or merged in the CRM.');
    expect((await readMetric(ctx, "open_pipeline", { from: "2027-03-01", to: "2027-03-09" })).value).toBe(20700);
    expect((await readMetric(ctx, "deals_created", WEEK)).value).toBe(0);
    expect((await readBridgeRows(ctx, "lowered", WEEK)).rows).toMatchObject([{ id: "merged", detail: "Deleted or merged in the CRM" }]);
    await addsUp(ctx);
  });

  test("changes at one moment count as one, in any order, and a deal entered as won counts as new and won", async () => {
    await deal("a", "2027-02-01", WON, [["2027-02-01", "amount", "10000"], ["2027-02-01", "stage", "s-open"], ["2027-03-09", "stage", "s-won", "s-open"], ["2027-03-09", "amount", "9000", "10000"]]);
    await deal("b", "2027-03-10", WON, [["2027-03-10", "amount", "500"], ["2027-03-10", "stage", "s-won"]]);
    expect(parts(await readBridge(ctx, WEEK))).toEqual({ openAtStart: 10000, added: 500, raised: 0, lowered: 1000, won: 9500, lost: 0, openAtEnd: 0 });
    await addsUp(ctx);
  });

  test("a deal without a history counts as unchanged until its close date, and the number says so", async () => {
    // Nothing saved at all, then as an upload writes it: dated on creation, and closed on the tool's own date.
    await deal("bare", "2027-02-01", { ...WON, amount: 3000, closedAt: at("2027-03-09") }, []);
    await deal("upload", "2027-02-01", { ...LOST, amount: 4000, closedAt: at("2027-03-10") }, [["2027-02-01", "amount", "4000", null, "upload"], ["2027-03-10", "stage", "s-lost", null, "upload"]]);
    // A later upload saw the change on Mar 15. It really closed on Mar 11, at the new amount.
    await deal("late", "2027-02-01", { ...WON, amount: 6000, closedAt: at("2027-03-11") }, [["2027-02-01", "stage", "s-open", null, "upload"], ["2027-02-01", "amount", "5000", null, "upload"], ["2027-03-15", "amount", "6000", "5000", "upload"], ["2027-03-15", "stage", "s-won", "s-open", "upload"]]);
    const bridge = await readBridge(ctx, WEEK);
    expect(parts(bridge)).toEqual({ openAtStart: 12000, added: 0, raised: 1000, lowered: 0, won: 9000, lost: 4000, openAtEnd: 0 });
    expect(bridge.notes.join(" ")).toContain("3 deals came without a history. Before HubSpot first sent them, we count them as if their amount never changed.");
    await addsUp(ctx);
  });

  test("deals in another currency are left out and counted, never added", async () => {
    await deal("a", "2027-03-09", { amount: 10000 }, [["2027-03-09", "stage", "s-open"], ["2027-03-09", "amount", "10000"]]);
    await deal("b", "2027-03-09", { currency: "EUR", amount: 77777 }, [["2027-03-09", "stage", "s-open"], ["2027-03-09", "amount", "77777"]]);
    const pipeline = await readMetric(ctx, "open_pipeline", WEEK);
    expect(pipeline).toMatchObject({ value: 10000, currency: "USD" });
    expect(pipeline.notes).toContain("1 deal in a currency other than USD is left out, because amounts in different currencies can't be added up.");
  });

  test("a push is a move to a later month, while open, counted once a deal", async () => {
    const dated = (id: string, moves: [string, string, string][], row = {}, more: Change[] = []) => deal(id, "2027-02-01", row, [...start, ["2027-02-01", "close_date", moves[0]![1]], ...moves.map(([day, old, to]): Change => [day, "close_date", to, old]), ...more]);
    await dated("later", [["2027-03-09", "2027-03-20", "2027-04-20"], ["2027-03-11", "2027-04-20", "2027-05-20"]]);
    await dated("same-month", [["2027-03-09", "2027-03-20", "2027-03-30"]]);
    await dated("earlier", [["2027-03-09", "2027-04-20", "2027-03-30"]]);
    await dated("there-and-back", [["2027-03-09", "2027-03-20", "2027-04-20"], ["2027-03-10", "2027-04-20", "2027-03-25"]]);
    await dated("closing", [["2027-03-09", "2027-03-20", "2027-04-09"]], WON, [["2027-03-09", "stage", "s-won", "s-open"]]);
    const bridge = await readBridge(ctx, WEEK);
    expect([bridge.pushedDeals, bridge.pushedValue]).toEqual([1, 10000]);
    expect((await readBridgeRows(ctx, "pushed", WEEK)).rows).toMatchObject([{ id: "later", detail: "Close date moved from Mar 20, 2027 to May 20, 2027" }]);
  });

  test("open deals with no amount are named, and an amount set later is new on that day", async () => {
    await deal("none", "2027-02-01", {}, [["2027-02-01", "stage", "s-open"]]);
    await deal("later", "2027-02-01", { amount: 800 }, [["2027-02-01", "stage", "s-open"], ["2027-03-10", "amount", "800"]]);
    expect((await readMetric(ctx, "open_pipeline", WEEK)).notes).toContain("1 open deal has no amount, so it adds nothing here.");
    expect(parts(await readBridge(ctx, WEEK))).toMatchObject({ added: 800, raised: 0, openAtEnd: 800 });
  });

  test("two CRMs are never added together, and a real tool beats the sample", async () => {
    await source("Other CRM", "other_crm", { route: "csv" });
    await deal("a", "2027-03-09", { amount: 100 }, [["2027-03-09", "stage", "s-open"], ["2027-03-09", "amount", "100"]]);
    await deal("b", "2027-03-09", { amount: 900 }, [["2027-03-09", "stage", "s-open"], ["2027-03-09", "amount", "900"]], "Other CRM");
    await loadSample(env, { timeZone: "America/New_York" }, NOW);
    const number = await readMetric(ctx, "deals_created", WEEK);
    expect(number.value).toBe(1);
    expect(number.notes.some((note) => note.includes("all have deals. This uses HubSpot only, so that nothing counts twice."))).toBe(true);
    const board = await readBoard(ctx, ["deals_created", "sessions"], WEEK);
    expect(board.cards[1]!.notes).toContain("This comes from the sample company, because no connected tool brings it yet.");
    // Once HubSpot is disconnected, the one that still works takes over.
    await db.update(sources).set({ status: "disconnected" }).where(sql`id = 'HubSpot'`);
    expect((await readMetric(ctx, "deals_created_value", WEEK)).value).toBe(900);
  });
});

describe("contacts, web, search and ads from real tools", () => {
  const lead = (id: string, created: Date, more: Partial<typeof leads.$inferInsert> = {}) => db.insert(leads).values({ id, sourceId: "HubSpot", externalId: id, createdOn: created, source: "LinkedIn", ...more });
  const day = (sourceId: string, on: string, metric: string, dimensionsJson: Record<string, string>, value: number, more: Partial<typeof dailyMetrics.$inferInsert> = {}) =>
    db.insert(dailyMetrics).values({ id: `m${++made}`, sourceId, externalId: `m${made}`, day: on, source: sourceId, metric, dimensionsJson, value, isFinal: true, ...more });

  test("rows never show a person, only the company", async () => {
    const ctx = await open();
    await source("HubSpot");
    await db.insert(companies).values({ id: "c1", sourceId: "HubSpot", externalId: "c1", name: "Marlow Clinics" });
    await lead("person@marlow.example", at("2027-03-09"), { id: "l1", companyId: "c1", externalId: "person@marlow.example", campaign: "Spring" });
    await lead("l2", at("2027-03-10"));
    const page = await readRows(ctx, "leads", WEEK);
    expect(page).toEqual({ total: 2, next: null, rows: [
      { id: "l2", kind: "lead", title: "No company given", detail: null, on: "2027-03-10", value: 1 },
      { id: "l1", kind: "lead", title: "Marlow Clinics", detail: "Spring", on: "2027-03-09", value: 1 },
    ] });
  });

  test("weeks start and end at local midnight when clocks change, in every US zone", async () => {
    await source("HubSpot");
    await lead("first", at("2026-01-01"));
    // Both 2027 clock changes fall on the Sunday that ends a Monday week, or starts a Sunday week.
    const zones: [string, number, number][] = [["America/New_York", 5, 4], ["America/Chicago", 6, 5], ["America/Denver", 7, 6], ["America/Phoenix", 7, 7], ["America/Los_Angeles", 8, 7]];
    for (const [timeZone, winter, summer] of zones) {
      await db.delete(leads).where(sql`id <> 'first'`);
      const last = (offset: number, sunday: string) => new Date(new Date(`${sunday}T23:59:59Z`).getTime() + offset * 3_600_000);
      await lead("in-spring", last(summer, "2027-03-14"));
      await lead("after-spring", new Date(last(summer, "2027-03-14").getTime() + 1000));
      await lead("start-spring", new Date(last(winter, "2027-03-07").getTime() + 1000));
      await lead("in-fall", last(winter, "2027-11-07"));
      await lead("after-fall", new Date(last(winter, "2027-11-07").getTime() + 1000));
      const monday = await open({ timeZone }, at("2027-11-20"));
      await db.update(sources).set({ lastOkAt: at("2027-11-20") });
      const ids = async (ctx: MetricsContext, from: string, to: string) => (await readRows(ctx, "leads", { from, to })).rows.map((row) => row.id).sort();
      expect(await ids(monday, "2027-03-08", "2027-03-14"), timeZone).toEqual(["in-spring", "start-spring"]);
      expect(await ids(monday, "2027-03-15", "2027-03-21"), timeZone).toEqual(["after-spring"]);
      expect(await ids(monday, "2027-11-01", "2027-11-07"), timeZone).toEqual(["in-fall"]);
      const sunday = await open({ timeZone, weekStartsOn: 0 }, at("2027-11-20"));
      expect(presetPeriod(sunday, "last_week")).toEqual({ from: "2027-11-07", to: "2027-11-13" });
      const points = await readWeeks(sunday, "leads", 2);
      expect(points.map((point) => [point.weekStart, point.value]), timeZone).toEqual([["2027-10-31", 0], ["2027-11-07", 2]]);
    }
  });

  test("the quarter follows the fiscal year", async () => {
    for (const [fiscalYearStartMonth, from] of [[1, "2027-01-01"], [2, "2027-02-01"], [3, "2027-03-01"], [4, "2027-01-01"], [12, "2027-03-01"], [11, "2027-02-01"]] as const) {
      expect(presetPeriod(await open({ fiscalYearStartMonth }), "quarter_to_date"), String(fiscalYearStartMonth)).toEqual({ from, to: "2027-03-16" });
    }
    expect(presetPeriod(await open({ fiscalYearStartMonth: 11 }, at("2027-01-05")), "quarter_to_date").from).toBe("2026-11-01");
  });

  test("search rows say brand or not, and what can't be sorted is named", async () => {
    const ctx = await open();
    await source("Search", "search_console");
    await day("Search", "2027-03-01", "search_clicks", { brand: "yes" }, 3);
    for (const [brand, value] of [["yes", 10], ["no", 30], ["unknown", 5]] as const) await day("Search", "2027-03-09", "search_clicks", { brand }, value);
    const brand = await readMetric(ctx, "brand_clicks", WEEK);
    expect(brand).toMatchObject({ value: 10, parts: [{ label: "All searches", value: 10 }], complete: false });
    expect(brand.notes).toEqual(expect.arrayContaining(["5 search clicks couldn't be sorted into searches with and without your name. List your brand words with the Search Console connection to sort them.", "Google sends search numbers two to three days late, so the newest days can still change."]));
    expect((await readMetric(ctx, "non_brand_clicks", WEEK)).value).toBe(30);
    expect(await readRows(ctx, "brand_clicks", WEEK)).toMatchObject({ total: 1, rows: [{ title: "All searches", value: 10, on: "2027-03-09" }] });
    await db.delete(dailyMetrics).where(sql`dimensions_json ->> 'brand' <> 'unknown'`);
    expect((await readMetric(ctx, "brand_clicks", { from: "2027-03-09", to: "2027-03-09" })).value).toBeNull();
  });

  test("cost per qualified lead uses only channels with spend, and one currency", async () => {
    const ctx = await open();
    await source("HubSpot");
    await source("Ads", "ad_spend", { route: "csv" });
    await db.insert(campaigns).values({ id: "k1", name: "Spring clinics", channel: "LinkedIn", linkTag: "spring", status: "running" });
    await day("Ads", "2027-03-08", "ad_spend", { campaign: "spring", currency: "USD" }, 30000, { source: "linkedin_ads" });
    await day("Ads", "2027-03-14", "ad_spend", { campaign: "eu", currency: "EUR" }, 99999, { source: "google_ads" });
    await day("Ads", "2027-03-14", "ad_spend", { campaign: "zero", currency: "USD" }, 0, { source: "google_ads" });
    for (const [id, channel] of [["q1", "LinkedIn"], ["q2", "LinkedIn"], ["q3", "Google Ads"], ["q4", "Email"]] as const) await lead(id, at("2027-02-01"), { source: channel, qualifiedOn: at("2027-03-10") });
    const cost = await readMetric(ctx, "cost_per_qualified_lead", WEEK);
    expect(cost).toMatchObject({ value: 15000, parts: [], complete: true });
    expect(cost.notes).toEqual(["$300 of spend and 2 qualified leads from LinkedIn.", "Spend in EUR is left out, because amounts in different currencies can't be added up."]);
    const spend = await readMetric(ctx, "ad_spend", WEEK);
    expect(spend).toMatchObject({ value: 30000, parts: [{ label: "Spring clinics", value: 30000 }] });
    expect((await readRows(ctx, "ad_spend", WEEK, { part: "Spring clinics" })).rows).toMatchObject([{ title: "Spring clinics", value: 30000 }]);
    await db.delete(leads).where(sql`source = 'LinkedIn'`);
    expect(await readMetric(ctx, "cost_per_qualified_lead", WEEK)).toMatchObject({ value: null, notes: expect.arrayContaining(["No qualified lead came from LinkedIn in these days, so there is no cost per lead."]) });
  });

  test("late, unsettled and missing days are all said out loud", async () => {
    const ctx = await open();
    await source("GA", "google_analytics", { lastOkAt: at("2027-03-13") });
    await day("GA", "2027-03-01", "sessions", { channel: "Email" }, 5);
    await day("GA", "2027-03-09", "sessions", { channel: "Email" }, 7, { isFinal: false });
    const visits = await readMetric(ctx, "sessions", WEEK);
    expect(visits).toMatchObject({ value: 7, late: true, complete: false, asOf: "2027-03-13T15:00:00.000Z" });
    expect(visits.notes).toEqual(["GA last sent data on Mar 13, 2027, 10:00 AM ET, so later days are missing.", "Some of these days aren't final in the tool yet."]);
    // Nothing at all came in for these days, and that is not zero.
    expect((await readMetric(ctx, "sessions", { from: "2027-03-15", to: "2027-03-16" })).value).toBeNull();
    expect(await readMetric(ctx, "sessions", { from: "2027-02-01", to: "2027-02-07" })).toMatchObject({ value: null, notes: ["The first day GA has is Mar 1, 2027."] });
    await db.update(sources).set({ route: "csv", lastOkAt: NOW });
    expect(await readMetric(ctx, "sessions", WEEK)).toMatchObject({ late: false, complete: false, notes: expect.arrayContaining(["The newest day in the uploaded file is Mar 9, 2027."]) });
  });
});

describe("definitions and saved weeks", () => {
  const fact = (id: string, statement: string, valueJson: unknown, more: Partial<typeof facts.$inferInsert> = {}) =>
    db.insert(facts).values({ id, key: "definition.lead", type: "definition", statement, valueJson: valueJson as never, status: "approved", approvedAt: NOW, ...more });
  const retire = (id: string) => db.update(facts).set({ status: "retired" }).where(sql`id = ${id}`);
  const lead = (id: string, created: Date, more: Partial<typeof leads.$inferInsert> = {}) => db.insert(leads).values({ id, sourceId: "HubSpot", externalId: id, createdOn: created, ...more });
  const version = async (ctx: MetricsContext, id: MetricId = "leads") => (await definitions(ctx)).find((one) => one.id === id)!;

  test("an approved fact gives the words and the rule, and each change raises the version by one", async () => {
    const ctx = await open();
    await source("HubSpot");
    await lead("a", at("2027-03-09"));
    await lead("b", at("2027-03-09"), { createdByImport: true });
    expect(await version(ctx)).toMatchObject({ version: 1, factKey: null });
    await fact("f0", "A draft changes nothing.", { leave_out: "nothing" }, { status: "draft", approvedAt: null });
    expect((await version(ctx)).version).toBe(1);

    await fact("f1", "A lead is any new contact, imports too.", { crm_field: "createdate", leave_out: "nothing" });
    expect(await version(ctx)).toMatchObject({ version: 2, factKey: "definition.lead", text: "A lead is any new contact, imports too." });
    expect(await readMetric(ctx, "leads", WEEK)).toMatchObject({ value: 2, notes: ["1 imported contact is included."] });
    expect((await readRows(ctx, "leads", WEEK)).total).toBe(2);
    await retire("f1");
    await fact("f2", "Imports are left out.", { leave_out: "imports" }, { supersedesId: "f1" });
    expect((await version(ctx)).version).toBe(3);
    await retire("f2");
    expect(await version(ctx)).toMatchObject({ version: 4, factKey: null });
    await fact("f3", "A lead asked for a demo.", { crm_field: "demo_requested" });
    expect((await version(ctx)).version).toBe(5);

    // A rule we can't follow falls back in plain sight.
    const number = await readMetric(ctx, "leads", WEEK);
    expect(number.value).toBe(1);
    expect(number.notes.at(-1)).toBe('The approved fact "definition.lead" has no counting rule that Groundroot can follow, so this is counted the standard way: Contacts created in your CRM. Contacts that came from an import are left out.');
    expect((await version(ctx, "win_rate")).version).toBe(1);
    await fact("w1", "Won means signed.", { crm_field: "deal_stage", equals: "Closed won" }, { key: "definition.won" });
    expect([(await version(ctx, "win_rate")).version, (await version(ctx, "won_revenue")).version]).toEqual([2, 2]);
  });

  test("finished weeks are saved once for each version, and a complete one is never rewritten", async () => {
    const ctx = await open();
    await source("HubSpot");
    await lead("old", at("2027-01-05"));
    await lead("a", at("2027-03-09"));
    const saved = () => db.select().from(metricSnapshots).where(sql`metric = 'leads'`).orderBy(metricSnapshots.weekStart, metricSnapshots.definitionVersion);
    const live = await readWeeks(ctx, "leads", 10);
    await saveWeeks(ctx);
    const first = await saved();
    // Weeks from before the first contact aren't saved as zero.
    expect(first.map((row) => row.weekStart)).toEqual(live.map((point) => point.weekStart));
    expect(first.at(-1)).toMatchObject({ weekStart: "2027-03-08", value: 1, complete: true, definitionVersion: 1 });
    expect(await readWeeks(ctx, "leads", 10)).toEqual(live);
    await saveWeeks(ctx);
    expect(await saved()).toEqual(first);

    // A contact that vanishes later doesn't change what the week was, and the live number says so.
    await db.delete(leads).where(sql`id = 'a'`);
    await saveWeeks(ctx);
    expect(await saved()).toEqual(first);
    expect((await readWeeks(ctx, "leads", 1))[0]!.value).toBe(1);
    expect(await readMetric(ctx, "leads", WEEK)).toMatchObject({ value: 0, notes: ["When this week was saved, on Mar 16, 2027, it was 1. Records in the tool have changed since."] });

    // A new definition starts a new version next to the old one.
    await fact("f1", "Imports count too.", { leave_out: "nothing" });
    expect((await readWeeks(ctx, "leads", 1))[0]).toEqual({ weekStart: "2027-03-08", value: 0, complete: true, definitionVersion: 2 });
    await saveWeeks(ctx);
    const both = await saved();
    expect(both.filter((row) => row.definitionVersion === 1)).toEqual(first);
    expect(both.filter((row) => row.definitionVersion === 2)).toHaveLength(first.length);
    // Another time zone cuts the weeks elsewhere, so old copies don't fit it.
    expect((await readWeeks({ ...ctx, workspace: { ...ctx.workspace, timeZone: "America/Denver" } }, "leads", 1))[0]!.value).toBe(0);
  });

  test("a week that a source is still filling in is saved as incomplete, then brought up to date", async () => {
    const ctx = await open();
    await source("HubSpot", "hubspot", { lastOkAt: at("2027-03-12") });
    await lead("a", at("2027-03-09"));
    await saveWeeks(ctx);
    const saved = async () => (await db.select().from(metricSnapshots).where(sql`metric = 'leads'`)).map(({ value, complete, definitionVersion }) => ({ value, complete, definitionVersion }));
    expect(await saved()).toEqual([{ value: 1, complete: false, definitionVersion: 1 }]);
    await lead("b", at("2027-03-13"));
    expect((await readWeeks(ctx, "leads", 1))[0]).toMatchObject({ value: 2, complete: false });
    await db.update(sources).set({ lastOkAt: NOW });
    await saveWeeks(ctx);
    expect(await saved()).toEqual([{ value: 2, complete: true, definitionVersion: 1 }]);
  });

  test("the sample's saved weeks agree with the live ones and go when the sample goes", async () => {
    const ctx = await open();
    await loadSample(env, { timeZone: "America/New_York" }, NOW);
    const live = await Promise.all(METRICS.map((id) => readWeeks(ctx, id, 26)));
    await saveWeeks(ctx);
    expect(await Promise.all(METRICS.map((id) => readWeeks(ctx, id, 26)))).toEqual(live);
    const rows = await db.select().from(metricSnapshots);
    expect(rows).toHaveLength(26 * METRICS.length);
    expect(rows.every((row) => row.id.startsWith("smp_"))).toBe(true);
  });
});
