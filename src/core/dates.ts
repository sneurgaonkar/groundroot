// Days, weeks and clock times in the workspace's time zone. Everything that
// counts by day uses these, so two screens can't disagree about where a day
// starts. A "day" is "YYYY-MM-DD" text and a "clock" is 24-hour "HH:MM" text.
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export type LocalParts = { day: string; clock: string; weekday: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Making a formatter is slow, so each one is kept. */
function formatter(zone: string, name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${zone}|${name}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options });
    formatters.set(key, found);
  }
  return found;
}

/** The local time written as if it were UTC, which makes it easy to compare and subtract. */
function wallTime(instant: Date, zone: string): number {
  const parts: Record<string, number> = {};
  const format = formatter(zone, "parts", { calendar: "gregory", numberingSystem: "latn", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  for (const { type, value } of format.formatToParts(instant)) parts[type] = Number(value);
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

function parseDay(day: string): number {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00.000Z`) : NaN;
  // Date.parse accepts some days that don't exist, such as Feb 30, by moving on.
  if (Number.isNaN(time) || toDay(time) !== day) throw new RangeError("Not a day in the form YYYY-MM-DD");
  return time;
}
const toDay = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** Minutes after midnight. */
export function clockMinutes(clock: string): number {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!match) throw new RangeError("Not a time in the form HH:MM");
  return Number(match[1]) * 60 + Number(match[2]);
}

/** weekday is 0 for Sunday to 6 for Saturday. */
export function localParts(instant: Date, zone: string): LocalParts {
  const wall = new Date(wallTime(instant, zone));
  const text = wall.toISOString();
  return { day: text.slice(0, 10), clock: text.slice(11, 16), weekday: wall.getUTCDay() };
}

export const localDay = (instant: Date, zone: string): string => localParts(instant, zone).day;

/**
 * When a local day and time happens. Two cases need a rule when clocks change:
 * a time that is skipped moves forward by the length of the gap (2:30 AM
 * becomes 3:30 AM), and a time that happens twice means the first one.
 */
export function instantOf(day: string, clock: string, zone: string): Date {
  const wanted = parseDay(day) + clockMinutes(clock) * 60_000;
  const offsetAt = (time: number) => wallTime(new Date(time), zone) - time;
  // The offsets a day either side cover both sides of any clock change nearby.
  const before = wanted - offsetAt(wanted - DAY);
  const after = wanted - offsetAt(wanted + DAY);
  const matches = [before, after].filter((time) => wallTime(new Date(time), zone) === wanted);
  return new Date(matches.length > 0 ? Math.min(...matches) : before);
}

/** From the first moment of a local day up to, not including, the first moment of the next. */
export function dayRange(day: string, zone: string): { from: Date; to: Date } {
  return { from: instantOf(day, "00:00", zone), to: instantOf(addDays(day, 1), "00:00", zone) };
}

/** From the first moment of the first day up to, not including, the end of the last, in UTC. For calendars, which each have their own time zone. */
export const utcRange = ({ from, to }: { from: string; to: string }): { from: Date; to: Date } => ({ from: new Date(parseDay(from)), to: new Date(parseDay(to) + DAY) });

export const addDays = (day: string, count: number): string => toDay(parseDay(day) + count * DAY);
export const daysBetween = (from: string, to: string): number => (parseDay(to) - parseDay(from)) / DAY;
export const weekdayOf = (day: string): number => new Date(parseDay(day)).getUTCDay();

/** Monday to Friday. We know nothing about holidays. The day `count` business days after `day`, which may be a weekend itself. */
export function addBusinessDays(day: string, count: number): string {
  let found = day;
  for (let left = count; left > 0;) {
    found = addDays(found, 1);
    if (![0, 6].includes(weekdayOf(found))) left--;
  }
  return found;
}

/** The first day of the week that holds `day`. `firstWeekday` is 0 for Sunday, 1 for Monday. */
export const weekStart = (day: string, firstWeekday: number): string => addDays(day, -((weekdayOf(day) - firstWeekday + 7) % 7));

// Some versions of Intl put a narrow space before AM and PM.
const plain = (text: string): string => text.replaceAll(/[\u202f\u00a0]/g, " ");

/** "Mar 1, 2027" */
export function formatDay(day: string): string {
  return plain(formatter("UTC", "day", { year: "numeric", month: "short", day: "numeric" }).format(parseDay(day)));
}

/** "ET" in both summer and winter. A place without a US-style short name keeps the one Intl gives it. */
export function zoneLabel(zone: string, instant: Date): string {
  const part = (style: "shortGeneric" | "short") =>
    formatter(zone, style, { timeZoneName: style }).formatToParts(instant).find((p) => p.type === "timeZoneName")!.value;
  const generic = part("shortGeneric");
  return /^[A-Z]{2,5}$/.test(generic) ? generic : part("short");
}

/** "6:00 AM ET" */
export function formatTime(instant: Date, zone: string): string {
  const time = plain(formatter(zone, "time", { hour: "numeric", minute: "2-digit", hourCycle: "h12" }).format(instant));
  return `${time} ${zoneLabel(zone, instant)}`;
}

/** "9:00 AM" for "09:00" */
export const clockWords = (clock: string): string => plain(formatter("UTC", "clock", { hour: "numeric", minute: "2-digit", hourCycle: "h12" }).format(new Date(`2027-01-01T${clock}:00Z`)));

/** "Mar 1, 2027, 6:00 AM ET" */
export const formatDateTime = (instant: Date, zone: string): string => `${formatDay(localDay(instant, zone))}, ${formatTime(instant, zone)}`;
