// What a fact's value may hold. Numbers are counted by some of these, so a
// value that src/metrics couldn't follow is refused here, in plain words. The
// screens use the same rules, so this file must not touch the database.
import { z } from "zod";
import { factValue } from "../core/contract.ts";
import { planShape } from "../metrics/price.ts";
import { RULES } from "../metrics/rules.ts";
import { isPlaybookType, PLAYBOOK } from "./playbook.ts";

export type FactValue = z.output<typeof factValue>;

/** The same text on every computer: Unix line ends, no control characters, nothing hanging at the ends. */
export const cleanText = (text: string): string =>
  text.replace(/\p{Surrogate}/gu, "\ufffd").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();

const goal = z.number("Enter a number.").int("Enter a whole number.").positive("Enter a number above zero.").max(1e13, "That number is too large.");

/** What to say when a definition isn't one that src/metrics can follow. Any other key can hold plain details. */
const STRICT: { [K in keyof typeof RULES]: (value: FactValue) => string } = {
  "definition.lead": () => "Choose whether imported contacts count.",
  "definition.qualified_lead": () => "Groundroot can count only the stage \"sales qualified\".",
  "definition.won": () => "Groundroot can count only deals that your CRM marks as Closed won.",
  "definition.lost": () => "Groundroot can count only deals that your CRM marks as Closed lost.",
  "definition.brand_search_terms": ({ contains: words }) =>
    !Array.isArray(words) || words.length === 0 ? "Enter at least one word." : words.length > 20 ? "Enter 20 words or fewer." : "Use 100 characters or fewer for each word.",
  "definition.follow_up": () => "Enter whole numbers: 1 to 20 business days for an answer and after a meeting, 2 to 90 days for a quiet deal, and 1 to 80 working hours for a new lead.",
};
/** A target is a count, or money in whole cents. */
const TARGET: z.ZodType<FactValue> = z.union([z.strictObject({ per_month: goal }), z.strictObject({ cents_per_month: goal })]);

export type Checked = { value: FactValue | null } | { problem: string };
/** Checks a value for its key. A definition that code counts by can't go without one. */
export function checkValue(key: string, value: unknown): Checked {
  const strict = Object.hasOwn(RULES, key) ? (key as keyof typeof RULES) : null;
  const rule = strict || key.startsWith("target.");
  const type = key.split(".")[0]!;
  if (isPlaybookType(type)) return checkPlaybook(PLAYBOOK[type], value);
  if (type === "price" && isSoldByUse(value)) return checkPlaybook(planShape as unknown as z.ZodType<FactValue>, value);
  if (value === null || value === undefined) return rule ? { problem: "This fact needs its details, because numbers are counted by them." } : { value: null };
  const plain = factValue.safeParse(value);
  if (!plain.success) return { problem: firstWords(plain.error) };
  if (Object.values(plain.data).flat().some((item) => typeof item === "number" && !Number.isFinite(item))) return { problem: "Enter a number." };
  const cleaned = Object.fromEntries(Object.entries(plain.data).map(([name, item]) => [name, Array.isArray(item) ? item.map(cleanItem) : cleanItem(item)]));
  if (!rule) return { value: Object.keys(cleaned).length > 0 ? cleaned : null };
  if (strict) {
    if (!RULES[strict].safeParse(cleaned).success) return { problem: STRICT[strict](cleaned) };
    // One letter would match nearly every search.
    if (Array.isArray(cleaned.contains) && cleaned.contains.some((word) => String(word).length < 2)) return { problem: "Use words of at least two letters." };
    return { value: cleaned };
  }
  const checked = TARGET.safeParse(cleaned);
  return checked.success ? { value: checked.data } : { problem: firstWords(checked.error) };
}
/** Only these prices have to fit the calculator. Any other price keeps its details in whatever form it has them. */
export const isSoldByUse = (value: unknown): boolean => typeof value === "object" && value !== null && (value as FactValue).sold_by === "use";

function checkPlaybook(schema: z.ZodType<FactValue>, value: unknown): Checked {
  const plain = factValue.safeParse(value ?? {});
  if (!plain.success) return { problem: firstWords(plain.error) };
  const clean = Object.fromEntries(Object.entries(plain.data).map(([name, item]) => [name, Array.isArray(item) ? item : cleanItem(item)]));
  const checked = schema.safeParse(clean);
  // In the order it came in, so that a file reads the same after a round trip.
  if (checked.success) return { value: clean };
  const issue = checked.error.issues[0]!;
  if (issue.code === "unrecognized_keys") return { problem: `We don't know the detail "${issue.keys[0]!.slice(0, 40)}" for this kind of fact.` };
  return { problem: /^Invalid/.test(issue.message) ? `The detail "${issue.path.join(" ")}" is missing or can't be used.` : issue.message };
}
// JSON has no -0, so it would come back from the database as 0.
const cleanItem = <T extends string | number | boolean>(item: T): T => (typeof item === "string" ? cleanText(item) as T : item === 0 ? 0 as T : item);

function firstWords(error: z.ZodError): string {
  const deepest = (issue: z.core.$ZodIssue): z.core.$ZodIssue => {
    // A union says how each form failed. A form that has all its names is the one that was meant.
    const inner = issue.code === "invalid_union" ? (issue.errors.find((form) => form.every((one) => one.code !== "unrecognized_keys")) ?? issue.errors[0]!.filter((one) => one.code === "unrecognized_keys"))[0] : undefined;
    return inner ? deepest(inner) : issue;
  };
  const issue = deepest(error.issues[0]!);
  if (issue.code === "unrecognized_keys") return "This fact has a detail that Groundroot can't count by. Leave it out.";
  return /^(Invalid|Unrecognized)/.test(issue.message) ? "These details aren't in a form that Groundroot can count by." : issue.message;
}

/** Same content, whatever order the names are in. */
export function sameValue(a: unknown, b: unknown): boolean {
  const order = (value: unknown): string => (value && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1))) : JSON.stringify(value ?? null));
  return order(a) === order(b);
}
