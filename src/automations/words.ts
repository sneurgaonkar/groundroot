// Every sentence of an automation. The wording is fixed: nothing a person or
// another tool wrote goes to Slack or Teams, except a deal's name where someone chose that.
import type { AutomationInput, Place, Reaction, Trigger } from "../core/api/automations.ts";
import { formatValue, minorUnits } from "../metrics/format.ts";

const over = (amount: number, currency: string) => (amount === 0 ? "a deal" : `a deal of ${formatValue(minorUnits(amount, currency), "money", currency)} or more`);
/** After "When". */
export const WHEN: Record<Trigger, (amount: number, currency: string) => string> = {
  standout: () => "a number is well above or below its usual level last week",
  sync_failed: () => "a tool stops syncing",
  deal_stale: (amount, currency) => `${over(amount, currency)} has had no change for 60 days`,
  deal_pushed: (amount, currency) => `${over(amount, currency)} moves to a later month`,
  page_changed: () => "a page you watch in Signals changes",
  review_approved: () => "someone approves a weekly review",
  decision_opened: () => "a new question is waiting for an answer",
  proposals_waiting: () => "new clean-up suggestions are waiting",
  lead_waiting: () => "a new lead has waited too long for an answer, by the hours set under Follow-ups",
  lead_unowned: () => "new leads come in that nobody owns",
  competitor_named: () => "a competitor comes up on an open deal for the first time",
};
/** After "then". Saved sentences hold these words, so a screen names the connected chat with inChat. */
export const THEN: Record<Reaction, string> = {
  slack_note: "post a note to Slack", open_decision: "ask your team what to do, under Brain", add_change: "write it down in the list of changes",
  start_draft: "start a draft under Write",
};
const ROLE = { owner: "owner", editor: "editor", reader: "reader" } as const;
/** The place in the sentence that is saved. It names no person, because that name could change. */
export function toPlace(to: Place): string {
  switch (to.to) {
    case "channel": return `post a note to ${to.label || "a channel"} in Slack`;
    case "owner": return "send the deal's owner a direct message in Slack";
    case "person": return "send one person a direct message in Slack";
    case "role": return `send every ${ROLE[to.role]} here a direct message in Slack`;
    case "teams": return "post a note to Teams only";
    case "slack": return "post a note to Slack only";
    case "chat": return THEN.slack_note;
  }
}
export const sentence = ({ when, then, amount, names, to }: AutomationInput, currency: string): string =>
  `When ${WHEN[when](amount ?? 0, currency)}, ${then === "slack_note" ? toPlace(to) : THEN[then]}${names && then === "slack_note" ? ", with the deal's name" : ""}.`;

/** The same words, with the name of the chat that is connected now. */
export const inChat = (words: string, chat: string): string => words.replace(new RegExp(`${THEN.slack_note}(?! only)`), `post a note to ${chat}`);

/** Something that happened. `say` never holds a name. `name` is a deal's, and leaves Groundroot only where someone chose that. */
export type Happened = { key: string; at: Date; say: string; name: string | null; next: string; /** The page to link to. */ page?: string; /** Who owns the deal in the CRM. */ ownerIds?: string[] };

/** `origin`: the address of this install, if we know it. */
export const noteFor = ({ say, name, next, page }: Happened, names: boolean, origin: string | null): string => [say, names && name !== null && `The deal is "${name}".`, next, origin && page && `${origin}${page}`].filter(Boolean).join(" ");
/** What the test run shows: the exact note, question or line, or why there is a draft. */
export const wouldDo = (then: Reaction, event: Happened, names: boolean, origin: string | null): string =>
  then === "start_draft" ? `A new draft under Write. ${draftNote(event)}` : then === "slack_note" ? noteFor(event, names, origin) : then === "open_decision" ? questionFor(event) : changeTitle(event);
export const questionFor = ({ say, name }: Happened): string => `${say}${name === null ? "" : ` The deal is "${name}".`} Should someone look into it?`;
/** Drafts stay inside Groundroot, so the deal is named there. */
export const draftNote = ({ say, name }: Happened): string => `An automation started this: ${say}${name === null ? "" : ` The deal is "${name}".`}`;
/** Which of our recipes fits. A page that changed most often is a competitor's, and a quiet deal needs a message. */
export const recipeFor = (when: Trigger): string => (when === "page_changed" ? "battlecard" : "call-follow-up");
export const changeTitle = ({ say }: Happened): string => say.replace(/\.$/, "");
