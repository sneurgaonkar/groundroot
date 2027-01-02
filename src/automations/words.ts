// Every sentence of an automation. The wording is fixed: nothing a person or
// another tool wrote goes to Slack or Teams, except a deal's name where someone chose that.
import { ONE_OF, type About, type AutomationInput, type Condition, type Move, type Place, type Reaction, type Rule, type Step, type Trigger, type When } from "../core/api/automations.ts";
import { clockWords } from "../core/dates.ts";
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
export const recipeFor = (when: When): string => (when === "page_changed" ? "battlecard" : "call-follow-up");
export const changeTitle = ({ say }: Happened): string => say.replace(/\.$/, "");

// --- A rule as one sentence ---

/** What a rule's IDs are called, for whoever may see those names. */
export type Names = { currency: string; stage: (id: string) => string; pipeline: (id: string) => string; owner: (id: string) => string; person: (id: string) => string; chat: string };
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const MOVED: Record<Move, string> = { any: "moves to another stage", forward: "moves forward", back: "moves back", won: "is won", lost: "is lost" };

/** What the menu says, with "…" where a field asks for the number. */
export const PICK: Record<When, string> = {
  deal_quiet: "a deal has had no contact for some days", deal_no_meeting: "a deal has no next meeting", deal_close_passed: "a deal's close date has passed", deal_moved: "a deal moves to another stage, is won or is lost",
  deal_stale: "nothing in the deal's own fields changed for 60 days", deal_pushed: "a deal moves to a later month", quiet_list: "at a set time: a list of quiet deals", email_waiting: "a customer's email waits for an answer",
  guest_missed: "a guest didn't come to a meeting", lead_waiting: "a new lead waits too long", lead_unowned: "new leads come in that nobody owns", competitor_named: "a competitor comes up on an open deal", standout: "a number is far from its usual level", ad_spend_over: "a campaign spends more than planned",
  campaign_no_leads: "a campaign brings no leads in a week", sync_failed: "a tool stops syncing", page_changed: "a page you watch in Signals changes", review_approved: "someone approves a weekly review",
  decision_opened: "a new question is waiting for an answer", proposals_waiting: "new clean-up suggestions are waiting",
};
export const WHEN_GROUPS: readonly (readonly [label: string, whens: readonly When[]])[] = [
  ["A deal", ["deal_quiet", "deal_no_meeting", "deal_close_passed", "deal_moved", "deal_pushed", "deal_stale", "competitor_named", "quiet_list"]],
  ["A customer or lead", ["email_waiting", "guest_missed", "lead_waiting", "lead_unowned"]],
  ["Marketing", ["standout", "ad_spend_over", "campaign_no_leads", "page_changed"]],
  ["Groundroot", ["sync_failed", "review_approved", "decision_opened", "proposals_waiting"]],
];
/** After "When", for the ones that aren't just what the menu says. */
function whenWords({ when, days: n, move }: Pick<Rule, "when" | "days" | "move">): string {
  switch (when) {
    case "deal_quiet": return `a deal has had no email, call or meeting for ${days(n ?? 0)}, and none is booked`;
    case "deal_no_meeting": return `a deal has no next meeting, ${days(n ?? 0)} after the last one`;
    case "deal_moved": return `a deal ${MOVED[move ?? "any"]}`;
    case "deal_stale": return "a deal has had no change for 60 days";
    case "lead_waiting": case "competitor_named": return WHEN[when](0, "");
    case "email_waiting": return "a customer's email has waited too long for an answer, by the days set under Follow-ups";
    case "guest_missed": return "a guest didn't come and nothing has followed by the next day";
    case "campaign_no_leads": return "a running campaign brings no leads in 7 days";
    default: return PICK[when];
  }
}
const ASKS: Record<(typeof ONE_OF)[number], string> = { stage: "the stage is", pipeline: "the pipeline is", owner: "the owner is", source: "the source is", industry: "the industry is" };
export const ABOUT: Record<About, string> = { stage: "Stage", pipeline: "Pipeline", owner: "Owner in the CRM", source: "Source", industry: "Industry", amount_from: "Amount, at least", amount_to: "Amount, at most", quiet: "Days without contact, at least" };
const or = new Intl.ListFormat("en-US", { type: "disjunction" }), and = new Intl.ListFormat("en-US");
function onlyWords(only: readonly Condition[], names: Names): string {
  const money = (value: number) => formatValue(minorUnits(value, names.currency), "money", names.currency);
  const called = (about: (typeof ONE_OF)[number], is: string) => (about === "source" || about === "industry" ? is : names[about](is)) || "(pick one)";
  const parts = ONE_OF.flatMap((about) => { const all = only.flatMap((one) => (one.about === about ? [called(about, one.is)] : [])); return all.length > 0 ? [`${ASKS[about]} ${or.format(all)}`] : []; });
  for (const one of only) {
    if (one.about === "amount_from") parts.push(`the amount is ${money(one.value)} or more`);
    if (one.about === "amount_to") parts.push(`the amount is ${money(one.value)} or less`);
    if (one.about === "quiet") parts.push(`there was no contact for ${days(one.days)}`);
  }
  return parts.length > 0 ? ` and ${and.format(parts)}` : "";
}
/** Where a note goes, for a screen. `about` decides whose owner it is. */
export function placeWords(to: Place, when: When, names: Names): string {
  switch (to.to) {
    case "channel": return to.id ? `tell ${to.label || "a channel"} in Slack` : "tell a channel in Slack (pick one)";
    case "owner": return when === "quiet_list" ? "send each owner their own, as a direct message in Slack" : when === "guest_missed" ? "send whoever held it a direct message in Slack" : when === "lead_waiting" ? "send the lead's owner a direct message in Slack" : "send the deal's owner a direct message in Slack";
    case "person": return `send ${to.id ? names.person(to.id) : "someone (pick who)"} a direct message in Slack`;
    case "role": return `send every ${ROLE[to.role]} here a direct message in Slack`;
    case "teams": return "post a note to Teams only";
    case "slack": return "post a note to Slack only";
    case "chat": return `post a note to ${names.chat}`;
  }
}
const stepWords = (step: Step, rule: Pick<Rule, "when">, names: Names) => `${step.do === "note" ? placeWords(step.to, rule.when, names) : THEN[({ question: "open_decision", draft: "start_draft", change: "add_change" } as const)[step.do]]}${step.do === "note" && step.names ? ", with names" : ""}`;

