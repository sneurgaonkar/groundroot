import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { weeklyTotals, STORIES, REAL_MOVES, type Metric } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { localDay } from "../core/dates.ts";
import { eq } from "drizzle-orm";
import { openDb } from "../db/index.ts";
import { metricSnapshots, workspace } from "../db/schema.ts";
import { prepare, readAll } from "./read.ts";
import { saveWeeks } from "./snapshots.ts";
import { BRIDGE_PARTS, formatValue, METRICS, presetPeriod, readBoard, readBridge, readBridgeRows, readMetric, readPipeline, readRows, readWeeks, type MetricsContext } from "./index.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");

async function sample(timeZone = "America/New_York"): Promise<MetricsContext> {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone });
  await loadSample(env, { timeZone }, NOW);
  const [settings] = await db.select().from(workspace);
  return { db, workspace: settings!, now: NOW };
}

describe("the sample company", () => {
  let ctx: MetricsContext;
  beforeEach(async () => { ctx = await sample(); });
  const key = (zone = "America/New_York") => weeklyTotals(generateSample(localDay(NOW, zone), zone), localDay(NOW, zone), zone);

  test("every number of all 26 weeks matches the answer key, and the bridge adds up", async () => {
    const weeks = key();
    const periods = weeks.map(({ start, end }) => ({ from: start, to: end }));
    const setup = await prepare(ctx, METRICS);
    const [found, bridges] = await Promise.all([readAll(ctx, setup, METRICS, periods), Promise.all(periods.map((period) => readBridge(ctx, period)))]);
    weeks.forEach((week, i) => {
      for (const metric of Object.keys(week.metrics) as Metric[]) {
        const { value, parts, definition } = found.get(metric)![i]!;
        const expected = definition.unit === "money" ? Math.round(week.metrics[metric]) : week.metrics[metric];
        expect(value, `${metric} in week ${week.week}`).toBeCloseTo(expected, 9);
        if (parts.length > 0) expect(parts.reduce((sum, part) => sum + part.value, 0), metric).toBe(value);
      }
      expect(found.get("pushed_deals")![i]!.value).toBe(week.pushedDeals);
      expect(Object.fromEntries(found.get("leads")![i]!.parts.map((part) => [part.label, part.value]))).toEqual(week.leadsByChannel);
      const { period: _period, currency: _currency, pushedDeals, pushedValue, notes: _notes, ...bridge } = bridges[i]!;
      expect(bridge).toEqual(week.bridge);
      expect(bridge.openAtStart + bridge.new + bridge.raised - bridge.lowered - bridge.won - bridge.lost).toBe(bridge.openAtEnd);
      expect([pushedDeals, pushedValue]).toEqual([week.pushedDeals, week.metrics.pushed_value]);
      if (i > 0) expect(bridge.openAtStart).toBe(bridges[i - 1]!.openAtEnd);
    });
    expect(found.get("leads")![22]!.notes).toContain("300 imported contacts are left out.");
  });

  test("the bridge comes with the same open pipeline as the number itself, and with its saved copy", async () => {
    const [week] = key().slice(-2);
    const period = { from: week!.start, to: week!.end };
    await saveWeeks(ctx);
    await ctx.db.update(metricSnapshots).set({ value: 1 }).where(eq(metricSnapshots.metric, "open_pipeline"));
    const { bridge, open } = await readPipeline(ctx, period);
    expect(open).toEqual(await readMetric(ctx, "open_pipeline", period));
    expect(open.value).toBe(bridge.openAtEnd);
    expect(open.notes.join(" ")).toContain("When this week was saved");
  });

  test("the rows behind every number add up to it, page by page and part by part", async () => {
    const weeks = key();
    const period = { from: weeks[18]!.start, to: weeks[21]!.end };
    for (const id of METRICS) {
      const number = await readMetric(ctx, id, period);
      let sum = 0, seen = 0, after: string | undefined;
      const ids = new Set<string>();
      do {
        const page = await readRows(ctx, id, period, { after });
        for (const row of page.rows) { sum += row.value; seen++; ids.add(row.id); }
        after = page.next ?? undefined;
        if (!after) expect(page.total, id).toBe(seen);
      } while (after);
      expect(ids.size, id).toBe(seen);
      if (id === "win_rate") expect(sum / seen).toBeCloseTo(number.value!, 9);
      else if (id !== "cost_per_qualified_lead") expect(sum, id).toBe(number.value);
      const [part] = number.parts;
      if (part) {
        const { rows, total } = await readRows(ctx, id, period, { part: part.label });
        expect(total, id).toBeGreaterThan(0);
        if (total === rows.length) expect(rows.reduce((all, row) => all + row.value, 0), `${id}, ${part.label}`).toBe(part.value);
      }
    }
    const bridge = await readBridge(ctx, period);
    for (const part of BRIDGE_PARTS) expect((await readBridgeRows(ctx, part, period)).rows.reduce((all, row) => all + row.value, 0), part).toBe(bridge[part]);
    const pushed = await readBridgeRows(ctx, "pushed", { from: weeks[21]!.start, to: weeks[21]!.end });
    expect(pushed.rows.map((row) => row.id)).toEqual(expect.arrayContaining([...STORIES.pushedToApril.dealIds]));
    expect(pushed.rows[0]!.detail).toMatch(/Close date moved from \w+ \d+, 20\d\d to Apr 15, 20\d\d/);
  });

  test("only the planted moves stand out from the usual level", async () => {
    const weeks = key();
    for (const week of weeks.slice(19)) {
      const board = await readBoard(ctx, METRICS, { from: week.start, to: week.end });
      const moves = Object.fromEntries(board.cards.flatMap((card) => (card.comparison.state === "above" ? [[card.definition.id, "up"]] : card.comparison.state === "below" ? [[card.definition.id, "down"]] : [])));
      expect(moves, `week ${week.week}`).toMatchObject(REAL_MOVES[week.week] ?? {});
      expect(Object.keys(moves).filter((id) => id !== "pushed_deals").sort(), `week ${week.week}`).toEqual(Object.keys(REAL_MOVES[week.week] ?? {}).sort());
    }
  });

  test("a deal signed late on Sunday in the West counts in the workspace's own week", async () => {
    for (const [zone, week] of Object.entries(STORIES.lateNightDeal.week)) {
      const local = zone === "America/New_York" ? ctx : await sample(zone);
      const { start, end } = key("America/New_York")[week - 1]!;
      // The rows were made for Eastern. Only the reader's time zone differs.
      if (zone !== "America/New_York") await loadSample(env, { timeZone: "America/New_York" }, NOW);
      const { rows } = await readRows({ ...local, workspace: { ...local.workspace, timeZone: zone } }, "won_revenue", { from: start, to: end });
      expect(rows.map((row) => row.id), zone).toContain(STORIES.lateNightDeal.dealId);
    }
  });

  test("weeks match the key in every US time zone", async () => {
    for (const zone of ["America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"]) {
      const local = await sample(zone);
      const points = await readWeeks(local, "leads", 26);
      const wins = await readWeeks(local, "won_revenue", 26);
      expect(points.map((point) => point.value), zone).toEqual(key(zone).map((week) => week.metrics.leads));
      expect(wins.map((point) => point.value), zone).toEqual(key(zone).map((week) => week.metrics.won_revenue));
    }
  });

  test("this week isn't over, so it is marked and not compared", async () => {
    const board = await readBoard(ctx, ["leads"], presetPeriod(ctx, "this_week"));
    expect(board.cards[0]).toMatchObject({ complete: false, value: 0, comparison: { state: "not_over", usual: null } });
    expect(board.cards[0]!.notes).toContain("This period isn't over yet.");
    expect(board.cards[0]!.trend).toHaveLength(12);
  });
});

