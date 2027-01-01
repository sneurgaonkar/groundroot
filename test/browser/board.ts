// A made-up week of numbers for the screens.
import type { Returns } from "../../src/core/contract.ts";

type Board = Returns<"numbers">;
type Card = Board["cards"][number];
type Definition = Card["definition"];

const period = { from: "2027-02-22", to: "2027-02-28" };
const weeks = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"];
const usualOf = (values: number[]) => values.slice(3, 11).toSorted((a, b) => a - b)[4]!;

function card(id: Definition["id"], title: string, unit: Definition["unit"], splitBy: Definition["splitBy"], values: number[], state: "above" | "below" | "usual", typical: string, more: Partial<Card> = {}): Card {
  const value = values.at(-1)!;
  const word = { above: "Above", below: "Below", usual: "Close to" }[state];
  return {
    definition: { id, title, unit, version: 1, text: `How ${title.toLowerCase()} is counted, in one sentence.`, factKey: null, splitBy, better: "up" },
    period, currency: unit === "money" ? "USD" : null, value, parts: [], asOf: "2027-03-01T08:10:00.000Z", late: false, sample: false, complete: true, notes: [], against: [],
    comparison: { state, usual: usualOf(values), say: `${word} the usual ${typical}.` },
    trend: values.map((one, i) => ({ weekStart: weeks[i]!, value: one, complete: true, definitionVersion: 1 })),
    ...more,
  };
}

const leads = card("leads", "Leads", "count", "channel", [52, 49, 38, 41, 55, 58, 53, 57, 60, 54, 56, 31], "below", "56", {
  parts: [{ label: "Organic search", value: 14 }, { label: "LinkedIn", value: 9 }, { label: "No channel given", value: 8 }],
  notes: ["6 imported contacts are left out."],
  against: [{ label: "LinkedIn", value: 9, usual: 27, difference: -18 }, { label: "Organic search", value: 14, usual: 19.5, difference: -5.5 }, { label: "Events", value: 0, usual: 4.5, difference: -4.5 }, { label: "No channel given", value: 8, usual: 5, difference: 3 }],
  definition: { id: "leads", title: "Leads", unit: "count", version: 2, text: "A lead is a new contact in the CRM. Imported contacts don't count.", factKey: "definition.lead", splitBy: "channel", better: "up" },
});
const searchNote = "Google sends search numbers two to three days late, so the newest days can still change.";
const search = { complete: false, notes: [searchNote] };

