// What a recipe is: a text file that says what to read, what to write and what
// to check. It holds no code, so it can only read, think and draft. The same
// check runs when the app is built, in the tests and when an owner saves one.
import { z } from "zod";
import { METRICS } from "../metrics/types.ts";

// The same lists as src/db/schema.ts and src/ask/words.ts, checked by the test. Screens use this file, so it can't read those.
export const FACT_KINDS = ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof", "definition", "target", "tone", "feature", "buyer_question", "message_rule"] as const;
export const QUOTE_TOPICS = ["reason to buy", "objection", "price", "competitor", "timing", "missing feature", "praise"] as const;

/** Where it stands on the page, in this order. */
export const GROUPS = ["Selling", "Email", "Posts and pages", "Launches and events", "Customer proof"] as const;
export const ALSO = ["campaign", "company", "changes"] as const;
/** Whole periods that are over, so that a number in a draft doesn't change the next day. */
export const NUMBER_PERIODS = ["last_week", "last_month", "last_quarter", "last_90_days"] as const;
export const MOST_QUESTIONS = 3;

const line = (max: number) => z.string().trim().min(1, "Fill this in.").max(max, `Use ${max} characters or fewer.`).refine((text) => !/[\n|]/.test(text), 'Keep it on one line, without "|".');
const pair = z.object({ name: line(120), hint: z.union([line(300), z.literal("")]) });

export const recipeSchema = z.object({
  title: line(60),
  group: z.enum(GROUPS, `Use one of: ${GROUPS.join(", ")}.`),
  /** One line under its name in the list. */
  about: line(140),
  /** What it may read. Only what is approved, and only quotes marked safe to use, whatever it says here. */
  facts: z.array(z.enum(FACT_KINDS, `Use these kinds of facts: ${FACT_KINDS.join(", ")}.`)).min(1, "Pick at least one kind of fact."),
  quotes: z.array(z.enum(QUOTE_TOPICS, `Use these quote topics: ${QUOTE_TOPICS.join(", ")}.`)),
  numbers: z.array(z.object({ metric: z.enum(METRICS, `Use these numbers: ${METRICS.join(", ")}.`), period: z.enum(NUMBER_PERIODS, `Use these times: ${NUMBER_PERIODS.join(", ")}.`) })).max(6, "Use 6 numbers at most."),
  also: z.array(z.enum(ALSO, `"also" may only list: ${ALSO.join(", ")}.`)),
  /** Asked before the draft. Each may be left empty. */
  ask: z.array(pair).max(MOST_QUESTIONS, `Ask ${MOST_QUESTIONS} questions at most.`),
  /** The headings of the draft, in order, and what goes under each. */
  sections: z.array(pair).min(1, "Name at least one part.").max(10, "Use 10 parts at most."),
  /** How long the draft is, in words. */
  words: z.object({ from: z.number().int().min(20, "Ask for at least 20 words."), to: z.number().int().min(30, "Ask for at least 30 words.").max(1500, "Ask for 1,500 words at most.") }).refine(({ from, to }) => from < to, "The first number must be the smaller one."),
  /** Adds the reminder about the postal address and the way to opt out. */
  email: z.boolean(),
  /** What a person looks at before they use it. */
  check: z.array(line(200)).min(1, "Say at least one thing to check.").max(8, "Use 8 checks at most."),
  /** How to write it, in plain words. */
  write: z.string().trim().min(40, "Say in a few sentences how to write it.").max(6000, "Use 6,000 characters or fewer."),
});
export type Recipe = z.output<typeof recipeSchema>;

const LISTS = ["ask", "sections", "check"] as const;
const LINES = ["title", "group", "about", "facts", "quotes", "numbers", "also", "words", "email"] as const;
const items = (text: string | undefined): string[] => (text ?? "").split(",").map((item) => item.trim()).filter(Boolean);
const pairOf = (text: string) => { const at = text.indexOf("|"); return { name: (at < 0 ? text : text.slice(0, at)).trim(), hint: at < 0 ? "" : text.slice(at + 1).trim() }; };

/** Reads a recipe file. The problems are written for whoever wrote it. */
export function readRecipe(file: string): { recipe: Recipe } | { problems: string[] } {
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(file.replace(/\r\n?/g, "\n").trim());
  if (!parts) return { problems: ['Start with a line "---", then the settings, then "---", then how to write it.'] };
  const lines: Record<string, string> = {}, lists: Record<string, string[]> = {};
  const problems: string[] = [];
  let open: string | null = null;
  for (const row of parts[1]!.split("\n")) {
    if (row.trim() === "") continue;
    const item = /^- +(.+)$/.exec(row), setting = /^([a-z]+):(.*)$/.exec(row);
    if (item && open) lists[open]!.push(item[1]!);
    else if (setting && (LISTS as readonly string[]).includes(setting[1]!) && setting[2]!.trim() === "") lists[(open = setting[1]!)] = [];
    else if (setting && (LINES as readonly string[]).includes(setting[1]!)) { open = null; lines[setting[1]!] = setting[2]!.trim(); }
    else problems.push(`This line isn't a setting we know: "${row.slice(0, 60)}".`);
  }
  if (problems.length > 0) return { problems };
  const words = /^(\d+) to (\d+)$/.exec(lines.words ?? "");
  const result = recipeSchema.safeParse({
    title: lines.title ?? "", group: lines.group ?? "", about: lines.about ?? "", facts: items(lines.facts), quotes: items(lines.quotes), also: items(lines.also),
    numbers: items(lines.numbers).map((item) => { const [metric, period] = item.split(/\s+/); return { metric, period }; }),
    ask: (lists.ask ?? []).map(pairOf), sections: (lists.sections ?? []).map(pairOf), check: lists.check ?? [],
    words: words ? { from: Number(words[1]), to: Number(words[2]) } : { from: 0, to: 0 },
    email: lines.email === "yes", write: parts[2]!,
  });
  if (lines.email !== undefined && !["yes", "no"].includes(lines.email)) problems.push('email: Use "yes" or "no".');
  if (!words) problems.push('words: Give the length as "150 to 250".');
  else if (!result.success) problems.push(...result.error.issues.map((issue) => `${issue.path.join(" ")}: ${issue.message}`));
  else if (problems.length === 0) return { recipe: result.data };
  return { problems: [...new Set(problems)] };
}

/** The same file again, for a recipe that was changed on screen. */
export function writeRecipe(recipe: Recipe): string {
  const row = ({ name, hint }: { name: string; hint: string }) => `- ${name}${hint ? ` | ${hint}` : ""}`;
  return [
    "---", `title: ${recipe.title}`, `group: ${recipe.group}`, `about: ${recipe.about}`, `facts: ${recipe.facts.join(", ")}`,
    ...(recipe.quotes.length > 0 ? [`quotes: ${recipe.quotes.join(", ")}`] : []),
    ...(recipe.numbers.length > 0 ? [`numbers: ${recipe.numbers.map(({ metric, period }) => `${metric} ${period}`).join(", ")}`] : []),
    ...(recipe.also.length > 0 ? [`also: ${recipe.also.join(", ")}`] : []),
    `words: ${recipe.words.from} to ${recipe.words.to}`, `email: ${recipe.email ? "yes" : "no"}`,
    ...(recipe.ask.length > 0 ? ["ask:", ...recipe.ask.map(row)] : []),
    "sections:", ...recipe.sections.map(row), "check:", ...recipe.check.map((item) => `- ${item}`), "---", recipe.write, "",
  ].join("\n");
}
