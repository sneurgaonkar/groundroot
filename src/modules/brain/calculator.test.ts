// The price calculator follows approved prices, and only those that it can read.
import { beforeEach, expect, test } from "vitest";
import { approved, audit, call, db, FACT, seedPeople } from "../../brain/test-helpers.ts";
import { checkValue } from "../../brain/values.ts";
import { formatExact, readMoney } from "../../metrics/format.ts";
import { job } from "./job.ts";
import { calculator, output } from "./output.ts";
import { readPlan } from "./plan-form.tsx";
import { detailsOf } from "./words.ts";

const PLAN = { sold_by: "use", plan: "Team", cents_per_month: 9900, unit: "credits", units_included: 1000, cents_extra: 500, units_per_extra: 100 };
const open = async (role: "owner" | "reader" = "owner") => calculator.parse(output.parse(await job.read({ db, now: new Date("2027-03-01T15:00:00Z"), role, workspace: { timeZone: "America/New_York" }, page: "price-calculator" } as Parameters<typeof job.read>[0])));
beforeEach(seedPeople);

test("a changed price changes the calculator once it's approved, and a draft never shows", async () => {
  const save = (value: object, more: object) => call("saveFact", { body: { ...FACT, key: "price.team", statement: "The Team plan is $99 a month.", value, ...more } });
  const { body: { id: first } } = await save(PLAN, { approve: false });
  expect((await open()).plans).toEqual([]);
  await call("approveFact", { id: first, body: { replaces: null } });
  expect((await open()).plans.map(({ plan }) => plan)).toEqual([PLAN]);
  const { body: { id: second } } = await save({ ...PLAN, cents_per_month: 12_900 }, { basedOn: first, seen: first });
  expect((await open()).plans[0]!.plan.cents_per_month).toBe(9900);
  await call("approveFact", { id: second, body: { replaces: first } });
  expect((await open("reader"))).toMatchObject({ canEdit: false, plans: [{ key: "price.team", plan: { cents_per_month: 12_900 } }] });
  await call("retireFact", { id: second });
  expect((await open()).plans).toEqual([]);
});

test("older prices stay as they are, and are listed as left out", async () => {
  for (const value of [null, { cents: 900 }, { cents_per_person_per_month: 900 }, { sold_by: "partners", plan: 3 }, { per_month: 9, yearly: true, states: ["Ohio"] }]) expect(checkValue("price.standard", value), JSON.stringify(value)).toEqual({ value });
  await approved("price.standard", "Nine dollars.", { valueJson: { cents_per_person_per_month: 900 } });
  await approved("price.team", "Team.", { valueJson: PLAN, audience: "internal" });
  await approved("price.broken", "From a later version.", { valueJson: { ...PLAN, seats: 5 } });
  await approved("product.team", "Not a price.");
  expect(await open()).toMatchObject({ plans: [{ key: "price.team", internal: true }], leftOut: [{ key: "price.broken" }, { key: "price.standard", statement: "Nine dollars." }] });
});

test("a price by use has to fit, and the answer says what is wrong", async () => {
  expect(checkValue("price.team", PLAN)).toEqual({ value: PLAN });
  expect(checkValue("price.team", { ...PLAN, cents_per_year: 1 })).toEqual({ problem: "Enter one price: for each month or for each year." });
  expect(checkValue("price.team", { ...PLAN, seats: 5 })).toEqual({ problem: "We don't know the detail \"seats\" for this kind of fact." });
  expect((await call("saveFact", { body: { ...FACT, value: { ...PLAN, units_included: 1.5 } } })).status).toBe(400);
});

test("only an owner says that it may be shown to customers, and the log has it", async () => {
  expect((await open()).shared).toBe(false);
  await call("shareCalculator", { body: { on: true } });
  expect((await open()).shared).toBe(true);
  await call("shareCalculator", { body: { on: false } });
  expect((await open()).shared).toBe(false);
  expect(await audit()).toEqual(["price_calculator.share owner", "price_calculator.share owner"]);
});

test("the form reads what people type, and says at which field it couldn't", () => {
  const typed = { "plan-name": " Team ", "plan-price": "$1,200.50", "plan-each": "year", "plan-unit": "credits", "plan-included": "1,000", "plan-extra": "5", "plan-extra-units": "100", "plan-work": "Text = 1\n Call minute= 10 \n" };
  const read = (more: object, currency = "USD") => readPlan((name) => ({ ...typed, ...more } as Record<string, string>)[name] ?? "", currency);
  expect(read({})).toEqual({ sold_by: "use", plan: "Team", cents_per_year: 120_050, unit: "credits", units_included: 1000, cents_extra: 500, units_per_extra: 100, work: ["Text", "Call minute"], weights: [1, 10] });
  expect(read({ "plan-extra": "", "plan-extra-units": "", "plan-work": "" })).not.toHaveProperty("cents_extra");
  expect(read({ "plan-price": "1200", "plan-each": "month" }, "JPY")).toMatchObject({ cents_per_month: 1200 });
  const fields = (more: object) => { try { read(more); return []; } catch (error) { return Object.keys((error as { fields: object }).fields); } };
  for (const [name, wrong] of [["plan-price", "about 9"], ["plan-price", "9.999"], ["plan-price", ""], ["plan-included", ""], ["plan-included", "1.5"], ["plan-extra-units", ""], ["plan-name", " "], ["plan-unit", ""], ["plan-work", "Text"], ["plan-work", "Text = 1.5"], ["plan-work", "= 3"], ["plan-work", "Text ="], ["plan-work", "Text = 1\ntext = 2"]] as const) {
    expect(fields({ [name]: wrong }), `${name}: ${wrong}`).toEqual([name === "plan-extra-units" ? "plan-extra" : name]);
  }
});

test("money is read and written without rounding", () => {
  for (const [typed, cents] of [["0.1", 10], ["19.99", 1999], ["$1,000", 100_000], ["1.10", 110], ["1.100", 110]] as const) expect(readMoney(typed, "USD")).toBe(cents);
  for (const typed of ["", "1.005", "-1", "1,00", "9 to 12", "1e3", "99999999999999999"]) expect(readMoney(typed, "USD"), typed).toBeNull();
  expect([formatExact(118_850, "USD"), formatExact(118_800, "USD"), formatExact(1200, "JPY")]).toEqual(["$1,188.50", "$1,188", "¥1,200"]);
  expect(detailsOf("price.team", { ...PLAN, work: ["Text"], weights: [2] }).map((one) => `${one.label}: ${one.text}`)).toEqual(["Plan: Team", "Price for each month: $99", "Included each month: 1,000 (credits)", "Extra use: $5 for 100", "One piece of work takes: Text: 2"]);
});
