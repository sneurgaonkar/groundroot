// "Say it in your own words": what someone typed becomes a rule or a routine in
// its form, or a question. The AI only sorts the words into fields. Code then
// looks each number, time and name up in what was typed, and each
// person, stage, pipeline, owner, source and tool on the real lists. What isn't
// there stays empty and is asked for. Nothing is saved or turned on here.
import { z } from "zod";
import { askModel, type AiContext, type AskModel } from "../ai/index.ts";
import { ABOUTS, canAsk, EVENTS, hasOwner, MOST_CONDITIONS, MOST_STEPS, MOVES, ONE_OF, rule as ruleShape, WHENS, type About, type Condition, type Place, type Rule, type Step, type When } from "../core/api/automations.ts";
import { LIMIT, READS, routine as routineShape, type Routine, type RoutineWhen, type Target, type Understood } from "../core/api/routines.ts";
import type { readNames } from "./rules.ts";
import type { Places } from "./places.ts";
import { PICK, textFor } from "./words.ts";

const WHERES = ["team_chat", "slack", "teams", "channel", "its_owner", "person", "everyone_with_role", "draft_here"] as const;
const text = (most: number) => z.string().trim().max(most);
export const saidForm = z.object({
  kind: z.enum(["rule", "routine", "unclear"]),
  title: text(120),
  when: z.enum(["set_time", "after_sync", ...WHENS]).nullable(),
  days: z.number().nullable(), move: z.enum(MOVES).nullable(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7), clock: text(5).nullable(),
  tool: text(60).nullable(),
  only: z.array(z.object({ about: z.enum(ABOUTS), name: text(120).nullable(), number: z.number().nullable() })).max(MOST_CONDITIONS),
  steps: z.array(z.object({ do: z.enum(["note", "question", "draft", "change"]), later_days: z.number().nullable(), where: z.enum(WHERES).nullable(), name: text(120).nullable(), role: z.enum(["owner", "editor", "reader"]).nullable() })).max(MOST_STEPS),
  reads: z.array(z.enum(READS)).max(READS.length),
});
export type SaidForm = z.output<typeof saidForm>;

const INSTRUCTION = `You sort what someone at a small company typed into the fields of an automation. You don't add, improve or guess anything. Code checks each field against what was typed.

"kind":
- "rule": something happens, and then always the same thing follows: a note, a question for the team, an empty draft, or a line in the list of changes. Nothing has to be read, compared, summed up or written. Also a plain list of quiet deals at a set time.
- "routine": someone has to look at data and write something about it each time, such as a summary, what deals have in common, what customers said, or how numbers moved.
- "unclear": nobody could tell what should start it or what should happen. Then leave out whatever isn't said.

"title": a short name of three to seven words, made of the person's own words. No names of people or companies.

"when": what starts it. null if it isn't said, or if nothing here fits.
- "set_time": at a time, such as every Monday. Only for a routine. "after_sync": after a tool was read or synced, with the tool's name in "tool". Only for a routine.
${WHENS.map((when) => `- "${when}": ${PICK[when]}`).join("\n")}
"days": for deal_quiet, deal_no_meeting and quiet_list, the number of days that was typed. Two weeks are 14. null if none was typed.
"move": for deal_moved: "forward", "back", "won", "lost", or "any".
"weekdays" and "clock": for a set time. 0 is Sunday and 6 is Saturday. Every day is all seven, and every working day is 1 to 5. "clock" as 24 hours, such as "09:00". null if no time was typed. Otherwise leave "weekdays" empty.

"only": each condition that was typed. "amount_from" and "amount_to" need "number", in whole units: $10k is 10000. "quiet" needs "number", in days, and is only for a silence that comes on top of what starts it. The others need "name": the very words that were typed for the stage, pipeline, owner, source or industry.

"steps": what follows, in order. For a routine exactly one with "do": "note", which says where its result goes.
- "do": "note" tells someone, "question" asks the team what to do, "draft" starts a draft, "change" writes it into the list of changes.
- "later_days": only if it should happen some days later if it's still true. Otherwise null.
- "where", for a note: "channel" with its name in "name", "person" with the name in "name" ("me" for the person who types), "its_owner" for the owner of the deal or lead, "everyone_with_role" with "role", "slack" or "teams" if only that is named, "team_chat" for the team's chat or the team as a whole, "draft_here" if the result should stay here as a draft. null if it isn't said who should hear it. Never pick one yourself.

"reads", for a routine: only what it needs. "numbers": leads, deals, revenue, visits, clicks or ad spend over time. "pipeline": how the pipeline changed, or which value slipped, was won or lost. "quotes": what customers said on calls. "facts": what the company has approved about itself. "companies": one company's deals and meetings. "campaigns": campaigns and events. Empty for a rule.`;

