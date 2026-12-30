// One sentence on what changed on a page. The AI sees only the changed lines,
// with every number taken out and given an ID, and its sentence is checked
// against them. Without a good one, the lines speak for themselves.
import { z } from "zod";
import type { AiContext, AskModel } from "../ai/index.ts";
import { fill, idsIn, verify, type Packet } from "../ai/verify.ts";
import { unsafe } from "../ask/words.ts";
import type { Difference } from "./compare.ts";

export const LONGEST_SUMMARY = 240;
const MOST_NUMBERS = 60;
const NUMBER = /(?<!\p{L})(?:[$€£]\s?)?\d[\d.,]*(?<![.,])(?:%|[KkMm]\b)?/gu;

/** Words any sentence about a page may use. Every other longer word has to stand in the changed lines. */
const OURS = new Set(`about added adds again also amount another based been before being below both change changed changes cheaper company competitor cost costs customer customers detail details different drop dropped each earlier every expensive extra fewer from given gives gone have higher includes including instead into itself keep keeps less line lines list listed lists longer lower mention mentioned mentions more moved named names need needs none offer offered offering offers once only option options other over page pages paid part people plan plans price priced prices pricing product promise promises raised reads remove removed removes replace replaced replaces require required requires same says section sentence shorter shown shows some something states still taken than that their them there these they this those under visitors wait were what when where which while with within without word words your went goes rose fell used`.split(" "));
const wordsOf = (text: string): string[] => text.toLowerCase().replace(/\{\{.*?\}\}/g, " ").match(/\p{L}{4,}/gu) ?? [];
/** "monthly" and "month", "contracts" and "contract". */
const stem = (word: string): string => word.slice(0, 5);

type Material = { packet: Packet; added: string[]; removed: string[]; isNew: (id: string) => boolean };
/** Orders to an AI, addresses and phone numbers never reach it. */
export function materialFrom({ added, removed }: Pick<Difference, "added" | "removed">): Material | null {
  const packet: Packet = { facts: {}, quotes: {}, changes: {} };
  let next = 0;
  const swap = (kind: "new" | "gone") => (line: string): string => line.replace(NUMBER, (shown) => {
    if (next >= MOST_NUMBERS) return "[a number]";
    const id = `f${++next}`;
    packet.facts[id] = { label: `${kind === "new" ? "New line" : "Line that is gone"}: ${line}`, shown };
    return `{{${id}}}`;
    // An ID always stands apart, so "3-year" and "$9/month" are written the way the sentence has to.
  }).replace(/\}\}-(?=\p{L})/gu, "}} ").replace(/\}\}\s*\/\s*(?=\p{L})/gu, "}} per ");
  const safe = (lines: string[]) => lines.filter((line) => !unsafe(line));
  const gone = safe(removed).map(swap("gone")), from = next + 1;
  const fresh = safe(added).map(swap("new"));
  // Names in lines without a number may be used too.
  safe([...added, ...removed]).forEach((line, i) => { packet.changes[`c${i + 1}`] = { on: "", title: line }; });
  if (gone.length + fresh.length === 0) return null;
  return { packet, added: fresh, removed: gone, isNew: (id) => Number(id.slice(1)) >= from };
}

/** What is wrong with a sentence, in words for the AI's second try. */
export function problems(written: string, { packet, added, removed, isNew }: Material): string[] {
  const text = written.replace(/\{\{\s*(\w+)\s*\}\}/g, "{{$1}}");
  // Times don't matter here: every line is from today's page or from the one before, and that is checked below.
  const found = verify(text, packet).filter((problem) => problem.code !== "wrong_time").map((problem) => problem.why);
  const allowed = new Set([...added, ...removed].flatMap(wordsOf).map(stem));
  const foreign = wordsOf(text).filter((word) => !OURS.has(word) && !allowed.has(stem(word)));
  if (foreign.length > 0) found.push(`Use only words from the changed lines. These aren't there: ${[...new Set(foreign)].slice(0, 6).join(", ")}.`);
  if (idsIn(text).some((id) => !id.startsWith("f"))) found.push("Use only the IDs that stand in the lines.");
  for (const [, before, after] of text.matchAll(/\bfrom \{\{(f\d+)\}\}[^.]*? to \{\{(f\d+)\}\}/g)) {
    if (isNew(before!) || !isNew(after!)) found.push("\"From\" needs a number of a line that is gone, and \"to\" one of a new line.");
    else if (packet.facts[before!]?.shown === packet.facts[after!]?.shown) found.push(`{{${before}}} and {{${after}}} are the same number, so it didn't change. Tell what else did.`);
  }
  if ([...text.matchAll(/\b(?:now|to|new)(?: \w+)? \{\{(f\d+)\}\}/g)].some(([, id]) => !isNew(id!))) found.push("A number from a line that is gone can't be the new one.");
  if ([...text.matchAll(/\b(?:was|were|from) \{\{(f\d+)\}\}/g)].some(([, id]) => isNew(id!))) found.push("A number from a new line can't be the old one.");
  if (/[.!?]\s+\S/.test(text.trim())) found.push("Write one sentence only.");
  return [...new Set(found)];
}

/** Throws when the AI is off, at its limit or without a usable answer. Null when there is nothing it may read. */
export async function tell(ctx: AiContext, ask: AskModel, recipe: string, difference: Difference): Promise<string | null> {
  const material = materialFrom(difference);
  if (!material) return null;
  const schema = z.object({
    sentence: z.string().max(LONGEST_SUMMARY).superRefine((text, check) => { for (const message of problems(text, material)) check.addIssue({ code: "custom", message }); }),
  });
  const { sentence } = await ask(ctx, { job: "signals.tell", module: "signals", instruction: recipe.trim(), material: { lines_that_are_gone: material.removed, new_lines: material.added }, schema });
  return fill(sentence, material.packet).map((piece) => piece.text).join("").slice(0, LONGEST_SUMMARY * 2);
}
