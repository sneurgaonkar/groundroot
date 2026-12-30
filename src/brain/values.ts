// What a fact's value may hold. Numbers are counted by some of these, so a
// value that src/metrics couldn't follow is refused here, in plain words. The
// screens use the same rules, so this file must not touch the database.
import { z } from "zod";
import { factValue } from "../core/contract.ts";

export type FactValue = z.output<typeof factValue>;

/** The same text on every computer: Unix line ends, no control characters, nothing hanging at the ends. */
export const cleanText = (text: string): string =>
  text.replace(/\p{Surrogate}/gu, "\ufffd").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();

const onlyStage = (says: string, words: string) =>
  z.string().regex(new RegExp(`^${says}$`, "i"), `Groundroot can count only ${words}.`);

const searchWords = z.array(z.string().trim().min(2, "Use words of at least two letters.").max(100, "Use 100 characters or fewer for each word."))
  .min(1, "Enter at least one word.").max(20, "Enter 20 words or fewer.");
const goal = z.number("Enter a number.").int("Enter a whole number.").positive("Enter a number above zero.").max(1e13, "That number is too large.");

/** Definitions that code relies on. Any other key can hold plain details. */
const STRICT: Record<string, z.ZodType<FactValue>> = {
  "definition.lead": z.strictObject({ crm_field: z.literal("createdate").optional(), leave_out: z.enum(["imports", "nothing"], "Choose whether imported contacts count.") }) as z.ZodType<FactValue>,
  "definition.qualified_lead": z.strictObject({ crm_field: z.literal("lifecycle_stage"), equals: z.literal("sales_qualified", "Groundroot can count only the stage \"sales qualified\".") }),
  "definition.won": z.strictObject({ crm_field: z.literal("deal_stage"), equals: onlyStage("closed won", "deals that your CRM marks as Closed won") }),
  "definition.lost": z.strictObject({ crm_field: z.literal("deal_stage"), equals: onlyStage("closed lost", "deals that your CRM marks as Closed lost") }),
  "definition.brand_search_terms": z.strictObject({ contains: searchWords }),
};
/** A target is a count, or money in whole cents. */
const TARGET: z.ZodType<FactValue> = z.union([z.strictObject({ per_month: goal }), z.strictObject({ cents_per_month: goal })]);

export const ruleFor = (key: string): z.ZodType<FactValue> | null => (Object.hasOwn(STRICT, key) ? STRICT[key]! : key.startsWith("target.") ? TARGET : null);

export type Checked = { value: FactValue | null } | { problem: string };
/** Checks a value for its key. A definition that code counts by can't go without one. */
export function checkValue(key: string, value: unknown): Checked {
  const rule = ruleFor(key);
  if (value === null || value === undefined) return rule ? { problem: "This fact needs its details, because numbers are counted by them." } : { value: null };
  const plain = factValue.safeParse(value);
  if (!plain.success) return { problem: firstWords(plain.error) };
  if (Object.values(plain.data).flat().some((item) => typeof item === "number" && !Number.isFinite(item))) return { problem: "Enter a number." };
  const cleaned = Object.fromEntries(Object.entries(plain.data).map(([name, item]) => [name, Array.isArray(item) ? item.map(cleanItem) : cleanItem(item)]));
  if (!rule) return { value: Object.keys(cleaned).length > 0 ? cleaned : null };
  const checked = rule.safeParse(cleaned);
  return checked.success ? { value: checked.data } : { problem: firstWords(checked.error) };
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
