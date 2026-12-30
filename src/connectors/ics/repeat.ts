// When a repeating event happens, from the rule in a calendar file (RFC 5545).
// Times here are "wall times": what the clock on the wall shows, written as if
// it were UTC. zones.ts turns them into real moments.
const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** No calendar needs more, and a made-up file must not keep us busy. */
const MOST_ROUNDS = 20_000;

type Weekday = { weekday: number; /** 2 is the second in the month, -1 the last, and 0 every one. */ nth: number };
export type Rule = {
  every: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"; interval: number; count: number | null;
  /** The last moment, as a wall time, or as a real one if it says so. */
  until: { time: number; isInstant: boolean } | null;
  weekdays: Weekday[]; monthDays: number[]; months: number[]; positions: number[]; weekStart: number;
};

/** The text of a time, such as 20270301T150000Z or 20270301. null if it isn't one. */
export function readTime(value: string): { time: number; isInstant: boolean; isDay: boolean } | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour = 0, minute = 0, second = 0] = match.slice(1, 7).map((part) => (part === undefined ? undefined : Number(part)));
  const time = Date.UTC(year!, month! - 1, day!, hour, minute, second);
  return Number.isNaN(time) || month! < 1 || month! > 12 || new Date(time).getUTCMonth() !== month! - 1 ? null : { time, isInstant: match[7] === "Z", isDay: match[4] === undefined };
}

/** null for a rule we don't know, so that nobody gets a meeting on a wrong day. */
export function readRule(text: string): Rule | null {
  const parts = new Map(text.toUpperCase().split(";").filter(Boolean).map((part) => part.split("=", 2) as [string, string]));
  const known = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"];
  if ([...parts.keys()].some((name) => !known.includes(name))) return null;
  const numbers = (name: string, low: number, high: number) => (parts.get(name)?.split(",") ?? []).map(Number).map((one) => (Number.isInteger(one) && one !== 0 && one >= low && one <= high ? one : NaN));
  const every = parts.get("FREQ") as Rule["every"];
  const [interval = 1] = numbers("INTERVAL", 1, 10_000);
  const [count = null] = numbers("COUNT", 1, 1_000_000);
  const until = parts.has("UNTIL") ? readTime(parts.get("UNTIL")!) : null;
  const weekdays = (parts.get("BYDAY")?.split(",") ?? []).map((one): Weekday => {
    const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(one);
    return { weekday: match ? WEEKDAYS.indexOf(match[2]!) : NaN, nth: Number(match?.[1] ?? 0) };
  });
  const [monthDays, months, positions] = [numbers("BYMONTHDAY", -31, 31), numbers("BYMONTH", 1, 12), numbers("BYSETPOS", -366, 366)];
  const weekStart = WEEKDAYS.indexOf(parts.get("WKST") ?? "MO");
  const fits = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(every) && weekStart >= 0 && (until !== null || !parts.has("UNTIL"))
    && ![interval, count ?? 1, ...monthDays, ...months, ...positions, ...weekdays.map((one) => one.weekday)].some(Number.isNaN)
    // "The 20th Monday of the year" is a form that no calendar app writes.
    && (every === "MONTHLY" || (every === "YEARLY" && months.length > 0) || weekdays.every((one) => one.nth === 0)) && !(every === "YEARLY" && weekdays.length > 0 && months.length === 0);
  // A last day counts as a whole.
  return fits ? { every, interval, count, until: until && { time: until.isDay ? until.time + DAY - 1 : until.time, isInstant: until.isInstant }, weekdays, monthDays, months, positions, weekStart } : null;
}

const weekdayOf = (time: number) => new Date(time).getUTCDay();

/** The days that a rule picks in one month. */
function daysInMonth(rule: Rule, month: number, startDay: number): number[] {
  const first = Date.UTC(1970, month, 1);
  const length = (Date.UTC(1970, month + 1, 1) - first) / DAY;
  const all = Array.from({ length }, (_, i) => first + i * DAY);
  if (rule.weekdays.length === 0 && rule.monthDays.length === 0) return all.slice(startDay - 1, startDay); // empty in a shorter month
  return all.filter((time, i) => {
    const inList = rule.monthDays.length === 0 || rule.monthDays.some((day) => (day > 0 ? day === i + 1 : length + day === i));
    const right = rule.weekdays.length === 0 || rule.weekdays.some(({ weekday, nth }) => weekday === weekdayOf(time) && (nth === 0 || (nth > 0 ? Math.floor(i / 7) + 1 === nth : Math.floor((length - 1 - i) / 7) + 1 === -nth)));
    return inList && right;
  });
}

