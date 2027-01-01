// Made-up targets for the pages that show them.
import type { Target } from "../../src/web/targets.tsx";

const QUARTER = { period: { from: "2027-01-01", to: "2027-03-31" }, label: "Jan 1, 2027 to Mar 31, 2027", sample: false, notes: [] };
export const LEADS_GOAL: Target = { ...QUARTER, id: "leads", title: "New leads", factKey: "target.leads_quarter", goal: 600, value: 372, share: 0.62, passed: 0.7, say: "372 so far, 62% of the goal of 600, with 70% of the quarter gone." };
export const REVENUE_GOAL: Target = { ...QUARTER, id: "won_revenue", title: "Won revenue", factKey: "target.won_revenue", goal: 15_000_000, value: 19_800_000, share: 1.32, passed: 0.7, say: "$198,000 so far, 132% of the goal of $150,000, with 70% of the quarter gone.", notes: ["Deals deleted in the CRM before Groundroot was connected are missing, so older weeks can be slightly off."] };
/** Nobody knows what there is, because no tool brings it. */
export const VISITS_GOAL: Target = { ...QUARTER, id: "sessions", title: "Website visits", factKey: "target.sessions_2027_01_01_to_2027_03_31", goal: 20_000, value: null, share: null, passed: 0.7, say: "The goal is 20,000. We don't know yet how much of it is there." };
