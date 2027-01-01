// What a target's fact may hold, which number it belongs to, and which one
// counts when several are approved. The Brain's page uses these rules too, so
// nothing here may touch the database. The counting is in targets.ts.
import { z } from "zod";
import { addDays, daysBetween } from "../core/dates.ts";
import { METRICS, type MetricId, type Period } from "./types.ts";

/** The numbers that can have a target: their days add up, and more of it is better. Titles as in definitions.ts, which the browser can't load. */
export const TARGETED = {
  leads: { title: "New leads", unit: "count" }, qualified_leads: { title: "Qualified leads", unit: "count" },
  deals_created: { title: "Deals created", unit: "count" }, deals_created_value: { title: "Value of new deals", unit: "money" }, won_revenue: { title: "Won revenue", unit: "money" },
  sessions: { title: "Visits", unit: "count" }, key_events: { title: "Key actions", unit: "count" },
  brand_clicks: { title: "Search clicks with your name", unit: "count" }, non_brand_clicks: { title: "Other search clicks", unit: "count" },
} as const satisfies Partial<Record<MetricId, { title: string; unit: "count" | "money" }>>;
export type Targeted = keyof typeof TARGETED;
export const TARGETED_IDS = Object.keys(TARGETED) as Targeted[];
const isTargeted = (name: string): name is Targeted => Object.hasOwn(TARGETED, name);

const LONGEST_DAYS = 731;
const goal = z.number("Enter a number.").int("Enter a whole number.").positive("Enter a number above zero.").max(1e13, "That number is too large.");
const days = { from: z.iso.date("Pick a first day."), to: z.iso.date("Pick a last day.") };
/** A day that doesn't exist has its own message, so it isn't measured here. */
const isDay = (day: string) => z.iso.date().safeParse(day).success;
const inOrder = ({ from, to }: Period) => !isDay(from) || !isDay(to) || (from <= to && daysBetween(from, to) < LONGEST_DAYS);
const ORDER = { path: ["to"], message: "Pick a last day that isn't before the first one, at most two years later." };
/** A count, or money in whole minor units: for every month, for every quarter of the fiscal year, or once for the days from `from` to `to`. */
export const targetShape = z.union([
  z.strictObject({ per_month: goal }), z.strictObject({ cents_per_month: goal }),
  z.strictObject({ per_quarter: goal }), z.strictObject({ cents_per_quarter: goal }),
  z.strictObject({ in_all: goal, ...days }).refine(inOrder, ORDER), z.strictObject({ cents_in_all: goal, ...days }).refine(inOrder, ORDER),
]);

export type Length = "month" | "quarter" | "days";
export type Goal = { amount: number; unit: "count" | "money"; length: Length; /** Only for "days". */ days: Period | null };
/** What the value says, whatever the fact is called. Null for one we can't read. */
export function goalOf(value: unknown): Goal | null {
  const read = targetShape.safeParse(value).data;
  if (!read) return null;
  const amount = Object.values(read).find((one) => typeof one === "number")!;
  const unit = Object.keys(read).some((name) => name.startsWith("cents_")) ? "money" : "count";
  return "from" in read ? { amount, unit, length: "days", days: { from: read.from, to: read.to } } : { amount, unit, length: "per_month" in read || "cents_per_month" in read ? "month" : "quarter", days: null };
}

const ENDS = /^target\.(.+?)(?:_(quarter)|_(\d{4}_\d{2}_\d{2})_to_(\d{4}_\d{2}_\d{2}))?$/;
/** "target.leads_quarter" is about New leads, and its name says how long it is for. A name without an end leaves that to the value. */
export function readTargetKey(key: string): { name: string; length: "quarter" | "days" | null; days: Period | null } {
  const [, name = "", quarter, from, to] = ENDS.exec(key) ?? [];
  return { name, length: quarter ? "quarter" : from ? "days" : null, days: from && to ? { from: from.replaceAll("_", "-"), to: to.replaceAll("_", "-") } : null };
}
export const targetKey = (id: Targeted, length: Length, days: Period | null): string =>
  `target.${id}${length === "quarter" ? "_quarter" : length === "days" && days ? `_${days.from}_to_${days.to}`.replaceAll("-", "_") : ""}`;

