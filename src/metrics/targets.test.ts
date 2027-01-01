import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { facts, leads, sources, workspace } from "../db/schema.ts";
import { openDb } from "../db/index.ts";
import { CATALOG } from "./definitions.ts";
import { readMetric, readTargets, type MetricsContext } from "./index.ts";
import { pickTargets, targetFor, targetKey, TARGETED, TARGETED_IDS, whyNotShown } from "./target-rules.ts";
import { sayTarget } from "./targets.ts";

const db = openDb(env);
// 10 AM in New York, on a day in the middle of the first quarter.
const NOW = new Date("2027-02-15T15:00:00Z");
const goal = (key: string, value: Record<string, string | number>, more: Partial<typeof facts.$inferInsert> = {}) =>
  db.insert(facts).values({ id: `own-${key}`, key, type: "target", statement: `About ${key}.`, valueJson: value, status: "approved", ...more });

test("the list of numbers that can have a target says the same as the definitions", () => {
  for (const id of TARGETED_IDS) {
    expect(TARGETED[id]).toEqual({ title: CATALOG[id].title, unit: CATALOG[id].unit });
    expect(CATALOG[id].better, id).toBe("up");
  }
});

describe("which number a target is for", () => {
  test.each([
    ["target.leads", { per_month: 5 }, "leads"], ["target.deals_created", { per_month: 5 }, "deals_created"], ["target.deals_created_value", { cents_per_month: 5 }, "deals_created_value"],
    ["target.qualified_leads_quarter", { per_quarter: 5 }, "qualified_leads"], ["target.leads", { per_quarter: 5 }, "leads"],
    ["target.won_revenue_2027_01_01_to_2027_03_31", { cents_in_all: 5, from: "2027-01-01", to: "2027-03-31" }, "won_revenue"],
  ])("%s with %j", (key, value, id) => expect(targetFor(key, value)).toMatchObject({ id }));
  test.each([
    ["target.leads_from_ads", { per_month: 5 }, "No number goes by this name", false], ["target.open_pipeline", { cents_per_month: 5 }, "can't show a target", false],
    ["target.leads", { cents_per_month: 5 }, "New leads is a number", true], ["target.won_revenue", { per_month: 5 }, "amount of money", true], ["target.leads_quarter", { per_month: 5 }, "says how long", true],
    ["target.leads_2027_01_01_to_2027_03_31", { in_all: 5, from: "2027-01-01", to: "2027-02-28" }, "says how long", true], ["target.leads", null, "in a form", true],
  ])("not %s with %j", (key, value, says, named) => expect(targetFor(key, value)).toEqual({ problem: expect.stringContaining(says), named }));
  test("a name made here is read back", () => {
    for (const id of TARGETED_IDS) {
      const unit = TARGETED[id].unit === "money" ? "cents_" : "", days = { from: "2027-01-01", to: "2027-03-31" };
      for (const [key, value] of [[targetKey(id, "month", null), { [`${unit}per_month`]: 1 }], [targetKey(id, "quarter", null), { [`${unit}per_quarter`]: 1 }], [targetKey(id, "days", days), { [`${unit}in_all`]: 1, ...days }]] as const) expect(targetFor(key, value), key).toMatchObject({ id });
    }
  });
});

describe("which target counts", () => {
  const month = (m: string, last: string, amount: number) => ({ key: `target.leads_2027_${m}_01_to_2027_${m}_${last}`, value: { in_all: amount, from: `2027-${m}-01`, to: `2027-${m}-${last}` } });
  const quarter = { key: "target.leads_2027_01_01_to_2027_03_31", value: { in_all: 150, from: "2027-01-01", to: "2027-03-31" } };
  const months = [month("01", "31", 40), month("02", "28", 50), month("03", "31", 60)];
  const at = (list: { key: string; value: unknown }[], day: string) => pickTargets(list, day, 1).get("leads")?.goal.amount;
  test("a target for the quarter wins over those for its months, in any order and on each of its days", () => {
    for (const list of [[quarter, ...months], [...months, quarter]]) for (const day of ["2027-01-01", "2027-02-15", "2027-03-31"]) expect(at(list, day)).toBe(150);
    expect(["2027-01-31", "2027-02-01", "2027-03-31", "2027-04-01"].map((day) => at(months, day))).toEqual([40, 50, 60, undefined]);
  });
  test("for the same days, one for just those days goes before one for each quarter", () => {
    const each = { key: "target.leads_quarter", value: { per_quarter: 90 } };
    expect(at([each, quarter], "2027-02-15")).toBe(150);
    expect(at([each, quarter], "2027-04-01")).toBe(90);
  });
  test("a quarter is one of the fiscal year", () => {
    const [found] = pickTargets([{ key: "target.leads", value: { per_quarter: 90 } }], "2027-01-31", 2).values();
    expect(found!.period).toEqual({ from: "2026-11-01", to: "2027-01-31" });
  });
  test("the others say why no page shows them", () => {
    const all = [quarter, ...months], why = (fact: (typeof all)[number], day = "2027-02-15") => whyNotShown(fact, all, day, 1);
    expect(why(quarter)).toBeNull();
    expect(why(months[0]!)).toMatchObject({ state: "past" });
    expect(why(months[1]!)).toMatchObject({ state: "other", other: quarter.key });
    expect(why(months[2]!)).toMatchObject({ state: "later" });
    expect(whyNotShown({ key: "target.mood", value: { per_month: 1 } }, all, "2027-02-15", 1)).toMatchObject({ state: "uncounted" });
  });
});

