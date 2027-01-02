// Automations: when something happens, if it fits, do up to three things. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { chatTool } from "../chat.ts";

/** What an automation made before January 2027 could start with. Those still run as they always did, until someone edits them. */
export const TRIGGERS = ["standout", "sync_failed", "deal_stale", "deal_pushed", "page_changed", "review_approved", "decision_opened", "proposals_waiting", "lead_waiting", "lead_unowned", "competitor_named"] as const;
export type Trigger = (typeof TRIGGERS)[number];
export const REACTIONS = ["slack_note", "open_decision", "add_change", "start_draft"] as const;
export type Reaction = (typeof REACTIONS)[number];
/** Which go together. A question never leads to another question, so an automation can't set off itself or another one. */
export const FITS: Record<Trigger, readonly Reaction[]> = {
  standout: ["slack_note", "open_decision"], sync_failed: ["slack_note", "add_change"],
  deal_stale: ["slack_note", "open_decision", "start_draft"], deal_pushed: ["slack_note", "open_decision", "start_draft"],
  page_changed: ["slack_note", "open_decision", "add_change", "start_draft"], review_approved: ["slack_note"], decision_opened: ["slack_note"], proposals_waiting: ["slack_note"], lead_waiting: ["slack_note"], lead_unowned: ["slack_note"], competitor_named: ["slack_note", "open_decision"],
};
/** These look at deals above an amount. */
export const WITH_AMOUNT: readonly Trigger[] = ["deal_stale", "deal_pushed"];

/**
 * Where a note goes. "chat": wherever Groundroot's other notes go, as before. "owner": whoever owns the deal in the CRM. A
 * person is someone with an account here, and gets a message only they see.
 */
export const place = z.discriminatedUnion("to", [
  z.object({ to: z.enum(["chat", "slack", "teams"]) }),
  z.object({ to: z.literal("channel"), id: z.string().regex(/^[CG][A-Z0-9]{2,30}$/), label: z.string().max(120).default("") }),
  z.object({ to: z.literal("owner") }),
  z.object({ to: z.literal("person"), id: z.string().min(1).max(60) }),
  z.object({ to: z.literal("role"), role: z.enum(["owner", "editor", "reader"]) }),
]);
export type Place = z.output<typeof place>;
export const BY_ADDRESS: Place = { to: "chat" };

/** One trigger joined to one action, as it was before there were rules. `amount` is in whole units of the workspace's currency. */
export type AutomationInput = { when: Trigger; then: Reaction; amount: number | null; names: boolean; to: Place };

// --- A rule ---

const DEAL_STEPS = ["note", "question", "draft"] as const;
/**
 * What can set off a rule, and what goes with it. `about`: what its conditions and "its owner" are about. `days`: the number someone
 * picks, and what it starts with. `later`: does it make sense to ask after some days whether it is still true? `does`: the steps that fit.
 * A question never leads to another question, and nothing here is set off by what an automation did.
 *
 * Places for what comes next, each with its reading in src/automations/find.ts:
 * - renewal_near (#109): a contract ends in `days` days, from companies.renews_on. about: "company", later: true.
 * - after_sync (#147, part 4): a tool was read.
 */
export const EVENTS = {
  deal_quiet: { about: "deal", days: 14, later: true, does: DEAL_STEPS },
  deal_no_meeting: { about: "deal", days: 7, later: true, does: DEAL_STEPS },
  deal_close_passed: { about: "deal", days: null, later: true, does: DEAL_STEPS },
  deal_moved: { about: "deal", days: null, later: true, does: DEAL_STEPS },
  deal_stale: { about: "deal", days: null, later: true, does: DEAL_STEPS },
  deal_pushed: { about: "deal", days: null, later: false, does: DEAL_STEPS },
  quiet_list: { about: "deal", days: 14, later: false, does: ["note"] },
  email_waiting: { about: "deal", days: null, later: true, does: DEAL_STEPS },
  guest_missed: { about: "deal", days: null, later: true, does: DEAL_STEPS },
  lead_waiting: { about: "lead", days: null, later: true, does: ["note"] },
  lead_unowned: { about: "lead", days: null, later: true, does: ["note"] },
  competitor_named: { about: "deal", days: null, later: false, does: ["note", "question"] },
  standout: { about: null, days: null, later: false, does: ["note", "question"] },
  ad_spend_over: { about: null, days: null, later: false, does: ["note", "question"] },
  campaign_no_leads: { about: null, days: null, later: false, does: ["note", "question"] },
  sync_failed: { about: null, days: null, later: false, does: ["note", "change"] },
  page_changed: { about: null, days: null, later: false, does: ["note", "question", "draft", "change"] },
  review_approved: { about: null, days: null, later: false, does: ["note"] },
  decision_opened: { about: null, days: null, later: false, does: ["note"] },
  proposals_waiting: { about: null, days: null, later: false, does: ["note"] },
} as const satisfies Record<string, { about: "deal" | "lead" | null; days: number | null; later: boolean; does: readonly ("note" | "question" | "draft" | "change")[] }>;
export type When = keyof typeof EVENTS;
export const WHENS = Object.keys(EVENTS) as [When, ...When[]];
export const MOVES = ["any", "forward", "back", "won", "lost"] as const;
export type Move = (typeof MOVES)[number];

