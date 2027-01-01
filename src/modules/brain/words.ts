// How facts read on the page: type names, short names and details in words.
import type { FactValue } from "../../brain/values.ts";
import { checkValue } from "../../brain/values.ts";
import { formatExact } from "../../metrics/format.ts";
import { type Plan, planShape } from "../../metrics/price.ts";
import { goalOf, readTargetKey } from "../../metrics/target-rules.ts";
import type { Body } from "./output.ts";
import { STATE_NAMES } from "../../brain/playbook.ts";
import type { IconName } from "../../web/icons.tsx";
import { day, days, dollars, number, words } from "../../web/format.ts";

export type Fact = Body["facts"][number];
export type FactType = Fact["type"];

export const TYPES: Record<FactType, { title: string; hint: string }> = {
  company: { title: "Company", hint: "Who you are" }, product: { title: "Product", hint: "What it does" },
  ideal_customer: { title: "Best customers", hint: "Who it's for" }, persona: { title: "People you sell to", hint: "Who decides, and what they care about" },
  positioning: { title: "Positioning", hint: "Why choose you" }, price: { title: "Prices", hint: "What it costs" },
  competitor: { title: "Competitors", hint: "Who else is considered" }, proof: { title: "Proof", hint: "Results you can stand behind" },
  definition: { title: "How we count", hint: "What a lead or a won deal is" }, target: { title: "Targets", hint: "What you aim for in a month, a quarter or other days" }, tone: { title: "How we write", hint: "Words to use and avoid" },
  feature: { title: "Features", hint: "What each part does, and whether it's live" }, buyer_question: { title: "Buyer questions", hint: "What buyers ask, and the line to say" },
  message_rule: { title: "Message rules", hint: "Your story, and words to use or avoid" },
};
/** A sign for each kind, so that a long list is quicker to look through. */
export const TYPE_ICONS: Record<FactType, IconName> = {
  company: "accounts", product: "product", ideal_customer: "home", persona: "/people", positioning: "signals", price: "file", competitor: "level", proof: "good",
  definition: "steps", target: "numbers", tone: "write", feature: "activity", buyer_question: "chat", message_rule: "quote",
};
export const TYPE_ORDER = Object.keys(TYPES) as FactType[];
export const DEFINITIONS: Record<string, string> = {
  "definition.lead": "New lead", "definition.qualified_lead": "Qualified lead", "definition.won": "Won deal", "definition.lost": "Lost deal", "definition.brand_search_terms": "Brand search words",
};
export const nameOf = (key: string): string => DEFINITIONS[key] ?? (key.startsWith("target.") ? targetName(key) : words(key.slice(key.indexOf(".") + 1)));
/** "Qualified leads, each quarter". The end of its name says how long a target is for. */
function targetName(key: string): string {
  const { name, length, days: own } = readTargetKey(key);
  return `${words(name)}${length === "quarter" ? ", each quarter" : own ? `, ${days(own)}` : ""}`;
}
export const keyFrom = (type: string, name: string): string => `${type}.${name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60)}`;

/** Details whose plain name doesn't say enough. */
export const LABELS: Record<string, string> = {
  equals: "Stage in the CRM", contains: "Words", part: "Part of the product", demo: "How to show it", expected: "Expected by", open: "Still open", order: "Place in the story", instead: "Say this instead",
  good_at: "What they're good at", stops: "Where they stop", our_edge: "Our edge", not_an_edge: "What isn't an edge", ask_them: "Questions to ask",
};
export const RULES: Record<string, string> = { story: "Part of our story", use: "Words to use", avoid: "Words to avoid", undecided: "Still undecided" };
function planDetails(plan: Plan, currency: string): { label: string; text: string }[] {
  const each = plan.cents_per_year === undefined ? "month" : "year";
  return [
    { label: "Plan", text: plan.plan }, { label: `Price for each ${each}`, text: formatExact(plan.cents_per_year ?? plan.cents_per_month!, currency) },
    { label: "Included each month", text: `${number(plan.units_included)} (${plan.unit})` },
    { label: "Extra use", text: plan.cents_extra === undefined ? "Not sold" : `${formatExact(plan.cents_extra, currency)} for ${number(plan.units_per_extra!)}` },
    ...(plan.work ? [{ label: "One piece of work takes", text: plan.work.map((one, i) => `${one}: ${number(plan.weights![i]!)}`).join(", ") }] : []),
  ];
}

