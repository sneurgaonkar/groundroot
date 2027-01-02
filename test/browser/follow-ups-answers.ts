// What the server answers on the pages beside the follow-up list: deals at risk.
import type { Returns } from "../../src/core/contract.ts";
import { OWNER } from "./mock.ts";

export type Risks = Returns<"dealsAtRisk">;
type Reason = Risks["deals"][number]["reasons"][number];
const subPage = (name: string, title: string, description: string) => ({ name, title, description, section: "Look ahead", needs: [], reads: [], dataReady: true });
const atRiskPage = subPage("at-risk", "Deals at risk", "Open deals that need a look, each with plain reasons and one next step. There is no score.");
const followUps = { ...OWNER.modules[0]!, name: "follow-ups", title: "Follow-ups", description: "Which customers wait to hear from you.", menu: { group: "customers" as const, note: "Who waits to hear from you" }, release: 3, needs: ["deals"], pages: [atRiskPage] };
const beside = (name: string, title: string) => ({ ...OWNER.modules[0]!, name, title, description: title });
export const withLists = (session: Returns<"session">): Returns<"session"> => ({ ...session, sampleLoaded: false, modules: [...session.modules, followUps, beside("accounts", "Accounts"), beside("voices", "Voices"), beside("write", "Write"), beside("brain", "Brain")] });

const why = (kind: Reason["kind"], id: string, more: Partial<Reason> = {}): Reason => ({ kind, day: null, times: null, stay: null, name: null, row: { in: "account", id }, ...more });
export const RISKS: Risks = {
  sample: false, linked: true, who: "mine", people: null, open: 9, total: 3, meetings: true, competitors: true, late: false, through: "2027-03-01T14:10:00.000Z",
  deals: [
    { id: "d1", name: "Harborlane: all sites", stage: "Proposal", company: { id: "c1", name: "Harborlane Family Medicine" }, value: "$38,000", closeDate: "2027-02-20", owner: null, reasons: [
      why("late", "deal-d1", { day: "2027-02-20" }), why("competitor", "k1", { day: "2027-02-11", name: "Brindlecrew", row: { in: "call", id: "k1" } }), why("one_contact", "involved-d1"), why("moved", "entry-e4", { times: 2, day: "2027-02-02" }), why("slow", "entry-e3", { stay: { days: 41, longerThan: 12, won: 14 } })] },
    { id: "d2", name: "Aspenfield: one site", stage: "Demo", company: { id: "c2", name: "Aspenfield Clinic" }, value: null, closeDate: null, owner: null, reasons: [why("no_meeting", "deal-d2"), why("stale", "deal-d2", { day: "2026-12-20" })] },
    { id: "d3", name: "A deal without a company", stage: "Demo", company: null, value: "$4,000", closeDate: "2027-05-01", owner: null, reasons: [why("no_meeting", "", { row: null })] },
  ],
};
export const TEAM_RISKS: Risks = { ...RISKS, who: "all", people: [{ id: "o1", name: "Ari Falk" }, { id: "o2", name: "Bea Lund" }], deals: RISKS.deals.map((one, i) => ({ ...one, owner: i === 1 ? null : "Ari Falk" })) };
export const atRiskAnswer = (atRisk: Risks): Returns<"module"> => ({ module: followUps, page: atRiskPage, state: "ready", asOf: null, sample: false, body: { list: null, setup: null, own: null, team: null, atRisk } });
