// Every sentence about a routine, for the page, its file and the database. And
// how what it wrote becomes the text of a note.
import type { Returns } from "../core/contract.ts";
import { isEvent, type Read, type Routine, type RoutineWhen } from "../core/api/routines.ts";
import { clockWords } from "../core/dates.ts";
import { ruleSentence, placeWords, WEEKDAYS, type Names } from "./words.ts";

/** What it may look at: a label, and what that lets it see. */
export const READ_WORDS: Record<Read, readonly [label: string, sees: string]> = {
  numbers: ["Numbers", "leads, deals, revenue, visits, search clicks and ad spend, with what was logged at the same time"],
  pipeline: ["Pipeline", "how its value changed: new, won, lost, and moved to later"],
  quotes: ["What customers said", "lines from calls. Text that is copied from your CRM stays out"],
  facts: ["Approved facts", "what your Brain holds as approved"],
  companies: ["Companies and deals", "one company at a time: its deals, its last call and its next meeting"],
  campaigns: ["Campaigns", "their status, dates, budget and goal"],
};
const list = new Intl.ListFormat("en-US");
export const readsWords = (reads: readonly Read[]): string => list.format(reads.map((one) => READ_WORDS[one][0].toLowerCase()));

const all = (days: readonly number[], of: readonly number[]) => days.length === of.length && of.every((day) => days.includes(day));
export const WORKDAYS = [1, 2, 3, 4, 5], EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const daysWords = (days: readonly number[]): string => (all(days, EVERY_DAY) ? "day" : all(days, WORKDAYS) ? "weekday" : list.format([...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => WEEKDAYS[day]!)));

/** How it starts: "Every Monday at 9:00 AM" or "When a deal is won". */
export function startWords({ when, days, move, at, tool, only }: Pick<Routine, "when" | "days" | "move" | "at" | "tool" | "only">, names: Names): string {
  if (when === "set_time") return at && at.weekdays.length > 0 ? `Every ${daysWords(at.weekdays)} at ${clockWords(at.clock)}` : "At a set time";
  if (when === "after_sync") return `After ${tool ? names.tool(tool) : "any of your tools"} was read`;
  // The same words as for a rule, without what follows.
  return ruleSentence({ when, days, move, at: null, only, steps: [], anytime: false }, names).replace(/,? $/, "");
}
export const targetWords = (to: Routine["to"], when: RoutineWhen, names: Names): string => (to.to === "draft" ? "keep the result here for your team" : placeWords(to, isEvent(when) ? when : "standout", names));
export const routineSentence = (one: Omit<Routine, "title" | "instruction">, names: Names): string =>
  `${startWords(one, names)}, the AI looks at ${one.reads.length > 0 ? readsWords(one.reads) : "what you tick below"}. Then ${targetWords(one.to, one.when, names)}${one.names && one.to.to !== "draft" ? ", with names" : ""}.`;

type Answer = Returns<"routineResult">["answer"];
/** Under every result that leaves Groundroot. */
export const BY_AI = "Written by AI from your data.", FROM_SAMPLE = "Sample data is loaded, so this can include the made-up company.";
const MOST_NOTE = 2200;
/**
 * Plain text that can't call anyone or lead anywhere. Slack gets its text escaped and Teams as bare text, so this is the second
 * lock: no "@", nothing that looks like an address, no brackets that a chat could take for a link, no signs that format.
 */
export const harmless = (text: string): string => text
  .replaceAll(/[\p{Cf}\p{Cc}]/gu, (sign) => (sign === "\n" ? "\n" : ""))
  .replaceAll(/\S+/g, (word) => (isAddress(word) ? "(address left out)" : word))
  .replaceAll(/[@<>[\]`*_~|]/g, "");
/** Also a bare one: a chat makes a link of "tern.example" by itself. */
const isAddress = (word: string) => /:\/\/|^\W*(?:www\.|mailto:|tel:|javascript:|data:)|[^\s@]@[^\s@]/i.test(word) || /[A-Za-z0-9-]\.(?:[a-z]{2,}|[A-Z]{2,})(?:$|[^A-Za-z])/.test(word);

/** What its note says. `hide` takes names out, where nobody turned them on. */
export function noteOf(answer: Pick<Answer, "lines" | "notes" | "sample">, hide: (text: string) => string): string {
  const lines = answer.lines.map((line) => line.map((part) => (part.kind === "quote" ? `"${part.text}"` : part.text)).join(""));
  const foot = [...answer.notes, ...(answer.sample ? [FROM_SAMPLE] : []), BY_AI];
  const clean = (text: string) => harmless(hide(text)).trim();
  const end = foot.map(clean).join(" "), kept: string[] = [];
  for (const line of lines.map(clean).filter(Boolean)) {
    if ([...kept, line, end].join("\n").length > MOST_NOTE) { kept.push("There is more in Groundroot."); break; }
    kept.push(line);
  }
  return `${kept.join("\n")}\n\n${end}`;
}
