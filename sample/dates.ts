// The shared date helpers, in the shapes the generator likes.
import { instantOf, weekStart } from "../src/core/dates.ts";

export { addDays, daysBetween, localDay } from "../src/core/dates.ts";
export const mondayOf = (day: string): string => weekStart(day, 1);

const two = (n: number): string => String(n).padStart(2, "0");
/** Turns a day and minutes after midnight into an instant. */
export const clock = (timeZone: string) => (day: string, minutes: number): Date =>
  instantOf(day, `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`, timeZone);
