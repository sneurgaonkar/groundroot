// The only door to the numbers.
import { AppError } from "../core/errors.ts";
import { withCopyNote } from "./board.ts";
import { loadDefinitions } from "./definitions.ts";
import { checkPeriod, daysIn, lastWeekStart, weekFrom, weeksUpTo } from "./periods.ts";
import { bridgeOf, prepare, readAll } from "./read.ts";
import { rowsBehind, rowsBehindBridge } from "./rows.ts";
import { savedWeek, savedWeeks, unsaved, weekPoint } from "./snapshots.ts";
import { METRICS, type Bridge, type BridgePart, type Definition, type MetricId, type MetricsContext, type MetricValue, type Period, type RowPage, type WeekPoint } from "./types.ts";

export * from "./types.ts";
export { formatValue } from "./format.ts";
export { presetPeriod, PRESETS, type Preset } from "./periods.ts";
export { readBoard, type Board, type Card, type Comparison } from "./board.ts";

/** Any days up to today, two years at most. */
export async function readMetric(ctx: MetricsContext, id: MetricId, period: Period): Promise<MetricValue> {
  checkPeriod(ctx, period);
  const setup = await prepare(ctx, [id]);
  const [numbers, saved] = await Promise.all([readAll(ctx, setup, [id], [period]), daysIn(period) === 7 ? savedWeeks(ctx, setup, [id], [period.from]) : new Map()]);
  return withCopyNote(numbers.get(id)![0]!, savedWeek(saved, period.from, id));
}

/** The last `weeks` whole weeks, oldest first. All are counted by today's definition. */
export async function readWeeks(ctx: MetricsContext, id: MetricId, weeks: number): Promise<WeekPoint[]> {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 104) throw new AppError("period_not_usable");
  const setup = await prepare(ctx, [id]);
  const starts = weeksUpTo(lastWeekStart(ctx), weeks).map((week) => week.from);
  const saved = await savedWeeks(ctx, setup, [id], starts);
  const missing = unsaved(saved, [id], starts);
  const live = (await readAll(ctx, setup, [id], missing.map(weekFrom))).get(id)!;
  return starts.map((start) => weekPoint(setup, saved, id, start, live[missing.indexOf(start)]));
}

/** `part` is the label of one of the number's parts. */
export async function readRows(ctx: MetricsContext, id: MetricId, period: Period, page?: { part?: string; after?: string }): Promise<RowPage> {
  return rowsBehind(ctx, id, checkPeriod(ctx, period), page);
}

export async function readBridge(ctx: MetricsContext, period: Period): Promise<Bridge> {
  checkPeriod(ctx, period);
  return (await bridgeOf(ctx, await prepare(ctx, ["open_pipeline"]), [period]))[0]!;
}
export async function readBridgeRows(ctx: MetricsContext, part: BridgePart | "pushed", period: Period, page?: { after?: string }): Promise<RowPage> {
  return rowsBehindBridge(ctx, part, checkPeriod(ctx, period), page?.after);
}

export async function definitions(ctx: Pick<MetricsContext, "db">): Promise<Definition[]> {
  const { all } = await loadDefinitions(ctx);
  return METRICS.map((id) => all[id].definition);
}
