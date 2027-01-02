// Routines: an instruction in plain words that the AI follows at a set time or after something happened. It only reads, from a
// fixed list. And the box where someone writes what they want. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { answerView } from "./ask.ts";
import { canAsk, condition, EVENTS, hasOwner, MOST_CONDITIONS, MOVES, place, rule, WHENS, type When } from "./automations.ts";

/** What a routine may look at. Each goes through the same lookups as Ask (src/ask/lookups.ts), and someone ticks it. */
export const READS = ["numbers", "pipeline", "quotes", "facts", "companies", "campaigns"] as const;
export type Read = (typeof READS)[number];

export type EventWhen = Exclude<When, "quiet_list">;
/** A list at a set time is a rule. Everything else that can set off a rule can set off a routine too. */
export const EVENT_WHENS = WHENS.filter((one): one is EventWhen => one !== "quiet_list") as [EventWhen, ...EventWhen[]];
export const ROUTINE_WHENS = ["set_time", "after_sync", ...EVENT_WHENS] as const;
export type RoutineWhen = (typeof ROUTINE_WHENS)[number];
export const isEvent = (when: RoutineWhen): when is EventWhen => when !== "set_time" && when !== "after_sync";

/** "draft": the result stays in Groundroot, for owners and editors. */
export const target = z.union([z.object({ to: z.literal("draft") }), place]);
export type Target = z.output<typeof target>;
/** In US dollars a day. One run costs about a cent. */
export const LIMIT = { min: 0.05, max: 20, usual: 0.5 } as const;
export const MOST_INSTRUCTION = 1500;
const TOO_LONG = "Keep it under 1,500 characters.";

export const routine = z.object({
  title: rule.shape.title,
  instruction: z.string().trim().min(10, "Write what it should find out and say.").max(MOST_INSTRUCTION, TOO_LONG),
  when: z.enum(ROUTINE_WHENS),
  days: rule.shape.days, move: z.enum(MOVES).nullable(),
  /** 0 is Sunday. */
  at: z.object({ weekdays: z.array(z.int().min(0).max(6)).min(1, "Pick a day.").max(7), clock: z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, "Pick a time.") }).nullable(),
  /** After a sync: of which kind of tool. null: of any. */
  tool: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).nullable(),
  only: z.array(condition).max(MOST_CONDITIONS),
  reads: z.array(z.enum(READS)).min(1, "Tick at least one thing it may look at.").max(READS.length),
  to: target,
  /** May a deal's or a company's name leave Groundroot with it? */
  names: z.boolean(),
  limit: z.number("Enter an amount.").min(LIMIT.min, "Enter $0.05 or more.").max(LIMIT.max, "Enter $20 or less."),
  anytime: z.boolean(),
}).superRefine(({ when, days, move, at, tool, only, to }, ctx) => {
  const wrong = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if ((isEvent(when) && EVENTS[when].days !== null) !== (days !== null)) wrong(["days"], "Enter a number of days.");
  if ((when === "deal_moved") !== (move !== null)) wrong(["move"], "Pick how it moves.");
  if ((when === "set_time") !== (at !== null)) wrong(["at"], "Pick a day and a time.");
  if (tool !== null && when !== "after_sync") wrong(["tool"], "This only goes with a sync.");
  only.forEach(({ about }, i) => { if (!isEvent(when) || !canAsk(when).includes(about)) wrong(["only", i], "This can't be asked here. Take it away."); });
  if (to.to === "owner" && !(isEvent(when) && hasOwner(when))) wrong(["to"], "This isn't about something that has an owner. Pick another place.");
});
export type Routine = z.output<typeof routine>;

/**
 * What came back from the box. A rule or a routine can have gaps, as one from a file can: a channel or person without an ID, a
 * condition without a value. So it isn't checked as a finished one. `open`: what the person still has to pick or check.
 */
export const understood = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rule"), rule: z.custom<z.output<typeof rule>>((value) => typeof value === "object" && value !== null), open: z.array(z.string()) }),
  z.object({ kind: z.literal("routine"), routine: z.custom<Routine>((value) => typeof value === "object" && value !== null), open: z.array(z.string()) }),
  /** Nothing can be filled in yet. `add`: sentences that a button puts under what was typed. */
  z.object({ kind: z.literal("question"), questions: z.array(z.object({ ask: z.string(), add: z.array(z.string()) })) }),
]);
export type Understood = z.output<typeof understood>;

const EDITORS = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });
export const routinesApi = {
  /** Nothing is saved or turned on by this. The form opens with what was understood. */
  sayAutomation: { method: "POST", path: "/api/automation-words", access: EDITORS, body: z.object({ text: z.string().trim().min(10, "Write a whole sentence.").max(MOST_INSTRUCTION, TOO_LONG) }), returns: understood },
  /** A new one is off until someone turns it on. */
  addRoutine: { method: "POST", path: "/api/routines", access: EDITORS, body: routine, returns: z.object({ id: z.string() }) },
  /** From then on it reads with the role of whoever changed it. */
  changeRoutine: { method: "POST", path: "/api/routines/:id", access: EDITORS, body: routine, returns: ok },
  /** Once, also while it is off. Only whoever it belongs to can do this, and only they see what comes out. `key` is made on the page, so that a second try doesn't run it twice. */
  runRoutine: { method: "POST", path: "/api/routines/:id/run", access: EDITORS, body: z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }), returns: z.object({ run: z.string() }) },
  routineResult: { method: "GET", path: "/api/routine-runs/:id", access: EDITORS, returns: z.object({
    title: z.string(), at: z.iso.datetime(), /** Run once by hand: nothing was sent. */ byHand: z.boolean(), answer: answerView,
    /** The very text of its note, or what it would be. null for one that stays here. */ note: z.string().nullable(),
    looked: z.array(z.string()),
  }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const routinesActions: Record<string, [done: string, tried: string]> = {
  "routine.add": ["Added a routine", "add a routine"],
  "routine.change": ["Changed a routine", "change a routine"],
  "routine.restore": ["Brought back an earlier version of a routine", "bring back an earlier version of a routine"],
  "routine.run": ["Ran a routine once by hand", "run a routine once by hand"],
};
