// What the server would say about a plan for a deal with a competitor in it.
import type { Returns } from "../../src/core/contract.ts";
import { OWNER } from "./mock.ts";

export const accountsModule = { ...OWNER.modules[0]!, name: "accounts", title: "Accounts", description: "What you know about each company, and a half-page brief before each meeting.", menu: { group: "work" as const, note: "Companies and meeting briefs" }, release: 3, needs: ["companies"] };
const brainModule = { ...OWNER.modules[0]!, name: "brain", title: "Brain", description: "What your company agreed on." };
export const withAccounts = (session: Returns<"session">): Returns<"session"> => ({ ...session, modules: [OWNER.modules[0]!, accountsModule, brainModule] });

export const PLAN: Returns<"plan"> = {
  company: { id: "c1", name: "Harborlane Family Medicine" }, crm: true, deal: { id: "d1", name: "Harborlane: all sites", stage: "Proposal", value: "$38,000", isOpen: true, day: "2027-04-15" },
  rivals: [{
    key: "competitor.brindlecrew", name: "Brindlecrew", times: 9,
    said: [
      { id: "u1", text: "We also had a demo of Brindlecrew last week.", on: "2027-02-20", from: "call", callId: "k1", title: "Demo with Harborlane Family Medicine" },
      { id: "t1", text: "They compare us with Brindlecrew on price.", on: "2027-02-18", from: "crm_note", callId: null, title: null },
      { id: "t2", text: null, on: "2027-02-17", from: "crm_email", callId: null, title: null },
    ],
    record: { says: "You won 5 of 13 deals against Brindlecrew that ended in the last 24 months, which is 38%.", won: 5, lost: 8, past: [{ id: "p1", companyId: "c2", company: "Aspenfield Clinic 2", won: true, on: "2027-01-12", reason: "Setup time" }, { id: "p2", companyId: "c3", company: "Aspenfield Clinic 3", won: false, on: "2026-12-02", reason: null }] },
    card: { statement: "Brindlecrew asks for a three-year contract.", questioned: false, win: ["We sign for one year at a time."], lose: ["A large calendar view that managers like in a demo."], ask: ["How sure are you of your staff numbers three years from now?", "What would you pay if you left after the first year?", "Who would use the large calendar view each day?"] },
  }],
};
/** The page around one company or plan, which brings no list. */
export const ACCOUNTS_PAGE: Returns<"module"> = { module: accountsModule, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { briefs: null, calendar: "ok", list: null, lists: null } };
