// Made-up customers for the browser tests.
import type { Returns } from "../../src/core/contract.ts";

type View = Returns<"customers">;
type Customer = View["customers"][number];
export const customer = (n: number, more: Partial<Customer> = {}): Customer => ({
  id: `c${n}`, name: `Aspenfield Clinic ${n}`, since: "2025-04-02", bought: ["Plus, $1,150 a month"], renewal: { state: "coming", on: "2027-09-14", inDays: 197 }, lastContact: { on: "2027-02-18", kind: "call" },
  openPromises: 0, urgentTickets: 0, urgentSince: null, late: false, use: null, brief: false, ...more,
});
const HARBORLANE = customer(1, { name: "Harborlane Family Medicine", renewal: { state: "coming", on: "2027-03-19", inDays: 18 }, lastContact: { on: "2026-12-10", kind: "email" }, openPromises: 1, urgentTickets: 1, urgentSince: "2027-02-25", brief: true });
const FERNGATE = customer(2, { name: "Ferngate Therapy", renewal: { state: "coming", on: "2027-04-11", inDays: 41 }, use: "9 of 12 people active in 4 weeks, 4 new in 30 days", brief: true });
export const CUSTOMER = HARBORLANE;
export const CUSTOMERS: View = {
  total: 29, missing: 3, passed: 1,
  risk: { total: 1, coming: 2, customers: [{ ...HARBORLANE, reasons: [
    { kind: "ticket", text: "An urgent ticket has been open since Feb 25, 2027.", quote: null, link: "/m/accounts?company=c1#customer", callId: null },
    { kind: "quiet", text: "No contact since Dec 10, 2026.", quote: null, link: "/m/accounts?company=c1#customer", callId: null },
    { kind: "complaint", text: "They named a problem on Dec 8, 2026.", quote: "The reminders came late twice this month.", link: "/m/accounts?company=c1#quote-q1", callId: "k1" },
  ] }] },
  more: { total: 1, customers: [{ ...FERNGATE, reasons: [{ kind: "grows", text: "They talked about a new place or team on Feb 18, 2027.", quote: "We're opening a third site in the spring.", link: "/m/accounts?company=c2#quote-q2", callId: null }] }] },
  customers: [HARBORLANE, FERNGATE, customer(3), customer(4, { renewal: { state: "passed", on: "2027-01-31", inDays: -29 }, lastContact: null }), customer(5, { renewal: { state: "missing", on: null, inDays: null }, bought: [], since: null })],
  page: 1, hasMore: true, contact: { state: "ok", late: false }, knowsUse: true,
};
export const NO_CUSTOMERS: View = { ...CUSTOMERS, total: 0, missing: 0, passed: 0, risk: { total: 0, coming: 0, customers: [] }, more: { total: 0, customers: [] }, customers: [], hasMore: false };
export const RISKY_BRIEF: Returns<"renewalBrief"> = {
  customer: HARBORLANE, stage: "late", contact: { state: "ok", late: false }, wrong: CUSTOMERS.risk.customers[0]!.reasons, more: null,
  good: [{ kind: "praise", text: "Said on Jan 20, 2027.", quote: "The front desk wouldn't want to go back.", link: "/m/accounts?company=c1#quote-q3", callId: null }],
  promises: [{ kind: "promise", text: "Said on Dec 8, 2026.", quote: "I'll send the guide by Friday.", link: "/m/accounts?company=c1#quote-q5", callId: "k1" }],
  steps: ["Find out where the urgent ticket stands, and tell them yourself before you talk about the renewal.", "Write to them or call this week. Ask how it is going, and don't start with the contract.", "Go back to the problem they named, and say what has happened since.", "Agree on the terms before Mar 19, 2027, and ask who signs.", "Check in your CRM if the contract has a date by which someone has to give notice."],
};
export const CALM_BRIEF: Returns<"renewalBrief"> = {
  customer: FERNGATE, stage: "early", contact: { state: "ok", late: false }, wrong: [], promises: [], good: [{ kind: "use", text: "9 of 12 people active in 4 weeks, 4 new in 30 days.", quote: null, link: "/m/accounts?company=c2#customer", callId: null }],
  more: CUSTOMERS.more.customers[0]!.reasons, steps: ["Set a date for a talk about the year, at the latest by Mar 12, 2027.", "Ask what has to be true for them to stay, and write it down.", "Ask about what they said they need more of."],
};
