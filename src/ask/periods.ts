// Turns "last month" into days, in the workspace's own week and fiscal year.
import { addDays, daysBetween, formatDay, localDay, weekStart } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import type { Period } from "../metrics/types.ts";

export const NAMED_PERIODS = ["today", "yesterday", "this_week", "last_week", "week_before_last", "last_4_weeks", "last_12_weeks", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "last_7_days", "last_30_days", "last_90_days"] as const;
export type NamedPeriod = (typeof NAMED_PERIODS)[number];

export type Span = Period & {
  /** How people say it: "last week". Null for plain dates. */
  name: string | null;
  /** "Dec 21 to Dec 27, 2026" */
  dates: string;
};
type Settings = Pick<Workspace, "timeZone" | "weekStartsOn" | "fiscalYearStartMonth">;

const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;
function addMonths(first: string, count: number): string {
  const months = Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(months / 12)).padStart(4, "0")}-${String((months % 12) + 1).padStart(2, "0")}-01`;
}
/** Months since the fiscal year or quarter began. */
const monthsInto = (day: string, startMonth: number, length: 3 | 12): number => (Number(day.slice(5, 7)) - startMonth + 12) % length;

export function dates(from: string, to: string): string {
  if (from === to) return formatDay(from);
  return `${from.slice(0, 4) === to.slice(0, 4) ? formatDay(from).replace(/, \d{4}$/, "") : formatDay(from)} to ${formatDay(to)}`;
}
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
/** A whole calendar month goes by its name. */
function nameOf(from: string, to: string): string | null {
  return from === monthStart(from) && to === addDays(addMonths(from, 1), -1) ? MONTH.format(new Date(`${from}T00:00:00Z`)) : null;
}
export const span = (from: string, to: string, name: string | null = nameOf(from, to)): Span => ({ from, to, name, dates: dates(from, to) });

export function namedPeriod(name: NamedPeriod, now: Date, settings: Settings): Span {
  const today = localDay(now, settings.timeZone);
  const words = name.replaceAll("_", " ");
  const until = (from: string, end: string) => span(from, end, words);
  const week = weekStart(today, settings.weekStartsOn);
  const month = monthStart(today);
  const quarter = addMonths(month, -monthsInto(today, settings.fiscalYearStartMonth, 3));
  const year = addMonths(month, -monthsInto(today, settings.fiscalYearStartMonth, 12));
  switch (name) {
    case "today": return until(today, today);
    case "yesterday": return until(addDays(today, -1), addDays(today, -1));
    case "this_week": return until(week, today);
    case "last_week": return until(addDays(week, -7), addDays(week, -1));
    case "week_before_last": return span(addDays(week, -14), addDays(week, -8), "the week before last");
    case "last_4_weeks": return until(addDays(week, -28), addDays(week, -1));
    case "last_12_weeks": return until(addDays(week, -84), addDays(week, -1));
    case "this_month": return until(month, today);
    case "last_month": return until(addMonths(month, -1), addDays(month, -1));
    case "this_quarter": return until(quarter, today);
    case "last_quarter": return until(addMonths(quarter, -3), addDays(quarter, -1));
    case "this_year": return until(year, today);
    case "last_year": return until(addMonths(year, -12), addDays(year, -1));
    // Ending yesterday, so that a half-finished today doesn't pull the number down.
    case "last_7_days": return until(addDays(today, -7), addDays(today, -1));
    case "last_30_days": return until(addDays(today, -30), addDays(today, -1));
    case "last_90_days": return until(addDays(today, -90), addDays(today, -1));
  }
}

const UNIT: Partial<Record<NamedPeriod, [months: 0 | 1 | 3 | 12, word: string]>> = {
  this_week: [0, "week"], this_month: [1, "month"], this_quarter: [3, "quarter"], this_year: [12, "year"],
  last_week: [0, "week"], week_before_last: [0, "week"], last_month: [1, "month"], last_quarter: [3, "quarter"], last_year: [12, "year"],
};
/**
 * The period to compare with. For one that isn't over, it is the same days of
 * the one before: ten days of March go against ten days of February.
 */
export function before(period: Span, named: NamedPeriod | null): Span {
  const length = daysBetween(period.from, period.to) + 1;
  const [months, word] = (named && UNIT[named]) ?? (nameOf(period.from, period.to) ? [1, "month"] as const : [null, null]);
  if (word === null) return span(addDays(period.from, -length), addDays(period.from, -1), length === 1 ? "the day before" : length === 7 ? "the week before" : `the ${length} days before`);
  const from = months === 0 ? addDays(period.from, -7) : addMonths(period.from, -months!);
  const whole = addDays(period.from, -1);
  if (!named?.startsWith("this_")) return span(from, whole, `the ${word} before`);
  const same = addDays(from, length - 1);
  return span(from, same < whole ? same : whole, `the same days of the ${word} before`);
}