test("the sentence never rounds up to a goal that isn't met, and never says what will be", () => {
  const say = (value: number | null, passed: number, goal = 1000) => sayTarget({ goal, value, passed, word: "quarter", write: String });
  expect(say(620, 0.7)).toBe("620 so far, 62% of the goal of 1000, with 70% of the quarter gone.");
  expect(say(999, 0.999)).toBe("999 so far, 99% of the goal of 1000, with 99% of the quarter gone.");
  expect(say(1, 0.0001)).toBe("1 so far, 1% of the goal of 1000, with 1% of the quarter gone.");
  expect(say(0, 1)).toBe("0 so far, 0% of the goal of 1000, with the quarter over.");
  expect(say(1319, 1)).toContain("131% of the goal");
  expect(say(null, 0.5)).toBe("The goal is 1000. We don't know yet how much of it is there.");
});

describe("next to the numbers of the sample company", () => {
  let ctx: MetricsContext;
  beforeEach(async () => {
    await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
    await loadSample(env, { timeZone: "America/New_York" }, NOW);
    ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
  });

  test("its target of 45 stands beside what there is this month", async () => {
    const { value } = await readMetric(ctx, "qualified_leads", { from: "2027-02-01", to: "2027-02-15" });
    const [found, ...more] = await readTargets(ctx);
    expect(more).toEqual([]);
    // Fourteen days and ten hours of twenty-eight days.
    expect(found).toMatchObject({ id: "qualified_leads", factKey: "target.qualified_leads", label: "February 2027", period: { from: "2027-02-01", to: "2027-02-28" }, goal: 45, value, share: value! / 45 });
    expect(found!.passed).toBeCloseTo((14 * 24 + 10) / (28 * 24), 6);
    expect(found!.say).toBe(`${value} so far, ${Math.round((value! / 45) * 100)}% of the goal of 45, with 51% of the month gone.`);
    expect(found!.notes.join()).not.toContain("isn't over");
  });

  test("a draft and a retired one change nothing, and a target for the quarter takes the place of the one for the month", async () => {
    await goal("target.leads", { per_month: 9 }, { status: "draft" });
    await goal("target.sessions", { per_month: 9 }, { status: "retired" });
    await goal("target.qualified_leads_quarter", { per_quarter: 140 });
    await goal("target.won_revenue", { cents_per_month: 5_000_000 });
    const [value, revenue] = [await readMetric(ctx, "qualified_leads", { from: "2027-01-01", to: "2027-02-15" }), await readMetric(ctx, "won_revenue", { from: "2027-02-01", to: "2027-02-15" })];
    const found = await readTargets(ctx);
    expect(found.map(({ id, goal: amount, value }) => [id, amount, value])).toEqual([["qualified_leads", 140, value.value], ["won_revenue", 5_000_000, revenue.value]]);
    expect(found[0]!.say).toContain("of the quarter gone.");
    expect(found[1]!.say).toContain("of the goal of $50,000, with 51% of the month gone.");
    expect((await readTargets(ctx, ["leads"])).length).toBe(0);
  });

  test("what is written down about earlier days counts up to the last of them", async () => {
    const { value } = await readMetric(ctx, "qualified_leads", { from: "2027-01-01", to: "2027-01-31" });
    expect((await readTargets(ctx, undefined, "2027-01-31"))[0]).toMatchObject({ label: "January 2027", value, passed: 1, say: expect.stringContaining("with the month over.") });
  });

  test("the sample's goal never stands next to a real company's leads, and an own one does", async () => {
    await db.insert(sources).values({ id: "crm", kind: "hubspot", label: "HubSpot", route: "direct", status: "connected", lastOkAt: NOW, allowedActions: [] });
    const [one] = await db.select().from(leads).limit(1);
    await db.insert(leads).values({ ...one!, id: "real", sourceId: "crm", externalId: "real", companyId: null } as typeof leads.$inferInsert);
    expect(await readTargets(ctx)).toEqual([]);
    await goal("target.leads", { per_month: 9 });
    expect(await readTargets(ctx)).toMatchObject([{ id: "leads", goal: 9 }]);
    await db.delete(facts).where(eq(facts.id, "own-target.leads"));
  });
});
