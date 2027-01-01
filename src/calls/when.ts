// The day behind words such as "by the end of April". The AI only points at the
// words. Which day they mean is worked out here, and where that would be a
// guess ("next week", "after the board meets"), there is no day.
import { MONTHS, WEEKDAYS } from "../ai/times.ts";
import { addDays, weekdayOf } from "../core/dates.ts";

const COUNTS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const named = (names: readonly string[], more = "") => `(${names.flatMap((name) => [name, name.slice(0, 3)]).join("|")}${more})`;
const MONTH = named(MONTHS, "|sept");
const DAY = named(WEEKDAYS, "|tues|thur|thurs");
/** Words before a day that don't move it. "After" and "around" do, so they aren't here. */
const LEAD = /^(?:(?:by|before|until|till|on|in|at|for|this|the|no later than)\s+)+/;
/** What stands right before the words in the line and turns them around. */
const MOVED = /\b(?:after|since|not before|not by|not until|past|around|about|from)\s+(?:the\s+)?$/;

const at = (names: readonly string[], text: string) => names.findIndex((name) => name.startsWith(text.slice(0, 3)));
const pad = (value: number) => String(value).padStart(2, "0");
const lastOf = (year: number, month: number): string => new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
/** null for a day that doesn't exist, such as February 30. */
const exact = (year: number, month: number, day: number): string | null => (day >= 1 && `${year}-${pad(month + 1)}-${pad(day)}` <= lastOf(year, month) ? `${year}-${pad(month + 1)}-${pad(day)}` : null);

/** `from` and `to` say where the words stand in the line. `said` is the local day of the call. */
export function dayIn(line: string, [from, to]: readonly [number, number], said: string): string | null {
  if (MOVED.test(line.slice(Math.max(0, from - 30), from).toLowerCase())) return null;
  const text = line.slice(from, to).toLowerCase().replace(/[.,!?;:"“”]+/g, " ").replace(/\s+/g, " ").trim().replace(LEAD, "");
  const [year, month] = [Number(said.slice(0, 4)), Number(said.slice(5, 7)) - 1];
  const is = (pattern: string) => new RegExp(`^(?:${pattern})$`).exec(text);
  let found: RegExpExecArray | null;

  if (is("today|tonight|end of (?:the )?day")) return said;
  if (is("tomorrow")) return addDays(said, 1);
  if (is("day after tomorrow")) return addDays(said, 2);
  if ((found = is(`(?:within )?(\\d{1,2}|a|${COUNTS.join("|")}) (day|week)s?(?: from (?:now|today))?`)) && (/\b(?:in|within)\s/.test(line.slice(Math.max(0, from - 8), to).toLowerCase()) || / from /.test(text))) {
    const count = found[1] === "a" ? 1 : /^\d/.test(found[1]!) ? Number(found[1]) : COUNTS.indexOf(found[1]!);
    return addDays(said, count * (found[2] === "week" ? 7 : 1));
  }
  if ((found = is(DAY))) {
    // On a Friday, "Friday" can be today or in a week.
    const ahead = (at(WEEKDAYS, found[1]!) - weekdayOf(said) + 7) % 7;
    return ahead === 0 ? null : addDays(said, ahead);
  }
  if ((found = is("end of (?:the |this |(next ))?week"))) {
    const friday = 5 - weekdayOf(said);
    return friday < 0 || weekdayOf(said) === 0 ? null : addDays(said, friday + (found[1] ? 7 : 0));
  }
  if ((found = is("end of (?:the |this |(next ))?month"))) return lastOf(year, month + (found[1] ? 1 : 0));
  if ((found = is(`end of ${MONTH}`))) { const then = at(MONTHS, found[1]!); return lastOf(then < month ? year + 1 : year, then); }
  if ((found = is(`${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?: (20\\d\\d))?`) ?? is(`(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}(?: (20\\d\\d))?`))) {
    const [first, second] = /^\d/.test(found[1]!) ? [found[2]!, found[1]!] : [found[1]!, found[2]!];
    const day = (of: number) => exact(of, at(MONTHS, first), Number(second));
    if (found[3]) return day(Number(found[3]));
    const near = day(year);
    return near === null || near >= said ? near : day(year + 1);
  }
  if ((found = is("(\\d{1,2})(?:st|nd|rd|th)"))) {
    const near = exact(year, month, Number(found[1]));
    return near === null || near >= said ? near : exact(month === 11 ? year + 1 : year, (month + 1) % 12, Number(found[1]));
  }
  return null;
}
