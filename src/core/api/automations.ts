// Automations: one trigger joined to one action. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { chatTool } from "../chat.ts";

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

/** `amount` is in whole dollars, or in whole units of the workspace's currency. `names`: a deal's name may go to the team's chat. */
const automationInput = z.object({
  when: z.enum(TRIGGERS), then: z.enum(REACTIONS),
  amount: z.number("Enter an amount, or 0 for every deal.").int("Enter a whole amount, without cents.").min(0, "Enter 0 or more.").max(1_000_000_000, "That is too large.").nullable(),
  names: z.boolean(), to: place.default(BY_ADDRESS),
})
  .refine(({ when, then }) => FITS[when].includes(then), { path: ["then"], message: "Pick one of the actions on the list." })
  .refine(({ when, amount }) => !WITH_AMOUNT.includes(when) || amount !== null, { path: ["amount"], message: "Enter an amount, or 0 for every deal." })
  .refine(({ when, to }) => to.to !== "owner" || WITH_AMOUNT.includes(when), { path: ["to"], message: "This isn't about a deal, so it has no owner. Pick another place." });
export type AutomationInput = z.output<typeof automationInput>;

const EDITORS = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });
const problem = z.object({ what: z.string(), next: z.string() });
export const automationsApi = {
  /** A new one is off until someone turns it on. */
  addAutomation: { method: "POST", path: "/api/automations", access: EDITORS, body: automationInput, returns: z.object({ id: z.string() }) },
  switchAutomation: { method: "POST", path: "/api/automations/:id", access: EDITORS, body: z.object({ on: z.boolean() }), returns: ok },
  removeAutomation: { method: "DELETE", path: "/api/automations/:id", access: EDITORS, returns: ok },
  /** Where a note can go. `app`: there is a Slack app that can write to a channel or a person. `problem`: why its channels aren't listed. */
  automationPlaces: { method: "GET", path: "/api/automation-places", access: EDITORS, returns: z.object({
    chats: z.array(chatTool), app: z.boolean(), channels: z.array(z.object({ id: z.string(), label: z.string() })), people: z.array(z.object({ id: z.string(), name: z.string() })), problem: problem.nullable(),
  }) },
  /** What it would have done in the last 30 days, with the sample company too. Nothing is sent or saved. */
  tryAutomation: { method: "POST", path: "/api/automation-tests", access: EDITORS, body: automationInput, returns: z.object({ total: z.number(), examples: z.array(z.object({ at: z.iso.datetime(), text: z.string() })) }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const automationsActions: Record<string, [done: string, tried: string]> = {
  "automation.add": ["Added an automation", "add an automation"],
  "automation.on": ["Turned an automation on", "turn an automation on"],
  "automation.off": ["Turned an automation off", "turn an automation off"],
  "automation.remove": ["Removed an automation", "remove an automation"],
};