/** Two conditions about the same one of these mean "one or the other". All others have to be true together. */
export const ONE_OF = ["stage", "pipeline", "owner", "source", "industry"] as const;
export const condition = z.discriminatedUnion("about", [
  // A stage, pipeline or owner by its ID here. A source or an industry as the CRM writes it.
  z.object({ about: z.enum(ONE_OF), is: z.string().min(1, "Pick one.").max(200) }),
  z.object({ about: z.enum(["amount_from", "amount_to"]), value: z.number("Enter an amount.").int("Enter a whole amount, without cents.").min(0, "Enter 0 or more.").max(1_000_000_000, "That is too large.") }),
  z.object({ about: z.literal("quiet"), days: z.number("Enter a number of days.").int("Enter whole days.").min(1, "Enter 1 or more.").max(180, "Enter 180 or fewer.") }),
]);
export type Condition = z.output<typeof condition>;
export const ABOUTS = [...ONE_OF, "amount_from", "amount_to", "quiet"] as const;
export type About = (typeof ABOUTS)[number];
/** Is there someone in the CRM whose deal or lead this is? */
export const hasOwner = (when: When): boolean => EVENTS[when].about !== null && when !== "lead_unowned";
/** What can be asked about a deal, and about a new lead. */
export const canAsk = (when: When): readonly About[] => {
  const { about } = EVENTS[when];
  return about === "deal" ? ABOUTS : about === "lead" ? (["owner", "source", "industry"] as const).filter((one) => one !== "owner" || hasOwner(when)) : [];
};

/** What code fills in. Everything else in a note is what someone wrote. */
export const BLANKS = ["what", "deal", "company", "amount", "stage", "link"] as const;
export type Blank = (typeof BLANKS)[number];
const wording = z.string().trim().min(1, "Write something, or use the standard text.").max(600, "Keep it under 600 characters.")
  .refine((text) => [...text.matchAll(/\{([^{}]*)\}/g)].every(([, name]) => (BLANKS as readonly string[]).includes(name!)), `In curly brackets, only these can stand: ${BLANKS.map((one) => `{${one}}`).join(", ")}.`);
/** Days to wait before this step. It then happens only if the same thing is still true. */
const after = z.number("Enter a number of days.").int("Enter whole days.").min(1, "Enter 1 or more.").max(30, "Enter 30 or fewer.").nullable();
export const step = z.discriminatedUnion("do", [
  z.object({ do: z.literal("note"), after, to: place, text: wording, /** May a deal's and a company's name stand in it? */ names: z.boolean() }),
  z.object({ do: z.enum(["question", "draft", "change"]), after }),
]);
export type Step = z.output<typeof step>;
export type NoteStep = Extract<Step, { do: "note" }>;
export const MOST_CONDITIONS = 5, MOST_STEPS = 3;

