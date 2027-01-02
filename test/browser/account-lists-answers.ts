// What the server answers on the page with lists of companies to win.
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/accounts/output.ts";
import { accountsModule } from "./account-answers.ts";
import { OWNER } from "./mock.ts";

const listsPage = { name: "lists", title: "Target lists", section: "Win new ones", description: "Lists of companies you want to win, with how far you are with each, and companies like the ones you already won.", needs: [], reads: [], dataReady: true };
const withPage = { ...accountsModule, menu: { group: "customers" as const, note: "Companies and briefs" }, pages: [listsPage] };
export const withTargets = (session: Returns<"session">): Returns<"session"> => ({ ...session, sampleLoaded: false, modules: [...session.modules, withPage, { ...OWNER.modules[0]!, name: "brain", title: "Brain", description: "What your company agreed on." }] });

const people = [{ id: "u1", name: "Maya Calder" }, { id: "u2", name: "Dev Kowalczyk" }];
export const LISTS: Returns<"accountLists"> = {
  canEdit: true, people, owners: [{ id: "o1", name: "Ari Falk" }], segments: ["Clinic group", "Regional network"], regions: ["Midwest", "West"],
  lists: [{ id: "l1", name: "Clinic groups in the West", owner: people[0]!, companies: 3 }, { id: "l2", name: "After the trade show", owner: null, companies: 1 }],
};
export const listsAnswer = (lists: Returns<"accountLists"> | null): Returns<"module"> => ({ module: withPage, page: listsPage, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { briefs: null, calendar: "ok", list: null, lists } satisfies Body });

const line = (n: number, more: Partial<Returns<"accountList">["rows"][number]> = {}): Returns<"accountList">["rows"][number] => ({ id: `c${n}`, name: `Aspenfield Clinic ${n}`, domain: `aspenfield${n}.example`, industry: "Clinic group", employees: "180", fit: { answer: "yes", why: "Your CRM says 180 people work there." }, people: 1, lastContact: null, meetings: 0, deal: null, isCustomer: false, ...more });
export const LIST: Returns<"accountList"> = {
  id: "l1", name: "Clinic groups in the West", owner: people[0]!, canEdit: true, createdOn: "2027-02-08",
  filter: { segments: ["Clinic group"], regions: ["West"], minEmployees: 150, maxEmployees: null, owner: null, withoutDeal: false },
  rows: [
    line(1, { name: "Harborlane Family Medicine", people: 3, lastContact: "2027-02-25", meetings: 2, deal: { count: 2, value: "$38,000" }, isCustomer: true }),
    line(2, { lastContact: "2026-10-02", fit: { answer: "no", why: "Your CRM says 20 people work there." } }), line(3, { industry: null, employees: null, domain: null, fit: { answer: "unknown", why: "Your CRM doesn't say how many people work there." } }),
  ],
  totals: { companies: "3", people: "5", inTouch: "1", meetings: "2", openDeals: "2", openValue: "$38,000" },
  weeks: [
    { from: "2027-03-01", to: "2027-03-07", inTouch: "0", meetings: "0", newDeals: "0", running: true }, { from: "2027-02-22", to: "2027-02-28", inTouch: "1", meetings: "1", newDeals: "1", running: false }, { from: "2027-02-15", to: "2027-02-21", inTouch: "1", meetings: "1", newDeals: "0", running: false },
  ],
  notes: ["1 company has no industry in your CRM. Fill it in there, and it shows up here after the next sync."],
  news: { on: false, canSwitch: false, ai: "on", looked: "0", waiting: "2", found: "0", refused: [], failed: [], noWebsite: ["Aspenfield Clinic 3"], notes: [] },
};
export const SIMILAR: Returns<"similarCompanies"> = {
  state: "ok", won: 31, least: 3, total: 40,
  companies: [
    { id: "c8", name: "Larchmere Health Group", domain: "larchmere.example", customers: 7, shares: [{ what: "industry", value: "Clinic group" }, { what: "size", value: "100 to 249 people" }, { what: "source", value: "LinkedIn" }] },
    { id: "c9", name: "Tidewell Pediatrics", domain: null, customers: 4, shares: [{ what: "industry", value: "Clinic group" }, { what: "source", value: "Website" }] },
  ],
  notes: [],
};