test("an empty install gives no numbers and says why", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  const [settings] = await db.select().from(workspace);
  const ctx = { db, workspace: settings!, now: NOW };
  const board = await readBoard(ctx, METRICS, presetPeriod(ctx, "last_week"));
  expect(board.bridge).toBeNull();
  for (const card of board.cards) expect(card).toMatchObject({ value: null, complete: false, asOf: null });
  expect(board.cards[0]!.notes).toEqual(["No connected tool has brought contacts yet. Connect your CRM under Connections."]);
  await expect(readBridge(ctx, board.period)).rejects.toMatchObject({ code: "no_deals_yet" });
  await expect(readMetric(ctx, "leads", { from: "2026-12-30", to: "2026-12-30" })).rejects.toMatchObject({ code: "period_not_usable" });
  await expect(readMetric(ctx, "leads", { from: "2026-02-30", to: "2026-12-01" })).rejects.toMatchObject({ code: "period_not_usable" });
});

test("numbers read the same everywhere", () => {
  expect([formatValue(1_240_000, "money", "USD"), formatValue(8_650, "money", "USD"), formatValue(5_000, "money", "USD"), formatValue(1200, "money", "JPY"), formatValue(1234, "count", null), formatValue(0.238, "rate", null), formatValue(0.034, "rate", null)])
    .toEqual(["$12,400", "$86.50", "$50", "¥1,200", "1,234", "24%", "3.4%"]);
});
