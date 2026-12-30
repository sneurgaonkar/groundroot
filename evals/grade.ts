// Is an answer right? By the lookups that ran and the values in it, and never by its style.
import type { Answer } from "../src/ask/answer.ts";
import { spanOf, type Lookup, type LookupContext, type When } from "../src/ask/lookups.ts";
import { MISSING_TEXT, REFUSAL_TEXT } from "../src/ask/refuse.ts";
import type { Key, Question } from "./questions.ts";

export type Ran = { answer: Answer; lookups: Lookup[] };
type Clock = Pick<LookupContext, "now" | "workspace">;
type Want = NonNullable<Question["lookups"]>[number];

/** The same days count as the same, whatever they were called. */
function sameDays(clock: Clock, a: When, b: When, onlyEnd: boolean): boolean {
  const [x, y] = [spanOf(clock, a), spanOf(clock, b)];
  return x.to === y.to && (onlyEnd || x.from === y.from);
}
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function fits(clock: Clock, want: Want, got: Lookup): boolean {
  return Object.entries(want).every(([field, value]) => {
    const has = (got as Record<string, unknown>)[field];
    if (field === "kind") return [value].flat().includes(has as Lookup["kind"]);
    // The pipeline is a level: only the last day counts.
    if (field === "when") return Boolean(has) && sameDays(clock, value as When, has as When, want.metric === "open_pipeline");
    if (field === "weeks") return (has as number) >= (value as number);
    if (field === "part") return typeof has === "string" && (words(has).includes(words(value as string)) || words(value as string).includes(words(has)));
    return has === value;
  });
}

/** Everything that is wrong, in words. An empty list is a right answer. */
export function grade(question: Question, { answer, lookups }: Ran, key: Key, clock: Clock): string[] {
  const wrong: string[] = [];
  const said = [...answer.notes, ...answer.lines.flat().map((part) => part.text), answer.next ?? ""].join("\n");
  const filled = answer.lines.flat().filter((part) => part.kind !== "text").map((part) => part.text);
  const stops = (question.refuse && question.refuse !== "cause") || (question.missing && !question.missing.part);

  if (question.refuse && !said.includes(REFUSAL_TEXT[question.refuse].what)) wrong.push(`should have said no (${question.refuse}), but was "${answer.kind}"`);
  if (question.missing && !said.includes(MISSING_TEXT[question.missing.tool])) wrong.push(`should have named the tool that would help (${question.missing.tool})`);
  if (stops && filled.length > 0) wrong.push(`answered with ${filled.length} values, but nothing here can answer it`);
  if (!stops && answer.kind !== "answer" && answer.kind !== "plain") wrong.push(`had an answer to find, but was "${answer.kind}"`);
  for (const want of question.lookups ?? []) if (!lookups.some((got) => fits(clock, want, got))) wrong.push(`missed the lookup ${JSON.stringify(want)}${lookups.length > 0 ? `, and ran ${JSON.stringify(lookups)}` : ""}`);
  for (const value of question.all?.(key) ?? []) if (!filled.includes(value)) wrong.push(`doesn't have "${value}"`);
  const any = question.any?.(key);
  if (any && !filled.some((value) => any.includes(value))) wrong.push("has none of the expected quotes or facts");
  return wrong;
}