export const BOARD: Board = {
  period,
  targets: [{ id: "qualified_leads", title: "Qualified leads", factKey: "target.qualified_leads", period: { from: "2027-03-01", to: "2027-03-31" }, label: "March 2027", goal: 45, value: 2, share: 2 / 45, passed: 0.0134, say: "2 so far, 4% of the goal of 45, with 1% of the month gone.", sample: false, notes: [] }],
  standouts: {
    state: "found", say: "The other 8 numbers are close to usual.", held: ["Search clicks with your name", "Search clicks without your name"],
    found: [
      { id: "leads", title: "Leads", state: "below", say: "31, which is 25 (45%) below the usual 56.", short: "31, which is 45% below the usual 56.", where: "Most of the difference is in LinkedIn: 18 fewer than usual. The rest together: 7 fewer." },
      { id: "pushed_value", title: "Value of close dates moved later", state: "above", say: "$60,000, which is $40,000 (200%) above the usual $20,000.", where: "Most of the difference is in Referral: $38,000 more than usual. The rest together: $2,000 more." },
      { id: "pushed_deals", title: "Close dates moved later", state: "above", say: "5, which is 3 (150%) above the usual 2.", where: null },
    ],
  },
  cards: [
    leads,
    card("qualified_leads", "Qualified leads", "count", "channel", [11, 10, 7, 8, 12, 11, 12, 13, 12, 11, 12, 11], "usual", "12"),
    card("deals_created", "Deals created", "count", "channel", [6, 7, 3, 4, 6, 7, 7, 8, 6, 7, 6, 7], "usual", "7"),
    card("deals_created_value", "Value of deals created", "money", "channel", [7_200_000, 8_100_000, 3_000_000, 4_400_000, 7_000_000, 7_900_000, 8_200_000, 9_100_000, 7_300_000, 7_700_000, 7_500_000, 8_000_000], "usual", "$77,000"),
    card("open_pipeline", "Open pipeline", "money", "channel", [98, 101, 99, 103, 108, 112, 115, 119, 124, 126, 131, 118].map((one) => one * 1_000_000), "usual", "$1,190,000"),
    card("pushed_deals", "Close dates moved later", "count", "channel", [2, 1, 3, 2, 1, 2, 2, 3, 1, 2, 2, 5], "above", "2"),
    card("pushed_value", "Value of close dates moved later", "money", "channel", [2, 1, 3, 2, 1, 2, 2, 3, 1, 2, 2, 6].map((one) => one * 1_000_000), "above", "$20,000"),
    card("won_revenue", "Won revenue", "money", "channel", [3, 4, 2, 1, 3, 4, 3, 5, 4, 3, 4, 4].map((one) => one * 1_200_000), "usual", "$48,000"),
    card("win_rate", "Win rate", "rate", null, [0.29, 0.29, 0.28, 0.28, 0.3, 0.31, 0.3, 0.29, 0.3, 0.31, 0.31, 0.3], "usual", "30%", { notes: ["18 won and 42 lost in the 90 days up to Feb 28, 2027."] }),
    card("sessions", "Website visits", "count", "channel", [4100, 3900, 2600, 2900, 4200, 4300, 4350, 4400, 4500, 4420, 4480, 4390], "usual", "4,400"),
    card("key_events", "Key events", "count", "channel", [88, 80, 51, 60, 90, 92, 95, 91, 97, 93, 96, 94], "usual", "93"),
    card("brand_clicks", "Search clicks with your name", "count", "query", [210, 200, 150, 160, 215, 220, 221, 230, 228, 225, 231, 180], "usual", "225", search),
    card("non_brand_clicks", "Search clicks without your name", "count", "query", [610, 600, 450, 460, 615, 620, 621, 630, 628, 625, 631, 520], "usual", "625", search),
    { ...card("ad_spend", "Ad spend", "money", "campaign", weeks.map(() => 0), "usual", "$0"), value: null, asOf: null, notes: ["No connected tool brings ad spend yet."], comparison: { state: "unknown", usual: null, say: "Nothing to compare yet." }, trend: weeks.map((weekStart) => ({ weekStart, value: null, complete: false, definitionVersion: 1 })) },
    { ...card("cost_per_qualified_lead", "Cost per qualified lead", "money", null, weeks.map(() => 0), "usual", "$0"), value: null, asOf: null, notes: ["No connected tool brings ad spend yet."], comparison: { state: "unknown", usual: null, say: "Nothing to compare yet." }, trend: weeks.map((weekStart) => ({ weekStart, value: null, complete: false, definitionVersion: 1 })) },
  ],
  bridge: {
    period, currency: "USD", openAtStart: 131_000_000, new: 8_000_000, raised: 2_500_000, lowered: 3_100_000, won: 4_800_000, lost: 15_600_000, openAtEnd: 118_000_000,
    pushedDeals: 5, pushedValue: 6_000_000, notes: ["Deals deleted in the CRM before Groundroot was connected are missing, so older weeks can be slightly off."],
  },
};
export const NO_NUMBERS: Board = {
  period, bridge: null, targets: [], standouts: { state: "nothing", say: "There are no numbers for these days yet.", found: [], held: [] },
  cards: BOARD.cards.map((one) => ({ ...one, value: null, parts: [], asOf: null, complete: false, notes: ["No connected tool brings this yet."], comparison: { state: "unknown", usual: null, say: "Nothing to compare yet." }, trend: one.trend.map((point) => ({ ...point, value: null, complete: false })) })),
};
/** Some numbers late, and none of them over yet. */
export const LATE: Board = { ...BOARD, standouts: { state: "nothing", say: "We can't say yet what stands out, because the data for these days is late or not all here.", found: [], held: ["Leads", "Open pipeline"] }, cards: BOARD.cards.map((one) => (one.value === null ? one : { ...one, late: true, complete: false, notes: ["HubSpot last sent data on Feb 26, 2027, 3:00 AM ET, so later days are missing."] })) };

export const LEAD_ROWS: Returns<"numberRows"> = {
  definition: leads.definition, period, currency: "USD", total: 31, next: "1~l2",
  rows: [
    { id: "l1", kind: "lead", title: "Marlow Clinics", detail: "Spring clinics", on: "2027-02-26", value: 1 },
    { id: "l2", kind: "lead", title: "No company given", detail: null, on: "2027-02-25", value: 1 },
  ],
};
export const LOST_ROWS: Returns<"bridgeRows"> = {
  definition: null, period, currency: "USD", total: 2, next: null,
  rows: [
    { id: "d1", kind: "deal", title: "Bellwether Dental, 40 seats", detail: "Lost", on: "2027-02-24", value: 9_600_000 },
    { id: "d2", kind: "deal", title: "Pinecrest Care", detail: "Lost", on: "2027-02-23", value: 6_000_000 },
  ],
};

/** Two contacts of your own next to the sample company. */
export const MIXED: Board = {
  ...BOARD,
  standouts: { state: "nothing", found: [], held: [], say: "Not enough to compare yet. HubSpot has 2 contacts so far. We compare weeks once there are 20. Numbers from the sample company are left out here." },
  cards: BOARD.cards.map((one) => one.definition.id === "leads"
    ? { ...one, value: 2, parts: [{ label: "LinkedIn", value: 2 }], against: [], notes: [], trend: one.trend.map((point, i) => ({ ...point, value: i === 11 ? 2 : 0 })), comparison: { state: "too_few", usual: null, say: "Not enough to compare yet. HubSpot has 2 contacts so far. We compare weeks once there are 20." } }
    : one.value === null ? one : { ...one, sample: true, notes: ["This comes from the sample company, because no connected tool brings it yet."] }),
};
