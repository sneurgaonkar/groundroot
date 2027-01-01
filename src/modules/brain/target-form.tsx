// The form for a target: which number, for how long, and how much. The number
// is picked from a list, so that the target shows next to it.
import { useState } from "react";
import type { FactValue } from "../../brain/values.ts";
import { digitsOf, readMoney } from "../../metrics/format.ts";
import { goalOf, type Length, readTargetKey, TARGETED, TARGETED_IDS, type Targeted, targetKey } from "../../metrics/target-rules.ts";
import { checkFields } from "../../web/api.ts";
import { Field, SelectField } from "../../web/form.tsx";
import { days } from "../../web/format.ts";
import { keyFrom } from "./words.ts";

const OTHER = "other";
const LENGTHS: { value: Length; label: string }[] = [{ value: "month", label: "Each month" }, { value: "quarter", label: "Each quarter of your fiscal year" }, { value: "days", label: "Once, between two days" }];
const AMOUNT: Record<Length, string> = { month: "Target for each month", quarter: "Target for each quarter", days: "Target for all of these days" };
const numberOf = (name: string): Targeted | null => (Object.hasOwn(TARGETED, name) ? (name as Targeted) : null);

/** `of` is the fact's name if it has one already, and `suggest` the one that a link asked for. */
export function TargetFields({ of, suggest, value, currency }: { of: string | null; suggest: string | null; value: FactValue | null; currency: string }) {
  const named = readTargetKey(of ?? suggest ?? ""), goal = goalOf(value);
  const [number, setNumber] = useState<string>(numberOf(named.name) ?? (named.name || of ? OTHER : TARGETED_IDS[0]!));
  const [length, setLength] = useState<Length>(goal?.length ?? named.length ?? "month");
  const unit = numberOf(number) ? TARGETED[numberOf(number)!].unit : null;
  const fixed = of !== null && named.length !== null;
  return (
    <>
      {of === null && <SelectField name="number" label="Which number it is for" value={number} options={[...TARGETED_IDS.map((id) => ({ value: id, label: TARGETED[id].title })), { value: OTHER, label: "Something else" }]} onChange={setNumber} />}
      {of === null && number === OTHER && <Field name="name" label="Short name" autoComplete="off" maxLength={60} defaultValue={suggest && number === OTHER ? named.name.replaceAll("_", " ") : ""} hint="Groundroot has no number for it, so this target shows only here in the Brain." />}
      {of !== null && number === OTHER && <p className="muted">No number goes by this name, so this target shows only here in the Brain.</p>}
      {fixed ? <p className="fixed"><strong>{named.days ? days(named.days) : "Each quarter of your fiscal year"}</strong><span>The name of this target says so. For other days, add a new one and retire this one.</span></p>
        : <SelectField name="length" label="How long it is for" value={length} options={LENGTHS} hint="If one number has several targets, the one for the longest time shows." onChange={(next) => setLength(next as Length)} />}
      {!fixed && length === "days" && (
        <div className="two">
          <Field name="from" type="date" label="First day" defaultValue={goal?.days?.from ?? named.days?.from} />
          <Field name="to" type="date" label="Last day" defaultValue={goal?.days?.to ?? named.days?.to} />
        </div>
      )}
      {unit === null && <SelectField name="unit" label="What the target counts" value={goal?.unit ?? "count"} options={[{ value: "count", label: "A number, such as leads" }, { value: "money", label: `Money, in ${currency}` }]} />}
      <Field name="value" label={`${AMOUNT[length]}${unit === "money" ? `, in ${currency}` : ""}`} inputMode="decimal" autoComplete="off" defaultValue={goal === null ? "" : goal.unit === "money" ? goal.amount / 10 ** digitsOf(currency) : goal.amount} />
    </>
  );
}

/** The name and the value as they were typed. checkValue has the last word on both. */
export function readTargetForm(read: (name: string) => string, of: string | null, currency: string): { key: string; value: FactValue } {
  const typed = of === null ? null : readTargetKey(of);
  const id = numberOf(typed?.name ?? read("number"));
  const length = typed?.length ?? (read("length") as Length);
  const ends = length !== "days" ? null : typed?.days ?? { from: read("from"), to: read("to") };
  if (ends) { const missing = { ...(!ends.from && { from: "Pick a first day." }), ...(!ends.to && { to: "Pick a last day." }) }; if (Object.keys(missing).length > 0) throw checkFields(missing); }
  if (ends && ends.from > ends.to) throw checkFields({ to: "Pick a last day that isn't before the first one." });
  const isMoney = (id ? TARGETED[id].unit : read("unit")) === "money", text = read("value").trim();
  const amount = isMoney ? readMoney(text, currency) : /^\d+(\.\d+)?$/.test(text.replaceAll(",", "")) ? Number(text.replaceAll(",", "")) : null;
  if (amount === null) throw checkFields({ value: "Enter a number, such as 45 or 1,200." });
  const name = { month: "per_month", quarter: "per_quarter", days: "in_all" }[length];
  return { key: of ?? (id ? targetKey(id, length, ends) : keyFrom("target", read("name"))), value: { [isMoney ? `cents_${name}` : name]: amount, ...ends } };
}
