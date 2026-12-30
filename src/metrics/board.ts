// Everything the Numbers page shows for one period, and the few numbers on Home.
import { addDays, formatDay } from "../core/dates.ts";
import { daysIn, lastWeekStart, spanOf, weekFrom, weeksUpTo } from "./periods.ts";
import { prepare, readWithBridge } from "./read.ts";
import { savedWeek, savedWeeks, unsaved, weekPoint } from "./snapshots.ts";
import { formatValue } from "./format.ts";
import { compare, USUAL_WEEKS, type Move } from "./usual.ts";
import type { Bridge, MetricId, MetricsContext, MetricValue, Period, WeekPoint } from "./types.ts";

export const TREND_WEEKS = 12;
/** These describe a moment or a share, so a longer period doesn't make them larger. */
const LEVELS: readonly MetricId[] = ["open_pipeline", "win_rate", "cost_per_qualified_lead"];

export type Comparison = { state: Move["state"] | "not_over" | "too_short" | "unknown"; usual: number | null; say: string };
export type Card = MetricValue & { comparison: Comparison; trend: WeekPoint[] };
export type Board = { period: Period; cards: Card[]; bridge: Bridge | null };

function compared(card: MetricValue, over: boolean, before: readonly (number | null)[]): Comparison {
  const { definition: { id, unit }, currency, period } = card;
  const days = daysIn(period);
  const level = LEVELS.includes(id);
  const none = (state: Comparison["state"], say: string): Comparison => ({ state, usual: null, say });
  if (card.value === null) return none("unknown", "Nothing to compare yet.");
  if (!over) return none("not_over", "Not compared yet, because these days aren't over.");
  if (!level && days < 7) return none("too_short", "Not compared, because it is less than a week.");
  const weeks = level ? 1 : days / 7;
  const { state, usual } = compare(unit, card.value, before, weeks);
  if (usual === null) return none("too_early", `Too early to tell: that takes ${USUAL_WEEKS} whole weeks of history.`);
  const typical = formatValue(usual, unit, currency);
  const each = weeks === 1 ? "" : " a week";
  const average = weeks === 1 ? "" : ` This is ${formatValue(card.value / weeks, unit, currency)} a week.`;
  const word = { above: "Above", below: "Below", usual: "Close to" }[state as "above" | "below" | "usual"];
  return { state, usual, say: `${word} the usual ${typical}${each}.${average}` };
}

export async function readBoard(ctx: MetricsContext, ids: readonly MetricId[], period: Period): Promise<Board> {
  const setup = await prepare(ctx, ids);
  const last = lastWeekStart(ctx);
  // The trend ends with the period, or with the last whole week. "Usual" is the whole weeks before the period.
  const shift = (day: string) => addDays(last, 7 * Math.min(0, Math.floor((Date.parse(day) - Date.parse(last)) / (7 * 86_400_000))));
  const trend = weeksUpTo(shift(period.to), TREND_WEEKS).map((week) => week.from);
  const before = weeksUpTo(shift(addDays(period.from, -7)), USUAL_WEEKS).map((week) => week.from);
  const starts = [...new Set([...before, ...trend])].sort();

  // All in one read, with the weeks that have no saved copy yet, because the history of deals is the slow part.
  const whole = daysIn(period) === 7;
  const saved = await savedWeeks(ctx, setup, ids, [...new Set([...starts, ...(whole ? [period.from] : [])])]);
  const missing = unsaved(saved, ids, starts);
  const { numbers, bridge } = await readWithBridge(ctx, setup, ids, [period, ...missing.map(weekFrom)]);
  const over = spanOf(period, ctx.workspace.timeZone).to <= ctx.now.getTime();
  const cards = ids.map((id): Card => {
    const [now, ...live] = numbers.get(id)!;
    const card = withCopyNote(now!, whole ? savedWeek(saved, period.from, id) : undefined);
    const weeks = new Map(starts.map((start) => [start, weekPoint(setup, saved, id, start, live[missing.indexOf(start)])]));
    return { ...card, comparison: compared(card, over, before.map((start) => weeks.get(start)!.value)), trend: trend.map((start) => weeks.get(start)!) };
  });
  return { period, cards, bridge };
}

/** A record that changed later changes the live number, not the saved copy. The reader should know. */
export function withCopyNote(card: MetricValue, copy: { value: number | null; at: Date } | undefined): MetricValue {
  const same = !copy || copy.value === card.value || (copy.value !== null && card.value !== null && Math.abs(copy.value - card.value) < 1e-6);
  if (same) return card;
  const { definition: { unit }, currency } = card;
  const then = copy.value === null ? "not known" : formatValue(copy.value, unit, currency);
  return { ...card, notes: [...card.notes, `When this week was saved, on ${formatDay(copy.at.toISOString().slice(0, 10))}, it was ${then}. Records in the tool have changed since.`] };
}
