// A saved copy of every finished week, so that what a week was stays put when
// records in the tools change or vanish later. A copy is written once for each
// version of a definition. While a source is still filling a week in, the copy
// says so and is brought up to date. Once complete, nothing rewrites it.
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { metricSnapshots, SAMPLE_PREFIX } from "../db/schema.ts";
import { CATALOG } from "./definitions.ts";
import { lastWeekStart, weekFrom, weeksUpTo } from "./periods.ts";
import { prepare, readAll, type Setup } from "./read.ts";
import { allOf, halfSample } from "./sources.ts";
import { METRICS, type MetricId, type MetricsContext, type MetricValue, type WeekPoint } from "./types.ts";

/** As far back as the first load of a new source goes. */
const WEEKS_KEPT = 26;

/** A copy holds only for the same currency, time zone, source and choice of what counts. After a change of any of them it is counted anew. */
function madeWith(ctx: MetricsContext, { sources }: Setup, id: MetricId): Record<string, string> {
  // What an owner leaves out makes other numbers. The copies from before stay, and hold again once that choice is taken back.
  const left = [...new Set(CATALOG[id].families)].flatMap((family) => allOf(sources[family]).flatMap(({ leftOut }) => (leftOut ? [`${family}:${leftOut.key}`] : [])));
  return { currency: ctx.workspace.currency, source: CATALOG[id].families.map((family) => allOf(sources[family]).map((one) => one.id).join("+") || "none").join("+"), zone: ctx.workspace.timeZone, ...(left.length > 0 && { left: left.join(" ") }) };
}
/** Drops the copies that a source had a part in: its data is removed, or it now stands for another website. Returns a statement that hasn't run. */
export const forgetWeeks = (db: Db, sourceId: string) => db.delete(metricSnapshots).where(sql`${sourceId} in (select value from json_each('["' || replace(${metricSnapshots.dimensionsJson} ->> 'source', '+', '","') || '"]'))`);
const key = (weekStart: string, id: MetricId) => `${weekStart}|${id}`;

export type Saved = { value: number | null; at: Date };
type CopyRow = typeof metricSnapshots.$inferSelect;
/** Every complete copy, before we know which of them fit. So this can be asked at the same time as the setup. */
export async function copiesOf(ctx: MetricsContext, ids: readonly MetricId[], weekStarts: readonly string[]): Promise<CopyRow[]> {
  if (weekStarts.length === 0) return [];
  const sorted = [...weekStarts].sort();
  return ctx.db.select().from(metricSnapshots).where(and(gte(metricSnapshots.weekStart, sorted[0]!), lte(metricSnapshots.weekStart, sorted.at(-1)!), inArray(metricSnapshots.metric, [...ids]), eq(metricSnapshots.complete, true)));
}
/** The ones that fit how we count today. */
export function fitting(ctx: MetricsContext, setup: Setup, rows: readonly CopyRow[]): Map<string, Saved> {
  const found = new Map<string, Saved>();
  for (const row of rows) {
    const id = row.metric as MetricId;
    // Copies from before we stopped mixing a real tool with the sample don't count.
    const fits = !halfSample(setup.sources, CATALOG[id].families) && row.definitionVersion === setup.definitions.all[id].definition.version && JSON.stringify(row.dimensionsJson) === JSON.stringify(madeWith(ctx, setup, id));
    if (fits) found.set(key(row.weekStart, id), { value: row.value, at: row.updatedAt });
  }
  return found;
}
export const savedWeek = (saved: ReadonlyMap<string, Saved>, weekStart: string, id: MetricId): Saved | undefined => saved.get(key(weekStart, id));

/** The weeks that have to be counted now, because at least one number has no copy that holds. */
export const unsaved = (saved: ReadonlyMap<string, Saved>, ids: readonly MetricId[], weekStarts: readonly string[]): string[] => weekStarts.filter((start) => ids.some((id) => !saved.has(key(start, id))));

/** A saved copy where it holds, else what was counted now. */
export function weekPoint(setup: Setup, saved: ReadonlyMap<string, Saved>, id: MetricId, weekStart: string, now: MetricValue | undefined): WeekPoint {
  const copy = savedWeek(saved, weekStart, id);
  return { weekStart, value: copy ? copy.value : now!.value, complete: copy ? true : now!.complete, definitionVersion: setup.definitions.all[id].definition.version };
}

/** The nightly job. Doing it twice changes nothing. */
export async function saveWeeks(ctx: MetricsContext): Promise<number> {
  const weekStarts = weeksUpTo(lastWeekStart(ctx), WEEKS_KEPT).map((week) => week.from);
  const [setup, copies] = await Promise.all([prepare(ctx, METRICS), copiesOf(ctx, METRICS, weekStarts)]);
  const saved = fitting(ctx, setup, copies);
  const missing = unsaved(saved, METRICS, weekStarts);
  const live = await readAll(ctx, setup, METRICS, missing.map(weekFrom));
  const rows = METRICS.flatMap((id) => missing.flatMap((weekStart, i) => {
    const { value, complete, definition } = live.get(id)![i]!;
    // Nothing is known about this week yet, and an empty copy would only look like a number.
    if (value === null && !complete) return [];
    const dimensions = madeWith(ctx, setup, id);
    // The sample's copies go when the sample goes.
    const prefix = CATALOG[id].families.some((family) => setup.sources[family]?.route === "sample") ? SAMPLE_PREFIX : "";
    return [[prefix + newId(), weekStart, id, JSON.stringify(dimensions), value, definition.version, complete ? 1 : 0]];
  }));
  if (rows.length === 0) return 0;
  await ctx.db.run(sql`
    insert into metric_snapshots (id, week_start, metric, dimensions_json, value, definition_version, complete, created_at, updated_at)
    select value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, ${ctx.now.getTime()}, ${ctx.now.getTime()} from json_each(${JSON.stringify(rows)}) where true
    on conflict (week_start, metric, dimensions_json, definition_version) do update
    set value = excluded.value, complete = excluded.complete, updated_at = excluded.updated_at where metric_snapshots.complete = 0`);
  return rows.length;
}
