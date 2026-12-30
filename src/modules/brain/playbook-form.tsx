// The details of a feature, a buyer's question and a message rule, as fields.
import { FEATURE_STATES, STATE_NAMES } from "../../brain/playbook.ts";
import { checkValue, type FactValue } from "../../brain/values.ts";
import { checkFields } from "../../web/api.ts";
import { Field, SelectField, TextAreaField } from "../../web/form.tsx";
import { LABELS, RULES } from "./words.ts";

type One = { name: string; label: string; hint?: string; kind?: "long" | "date" | "number"; options?: { value: string; label: string }[] };
const FIELDS: Record<string, One[]> = {
  feature: [
    { name: "state", label: "State", options: FEATURE_STATES.toReversed().map((value) => ({ value, label: STATE_NAMES[value] })), hint: "Only the person who keeps this feature right can approve Live." },
    { name: "part", label: LABELS.part!, hint: "Such as Scheduling. Each part gets its own tab in the product tour." },
    { name: "demo", label: LABELS.demo!, kind: "long", hint: "For your team only." },
    { name: "expected", label: LABELS.expected!, kind: "date", hint: "For something that is coming. We remind you when the day has passed." },
  ],
  buyer_question: [
    { name: "question", label: "The question, as a buyer asks it" },
    { name: "topic", label: "Topic", hint: "Such as Price or Security." },
    { name: "open", label: LABELS.open!, kind: "long", hint: "What nobody has answered yet. For your team only." },
  ],
  message_rule: [
    { name: "kind", label: "What it is", options: Object.entries(RULES).map(([value, label]) => ({ value, label })) },
    { name: "order", label: LABELS.order!, kind: "number", hint: "1 comes first. Only for a part of your story." },
    { name: "instead", label: LABELS.instead!, hint: "Only for words to avoid." },
  ],
};
const fieldsOf = (key: string): One[] => FIELDS[key.split(".")[0]!] ?? [];
const FIRST: Record<string, string> = { state: "not_sure", kind: "story" };

export function PlaybookFields({ of, value }: { of: string; value: FactValue | null }) {
  return fieldsOf(of).map(({ name, label, hint, kind, options }) => {
    const shared = { name: `detail-${name}`, label, hint }, now = value?.[name];
    if (options) return <SelectField key={name} {...shared} value={typeof now === "string" ? now : FIRST[name]!} options={options} />;
    const text = { ...shared, defaultValue: now === undefined ? "" : String(now), autoComplete: "off" };
    return kind === "long" ? <TextAreaField key={name} {...text} rows={2} /> : <Field key={name} {...text} type={kind === "date" ? "date" : "text"} inputMode={kind === "number" ? "numeric" : undefined} />;
  });
}

/** What the form doesn't show, such as a feature's other name, stays as it was. */
export function readPlaybook(of: string, before: FactValue | null, read: (name: string) => string): FactValue | null {
  const value: FactValue = { ...before };
  for (const { name, kind } of fieldsOf(of)) {
    const text = read(`detail-${name}`).trim();
    if (text === "") delete value[name];
    else if (kind !== "number") value[name] = text;
    else if (/^\d+$/.test(text)) value[name] = Number(text);
    else throw checkFields({ [`detail-${name}`]: "Enter a whole number, such as 1." });
  }
  if (of.startsWith("buyer_question.") && value.question === undefined) throw checkFields({ "detail-question": "Write the question." });
  const checked = checkValue(of, value);
  if ("problem" in checked) throw checkFields({ [`detail-${fieldsOf(of)[0]!.name}`]: checked.problem });
  return checked.value;
}
