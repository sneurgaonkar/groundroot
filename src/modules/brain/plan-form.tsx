// The details of a plan that is sold by use, as fields. The price calculator can follow only these.
import { digitsOf, readMoney } from "../../metrics/format.ts";
import { planShape, readVolume } from "../../metrics/price.ts";
import { type FactValue, isSoldByUse } from "../../brain/values.ts";
import { checkFields } from "../../web/api.ts";
import { Field, SelectField, TextAreaField } from "../../web/form.tsx";

const FIELD: Record<string, string> = { plan: "plan-name", cents_per_month: "plan-price", cents_per_year: "plan-price", unit: "plan-unit", units_included: "plan-included", cents_extra: "plan-extra", units_per_extra: "plan-extra-units", work: "plan-work", weights: "plan-work" };

export function PlanFields({ value, currency }: { value: FactValue | null; currency: string }) {
  const old = isSoldByUse(value) ? value! : {};
  const text = (name: string) => (old[name] === undefined ? "" : String(old[name]));
  const money = (name: string) => (typeof old[name] === "number" ? String(old[name] / 10 ** digitsOf(currency)) : "");
  const work = Array.isArray(old.work) && Array.isArray(old.weights) ? old.work.map((one, i) => `${one} = ${(old.weights as unknown[])[i]}`).join("\n") : "";
  return (
    <>
      <Field name="plan-name" label="Name of the plan" autoComplete="off" defaultValue={text("plan")} maxLength={60} />
      <Field name="plan-price" label={`Price, in ${currency}`} autoComplete="off" inputMode="decimal" defaultValue={old.cents_per_year === undefined ? money("cents_per_month") : money("cents_per_year")} />
      <SelectField name="plan-each" label="That price is for" value={old.cents_per_year === undefined ? "month" : "year"} options={[{ value: "month", label: "Each month" }, { value: "year", label: "Each year" }]} />
      <Field name="plan-unit" label="Use is counted in" autoComplete="off" defaultValue={text("unit")} maxLength={60} hint="Such as credits or messages." />
      <Field name="plan-included" label="How many are included each month" autoComplete="off" inputMode="numeric" defaultValue={text("units_included")} />
      <Field name="plan-extra" label={`Price of extra use, in ${currency} (optional)`} autoComplete="off" inputMode="decimal" defaultValue={money("cents_extra")} hint="Leave it empty if a customer can't go over what is included." />
      <Field name="plan-extra-units" label="How many that buys" autoComplete="off" inputMode="numeric" defaultValue={text("units_per_extra")} hint="Extra use is sold in blocks of this size, and a block that is started costs the whole price." />
      <TextAreaField name="plan-work" label="What one piece of work takes (optional)" rows={3} defaultValue={work} hint={'One kind of work on each line, with "=" and a number, such as: Call minute = 10. Leave it empty if you sell the unit itself.'} />
    </>
  );
}

/** Whatever can't be read is said at its own field. */
export function readPlan(read: (name: string) => string, currency: string): FactValue {
  const amount = (field: string) => { const found = readMoney(read(field), currency); if (found === null) throw checkFields({ [field]: "Enter an amount, such as 99 or 1,200.50." }); return found; };
  const count = (field: string) => { const found = readVolume(read(field)); if ("problem" in found || read(field).trim() === "") throw checkFields({ [field]: "problem" in found ? found.problem : "Enter a whole number, or 0." }); return found.value; };
  const given = (field: string) => read(field).trim() !== "";
  const lines = read("plan-work").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const at = line.lastIndexOf("=");
    const found = at > 0 ? readVolume(line.slice(at + 1)) : { problem: "" };
    if ("problem" in found || line.slice(at + 1).trim() === "") throw checkFields({ "plan-work": `Write "${line.slice(0, 40)}" with "=" and a whole number, such as: Call minute = 10.` });
    return { name: line.slice(0, at).trim(), weight: found.value };
  });
  const value = {
    sold_by: "use", plan: read("plan-name").trim(), [read("plan-each") === "year" ? "cents_per_year" : "cents_per_month"]: amount("plan-price"), unit: read("plan-unit").trim(), units_included: count("plan-included"),
    ...(given("plan-extra") && { cents_extra: amount("plan-extra") }), ...(given("plan-extra-units") && { units_per_extra: count("plan-extra-units") }),
    ...(lines.length > 0 && { work: lines.map((line) => line.name), weights: lines.map((line) => line.weight) }),
  };
  const checked = planShape.safeParse(value);
  if (checked.success) return checked.data as FactValue;
  throw checkFields(Object.fromEntries(checked.error.issues.toReversed().map((issue) => [FIELD[String(issue.path[0])] ?? "plan-name", issue.message])));
}