/** "cents_per_month: 900" reads "Per month: $9.00". Details that only code needs stay out. */
export function detailsOf(key: string, value: FactValue | null, currency = "USD"): { label: string; text: string }[] {
  if (value === null) return [];
  const plan = key.startsWith("price.") ? planShape.safeParse(value).data : undefined;
  if (plan) return planDetails(plan, currency);
  const goal = key.startsWith("target.") ? goalOf(value) : null;
  if (goal) return [{ label: goal.length === "month" ? "Target for each month" : goal.length === "quarter" ? "Target for each quarter" : `Target for ${days(goal.days!)}`, text: goal.unit === "money" ? formatExact(goal.amount, currency) : number(goal.amount) }];
  if (key === "definition.lead") return [{ label: "Imported contacts", text: value.leave_out === "imports" ? "Left out" : "Counted" }];
  return Object.entries(value).filter(([name]) => name !== "crm_field").map(([name, item]) => {
    const cents = /^cents(_|$)/.test(name) && typeof item === "number";
    if (key.startsWith("feature.") && typeof item === "string" && (name === "state" || name === "expected")) return { label: LABELS[name] ?? words(name), text: name === "state" ? STATE_NAMES[item as keyof typeof STATE_NAMES] ?? words(item) : day(item) };
    if (key.startsWith("message_rule.") && name === "kind") return { label: "Kind", text: RULES[String(item)] ?? String(item) };
    const show = (one: string | number | boolean) => (typeof one === "number" ? number(one) : typeof one === "boolean" ? (one ? "Yes" : "No") : one);
    return {
      label: cents ? words(name.replace(/^cents_?/, "") || "amount") : LABELS[name] ?? words(name),
      text: cents ? dollars(item / 100) : Array.isArray(item) ? item.map(show).join(", ") : name === "equals" ? words(String(item)) : show(item),
    };
  });
}

export type Row = { name: string; text: string; was: "number" | "cents" | "text" | "list" | "yes_no" | "new" };
/** Details as people edit them: money in dollars, and one line for each item of a list. */
export const toRows = (value: FactValue | null): Row[] => Object.entries(value ?? {}).map(([name, item]) =>
  Array.isArray(item) ? { name, text: item.join("\n"), was: "list" }
  : typeof item === "number" ? (/^cents(_|$)/.test(name) ? { name, text: (item / 100).toFixed(2), was: "cents" } : { name, text: String(item), was: "number" })
  : typeof item === "boolean" ? { name, text: item ? "yes" : "no", was: "yes_no" } : { name, text: item, was: "text" });

const NUMBER = /^-?\d{1,3}(,\d{3})+(\.\d+)?$|^-?\d+(\.\d+)?$/;
const toNumber = (text: string): number | null => (NUMBER.test(text) ? Number(text.replaceAll(",", "")) : null);
/** Back to a value. A problem names the row, so that its field is marked. */
export function fromRows(rows: readonly Row[]): { value: FactValue | null } | { row: number; field: "name" | "text"; problem: string } {
  const value: FactValue = {};
  for (const [i, row] of rows.entries()) {
    const text = row.text.trim(), typed = row.name.trim();
    if (text === "" && (typed === "" || row.was !== "new")) continue;
    const name = row.was === "new" ? keyFrom("x", typed).slice(2) : typed;
    if (!/^[a-z]/.test(name)) return { row: i, field: "name", problem: "Give it a short name that starts with a letter, such as Setup days." };
    if (Object.hasOwn(value, name)) return { row: i, field: "name", problem: "There is already a detail with this name." };
    if (text === "") return { row: i, field: "text", problem: "Fill this in, or remove the detail." };
    const amount = toNumber(text.replace(/^\$\s*/, ""));
    if (row.was === "new") {
      // "$9" is saved in cents, like every amount.
      if (text.startsWith("$") && amount !== null) value[`cents_${name}`] = Math.round(amount * 100);
      else value[name] = toNumber(text) ?? text;
    } else if (row.was === "cents" || row.was === "number") {
      if (amount === null) return { row: i, field: "text", problem: "Enter a number, such as 1,200." };
      value[name] = row.was === "cents" ? Math.round(amount * 100) : amount;
    } else value[name] = row.was === "list" ? text.split("\n").map((line) => line.trim()).filter(Boolean) : row.was === "yes_no" ? /^y/i.test(text) : text;
  }
  const checked = checkValue("", value);
  return "problem" in checked ? { row: 0, field: "text", problem: checked.problem } : checked;
}
