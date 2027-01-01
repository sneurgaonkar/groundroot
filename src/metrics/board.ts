// Everything the Numbers page shows for one period, and the few numbers on Home.
import { addDays, formatDay } from "../core/dates.ts";
import { CATALOG } from "./definitions.ts";
import { daysIn, lastWeekStart, spanOf, weekFrom, weeksUpTo } from "./periods.ts";
import type { DealTotals } from "./deals.ts";
import { prepare, readWithBridge } from "./read.ts";
import { copiesOf, fitting, savedWeek, unsaved, weekPoint } from "./snapshots.ts";
import { formatValue } from "./format.ts";
import { tooFew } from "./sources.ts";
import { expectedOf, partMoves, standoutsOf, usualParts, type PartMove, type Standouts } from "./standouts.ts";
import { compare, USUAL_WEEKS, type Move } from "./usual.ts";
import type { Bridge, MetricId, MetricsContext, MetricValue, Period, Unit, WeekPoint } from "./types.ts";

export const TREND_WEEKS = 12;
/** These describe a moment or a share, so a longer period doesn't make them larger. */
const LEVELS: readonly MetricId[] = ["open_pipeline", "win_rate", "cost_per_qualified_lead"];

export type Comparison = { state: Move["state"] | "not_over" | "too_short" | "too_few" | "unknown"; usual: number | null; say: string };
/** `against` is each part next to its usual level. Only an unusual number that is split by channel or campaign has it. */
export type Card = MetricValue & { comparison: Comparison; against: PartMove[]; trend: WeekPoint[] };
export type Board = { period: Period; cards: Card[]; standouts: Standouts; bridge: Bridge | null };

export const isLevel = (id: string): boolean => (LEVELS as readonly string[]).includes(id);
type Comparable = Pick<MetricValue, "value" | "currency" | "period"> & { definition: { id: string; unit: Unit } };
/** `before` holds the eight weeks before. A `level` is compared as it is, however long the period. */
export function compared(card: Comparable, over: boolean, before: readonly (number | null)[], few: string | null, level = isLevel(card.definition.id)): Comparison {
  const { definition: { unit }, currency, period } = card;
  const days = daysIn(period);
  const none = (state: Comparison["state"], say: string): Comparison => ({ state, usual: null, say });
  if (card.value === null) return none("unknown", "Nothing to compare yet.");
  if (!over) return none("not_over", "Not compared yet, because these days aren't over.");
  if (!level && days < 7) return none("too_short", "Not compared, because it is less than a week.");
  if (few !== null) return none("too_few", `Not enough to compare yet. ${few}`);
  const weeks = level ? 1 : days / 7;
  const { state, usual } = compare(unit, card.value, before, weeks);
  if (usual === null) return none("too_early", `Too early to tell: that takes ${USUAL_WEEKS} whole weeks of history.`);
  const typical = formatValue(usual, unit, currency);
  const each = weeks === 1 ? "" : " a week";
  const average = weeks === 1 ? "" : ` This is ${formatValue(card.value / weeks, unit, currency)} a week.`;
  const word = { above: "Above", below: "Below", usual: "Close to" }[state as "above" | "below" | "usual"];
  return { state, usual, say: `${word} the usual ${typical}${each}.${average}` };
}

export const readBoard = async (ctx: MetricsContext, ids: readonly MetricId[], period: Period): Promise<Board> => (await readBoardAnd(ctx, ids, period)).board;

/** With one more period from the same read. `deals` has the board's period first and the other one second. */
export async function readBoardAnd(ctx: MetricsContext, ids: readonly MetricId[], period: Period, other?: Period): Promise<{ board: Board; earlier: (id: MetricId) => MetricValue; deals: DealTotals | null }> {
  const last = lastWeekStart(ctx);
  // The trend ends with the period, or with the last whole week. "Usual" is the whole weeks before the period.
  const shift = (day: string) => addDays(last, 7 * Math.min(0, Math.floor((Date.parse(day) - Date.parse(last)) / (7 * 86_400_000))));
  const trend = weeksUpTo(shift(period.to), TREND_WEEKS).map((week) => week.from);
  const before = weeksUpTo(shift(addDays(period.from, -7)), USUAL_WEEKS).map((week) => week.from);
  const starts = [...new Set([...before, ...trend])].sort();

  // All in one read, with the weeks that have no saved copy yet, because the history of deals is the slow part.
  const whole = daysIn(period) === 7;
  const [setup, copies] = await Promise.all([prepare(ctx, ids), copiesOf(ctx, ids, [...new Set([...starts, ...(whole ? [period.from] : [])])])]);
  const saved = fitting(ctx, setup, copies);
  const missing = unsaved(saved, ids, starts);
  const over = spanOf(period, ctx.workspace.timeZone).to <= ctx.now.getTime();
  // Saved weeks hold totals only, and an unusual number is shown with the parts of its usual level. Only days that are over are compared.
  const counted = [...new Set([...missing, ...(over ? before : [])])];
  const { numbers, bridge, deals } = await readWithBridge(ctx, setup, ids, [period, ...(other ? [other] : []), ...counted.map(weekFrom)]);
  const firstWeek = other ? 2 : 1;
  const live = (id: MetricId, start: string) => (counted.includes(start) ? numbers.get(id)![firstWeek + counted.indexOf(start)] : undefined);
  const cards = ids.map((id): Card => {
    const card = withCopyNote(numbers.get(id)![0]!, whole ? savedWeek(saved, period.from, id) : undefined);
    const weeks = new Map(starts.map((start) => [start, weekPoint(setup, saved, id, start, live(id, start))]));
    return { ...card, comparison: compared(card, over, before.map((start) => weeks.get(start)!.value), tooFew(setup.sources, CATALOG[id].families)), against: [], trend: trend.map((start) => weeks.get(start)!) };
  });

  const unusual = cards.filter(({ comparison: { state }, definition: { splitBy } }) => (state === "above" || state === "below") && (splitBy === "channel" || splitBy === "campaign"));
  for (const card of unusual) {
    const shares = usualParts(expected(card)!, before.map((start) => live(card.definition.id, start)!.parts), card.definition.unit);
    if (shares.length > 0) card.against = partMoves(card.parts, shares);
  }
  const board: Board = { period, cards, standouts: standoutsOf(cards.map((card) => ({ ...card, expected: expected(card) }))), bridge };
  return { board, earlier: (id) => numbers.get(id)![other ? 1 : 0]!, deals: deals && { ...deals, flows: deals.flows.slice(0, firstWeek), open: deals.open.slice(0, 2 * firstWeek) } };
}

/** The usual level for as many weeks as the number covers. */
export const expected = ({ comparison: { usual }, period, definition: { id } }: Pick<Card, "comparison" | "period"> & { definition: { id: string } }, level = isLevel(id)): number | null =>
  usual === null ? null : level ? usual : expectedOf(usual, daysIn(period) / 7);

/** A record that changed later changes the live number, not the saved copy. The reader should know. */
export function withCopyNote(card: MetricValue, copy: { value: number | null; at: Date } | undefined): MetricValue {
  const same = !copy || copy.value === card.value || (copy.value !== null && card.value !== null && Math.abs(copy.value - card.value) < 1e-6);
  if (same) return card;
  const { definition: { unit }, currency } = card;
  const then = copy.value === null ? "not known" : formatValue(copy.value, unit, currency);
  return { ...card, notes: [...card.notes, `When this week was saved, on ${formatDay(copy.at.toISOString().slice(0, 10))}, it was ${then}. Records in the tool have changed since.`] };
}
