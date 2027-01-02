// What an owner leaves out: it stops counting everywhere, it loses nothing, and
// taking the choice back brings the very same numbers.
import { beforeEach, describe, expect, test } from "vitest";
import { syncRules } from "../connectors/sync-rules.ts";
import { deals, metricSnapshots, sources, workspace } from "../db/schema.ts";
import { eq } from "drizzle-orm";
import { db } from "../ops/test-helpers.ts";
import { company, contact, deal, pipeline } from "../sync/fake-connector.ts";
import { addSource, count, later, sync, TUESDAY } from "../sync/test-kit.ts";
import { addOurs } from "../sync/test-company.ts";
import { buildReport, METRICS, presetPeriod, readBoard, readRows, readWeeks, type MetricsContext } from "./index.ts";
import { changeWords, leftOutShown, markDeals, pipelinesOf, tidyCounting, whatChanges, type Counting } from "./left-out.ts";
import { saveWeeks } from "./snapshots.ts";

const PIPELINES = [["direct", "Direct"], ["partners", "Partners"]].map(([externalId, name], at) => ({ ...pipeline(at + 1, ["Demo"]), externalId: externalId!, name: name!, position: at }));
const made = (day: string) => `${day}T15:00:00.000Z`;
const FULL = {
  pipelines: PIPELINES, companies: [1, 2, 3, 4, 5].map((n) => company(n)), contacts: [1, 2, 3, 4].map((n) => contact(n, { createdAt: made(n < 3 ? "2026-11-10" : "2027-01-05") })),
  deals: [
    deal(1, { pipelineExternalId: "direct", createdAt: made("2026-11-10") }), deal(2, { pipelineExternalId: "partners", createdAt: made("2026-12-08") }),
    deal(3, { pipelineExternalId: "partners", createdAt: made("2027-01-05") }), deal(4, { pipelineExternalId: "direct", createdAt: made("2027-01-06") }), deal(5, { createdAt: made("2027-01-06") }),
  ],
};
let ctx: MetricsContext;
beforeEach(async () => {
  await addOurs();
  await addSource();
  await sync(FULL);
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: later(0, 60) };
});

/** What saving does, without the route around it. */
async function choose(counts: Counting | undefined) {
  await db.batch([db.update(sources).set({ syncRulesJson: counts ? syncRules.parse({ counts }) : null }).where(eq(sources.id, "s1")), markDeals(db, "s1")]);
}
const PERIODS = ["last_week", "last_4_weeks", "quarter_to_date"] as const;
/** Everything that is shown, as text: the cards, their weeks, the lists behind them and the reports. */
async function everything() {
  const boards = await Promise.all(PERIODS.map((preset) => readBoard(ctx, METRICS, presetPeriod(ctx, preset))));
  const period = presetPeriod(ctx, "last_4_weeks");
  const more = [await readWeeks(ctx, "open_pipeline", 8), await readWeeks(ctx, "leads", 8), await readRows(ctx, "open_pipeline", period), await readRows(ctx, "leads", period), await buildReport(ctx, "funnel")];
  // All but when it last synced, which a sync in between moves.
  return JSON.stringify([boards, more], (key, value) => (key === "asOf" || key === "lastOkAt" ? undefined : value), 1);
}
const values = async () => {
  const board = await readBoard(ctx, METRICS, presetPeriod(ctx, "last_4_weeks"));
  const card = (id: string) => board.cards.find((one) => one.definition.id === id)!;
  return { pipeline: card("open_pipeline").value, leads: card("leads").value, notes: [...card("open_pipeline").notes, ...card("leads").notes] };
};
const EACH = 1_240_000;
const PARTNERS: Counting = { leaveOut: ["partners"] };
const FROM: Counting = { from: { day: "2027-01-01", at: Date.parse("2027-01-01T05:00:00Z") } };
const ALL: [string, Counting][] = [["a pipeline", PARTNERS], ["everything from before a day", FROM], ["all deals", { deals: false }], ["all leads", { leads: false }], ["all of it together", { ...PARTNERS, ...FROM, leads: false }]];

