// Made-up answers for the Automations page.
import { READY } from "../../src/automations/ready.ts";
import type { AutomationRow } from "../../src/automations/shapes.ts";
import type { Rule } from "../../src/core/api/automations.ts";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/automations/output.ts";
import { homeModule, OWNER, READER } from "./mock.ts";

export const automationsModule = { ...homeModule, name: "automations", title: "Automations", description: "Small jobs that happen by themselves: a note to the right person, a question for the team, or a draft.", release: 7, order: 890, menu: { group: "work" as const, note: null } };
export const AS_OWNER: Returns<"session"> = { ...OWNER, sampleLoaded: false, sampleMixed: false, modules: [homeModule, automationsModule] };
export const AS_READER: Returns<"session"> = { ...READER, modules: [homeModule, automationsModule] };
export const PLACES: Returns<"automationPlaces"> = {
  chats: ["slack"], app: true, channels: [{ id: "C0SALES001", label: "#sales" }, { id: "G0MARKET01", label: "#marketing (private)" }],
  people: [{ id: "u1", name: "Maya Okafor" }, { id: "u2", name: "Dev Kowalczyk" }], sources: ["Referral", "Website"], industries: ["Clinics"], problem: null,
};
export const TOP: Rule = { ...READY[0].rule, steps: READY[0].rule.steps.map((step) => (step.do === "note" && step.to.to === "channel" ? { ...step, to: { to: "channel", id: "C0SALES001", label: "#sales" } } : step)) };
const WEEKLY = READY.find(({ id }) => id === "weekly-list")!.rule;
export const NONE: Body = {
  automations: [], yours: [], slack: true, contact: true, currency: "USD",
  lists: { stages: [{ id: "s1", name: "Demo", pipeline: "New business" }, { id: "s2", name: "Contract", pipeline: "New business" }], pipelines: [{ id: "p1", name: "New business" }], owners: [{ id: "o1", name: "Maya Okafor" }, { id: "o2", name: "Dev Kowalczyk" }], people: PLACES.people },
};
const SAYS = "When a deal has had no email, call or meeting for 14 days, and none is booked, and the amount is $10,000 or more, send the deal's owner a direct message in Slack. Then, 7 days later, if it's still true, tell #sales in Slack.";
export const ROW: AutomationRow = {
  id: "a1", on: true, by: "Dev Kowalczyk", title: TOP.title, sentence: SAYS, rule: TOP, old: false, total: 3, later: 1,
  runs: [
    { id: "r3", at: "2027-02-28T15:00:00.000Z", state: "failed", problem: { what: "Your CRM names no owner for this one, so nobody got the note.", next: "Give the deal an owner in the CRM." } },
    { id: "r2", at: "2027-02-27T15:00:00.000Z", state: "waiting", problem: null },
    { id: "r1", at: "2027-02-20T15:00:00.000Z", state: "done", problem: null },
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
    { at: "2027-02-20T15:00:00.000Z", steps: [{ after: null, text: "An open deal of $30,000 has had no contact for 14 days. https://hub.example/m/accounts?company=c1", to: ["Maya Okafor, as a direct message"] }, { after: 7, text: "An open deal of $30,000 has had no contact for 14 days. https://hub.example/m/accounts?company=c1", to: ["#sales in Slack"] }] },
    { at: "2027-02-11T15:00:00.000Z", steps: [{ after: null, text: "An open deal of $12,500 has had no contact for 14 days. https://hub.example/m/accounts?company=c2", to: ["Nobody: Your CRM names no owner for this one, so nobody got the note."] }, { after: 7, text: "An open deal of $12,500 has had no contact for 14 days. https://hub.example/m/accounts?company=c2", to: ["#sales in Slack"] }] },
  ],
};
export const VERSIONS: Returns<"automationVersions"> = { versions: [{ version: 2, at: "2027-02-25T15:00:00.000Z", by: "Maya Okafor", title: TOP.title, sentence: SAYS }, { version: 1, at: "2027-02-01T15:00:00.000Z", by: "Dev Kowalczyk", title: TOP.title, sentence: SAYS.replace("14 days", "21 days") }] };
export const automationsPage = (body: Body, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: automationsModule, state: "ready", asOf: null, sample: false, body, ...more });
