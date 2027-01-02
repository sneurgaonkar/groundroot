// What every report is made of, so that all of them read the same: one
// sentence, up to five numbers, one trend, what stands out, then the tables.
import { addDays, formatDay } from "../../core/dates.ts";
import type { Comparison } from "../board.ts";
import { formatValue } from "../format.ts";
import { presetPeriod } from "../periods.ts";
import type { Judged, Standouts } from "../standouts.ts";
import type { MetricsContext, MetricValue, Period, Unit, WeekPoint } from "../types.ts";

export const REPORTS = ["website", "paid", "email", "search", "content", "assistants", "pipeline", "funnel", "win-loss", "revenue", "signups", "events"] as const;
export type ReportId = (typeof REPORTS)[number];

/** Which rows a number opens. */
export type Opens = { show: string; part: string | null; from: string; to: string };
export type ReportNumber = {
  id: string; title: string; unit: Unit; currency: string | null;
  value: number | null; /** The same over as many days before. */ before: number | null;
  state: Comparison["state"]; say: string; late: boolean; complete: boolean; sample: boolean; notes: string[]; opens: Opens;
};
export type Trend = { title: string; note: string; unit: Unit; currency: string | null; /** For one week. */ usual: number | null; points: Pick<WeekPoint, "weekStart" | "value" | "complete">[] };
/** A place in the results of a search has one decimal, and a change has its sign. Hours are working hours. */
export type ColumnUnit = Unit | "days" | "hours" | "place" | "change";
/** `opens` has one entry for each value: the rows behind it, or null. */
export type ReportRow = { label: string; /** A second line, such as the reason. */ note?: string; /** The page on the website that the row is about. */ link?: string; total?: boolean; values: (number | null)[]; opens: (Opens | null)[] };
export type ReportTable = { id: string; title: string; note: string | null; /** What the rows are, such as "Channel". */ rowTitle: string; columns: { title: string; unit: ColumnUnit }[]; /** Draws the first column to scale. */ bars: boolean; /** Of its amounts, if that isn't the one of the report. */ currency?: string; rows: ReportRow[] };
export type Report = {
  report: ReportId; period: Period; before: Period; currency: string;
  /** The one thing to know first. */
  main: string;
  numbers: ReportNumber[]; trend: Trend | null; standouts: Standouts<string>; tables: ReportTable[]; notes: string[];
  /** The last good sync of the oldest source behind it. */
  asOf: string | null;
};

/** Whole weeks up to the last one, and as many before them. Whole weeks have the same weekdays, so the two can be put side by side. */
export function windows(ctx: MetricsContext, weeks = 4): { period: Period; before: Period } {
  const { to } = presetPeriod(ctx, "last_4_weeks");
  const from = addDays(to, 1 - 7 * weeks);
  return { period: { from, to }, before: { from: addDays(from, -7 * weeks), to: addDays(from, -1) } };
}

/** A metric of ours, or a number that only a report has. */
export type ReportCard = Judged<string> & { definition: { id: string; title: string; unit: Unit } };

/** Half a period isn't the same as the whole one, so a number from before is only there if all its days are. */
export const whole = (number: Pick<MetricValue, "value" | "complete"> | undefined): number | null => (number?.complete ? number.value : null);

export const numberOf = (card: ReportCard, before: number | null, opens: Partial<Opens> = {}): ReportNumber => {
  const { definition: { id, title, unit }, currency, value, comparison, late, complete, sample, notes, period } = card;
  return { id, title, unit, currency, value, before, state: comparison.state, say: comparison.say, late, complete, sample, notes, opens: { show: id, part: null, ...period, ...opens } };
};

/** The first unusual number, or how the most important one is doing. A small difference is never called a change. */
export function mainOf(first: ReportCard, standouts: Standouts<string>, { to }: Period): string {
  const [found] = standouts.found;
  if (found) return `${found.title}: ${found.say}`;
  const { definition: { title, unit }, value, currency, comparison, notes } = first;
  if (value === null) return notes[0] ?? comparison.say;
  const now = `${title}: ${formatValue(value, unit, currency)} in the four weeks up to ${formatDay(to)}.`;
  return standouts.state === "none" ? `Nothing is out of the ordinary. ${now}` : `${now} ${comparison.say}`;
}

export const trendOf = (card: ReportCard, note: string): Trend => ({ title: card.definition.title, note, unit: card.definition.unit, currency: card.currency, usual: card.comparison.usual, points: card.trend.map(({ weekStart, value, complete }) => ({ weekStart, value, complete })) });

export const HALF = "Part of this would be yours and part of it the sample company's, so it isn't worked out. Remove the sample, or connect the missing tool.";
/** What several numbers say is said once, under the report. */
export const notesOf = (cards: readonly ReportCard[]): string[] => [...new Set(cards.flatMap((card) => (card.value === null && cards.some((one) => one.value !== null) ? card.notes.map((note) => `${card.definition.title}: ${note}`) : card.notes)))];
export const oldest = (cards: readonly { asOf: string | null }[]): string | null => (cards.some((card) => card.asOf === null) ? null : cards.map((card) => card.asOf!).sort()[0] ?? null);