describe("leaving something out", () => {
  test.each(ALL)("%s: the numbers change, and setting it back gives the same ones, with a sync in between", async (_name, counts) => {
    await saveWeeks(ctx);
    const before = await everything(), kept = await db.select().from(metricSnapshots);
    const rows = await Promise.all(["deals", "leads", "deal_events", "companies", "people"].map((table) => count(table)));
    await choose(counts);
    expect(await everything()).not.toBe(before);
    await sync(FULL, { now: later(0, 30), twice: true });
    await saveWeeks(ctx);
    await choose(undefined);
    expect(await everything()).toBe(before);
    // Not one record went, and the weeks that were saved before are as they were.
    expect(await Promise.all(["deals", "leads", "deal_events", "companies", "people"].map((table) => count(table)))).toEqual(rows);
    const now = new Map((await db.select().from(metricSnapshots)).map((row) => [row.id, row.value]));
    expect(kept.length).toBeGreaterThan(0);
    for (const row of kept) expect(now.get(row.id)).toBe(row.value);
  });

  test("only what was left out is missing, and the numbers say so", async () => {
    expect(await values()).toMatchObject({ pipeline: 5 * EACH, leads: 2 });
    await choose(PARTNERS);
    const without = await values();
    expect(without).toMatchObject({ pipeline: 3 * EACH, leads: 2 });
    expect(without.notes).toContain("Left out of Our CRM: the pipeline Partners. An owner chose that under Connections.");
    await choose(FROM);
    const since = await values();
    expect(since).toMatchObject({ pipeline: 3 * EACH, leads: 2 });
    expect(since.notes).toEqual(expect.arrayContaining(["Left out of Our CRM: deals created before Jan 1, 2027. An owner chose that under Connections.", "Left out of Our CRM: leads created before Jan 1, 2027. An owner chose that under Connections."]));
    await choose({ leads: false });
    const none = await values();
    expect(none).toMatchObject({ pipeline: 5 * EACH, leads: null });
    expect(none.notes).toContain("An owner chose that leads from Our CRM don't count. That is under Connections.");
    expect(await leftOutShown(db, { id: "s1", label: "Our CRM" })).toEqual(["An owner chose that leads from Our CRM don't count. That is under Connections."]);
  });

  test("a copy of a week that was saved under one choice never stands for another", async () => {
    await saveWeeks(ctx);
    const full = (await readWeeks(ctx, "open_pipeline", 4)).map(({ value }) => value);
    await choose(PARTNERS);
    const less = (await readWeeks(ctx, "open_pipeline", 4)).map(({ value }) => value);
    expect(less).not.toEqual(full);
    await saveWeeks(ctx);
    expect((await readWeeks(ctx, "open_pipeline", 4)).map(({ value }) => value)).toEqual(less);
    await choose(undefined);
    expect((await readWeeks(ctx, "open_pipeline", 4)).map(({ value }) => value)).toEqual(full);
  });
});

describe("a sync while something is left out", () => {
  const marks = async () => Object.fromEntries((await db.select().from(deals)).map((row) => [row.externalId, row.deletedAt?.getTime() ?? null]));

  test("a new deal there, and one that moves there, are left out as well", async () => {
    await choose(PARTNERS);
    await sync({ ...FULL, deals: [...FULL.deals.slice(0, 3), deal(4, { pipelineExternalId: "partners", createdAt: made("2027-01-06") }), FULL.deals[4]!, deal(6, { companyExternalId: "c1", pipelineExternalId: "partners" })] }, { now: later(1), twice: true });
    expect(await marks()).toEqual({ d1: null, d2: 0, d3: 0, d4: 0, d5: null, d6: 0 });
    await sync(FULL, { now: later(2) });
    expect(await marks()).toMatchObject({ d4: null, d2: 0 });
  });

  test("a deal that was deleted meanwhile comes back as deleted, with the day it was", async () => {
    await choose(PARTNERS);
    const fewer = { ...FULL, deals: FULL.deals.filter(({ externalId }) => externalId !== "d2") };
    const when = later(1);
    await sync(fewer, { now: when, twice: true });
    await sync(fewer, { now: later(2) });
    expect(await marks()).toMatchObject({ d2: 0, d3: 0 });
    expect(await count("deal_events", "field = 'deleted'")).toBe(1);
    await choose(undefined);
    expect(await marks()).toMatchObject({ d1: null, d2: when.getTime(), d3: null });
  });

  test("a deleted deal that returns to the CRM while it is left out isn't deleted afterwards", async () => {
    const fewer = { ...FULL, deals: FULL.deals.filter(({ externalId }) => externalId !== "d2") };
    await sync(fewer, { now: later(1) });
    await choose(PARTNERS);
    await sync(FULL, { now: later(2) });
    await choose(undefined);
    expect(await marks()).toMatchObject({ d2: null });
  });
});

describe("before it is saved", () => {
  test("it says how many stop, by pipeline, and after that how many come back", async () => {
    expect(await pipelinesOf(db, "s1")).toEqual([{ id: "direct", name: "Direct", deals: 2 }, { id: "partners", name: "Partners", deals: 2 }]);
    expect(changeWords(await whatChanges(db, "s1", PARTNERS))).toEqual(["2 deals from the pipeline Partners will no longer count."]);
    expect(changeWords(await whatChanges(db, "s1", FROM))).toEqual(["1 deal from the pipeline Direct will no longer count.", "1 deal from the pipeline Partners will no longer count.", "2 leads will no longer count."]);
    await choose(PARTNERS);
    // Asking again, or saving the same again, changes nothing.
    expect(await whatChanges(db, "s1", PARTNERS)).toEqual([]);
    expect((await pipelinesOf(db, "s1")).map((one) => one.deals)).toEqual([2, 2]);
    expect(changeWords(await whatChanges(db, "s1", undefined), true)).toEqual(["2 deals from the pipeline Partners count again."]);
    expect(changeWords(await whatChanges(db, "s1", { deals: false }))).toEqual(["2 deals from the pipeline Direct will no longer count.", "1 deal without a pipeline will no longer count."]);
  });

  test("what it said is what happens", async () => {
    for (const [, counts] of ALL) {
      const said = (await whatChanges(db, "s1", counts)).filter((one) => one.what === "deals").reduce((sum, one) => sum + one.stop, 0);
      await choose(counts);
      expect(await count("deals", "deleted_at = 0")).toBe(said);
      await choose(undefined);
      expect(await count("deals", "deleted_at IS NOT NULL")).toBe(0);
    }
  });

  test("one choice has one form", () => {
    expect(tidyCounting({ leaveOut: ["b", "a", "b"] })).toEqual({ leaveOut: ["a", "b"] });
    expect(tidyCounting({ leaveOut: [] })).toBeUndefined();
    expect(TUESDAY.getTime()).toBeGreaterThan(FROM.from!.at);
  });
});