/** The whole rule, as the page shows it. */
export function ruleSentence(rule: Omit<Rule, "title">, names: Names): string {
  const start = rule.at
    ? `Every ${WEEKDAYS[rule.at.weekday]} at ${clockWords(rule.at.clock)}, list the open deals without contact for ${days(rule.days ?? 0)}${onlyWords(rule.only, names).replace(/^ and/, " where")}: `
    : `When ${whenWords(rule)}${whenWords(rule).includes(",") && rule.only.length > 0 ? "," : ""}${onlyWords(rule.only, names)}, `;
  const now = rule.steps.filter(({ after }) => after === null).map((one) => stepWords(one, rule, names));
  const later = rule.steps.flatMap((one) => (one.after === null ? [] : [`${now.length > 0 ? " Then, " : ""}${days(one.after)} later, if it's still true, ${stepWords(one, rule, names)}.`]));
  return `${start}${now.length > 0 ? `${and.format(now)}.` : ""}${later.join("")}`;
}

/** The wording that a new note starts with. */
export const textFor = (when: When, names: boolean): string =>
  ({ quiet_list: names ? "{what}\n{deal}\n{link}" : "{what} {link}", lead_waiting: names ? "{what} They are from {company}. {link}" : "{what} {link}" } as Partial<Record<When, string>>)[when]
  ?? (names && canName(when) ? "{what} It's {deal} with {company}. {link}" : "{what} {link}");
/** Is there a deal's or a company's name to leave out? Leads that nobody owns are only counted. */
export const canName = (when: When): boolean => when.startsWith("deal_") || ["quiet_list", "email_waiting", "guest_missed", "lead_waiting", "competitor_named"].includes(when);
/** Puts what code found into what someone wrote. Without leave, a name is never in it, also when the wording asks for one. */
export function fill(text: string, { names }: { names: boolean }, found: { say: string; deal: string | null; company: string | null; amount: string | null; stage: string | null }, link: string): string {
  const blanks: Record<string, string> = {
    what: found.say, deal: (names && found.deal) || "a deal", company: (names && found.company) || "a company", amount: found.amount ?? "an unknown amount", stage: found.stage ?? "an unknown stage", link,
  };
  // In one go, so that a name with a brace in it is never filled in again.
  return text.replaceAll(/\{(\w+)\}/g, (_all, name: string) => blanks[name] ?? "").trim();
}
/** Where the link in a note leads when there is no company to open. */
export const PAGES: Record<When, string> = {
  deal_quiet: "/m/follow-ups", deal_no_meeting: "/m/follow-ups/at-risk", deal_close_passed: "/m/follow-ups/at-risk", deal_moved: "/m/numbers", deal_stale: "/m/clean-up", deal_pushed: "/m/numbers", quiet_list: "/m/follow-ups", email_waiting: "/m/follow-ups",
  guest_missed: "/m/follow-ups", lead_waiting: "/m/follow-ups", lead_unowned: "/m/follow-ups/leads", competitor_named: "/m/accounts", standout: "/m/numbers", ad_spend_over: "/m/campaigns", campaign_no_leads: "/m/campaigns", sync_failed: "/m/connections", page_changed: "/m/signals",
  review_approved: "/m/weekly-review", decision_opened: "/m/brain", proposals_waiting: "/m/clean-up",
};
