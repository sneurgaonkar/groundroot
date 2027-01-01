// The time zones of a calendar file. Most name one that every computer knows,
// such as America/New_York. Outlook uses names of its own and explains them in
// the same file.
import { occurrences, type Rule } from "./repeat.ts";

/** When the clocks change to this offset. All in wall time and milliseconds. */
export type ClockChange = { start: number; before: number; after: number; rule: Rule | null };
/** Turns a wall time into a real moment. */
export type ToInstant = (wall: number) => number;

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatFor(zone: string): Intl.DateTimeFormat | null {
  if (!formats.has(zone)) {
    let format: Intl.DateTimeFormat | null = null;
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: zone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch {
      // Not a name this computer knows. The caller looks for the file's own description.
    }
    formats.set(zone, format);
  }
  return formats.get(zone)!;
}
function wallTime(format: Intl.DateTimeFormat, instant: number): number {
  const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** An hour that is skipped moves forward, and one that comes twice means the first. */
function byName(format: Intl.DateTimeFormat): ToInstant {
  return (wall) => {
    const [early, late] = [wall - 86_400_000, wall + 86_400_000].map((near) => wall - (wallTime(format, near) - near)) as [number, number];
    const fits = [early, late].filter((time) => wallTime(format, time) === wall);
    return fits.length > 0 ? Math.min(...fits) : early;
  };
}

const YEAR = 366 * 86_400_000;
function byDescription(changes: readonly ClockChange[]): ToInstant {
  return (wall) => {
    let latest: { at: number; offset: number } | null = null;
    for (const { start, after, rule } of changes) {
      if (start > wall) continue;
      const at = rule ? occurrences(rule, start, wall - 2 * YEAR, wall).at(-1) ?? start : start;
      if (!latest || at > latest.at) latest = { at, offset: after };
    }
    return wall - (latest?.offset ?? changes[0]!.before);
  };
}

/** null for a zone that nobody explains. Without a name it is the zone of whoever looks. */
export function zoneOf(name: string | undefined, described: ReadonlyMap<string, readonly ClockChange[]>, fallback: string): ToInstant | null {
  if (name === undefined) return byName(formatFor(fallback)!);
  // Some apps put their own name in front, such as /example.com/America/New_York.
  const known = formatFor(name) ?? (/([A-Z]\w+\/[\w/+-]+)$/.test(name) ? formatFor(/([A-Z]\w+\/[\w/+-]+)$/.exec(name)![1]!) : null);
  if (known) return byName(known);
  const changes = described.get(name);
  return changes && changes.length > 0 ? byDescription(changes) : null;
}
