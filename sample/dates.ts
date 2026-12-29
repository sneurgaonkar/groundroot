// Days and times for the sample only. A day is "YYYY-MM-DD" in the workspace's
// time zone, and an instant is a UTC Date.
const DAY_MS = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** What a clock on the wall in this zone shows, as if it were UTC. */
function wallClock(instant: number, timeZone: string): number {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formats.set(timeZone, format);
  }
  const part = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, value]));
  return Date.parse(`${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}Z`);
}

export const localDay = (instant: Date, timeZone: string): string => new Date(wallClock(instant.getTime(), timeZone)).toISOString().slice(0, 10);
export const addDays = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS;
export const mondayOf = (day: string): string => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

/**
 * Turns a day and minutes after midnight into an instant. It uses the zone's
 * offset at noon that day, so it is right for any time after the night's
 * daylight saving change. The sample has nothing earlier than 7 AM.
 */
export function clock(timeZone: string): (day: string, minutes: number) => Date {
  const offsets = new Map<string, number>();
  return (day, minutes) => {
    const midnight = Date.parse(day);
    let offset = offsets.get(day);
    if (offset === undefined) {
      const noon = midnight + DAY_MS / 2;
      const guess = noon - (wallClock(noon, timeZone) - noon);
      offset = wallClock(guess, timeZone) - guess;
      offsets.set(day, offset);
    }
    return new Date(midnight + minutes * 60_000 - offset);
  };
}
