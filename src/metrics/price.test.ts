import { describe, expect, test } from "vitest";
import { comparePlans, kindsOf, planShape, readVolume, yearOf, type Plan } from "./price.ts";

const plan = (more: Partial<Plan> = {}): Plan => planShape.parse({ sold_by: "use", plan: "Team", cents_per_month: 9900, unit: "credit", units_included: 1000, cents_extra: 500, units_per_extra: 100, ...more });
const at = (volume: number, more: Partial<Plan> = {}, work = "credit") => yearOf(plan(more), new Map([[work, volume]]));

describe("the year", () => {
  test("costs the same up to the allowance, and one block more from the first unit over it", () => {
    expect([at(1), at(999), at(1000)].map((cost) => cost.can && cost.yearly)).toEqual([118_800, 118_800, 118_800]);
    expect(at(1001)).toMatchObject({ can: true, base: 118_800, extra: 6000, yearly: 124_800, overAMonth: 1, blocksAMonth: 1 });
    expect(at(1100)).toMatchObject({ blocksAMonth: 1 });
    expect(at(1101)).toMatchObject({ blocksAMonth: 2, extra: 12_000 });
  });
  test("a price for each year isn't taken twelve times", () => {
    expect(at(10, { cents_per_month: undefined, cents_per_year: 99_999 })).toMatchObject({ base: 99_999, yearly: 99_999 });
    expect(at(1001, { cents_per_month: undefined, cents_per_year: 99_999 })).toMatchObject({ yearly: 105_999 });
  });
  test("without a price for extra use, it can't go over what is included", () => {
    const closed = { cents_extra: undefined, units_per_extra: undefined };
    expect(at(1000, closed).can).toBe(true);
    expect(at(1001, closed)).toEqual({ can: false, why: "over_allowance", unitsAMonth: 1001 });
  });
  test("nothing included, and a free plan", () => {
    expect(at(1, { units_included: 0, cents_per_month: 0 })).toMatchObject({ yearly: 6000, each: [{ work: "credit", per: 1, cents: 500 }] });
    expect(at(10, { cents_per_month: 0 })).toMatchObject({ yearly: 0, each: [{ cents: 0 }] });
  });
  test("heavier work takes more of the allowance and carries more of the cost", () => {
    const kinds = { work: ["Text", "Call minute"], weights: [1, 10] };
    const cost = yearOf(plan(kinds), new Map([["Text", 100], ["Call minute", 90]]));
    expect(cost).toMatchObject({ unitsAMonth: 1000, extra: 0, each: [{ work: "Text", per: 100, cents: 990 }, { work: "Call minute", per: 10, cents: 990 }] });
  });
  test("work that a plan has no number for isn't guessed", () => {
    expect(at(5, {}, "Fax")).toEqual({ can: false, why: "no_weight", work: "Fax" });
    expect(at(0, {}, "Fax").can).toBe(true);
    expect(at(5, {}, "CREDIT").can).toBe(true);
  });
  test("large numbers stay exact, and what is too large says so", () => {
    expect(yearOf(plan({ units_included: 0, cents_extra: 7, units_per_extra: 3 }), new Map([["credit", 1_000_000_000]]))).toMatchObject({ yearly: 118_800 + 12 * 7 * 333_333_334 });
    expect(yearOf(plan({ units_included: 0, cents_extra: 1e11, units_per_extra: 1 }), new Map([["credit", 1_000_000_000]]))).toEqual({ can: false, why: "too_large" });
    expect(yearOf(plan({ work: ["a"], weights: [1e6], units_included: 0, units_per_extra: 1e6 }), new Map([["a", 1_000_000_000]])).can).toBe(true);
  });
  test("a piece that costs less than a cent is given for more of them, rounded once", () => {
    expect(at(1_000_000, { units_included: 1_000_000 })).toMatchObject({ each: [{ per: 100_000, cents: 990 }] });
    expect(at(3, { cents_per_month: 1000 })).toMatchObject({ each: [{ per: 1, cents: 333 }] });
    expect(at(6, { cents_per_month: 1000 })).toMatchObject({ each: [{ per: 1, cents: 167 }] });
  });
});

test("the cheapest plan is first, a tie goes to the larger one, and what can't be compared is last", () => {
  const small = plan({ plan: "Small", cents_per_month: 1000, units_included: 100, cents_extra: 1000, units_per_extra: 100 });
  const large = plan({ plan: "Large", cents_per_month: 5000, units_included: 1000 });
  const closed = plan({ plan: "Closed", cents_per_month: 1, units_included: 1, cents_extra: undefined, units_per_extra: undefined });
  const order = (volume: number) => comparePlans([{ plan: closed }, { plan: small }, { plan: large }], new Map([["credit", volume]])).map((one) => one.plan.plan);
  expect(order(100)).toEqual(["Small", "Large", "Closed"]);
  expect(order(500)).toEqual(["Large", "Small", "Closed"]);
  expect(order(501)).toEqual(["Large", "Small", "Closed"]);
  expect(order(400)).toEqual(["Small", "Large", "Closed"]);
  expect(order(1)).toEqual(["Closed", "Small", "Large"]);
});

test("each kind of work is asked for once", () => {
  expect(kindsOf([plan({ work: ["Text", "Call"], weights: [1, 2] }), plan({ work: ["text", "call", "Email"], weights: [1, 2, 1] }), plan()])).toEqual(["Text", "Call", "Email", "credit"]);
});

test("a volume that can't be read is refused, never guessed", () => {
  for (const [typed, value] of [["", 0], [" 1200 ", 1200], ["1,200", 1200], ["1,000,000,000", 1_000_000_000], ["007", 7]] as const) expect(readVolume(typed)).toEqual({ value });
  for (const typed of ["1.5", "1.200", "-3", "12k", "1,20", "1 200", "ten", "1e3", "٣", "1,000,000,001"]) expect(readVolume(typed), typed).toHaveProperty("problem");
});

test("a plan needs one price, both halves of the extra price, and a number for each kind of work", () => {
  const raw = { sold_by: "use", plan: "Team", cents_per_month: 9900, unit: "credit", units_included: 1000 };
  expect(planShape.safeParse(raw).success).toBe(true);
  for (const wrong of [
    { cents_per_year: 100 }, { cents_per_month: undefined }, { cents_per_month: 99.5 }, { cents_per_month: -1 }, { cents_extra: 5 }, { units_per_extra: 5 }, { cents_extra: 0, units_per_extra: 5 }, { cents_extra: 5, units_per_extra: 0 },
    { units_included: 1.5 }, { units_included: -1 }, { unit: " " }, { plan: "" }, { work: ["a"] }, { weights: [1] }, { work: ["a", "A"], weights: [1, 1] }, { work: ["a"], weights: [0] }, { work: ["a"], weights: [1.5] }, { colour: "red" },
  ]) expect(planShape.safeParse({ ...raw, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
});