/** The days of one round: one day, week, month or year after the start, by `n` intervals. */
function round(rule: Rule, start: number, n: number): { from: number; days: number[] } {
  const startDay = Math.floor(start / DAY) * DAY;
  const date = new Date(start);
  const inMonths = (time: number) => rule.months.length === 0 || rule.months.includes(new Date(time).getUTCMonth() + 1);
  if (rule.every === "DAILY") {
    const day = startDay + n * rule.interval * DAY;
    const dayOfMonth = new Date(day).getUTCDate();
    const length = new Date(Date.UTC(new Date(day).getUTCFullYear(), new Date(day).getUTCMonth() + 1, 0)).getUTCDate();
    const fits = inMonths(day) && (rule.weekdays.length === 0 || rule.weekdays.some((one) => one.weekday === weekdayOf(day))) && (rule.monthDays.length === 0 || rule.monthDays.some((one) => (one > 0 ? one : length + one + 1) === dayOfMonth));
    return { from: day, days: fits ? [day] : [] };
  }
  if (rule.every === "WEEKLY") {
    const week = startDay - ((weekdayOf(start) - rule.weekStart + 7) % 7) * DAY + n * rule.interval * 7 * DAY;
    const wanted = rule.weekdays.length > 0 ? rule.weekdays.map((one) => one.weekday) : [weekdayOf(start)];
    return { from: week, days: Array.from({ length: 7 }, (_, i) => week + i * DAY).filter((day) => wanted.includes(weekdayOf(day)) && inMonths(day)) };
  }
  if (rule.every === "MONTHLY") {
    const month = (date.getUTCFullYear() - 1970) * 12 + date.getUTCMonth() + n * rule.interval;
    return { from: Date.UTC(1970, month, 1), days: inMonths(Date.UTC(1970, month, 1)) ? daysInMonth(rule, month, date.getUTCDate()) : [] };
  }
  const year = date.getUTCFullYear() - 1970 + n * rule.interval;
  const months = rule.months.length > 0 ? [...rule.months].sort((a, b) => a - b) : rule.monthDays.length > 0 ? Array.from({ length: 12 }, (_, i) => i + 1) : [date.getUTCMonth() + 1];
  return { from: Date.UTC(1970, year * 12, 1), days: months.flatMap((month) => daysInMonth(rule, year * 12 + month - 1, date.getUTCDate())) };
}

const LONGEST = { DAILY: DAY, WEEKLY: 7 * DAY, MONTHLY: 31 * DAY, YEARLY: 366 * DAY } as const;

/** Every time it happens from `from` up to and including `to`, all as wall times. `toInstant` is only needed for a rule that ends at a real moment. */
export function occurrences(rule: Rule, start: number, from: number, to: number, toInstant: (wall: number) => number = (wall) => wall): number[] {
  const found: number[] = [];
  const clock = start - Math.floor(start / DAY) * DAY;
  // Without a count nothing before `from` matters, so an old event starts close to it. The longest round is a safe measure.
  const first = rule.count === null ? Math.max(0, Math.floor((from - start) / (LONGEST[rule.every] * rule.interval)) - 1) : 0;
  let left = rule.count ?? Infinity;
  for (let n = first; n < first + MOST_ROUNDS; n++) {
    const { from: begins, days } = round(rule, start, n);
    if (begins > to) break;
    const picked = rule.positions.length === 0 ? days : days.filter((_, i) => rule.positions.some((at) => (at > 0 ? at - 1 : days.length + at) === i));
    let times = picked.map((day) => day + clock).filter((time) => time >= start);
    // The first one always counts, even if the rule itself would skip it.
    if (n === 0 && times[0] !== start) times = [start, ...times];
    for (const time of times) {
      if (rule.until && (rule.until.isInstant ? toInstant(time) : time) > rule.until.time) return found;
      if (time > to) return found;
      if (time >= from) found.push(time);
      if (--left <= 0) return found;
    }
  }
  return found;
}