export async function readWords(ctx: AiContext, ask: AskModel | undefined, typed: string): Promise<SaidForm> {
  return (ask ?? askModel)(ctx, { job: "automations.say", module: "automations", instruction: INSTRUCTION, material: { typed }, schema: saidForm });
}

// --- What was typed, looked at by code ---

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const TIMES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, hundred: 100, week: 7, weeks: 7, month: 30, months: 30 };
/** Every number in a text, also as it is meant: "two weeks" is 2 and 14, and "$10k" is 10 and 10,000. */
export function numbersIn(typed: string): Set<number> {
  const words = typed.toLowerCase().replaceAll(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [];
  const found = new Set<number>();
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    let n = /^\d/.test(word) ? Number(word) : word === "a" || word === "an" ? 1 : SMALL.includes(word) ? SMALL.indexOf(word) : TENS.indexOf(word) > 1 ? TENS.indexOf(word) * 10 : word === "fortnight" ? 14 : NaN;
    if (Number.isNaN(n)) continue;
    if (TENS.indexOf(word) > 1 && SMALL.indexOf(words[i + 1] ?? "") > 0 && SMALL.indexOf(words[i + 1]!) < 10) n += SMALL.indexOf(words[++i]!);
    if (word !== "a" && word !== "an") found.add(n);
    for (let times = TIMES[words[i + 1] ?? ""]; times; times = TIMES[words[++i + 1] ?? ""]) found.add(n *= times);
  }
  return found;
}
/** Was this time of day typed? "9" alone can be either half of the day. */
export function hasClock(typed: string, clock: string): boolean {
  const lower = typed.toLowerCase().replaceAll(/\b([ap])\.m\.?/g, "$1m");
  if (/\bnoon\b/.test(lower) && clock === "12:00") return true;
  if (/\bmidnight\b/.test(lower) && clock === "00:00") return true;
  const [hour, minute] = clock.split(":").map(Number) as [number, number];
  return [...lower.matchAll(new RegExp(`\\b(\\d{1,2}|${SMALL.slice(1, 13).join("|")})(?::(\\d\\d))?\\s?(am|pm)?\\b`, "g"))].some(([, said, minutes = "0", half]) => {
    const n = /^\d/.test(said!) ? Number(said) : SMALL.indexOf(said!);
    const hours = half === "am" ? [n % 12] : half === "pm" ? [(n % 12) + 12] : [n, n + 12];
    return hours.includes(hour) && Number(minutes) === minute;
  });
}
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function hasDays(typed: string, days: readonly number[]): boolean {
  const lower = typed.toLowerCase();
  if (days.length === 7) return /\b(?:every ?day|each day|daily|every (?:morning|noon|afternoon|evening|night))\b/.test(lower);
  if (days.length === 5 && days.every((day) => day >= 1 && day <= 5) && /\b(?:every|each) (?:week ?day|working day|work ?day|business day)|\bweek ?days\b|\bworking days\b|\bmonday (?:to|through|until) friday\b/.test(lower)) return true;
  return days.length > 0 && days.every((day) => new RegExp(`\\b${DAYS[day]}s?\\b`).test(lower) || new RegExp(`\\b${DAYS[day]!.slice(0, 3)}\\b`).test(lower));
}
const simple = (name: string) => name.normalize("NFKC").toLowerCase().replaceAll(/[“”"'’#]/g, "").replaceAll(/\s+/g, " ").trim();
/** Did the person write this very name? */
const wrote = (typed: string, name: string) => ` ${simple(typed).replaceAll(/[.,;:!?()]/g, " ")} `.includes(` ${simple(name).replaceAll(/[.,;:!?()]/g, " ")} `);

type Named = { id: string; name: string };
export type Lists = Awaited<ReturnType<typeof readNames>>["lists"] & Pick<Places, "people" | "sources" | "industries" | "app">;

/** From the AI's form to what the page opens. Everything is checked against what was typed and what is there. `me` is whoever typed it. */
export function fit(form: SaidForm, typed: string, lists: Lists, me: string): Understood {
  const numbers = numbersIn(typed), open: string[] = [], questions: { ask: string; add: string[] }[] = [];
  const isRoutine = form.kind === "routine" || (form.kind === "rule" && (form.when === "set_time" || form.when === "after_sync"));
  const when: RoutineWhen | When | null = isRoutine && form.when === "quiet_list" ? "set_time" : form.when;
  const event = when !== null && when !== "set_time" && when !== "after_sync" ? when : null;

  if (when === null || form.kind === "unclear") questions.push({ ask: when === null ? "When should it start? It can be a day and a time, or something that happens, such as a deal that goes quiet." : "What should happen then? It can send a note, or look something up and write about it.", add: when === null ? ["Do this every Monday at 9 AM.", "Do this when a deal is won."] : [] });
  if (form.kind !== "unclear" && form.steps.length === 0) questions.push({ ask: "What should happen then? It can send a note, or look something up and write about it.", add: [] });

  let at: { weekdays: number[]; clock: string } | null = null;
  if (when === "set_time" || when === "quiet_list") {
    const weekdays = [...new Set(form.weekdays)].sort();
    if (!hasDays(typed, weekdays) || (when === "quiet_list" && weekdays.length !== 1)) questions.push({ ask: when === "quiet_list" ? "On which day of the week should the list come?" : "On which days should it run?", add: ["Every Monday at 9 AM.", ...(when === "set_time" ? ["Every working day at 9 AM."] : [])] });
    const isTyped = form.clock !== null && /^([01]\d|2[0-3]):(00|30)$/.test(form.clock) && hasClock(typed, form.clock);
    if (!isTyped) open.push("You didn't say a full or half hour, so it says 9:00 AM. Check the time.");
    at = { weekdays, clock: isTyped ? form.clock! : "09:00" };
  }

  const place = (step: SaidForm["steps"][number]): Target | null => {
    const gap = (why: string): Place => { open.push(why); return { to: "person", id: "" }; };
    const named = step.name !== null && (wrote(typed, step.name) || (step.where === "person" && /^(?:me|myself)$/i.test(step.name) && /\b(?:me|myself|my|i)\b/i.test(typed))) ? step.name : null;
    // Without our Slack app the form can only offer the team's chat, so this says that it isn't what was asked for.
    if (!lists.app && (step.where === "person" || step.where === "its_owner" || step.where === "everyone_with_role")) { open.push("To write to a person, an owner first connects Slack channels under Connections. Until then it says your team's chat, so look at where it goes."); return { to: "chat" }; }
    switch (step.where) {
      // A channel can have guests in it, so a note goes to people or to the chat that an owner connected.
      case "channel": open.push(`Groundroot can't post in ${named === null ? "a channel that you pick" : `the channel "${named.replace(/^#/, "")}"`}. It says your team's chat, so look at where it goes.`); return { to: "chat" };
      case "person": {
        if (named !== null && /^(?:me|myself)$/i.test(named)) return { to: "person", id: me };
        const found = named === null ? [] : byName(lists.people, named);
        if (found.length === 1) return { to: "person", id: found[0]!.id };
        return gap(named === null ? "You didn't name the person. Pick someone." : found.length > 1 ? `There is more than one "${named}" here. Pick who you mean.` : `Nobody here is called "${named}". Pick someone.`);
      }
      case "its_owner": return event && hasOwner(event) && /\bowner|\bwhoever\b|\brep\b|\bseller|\bsalesperson\b|\bheld it\b/i.test(typed) ? { to: "owner" } : null;
      case "everyone_with_role": return step.role && new RegExp(`\\b(?:${step.role}s?|every ${step.role})\\b`, "i").test(typed) ? { to: "role", role: step.role } : null;
      case "slack": case "teams": return new RegExp(`\\b${step.where}\\b`, "i").test(typed) ? { to: step.where } : null;
      case "team_chat": return /\b(?:team|teams|chat|slack|everyone|everybody|us)\b/i.test(typed) ? { to: "chat" } : null;
      case "draft_here": return isRoutine && /\b(?:draft|here|groundroot|keep|save)\b/i.test(typed) ? { to: "draft" } : null;
      case null: return null;
    }
  };
  const who = (owner: boolean) => questions.push({ ask: "Who should hear about it?", add: [...(owner ? ["Tell the owner."] : []), "Post it in the team's chat.", "Send it to me.", ...(isRoutine ? ["Keep it as a draft here."] : [])] });

  const only: Condition[] = form.only.flatMap(({ about, name, number }): Condition[] => {
    if (event && !canAsk(event).includes(about)) { open.push(`It can't look at the ${WORD[about]} here, so that was left out.`); return []; }
    if (!event) { open.push(`A routine at a set time has no conditions. What you wrote about the ${WORD[about]} is part of its instruction.`); return []; }
    if (about === "amount_from" || about === "amount_to" || about === "quiet") {
      if (number === null || !Number.isInteger(number) || !numbers.has(number)) { open.push(`I'm not sure about the ${WORD[about]}, so that was left out. Add it under "Only if".`); return []; }
      return [about === "quiet" ? { about, days: number } : { about, value: number }];
    }
    const said = name !== null && wrote(typed, name) ? name : null;
    const found = said === null ? [] : listed(lists, about, said, form.only.find((one) => one.about === "pipeline")?.name ?? null);
    if (found.length !== 1) open.push(said === null ? `You didn't name the ${WORD[about]}. Pick it.` : found.length > 1 ? `There is more than one ${WORD[about]} called "${said}". Pick yours.` : `I can't find the ${WORD[about]} "${said}". Pick it from the list, or take it away.`);
    return [{ about, is: found.length === 1 ? found[0]! : "" }];
  });
  // Something typed that no field took.
  const used = new Set(only.flatMap((one) => ("value" in one ? [one.value] : [])));
  if (!isRoutine) for (const money of amountsIn(typed)) if (!used.has(money)) open.push(`You wrote an amount of ${money.toLocaleString("en-US")}, and nothing here uses it. Look at "Only if".`);

  let days: number | null = null;
  if (event && EVENTS[event].days !== null) {
    const isTyped = form.days !== null && Number.isInteger(form.days) && form.days >= 1 && form.days <= 180 && numbers.has(form.days);
    days = isTyped ? form.days : EVENTS[event].days;
    if (!isTyped) open.push(`You didn't say after how many days, so it says ${days}. Check it.`);
  }
  if (event === "deal_moved" && form.move === null) open.push("You didn't say how the deal moves. Pick it, or leave it at any move.");
  const move = event === "deal_moved" ? form.move ?? "any" : null;
  const title = titleOf(form.title, numbers) ?? (event ? PICK[event].charAt(0).toUpperCase() + PICK[event].slice(1) : "Report").slice(0, 80);
  if (/\bnames?\b/i.test(typed)) open.push("Names of deals and companies stay out of it until you tick that.");

  if (isRoutine && when !== null) {
    const step = form.steps[0], to = step ? place(step) : null;
    if (step && !to) who(event !== null && hasOwner(event));
    let tool: string | null = null;
    if (when === "after_sync" && form.tool !== null) {
      const found = wrote(typed, form.tool) ? lists.tools.filter(({ name }) => simple(name) === simple(form.tool!)) : [];
      if (found.length === 1) tool = found[0]!.id; else open.push(`I can't find a connected tool called "${form.tool}", so it runs after any tool was read. Pick yours.`);
    }
    missedChannels(typed, open);
    if (questions.length > 0) return { kind: "question", questions };
    const reads = [...new Set(form.reads)];
    if (reads.length === 0) open.push("Tick what it may look at.");
    // Its instruction is what was typed, word for word, and never the AI's version of it.
    const routine: Routine = { title, instruction: typed, when: when as RoutineWhen, days, move, at, tool, only, reads, to: to!, names: false, limit: LIMIT.usual, anytime: false };
    return routineShape.safeParse(filled({ ...routine, reads: reads.length > 0 ? reads : ["numbers"] })).success ? { kind: "routine", routine, open: once(open) } : NOT_UNDERSTOOD;
  }

  if (event === null) return { kind: "question", questions };
  const { does, later } = EVENTS[event];
  const steps = form.steps.flatMap((step, i): Step[] => {
    if (!(does as readonly string[]).includes(step.do)) { open.push(`It can't ${DOES[step.do]} for this, so that step was left out.`); return []; }
    let after: number | null = null;
    if (step.later_days !== null) {
      if (!later || i < form.steps.length - 1) open.push("Only the last step can wait, and only for something that can still be true later. Look at the steps.");
      else { const isTyped = Number.isInteger(step.later_days) && step.later_days >= 1 && step.later_days <= 30 && numbers.has(step.later_days); after = isTyped ? step.later_days : 7; if (!isTyped) open.push("I'm not sure after how many days the last step comes, so it says 7. Check it."); }
    }
    if (step.do !== "note") return [{ do: step.do, after }];
    const to = place(step);
    if (!to || to.to === "draft") { who(hasOwner(event)); return []; }
    return [{ do: "note", after, to, text: textFor(event, false), names: false }];
  });
  missedChannels(typed, open);
  if (questions.length > 0) return { kind: "question", questions: questions.filter((one, i) => questions.findIndex(({ ask }) => ask === one.ask) === i) };
  const rule: Rule = { title, when: event, days, move, at: event === "quiet_list" ? { weekday: at!.weekdays[0]!, clock: at!.clock } : null, only, steps, anytime: false };
  return ruleShape.safeParse({ ...rule, only: rule.only.map(whole), steps: steps.map((step) => (step.do === "note" ? { ...step, to: picked(step.to) } : step)) }).success ? { kind: "rule", rule, open: once(open) } : NOT_UNDERSTOOD;
}
const NOT_UNDERSTOOD: Understood = { kind: "question", questions: [{ ask: "I couldn't make an automation of that. Say when it should start, and what should happen then.", add: [] }] };
const WORD: Record<About, string> = { stage: "stage", pipeline: "pipeline", owner: "owner", source: "source", industry: "industry", amount_from: "amount", amount_to: "amount", quiet: "days without contact" };
const DOES = { note: "send a note", question: "ask the team", draft: "start a draft", change: "add a line to the list of changes" } as const;
const once = (lines: readonly string[]) => [...new Set(lines)];
/** A gap, filled for the moment, so that everything else can be checked. */
const picked = <T extends Target>(to: T): T => (to.to === "person" && !to.id ? { ...to, id: "x" } : to);
const whole = (one: Condition): Condition => ("is" in one && !one.is ? { ...one, is: "x" } : one);
const filled = (routine: Routine): Routine => ({ ...routine, to: picked(routine.to), only: routine.only.map(whole) });

/** By the whole name, or by the first name if that is only one person. */
function byName(people: readonly Named[], said: string): Named[] {
  const exact = people.filter(({ name }) => simple(name) === simple(said));
  return exact.length > 0 ? exact : people.filter(({ name }) => simple(name).split(" ")[0] === simple(said));
}
/** The IDs, or for a source and an industry the words of the CRM, that go by this name. */
function listed(lists: Lists, about: (typeof ONE_OF)[number], said: string, pipeline: string | null): string[] {
  const same = (name: string) => simple(name) === simple(said);
  if (about === "source") return lists.sources.filter(same);
  if (about === "industry") return lists.industries.filter(same);
  if (about === "owner") return byName(lists.owners, said).map(({ id }) => id);
  if (about === "pipeline") return lists.pipelines.filter(({ name }) => same(name)).map(({ id }) => id);
  const all = lists.stages.filter(({ name }) => same(name)), inOne = pipeline === null ? [] : all.filter((one) => simple(one.pipeline) === simple(pipeline));
  return (inOne.length > 0 ? inOne : all).map(({ id }) => id);
}
/** A channel that was typed with its "#", and that nothing was said about yet. */
function missedChannels(typed: string, open: string[]): void {
  const names = new Set([...typed.matchAll(/(?<!\S)#([\p{L}\p{N}_-]{1,80})/gu)].map(([, name]) => name!));
  for (const name of names) if (!open.some((line) => line.includes(`"${name}"`))) open.push(`You wrote #${name}, and Groundroot can't post there. Look at where it goes.`);
}
/** Amounts with a sign or a "k": "$10,000", "10k". */
export const amountsIn = (typed: string): number[] => [...typed.toLowerCase().matchAll(/([$€£])\s?(\d[\d,]{0,12}(?:\.\d{1,2})?)\s?(k|m|thousand|million)?\b|\b(\d{1,6}(?:\.\d{1,2})?)(k)\b/g)].map(([, , money, times, bare, k]) => Number((money ?? bare)!.replaceAll(",", "")) * (TIMES[times ?? k ?? ""] ?? 1));
/** The AI's title, unless it holds a number that nobody typed or an address. */
function titleOf(said: string, numbers: ReadonlySet<number>): string | null {
  const title = said.replaceAll(/[\p{C}<>{}[\]]/gu, "").trim();
  return title === "" || title.length > 80 || /https?:|www\.|@/i.test(title) || [...numbersIn(title)].some((n) => !numbers.has(n)) ? null : title;
}
