// How long something took in working hours: Monday to Friday, 9 to 5, on the
// workspace's own clock. Only that time counts, so a lead that comes in at
// night starts to wait in the morning. We know nothing about holidays.
import { addDays, instantOf, localDay, weekdayOf } from "../core/dates.ts";

export const WORK_DAY = { from: "09:00", to: "17:00" } as const;
const HOUR = 60 * 60_000;

export type WorkHours = {
  /** Working hours from one moment to another. 0 if the second isn't later. */
  between(from: number, to: number): number;
  /** The moment at which this many working hours have passed since `from`. null if that is after the end of the span. */
  after(from: number, hours: number): number | null;
};

/** For moments from `from` to `to`. Each day is looked up once, so thousands of leads cost no more than one. */
export function workHours(zone: string, from: number, to: number): WorkHours {
  const days: { start: number; length: number; /** Worked before this day, since the first one. */ before: number }[] = [];
  let sum = 0;
  for (let day = localDay(new Date(from), zone), last = localDay(new Date(to), zone); day <= last; day = addDays(day, 1)) {
    if ([0, 6].includes(weekdayOf(day))) continue;
    // Where the clocks change during the day, it is an hour shorter or longer, like the real one.
    const start = instantOf(day, WORK_DAY.from, zone).getTime(), length = instantOf(day, WORK_DAY.to, zone).getTime() - start;
    days.push({ start, length, before: sum });
    sum += length;
  }
  /** The last day that `fits`, of days in order. */
  const lastDay = (fits: (one: (typeof days)[number]) => boolean) => {
    let low = 0, high = days.length;
    while (low < high) { const middle = (low + high) >> 1; if (fits(days[middle]!)) low = middle + 1; else high = middle; }
    return days[low - 1];
  };
  const worked = (at: number): number => {
    const day = lastDay((one) => one.start <= at);
    return day ? day.before + Math.min(at - day.start, day.length) : 0;
  };
  return {
    between: (a, b) => Math.max(0, worked(b) - worked(a)) / HOUR,
    after: (a, hours) => {
      const wanted = worked(a) + hours * HOUR;
      // A day that ends exactly then, and not the next one that starts with it.
      const day = lastDay((one) => one.before < wanted);
      if (!day || wanted > day.before + day.length) return null;
      const at = day.start + wanted - day.before;
      return at <= to ? at : null;
    },
  };
}

/** This moment if people are at work, otherwise when they next are. */
export function nextWorkTime(now: Date, zone: string): Date {
  for (let day = localDay(now, zone); ; day = addDays(day, 1)) {
    if ([0, 6].includes(weekdayOf(day)) || now >= instantOf(day, WORK_DAY.to, zone)) continue;
    const start = instantOf(day, WORK_DAY.from, zone);
    return now > start ? now : start;
  }
}
