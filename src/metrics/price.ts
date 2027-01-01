// What a year costs for a plan that is sold by use. All of it in whole cents
// (the smallest unit of the workspace's money) and in whole numbers of any
// length, so nothing is lost to rounding until the last step. The screen works
// it out as someone types, so this file must not touch the database.
import { z } from "zod";

const amount = (what: string) => z.number(`Enter ${what}.`).int(`Enter ${what} without parts of a cent.`).max(1e11, "That amount is too large.");
const whole = (what: string) => z.number(`Enter ${what} as a whole number.`).int(`Enter ${what} as a whole number.`).max(1e12, "That number is too large.");
const name = (what: string) => z.string(`Enter ${what}.`).trim().min(1, `Enter ${what}.`).max(60, "Use 60 characters or fewer.");

/** The details of a price fact that the calculator can follow. `sold_by` marks it: any other price keeps the details it has, in whatever form. */
export const planShape = z.strictObject({
  sold_by: z.literal("use"),
  plan: name("the plan's name"),
  cents_per_month: amount("the price for each month").min(0, "Enter 0 or more.").optional(),
  cents_per_year: amount("the price for each year").min(0, "Enter 0 or more.").optional(),
  /** What use is counted in, such as "credit". */
  unit: name("what use is counted in"),
  units_included: whole("how many are included each month").min(0, "Enter 0 or more."),
  /** Extra use is sold in blocks of `units_per_extra`, and a block that is started costs the whole price. Without these two, the plan can't go over what it includes. */
  cents_extra: amount("the price of extra use").min(1, "Enter a price above zero.").optional(),
  units_per_extra: whole("how many that price buys").min(1, "Enter 1 or more.").optional(),
  /** The kinds of work a customer does, and how many units one piece of each takes, in the same order. Without them, work is counted in the unit itself. */
  work: z.array(name("the kind of work")).min(1).max(20, "Use 20 kinds of work or fewer.").optional(),
  weights: z.array(whole("how many one takes").min(1, "Enter 1 or more.").max(1e6, "That number is too large.")).optional(),
}).superRefine((plan, { addIssue }) => {
  const wrong = (path: string, message: string) => addIssue({ code: "custom", path: [path], message });
  if ((plan.cents_per_month === undefined) === (plan.cents_per_year === undefined)) wrong("cents_per_month", "Enter one price: for each month or for each year.");
  if ((plan.cents_extra === undefined) !== (plan.units_per_extra === undefined)) wrong("cents_extra", "For extra use, enter both the price and how many it buys. Leave both empty if there is none.");
  if ((plan.work?.length ?? 0) !== (plan.weights?.length ?? 0)) wrong("work", "Give each kind of work one number.");
  if (plan.work && new Set(plan.work.map(same)).size < plan.work.length) wrong("work", "Name each kind of work once.");
});
export type Plan = z.output<typeof planShape>;

const same = (text: string) => text.trim().toLowerCase();
const workOf = (plan: Plan): [name: string, weight: number][] => (plan.work ? plan.work.map((one, i) => [one, plan.weights![i]!]) : [[plan.unit, 1]]);
/** What someone can type a volume for: every kind of work in any of the plans, each once. */
export function kindsOf(plans: readonly Plan[]): string[] {
  const kinds = new Map<string, string>();
  for (const [one] of plans.flatMap(workOf)) if (!kinds.has(same(one))) kinds.set(same(one), one);
  return [...kinds.values()];
}

export const MOST_VOLUME = 1_000_000_000;
/** "1,200" as 1200. It says so when it can't read something, and never guesses. An empty field is none. */
export function readVolume(typed: string): { value: number } | { problem: string } {
  const text = typed.trim();
  if (text === "") return { value: 0 };
  if (!/^(\d+|\d{1,3}(,\d{3})+)$/.test(text)) return { problem: "Enter a whole number, such as 1,200." };
  const value = Number(text.replaceAll(",", ""));
  return value > MOST_VOLUME ? { problem: "Enter 1,000,000,000 or less." } : { value };
}

export type Cost =
  /** `each`: what `per` pieces of this work cost, on average over the year. */
  | { can: true; yearly: number; base: number; extra: number; unitsAMonth: number; overAMonth: number; blocksAMonth: number; each: { work: string; per: number; cents: number }[] }
  | { can: false; why: "no_weight"; work: string }
  | { can: false; why: "over_allowance"; unitsAMonth: number }
  | { can: false; why: "too_large" };

const divideUp = (a: bigint, b: bigint) => (a + b - 1n) / b;
const divideNear = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);
const isSafe = (value: bigint) => value <= BigInt(Number.MAX_SAFE_INTEGER);

/** A year of twelve even months. `volumes` is for each month, by kind of work. */
export function yearOf(plan: Plan, volumes: ReadonlyMap<string, number>): Cost {
  const weights = new Map(workOf(plan).map(([one, weight]) => [same(one), weight]));
  const used = [...volumes].filter(([, volume]) => volume > 0);
  let units = 0n;
  for (const [work, volume] of used) {
    const weight = weights.get(same(work));
    if (weight === undefined) return { can: false, why: "no_weight", work };
    units += BigInt(volume) * BigInt(weight);
  }
  if (!isSafe(units)) return { can: false, why: "too_large" };
  const included = BigInt(plan.units_included);
  const over = units > included ? units - included : 0n;
  if (over > 0n && plan.cents_extra === undefined) return { can: false, why: "over_allowance", unitsAMonth: Number(units) };
  const blocks = over > 0n ? divideUp(over, BigInt(plan.units_per_extra!)) : 0n;
  const extra = 12n * blocks * BigInt(plan.cents_extra ?? 0);
  const base = plan.cents_per_year !== undefined ? BigInt(plan.cents_per_year) : 12n * BigInt(plan.cents_per_month!);
  const yearly = base + extra;
  if (!isSafe(yearly)) return { can: false, why: "too_large" };
  return {
    can: true, yearly: Number(yearly), base: Number(base), extra: Number(extra), unitsAMonth: Number(units), overAMonth: Number(over), blocksAMonth: Number(blocks),
    // Work that takes more units carries more of the cost.
    each: used.map(([work]) => ({ work, ...perPiece(yearly * BigInt(weights.get(same(work))!), 12n * units) })),
  };
}

/** One piece can cost less than a cent, so this goes up to 10, 100 and so on until the price has three digits. */
function perPiece(cost: bigint, pieces: bigint): { per: number; cents: number } {
  let per = 1n;
  while (per < 1_000_000n && cost > 0n && divideNear(cost * per, pieces) < 100n) per *= 10n;
  return { per: Number(per), cents: Number(divideNear(cost * per, pieces)) };
}

/** The cheapest first. Of two that cost the same, the one that includes more. Those without a cost come last. */
export function comparePlans<T extends { plan: Plan }>(plans: readonly T[], volumes: ReadonlyMap<string, number>): (T & { cost: Cost })[] {
  const yearly = (cost: Cost) => (cost.can ? cost.yearly : Infinity);
  return plans.map((one) => ({ ...one, cost: yearOf(one.plan, volumes) }))
    .sort((a, b) => (yearly(a.cost) === yearly(b.cost) ? b.plan.units_included - a.plan.units_included : yearly(a.cost) - yearly(b.cost)) || a.plan.plan.localeCompare(b.plan.plan));
}