/** One automation that runs in code. A routine, which asks the AI, will be a second kind beside it (`automations.mode`). */
export const rule = z.object({
  title: z.string().trim().min(1, "Give it a name.").max(80, "Keep the name under 80 characters."),
  when: z.enum(WHENS),
  days: z.number("Enter a number of days.").int("Enter whole days.").min(1, "Enter 1 or more.").max(180, "Enter 180 or fewer.").nullable(),
  move: z.enum(MOVES).nullable(),
  /** Only for a list that comes at a set time. 0 is Sunday. */
  at: z.object({ weekday: z.int().min(0).max(6), clock: z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, "Pick a time.") }).nullable(),
  only: z.array(condition).max(MOST_CONDITIONS),
  steps: z.array(step).min(1, "Add at least one step.").max(MOST_STEPS),
  /** Notes may also arrive outside working hours. */
  anytime: z.boolean(),
}).superRefine(({ when, days, move, at, only, steps }, ctx) => {
  const kind = EVENTS[when];
  const wrong = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if ((kind.days !== null) !== (days !== null)) wrong(["days"], "Enter a number of days.");
  if ((when === "deal_moved") !== (move !== null)) wrong(["move"], "Pick how it moves.");
  if ((when === "quiet_list") !== (at !== null)) wrong(["at"], "Pick a day and a time.");
  only.forEach(({ about }, i) => { if (!canAsk(when).includes(about)) wrong(["only", i], "This can't be asked here. Take it away."); });
  steps.forEach((one, i) => {
    if (!(kind.does as readonly string[]).includes(one.do)) wrong(["steps", i, "do"], "Pick one of the steps on the list.");
    if (one.do === "note" && one.to.to === "owner" && !hasOwner(when)) wrong(["steps", i, "to"], "This isn't about something that has an owner. Pick another place.");
    if (one.after !== null && (!kind.later || i < steps.length - 1)) wrong(["steps", i, "after"], "Only the last step can wait, and only for something that can still be true later.");
  });
});
export type Rule = z.output<typeof rule>;

const ALL = ["owner", "editor", "reader"] as const, EDITORS = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });
const problem = z.object({ what: z.string(), next: z.string() });
export const automationsApi = {
  /** A new one is off until someone turns it on. */
  addAutomation: { method: "POST", path: "/api/automations", access: EDITORS, body: rule, returns: z.object({ id: z.string() }) },
  /** What waited for the old version is dropped. Whether it is on stays as it is. */
  changeAutomation: { method: "POST", path: "/api/automations/:id/rule", access: EDITORS, body: rule, returns: ok },
  switchAutomation: { method: "POST", path: "/api/automations/:id", access: EDITORS, body: z.object({ on: z.boolean() }), returns: ok },
  removeAutomation: { method: "DELETE", path: "/api/automations/:id", access: EDITORS, returns: ok },
  automationVersions: { method: "GET", path: "/api/automations/:id/versions", access: EDITORS, returns: z.object({ versions: z.array(z.object({ version: z.number(), at: z.iso.datetime(), by: z.string().nullable(), title: z.string(), sentence: z.string() })) }) },
  /** An earlier version becomes the newest one. */
  restoreAutomation: { method: "POST", path: "/api/automations/:id/versions/:version", access: EDITORS, returns: ok },
  /** For oneself only. */
  muteAutomation: { method: "POST", path: "/api/automations/:id/mute", access: ALL, body: z.object({ muted: z.boolean() }), returns: ok },
  /** Where a note can go, and what a condition can name. `app`: there is a Slack app that can write to a channel or a person. `problem`: why its channels aren't listed. */
  automationPlaces: { method: "GET", path: "/api/automation-places", access: EDITORS, returns: z.object({
    chats: z.array(chatTool), app: z.boolean(), channels: z.array(z.object({ id: z.string(), label: z.string() })), people: z.array(z.object({ id: z.string(), name: z.string() })), problem: problem.nullable(),
    sources: z.array(z.string()), industries: z.array(z.string()),
  }) },
  /** What it would have done in the last 30 days, with the sample company too. Nothing is sent or saved. */
  tryAutomation: { method: "POST", path: "/api/automation-tests", access: EDITORS, body: rule, returns: z.object({
    total: z.number(), /** The CRM doesn't say who was in contact with whom, so this can never be told. */ blind: z.boolean(),
    examples: z.array(z.object({ at: z.iso.datetime(), steps: z.array(z.object({ after: z.number().nullable(), text: z.string(), /** Who would have got a note, or why nobody. Empty for the other steps. */ to: z.array(z.string()) })) })),
  }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const automationsActions: Record<string, [done: string, tried: string]> = {
  "automation.add": ["Added an automation", "add an automation"],
  "automation.change": ["Changed an automation", "change an automation"],
  "automation.restore": ["Brought back an earlier version of an automation", "bring back an earlier version of an automation"],
  "automation.on": ["Turned an automation on", "turn an automation on"],
  "automation.off": ["Turned an automation off", "turn an automation off"],
  "automation.remove": ["Removed an automation", "remove an automation"],
};