/** Which number it is a target for, or why it can't be counted. */
export function targetFor(key: string, value: unknown): { id: Targeted; goal: Goal } | { problem: string; /** The name fits a number, so only the details are wrong. */ named: boolean } {
  const { name, length, days: named } = readTargetKey(key);
  const no = (problem: string, fits = true) => ({ problem, named: fits });
  if (!isTargeted(name)) {
    return no((METRICS as readonly string[]).includes(name) ? "Groundroot can't show a target for this number. Its days don't add up, or more of it isn't better." : "No number goes by this name. To see it next to a number, add a target and pick the number from the list.", false);
  }
  const goal = goalOf(value), { title, unit } = TARGETED[name];
  if (!goal) return no("These details aren't in a form that Groundroot can count by.");
  if (goal.unit !== unit) return no(unit === "count" ? `${title} is a number and not an amount of money, so the target has to be one too.` : `${title} is an amount of money, so the target has to be one too.`);
  if (length !== null && (goal.length !== length || goal.days?.from !== named?.from || goal.days?.to !== named?.to)) return no("The name of this target says how long it is for, and its details say something else. Add a new target for other days, and retire this one.");
  return { id: name, goal };
}

/** The first day of the quarter of the fiscal year that `day` is in. */
export function quarterStart(day: string, startMonth: number): string {
  const month = Number(day.slice(5, 7)), back = (month - startMonth + 12) % 3;
  return new Date(Date.UTC(Number(day.slice(0, 4)), month - 1 - back, 1)).toISOString().slice(0, 10);
}
const monthsOn = (first: string, count: number): string => addDays(new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1 + count, 1)).toISOString().slice(0, 10), -1);
const monthOf = (day: string): Period => { const from = `${day.slice(0, 7)}-01`; return { from, to: monthsOn(from, 1) }; };
const quarterOf = (day: string, startMonth: number): Period => { const from = quarterStart(day, startMonth); return { from, to: monthsOn(from, 3) }; };
/** The days that the target is about on `day`. Null if it is for other days. */
export function daysOf({ length, days: own }: Goal, day: string, startMonth: number): Period | null {
  if (length === "month") return monthOf(day);
  if (length === "quarter") return quarterOf(day, startMonth);
  return own && own.from <= day && day <= own.to ? own : null;
}
const same = (a: Period, b: Period) => a.from === b.from && a.to === b.to;
/** What to call these days in a sentence. */
export const wordFor = (period: Period, startMonth: number): "month" | "quarter" | "period" =>
  same(period, monthOf(period.from)) ? "month" : same(period, quarterOf(period.from, startMonth)) ? "quarter" : "period";

type Row = { key: string; value: unknown };
export type Picked<T extends Row> = { id: Targeted; fact: T; goal: Goal; period: Period };
/**
 * The one target that counts for each number on `day`. The one for the longest
 * time wins, so a quarter counts and not its months, and no page can show two
 * goals. For the same days, one for just those days goes before one for every
 * month or quarter.
 */
export function pickTargets<T extends Row>(approved: readonly T[], day: string, startMonth: number): Map<Targeted, Picked<T>> {
  const found = new Map<Targeted, Picked<T>>();
  const length = ({ period }: Picked<T>) => daysBetween(period.from, period.to);
  const before = (a: Picked<T>, b: Picked<T>) => length(b) - length(a) || Number(a.goal.days === null) - Number(b.goal.days === null) || (a.fact.key < b.fact.key ? -1 : 1);
  for (const fact of approved) {
    const read = targetFor(fact.key, fact.value);
    const period = "problem" in read ? null : daysOf(read.goal, day, startMonth);
    if ("problem" in read || !period) continue;
    const mine = { ...read, fact, period }, other = found.get(read.id);
    if (!other || before(mine, other) < 0) found.set(read.id, mine);
  }
  return found;
}

/** Why no page shows this approved target on `day`. Null when it shows. `other` is the key of the one that counts in its place. */
export function whyNotShown(fact: Row, approved: readonly Row[], day: string, startMonth: number): { state: "uncounted" | "past" | "later" | "other"; say: string; other?: string } | null {
  const read = targetFor(fact.key, fact.value);
  if ("problem" in read) return { state: "uncounted", say: read.problem };
  const { days: own } = read.goal;
  if (own && day > own.to) return { state: "past", say: "Its days are over, so no page shows it anymore." };
  if (own && day < own.from) return { state: "later", say: "Its days haven't begun, so no page shows it yet." };
  const winner = pickTargets(approved, day, startMonth).get(read.id);
  return winner && winner.fact.key !== fact.key ? { state: "other", say: "Pages show another target for this number now, because the one for the longest time counts.", other: winner.fact.key } : null;
}
