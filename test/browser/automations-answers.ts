// Made-up answers for the Automations page.
import { READY } from "../../src/automations/ready.ts";
import type { AutomationRow } from "../../src/automations/shapes.ts";
import { routineSentence } from "../../src/automations/routine-words.ts";
import type { Rule } from "../../src/core/api/automations.ts";
import type { Routine } from "../../src/core/api/routines.ts";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/automations/output.ts";
import { homeModule, OWNER, READER } from "./mock.ts";

export const automationsModule = { ...homeModule, name: "automations", title: "Automations", description: "Small jobs that happen by themselves: a note to the right person, a question for the team, or a draft.", release: 7, order: 890, menu: { group: "work" as const, note: null } };
export const AS_OWNER: Returns<"session"> = { ...OWNER, sampleLoaded: false, sampleMixed: false, modules: [homeModule, automationsModule] };
export const AS_READER: Returns<"session"> = { ...READER, modules: [homeModule, automationsModule] };
export const PLACES: Returns<"automationPlaces"> = {
  chats: ["slack"], app: true,
  people: [{ id: "u1", name: "Maya Okafor" }, { id: "u2", name: "Dev Kowalczyk" }], sources: ["Referral", "Website"], industries: ["Clinics"],
};
export const TOP: Rule = READY[0].rule;
const WEEKLY = READY.find(({ id }) => id === "weekly-list")!.rule;
export const NONE: Body = {
  automations: [], yours: [], slack: true, contact: true, currency: "USD",
  lists: { stages: [{ id: "s1", name: "Demo", pipeline: "New business" }, { id: "s2", name: "Contract", pipeline: "New business" }], pipelines: [{ id: "p1", name: "New business" }], owners: [{ id: "o1", name: "Maya Okafor" }, { id: "o2", name: "Dev Kowalczyk" }], people: PLACES.people, tools: [{ id: "hubspot", name: "HubSpot" }] },
};
const SAYS = "When a deal has had no email, call or meeting for 14 days, and none is booked, and the amount is $10,000 or more, send the deal's owner a direct message in Slack. Then, 7 days later, if it's still true, post a note to Slack.";
export const ROW: AutomationRow = {
  id: "a1", on: true, by: "Dev Kowalczyk", title: TOP.title, sentence: SAYS, rule: TOP, routine: null, mine: true, old: false, total: 3, later: 1,
  runs: [
    { id: "r3", at: "2027-02-28T15:00:00.000Z", state: "failed", problem: { what: "Your CRM names no owner for this one, so nobody got the note.", next: "Give the deal an owner in the CRM." }, routine: null },
    { id: "r2", at: "2027-02-27T15:00:00.000Z", state: "waiting", problem: null, routine: null },
    { id: "r1", at: "2027-02-20T15:00:00.000Z", state: "done", problem: null, routine: null },
  ],
};
export const SOME: Body = {
  ...NONE,
  automations: [ROW,
    { ...ROW, id: "a2", on: false, title: WEEKLY.title, rule: WEEKLY, sentence: "Every Monday at 9 AM, send each owner the list of their own deals without contact for 14 days.", runs: [], total: 0, later: 0 },
    { ...ROW, id: "a3", title: "Deal without changes", old: true, rule: { ...TOP, title: "Deal without changes", when: "deal_stale", days: null, only: [], steps: [{ do: "note", after: null, to: { to: "chat" }, text: "{what} {link}", names: false }] }, sentence: "When a deal has had no change for 60 days, post a note to Slack.", runs: [], total: 0, later: 0 },
    { ...ROW, id: "a4", on: false, title: "When a comet passes, wave.", rule: null, sentence: "When a comet passes, wave.", runs: [], total: 0, later: 0 }],
  yours: [{ id: "a1", title: TOP.title, sentence: SAYS, muted: false }],
};
export const TRIED: Returns<"tryAutomation"> = {
  total: 2, blind: false, examples: [
    { at: "2027-02-20T15:00:00.000Z", steps: [{ after: null, text: "An open deal of $30,000 has had no contact for 14 days. https://hub.example/m/accounts?company=c1", to: ["Maya Okafor, as a direct message"] }, { after: 7, text: "An open deal of $30,000 has had no contact for 14 days. https://hub.example/m/accounts?company=c1", to: ["Slack"] }] },
    { at: "2027-02-11T15:00:00.000Z", steps: [{ after: null, text: "An open deal of $12,500 has had no contact for 14 days. https://hub.example/m/accounts?company=c2", to: ["Nobody: Your CRM names no owner for this one, so nobody got the note."] }, { after: 7, text: "An open deal of $12,500 has had no contact for 14 days. https://hub.example/m/accounts?company=c2", to: ["Slack"] }] },
  ],
};
export const VERSIONS: Returns<"automationVersions"> = { versions: [{ version: 2, at: "2027-02-25T15:00:00.000Z", by: "Maya Okafor", title: TOP.title, sentence: SAYS, instruction: null }, { version: 1, at: "2027-02-01T15:00:00.000Z", by: "Dev Kowalczyk", title: TOP.title, sentence: SAYS.replace("14 days", "21 days"), instruction: null }] };
export const automationsPage = (body: Body, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: automationsModule, state: "ready", asOf: null, sample: false, body, ...more });

export const WEEKLY_ROUTINE: Routine = { title: "Pipeline each Monday", instruction: "Write what moved in our pipeline last week, and how many leads came in.", when: "set_time", days: null, move: null, at: { weekdays: [1], clock: "08:30" }, tool: null, only: [], reads: ["numbers", "pipeline"], to: { to: "person", id: "u1" }, names: false, limit: 0.5, anytime: false };
const NAMES = { currency: "USD", chat: "Slack", stage: String, pipeline: String, owner: String, person: () => "Maya Okafor", tool: () => "HubSpot" };
const looked = { byHand: false, reads: ["numbers" as const, "pipeline" as const], cost: 0.0123, result: true };
export const ROUTINE_ROW: AutomationRow = {
  ...ROW, id: "r1", title: WEEKLY_ROUTINE.title, sentence: routineSentence(WEEKLY_ROUTINE, NAMES), rule: null, routine: WEEKLY_ROUTINE, total: 3, later: 0,
  runs: [
    { id: "t1", at: "2027-02-28T15:00:00.000Z", state: "done", problem: null, routine: { ...looked, byHand: true, cost: 0.004 } },
    { id: "t2", at: "2027-02-22T13:30:00.000Z", state: "done", problem: null, routine: looked },
    { id: "t3", at: "2027-02-15T13:30:00.000Z", state: "failed", problem: { what: "It didn't run, because this routine had used up its limit for that day.", next: "It runs again the next day. To let it run more often, raise its limit." }, routine: { ...looked, reads: [], cost: 0, result: false } },
  ],
};
const number = (text: string, source: string) => ({ kind: "number" as const, text, source });
export const RESULT: Returns<"routineResult"> = {
  title: WEEKLY_ROUTINE.title, at: "2027-02-28T15:00:00.000Z", byHand: true, looked: ["New leads, last week (Feb 15 to Feb 21, 2027)"], note: "You got 53 new leads last week.\n\nWritten by AI from your data.",
  answer: { kind: "answer", question: WEEKLY_ROUTINE.instruction, lines: [[{ kind: "text", text: "You got ", source: null }, number("53", "s1"), { kind: "text", text: " new leads last week.", source: null }]], notes: [], table: null, next: null, askedAt: "2027-02-28T15:00:00.000Z", sample: false, sources: [{ id: "s1", kind: "number", label: "New leads, last week", detail: "People who wrote to you for the first time.", link: null }] },
};
