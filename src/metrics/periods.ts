// Days, weeks and quarters as the workspace counts them.
import { addDays, daysBetween, dayRange, instantOf, localDay, weekStart } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { MetricsContext, Period } from "./types.ts";

defineErrors({
  period_not_usable: { status: 400, what: "Those days can't be used.", next: "Pick a first day that isn't after the last one, no day after today, and at most two years." },
});

type Clock = Pick<MetricsContext, "now" | "workspace">;
export const LONGEST_DAYS = 731;

export const PRESETS = ["this_week", "last_week", "last_4_weeks", "quarter_to_date"] as const;
export type Preset = (typeof PRESETS)[number];

export const today = ({ now, workspace }: Clock): string => localDay(now, workspace.timeZone);
export const weekFrom = (start: string): Period => ({ from: start, to: addDays(start, 6) });
export const daysIn = ({ from, to }: Period): number => daysBetween(from, to) + 1;

/** The first day of the last whole week. */
export const lastWeekStart = (ctx: Clock): string => addDays(weekStart(today(ctx), ctx.workspace.weekStartsOn), -7);

/** Whole weeks, oldest first, the newest one starting on `last`. */
export const weeksUpTo = (last: string, count: number): Period[] => Array.from({ length: count }, (_, i) => weekFrom(addDays(last, -7 * (count - 1 - i))));

export function presetPeriod(ctx: Clock, preset: Preset): Period {
  const day = today(ctx);
  const last = lastWeekStart(ctx);
  if (preset === "this_week") return { from: addDays(last, 7), to: day };
  if (preset === "last_week") return weekFrom(last);
  if (preset === "last_4_weeks") return { from: addDays(last, -21), to: addDays(last, 6) };
  const month = Number(day.slice(5, 7));
  const back = (month - ctx.workspace.fiscalYearStartMonth + 12) % 3;
  const start = new Date(Date.UTC(Number(day.slice(0, 4)), month - 1 - back, 1));
  return { from: start.toISOString().slice(0, 10), to: day };
}

/** Refuses a period that makes no sense, before any query runs. */
export function checkPeriod(ctx: Clock, period: Period): Period {
  try {
    const length = daysIn(period);
    if (length >= 1 && length <= LONGEST_DAYS && period.to <= today(ctx)) return period;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  throw new AppError("period_not_usable");
}

/** From the first moment of the first day up to, not including, the first moment after the last one. */
export type Span = { from: number; to: number };
export const spanOf = ({ from, to }: Period, zone: string): Span => ({ from: instantOf(from, "00:00", zone).getTime(), to: dayRange(to, zone).to.getTime() });

/** The win rate looks at the 90 days that end with the period. */
export const ninetyDays = ({ to }: Period): Period => ({ from: addDays(to, -89), to });
