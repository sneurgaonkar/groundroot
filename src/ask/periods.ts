// Turns "last month" into days, in the workspace's own week and fiscal year.
import { addDays, daysBetween, formatDay, localDay, weekdayOf, weekStart } from "../core/dates.ts";
import { forTimes, MONTHS, timesIn, WEEKDAYS, type When } from "../ai/times.ts";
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

export const WEEKS_OF_MONTH = ["first", "second", "third", "fourth", "last"] as const;
export type WeekOfMonth = (typeof WEEKS_OF_MONTH)[number];
/** A whole company week that lies inside one month. `day` is any day of that month. */
export function weekOfMonth(which: WeekOfMonth, day: string, startsOn: number): Span {
  const month = monthStart(day);
  const next = addMonths(month, 1);
  // The first day of a week that is on or after the 1st, and the last one that still ends in the month.
  const first = weekStart(addDays(month, 6), startsOn);
  const last = weekStart(addDays(next, -7), startsOn);
  const from = which === "last" ? last : addDays(first, 7 * WEEKS_OF_MONTH.indexOf(which));
  return span(from, addDays(from, 6), `the ${which} week of ${MONTH.format(new Date(`${month}T00:00:00Z`))}`);
}

/** Plain dates that people have a name for get it: "last month", "the first week of February". */
export function nameDays(from: string, to: string, now: Date, settings: Settings): { period: Span; named: NamedPeriod | null } {
  const named = NAMED_PERIODS.find((name) => { const known = namedPeriod(name, now, settings); return known.from === from && known.to === to; });
  if (named) return { period: namedPeriod(named, now, settings), named };
  for (const which of ["first", "last"] as const) {
    const week = weekOfMonth(which, from, settings.weekStartsOn);
    if (week.from === from && week.to === to) return { period: week, named: null };
  }
  return { period: span(from, to), named: null };
}

/**
 * Every name that some days really have today, for the check of what the AI
 * wrote. Names of a longer time get "end of", "start of" or "part of".
 */
export function whenOf(period: Span, now: Date, settings: Settings, { event, against }: { event?: true; against?: Span | null } = {}): When {
  const { from, to } = period;
  const today = localDay(now, settings.timeZone);
  const names = new Set<string>();
  const add = (whole: { from: string; to: string }, ...called: string[]) => {
    if (from < whole.from || to > whole.to) return;
    for (const name of called) {
      if (event || (from === whole.from && to === whole.to)) names.add(name);
      if (from === whole.from) names.add(`start of ${name}`);
      if (to === whole.to) names.add(`end of ${name}`);
      names.add(`part of ${name}`);
    }
  };
  const PAST: Partial<Record<NamedPeriod, string>> = { last_week: "past week", last_7_days: "past week", last_month: "past month", last_30_days: "past month", last_4_weeks: "past month", last_quarter: "past quarter", last_90_days: "past quarter", last_12_weeks: "past quarter", last_year: "past year" };
  for (const name of NAMED_PERIODS) add(namedPeriod(name, now, settings), name.replaceAll("_", " "), ...(PAST[name] ? [PAST[name]] : []));

  const length = daysBetween(from, to) + 1;
  const thisMonth = monthStart(today);
  for (const month of new Set([monthStart(from), monthStart(to)])) {
    const end = addDays(addMonths(month, 1), -1);
    const whole = { from: month, to: end < today ? end : today };
    // January means the newest one. An older one needs its year, which only a date gives.
    const called = month > addMonths(thisMonth, -12) ? [MONTHS[Number(month.slice(5, 7)) - 1]!] : [];
    add(whole, ...called, "that month");
    // "From January to March": the first and the last month of a longer time.
    if (from === whole.from) for (const name of called) names.add(`start of ${name}`);
    if (to === whole.to) for (const name of called) names.add(`end of ${name}`);
    for (const which of ["first", "last"] as const) {
      add(weekOfMonth(which, month, settings.weekStartsOn), ...called.map((name) => `${which} week of ${name}`), ...(month === thisMonth ? [`${which} week of this month`] : month === addMonths(thisMonth, -1) ? [`${which} week of last month`] : []));
    }
  }
  for (const [unit, months] of [["quarter", 3], ["year", 12]] as const) {
    const start = addMonths(monthStart(from), -monthsInto(from, settings.fiscalYearStartMonth, months));
    const end = addDays(addMonths(start, months), -1);
    const first = unit === "quarter" && monthsInto(start, settings.fiscalYearStartMonth, 12) === 0 && start > addMonths(thisMonth, -12);
    add({ from: start, to: end < today ? end : today }, `that ${unit}`, ...(first ? ["first quarter"] : []));
  }
  if (length === 1) {
    const weekday = WEEKDAYS[weekdayOf(from)]!;
    for (const name of ["that day", weekday, ...(daysBetween(from, today) <= 7 ? [`last ${weekday}`] : [])]) names.add(name);
  }
  const week = weekStart(from, settings.weekStartsOn);
  add({ from: week, to: addDays(week, 6) < today ? addDays(week, 6) : today }, "that week");
  if (length === 7) names.add("that week");
  if (length >= 14) names.add("those weeks");
  if (length >= 56) names.add("those months");
  if (to >= addDays(weekStart(today, settings.weekStartsOn), -1)) {
    if (length >= 2 && length < 14) names.add("last days");
    if (length >= 14) names.add("last weeks");
    if (length >= 56) names.add("last months");
  }
  if (to === today) names.add("now");
  if (daysBetween(to, today) <= 31) names.add("recently");
  // Names that only hold beside another period, such as "the week before".
  for (const { name } of timesIn(forTimes(period.name ?? ""))) if (name.endsWith(" before")) names.add(name);
  return { from, to, names: [...names], ...(event && { event }), ...(against && { against: whenOf(against, now, settings).names }) };
}
