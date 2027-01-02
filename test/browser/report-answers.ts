// Made-up reports for the screens.
import { LEADS_GOAL, REVENUE_GOAL } from "./target-answers.ts";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/reports/output.ts";
import { homeModule, OWNER } from "./mock.ts";

export type Saved = Omit<Extract<Body, { report: object }>, "page">;
type Opens = Saved["report"]["numbers"][number]["opens"];
const period = { from: "2027-02-01", to: "2027-02-28" }, before = { from: "2027-01-04", to: "2027-01-31" };
const opens = (show: string, part: string | null = null): Opens => ({ show, part, ...period });
const number = (id: string, title: string, value: number, earlier: number, more: Partial<Saved["report"]["numbers"][number]> = {}): Saved["report"]["numbers"][number] =>
  ({ id, title, unit: "count", currency: null, value, before: earlier, state: "usual", say: "Close to the usual 6,350.", late: false, complete: true, sample: false, notes: [], opens: opens(id), ...more });
const row = (label: string, values: (number | null)[], links: (Opens | null)[]) => ({ label, values, opens: links });

export const WEBSITE: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    report: "website", targets: [], period, before, currency: "USD", asOf: "2027-03-01T08:10:00.000Z",
    main: "Key actions: 96, which is 41 (30%) below the usual 137 for this many days.",
    numbers: [
      number("visitors", "Visitors", 6_412, 6_208), number("sessions", "Visits", 9_840, 9_655, { say: "Close to the usual 2,410 a week. This is 2,460 a week." }),
      number("key_events", "Key actions", 96, 134, { state: "below", say: "Below the usual 34.25 a week. This is 24 a week." }),
    ],
    trend: { title: "Visitors", note: "Visitors in each week. Someone who comes in two weeks counts in both.", unit: "count", currency: null, usual: null, points: ["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"].map((weekStart, i) => ({ weekStart, value: 1_900 + i * 40, complete: true })) },
    standouts: { state: "found", say: "The other 2 numbers are close to usual.", held: [], found: [{ id: "key_events", title: "Key actions", state: "below", say: "96, which is 41 (30%) below the usual 137 for this many days.", where: "Most of the difference is in LinkedIn: 33 fewer than usual. The rest together: 8 fewer." }] },
    tables: [
      { id: "channels", title: "Channels", note: "Where visits came from.", rowTitle: "Channel", bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }],
        rows: [row("Organic search", [5_120, 4_990, 41], [opens("sessions", "Organic search"), null, opens("key_events", "Organic search")]), row("LinkedIn", [1_930, 1_990, 22], [opens("sessions", "LinkedIn"), null, opens("key_events", "LinkedIn")]), row("Email", [2_790, 2_675, 0], [opens("sessions", "Email"), null, null])] },
      { id: "pages", title: "Landing pages", note: "The page a visit started on.", rowTitle: "Page", bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }],
        rows: [row("/", [6_000, 5_800, 50], [opens("page_sessions", "/"), null, opens("page_key_events", "/")]), row("/guides/how-to-plan-shifts-in-a-clinic-with-more-than-one-site", [3_000, null, 40], [opens("page_sessions", "/guides/how-to-plan-shifts-in-a-clinic-with-more-than-one-site"), null, null]), row("All other pages", [840, 3_855, 6], [null, null, null])] },
      { id: "devices", title: "Devices", note: null, rowTitle: "Device", bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }], rows: [row("Computer", [6_002, 5_901], [opens("device_sessions", "Computer"), null]), row("Phone", [3_838, 3_754], [opens("device_sessions", "Phone"), null])] },
    ],
    notes: [],
  },
};
const money = { unit: "money" as const, currency: "USD" };
export const PIPELINE: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "pipeline", targets: [REVENUE_GOAL], main: "Nothing is out of the ordinary. Open pipeline: $1,180,000 in the four weeks up to Feb 28, 2027.",
    numbers: [number("open_pipeline", "Open pipeline", 118_000_000, 116_500_000, { ...money, say: "Close to the usual $1,170,000." }), number("won_revenue", "Won revenue", 4_800_000, 5_200_000, { ...money, say: "Close to the usual $12,000 a week." }), number("win_rate", "Win rate", 0.31, 0.29, { unit: "rate", say: "Close to the usual 30%." })],
    standouts: { state: "none", say: "Nothing is out of the ordinary. All 3 numbers we could compare are close to the usual level.", held: [], found: [] },
    tables: [
      { id: "stages", title: "Open deals by stage", note: "As they stood at the end of Feb 28, 2027.", rowTitle: "Stage", bars: true, columns: [{ title: "Value", unit: "money" }, { title: "Deals", unit: "count" }, { title: "Middle time in stage", unit: "days" }], rows: [row("Single clinics: Demo", [70_000_000, 21, 12.5], [opens("stage_open", "stage_1"), null, null]), row("Clinic groups: Demo", [48_000_000, 9, 1], [opens("stage_open", "stage_2"), null, null])] },
      { id: "movement", title: "How open pipeline moved", note: null, rowTitle: "What happened", bars: false, columns: [{ title: "These 28 days", unit: "money" }, { title: "28 days before", unit: "money" }], rows: [{ ...row("Open at the start", [116_500_000, 112_000_000], [null, null]), total: true }, row("Plus new deals", [8_000_000, 9_000_000], [opens("bridge_new"), null]), row("Less won", [4_800_000, 5_200_000], [opens("bridge_won"), null]), { ...row("Open at the end", [118_000_000, 116_500_000], [opens("open_pipeline"), null]), total: true }] },
    ],
  },
};
const AD_COLUMNS = [{ title: "Spend", ...money }, { title: "Clicks", unit: "count" as const }, { title: "Leads", unit: "count" as const }, { title: "Cost per lead", ...money }, { title: "Leads the platform counts", unit: "count" as const }].map(({ title, unit }) => ({ title, unit }));
const ads = (label: string, values: (number | null)[], part: string) => row(label, values, ["paid_spend", "paid_clicks", "paid_people", null, "paid_platform_leads"].map((show) => (show ? opens(show, part) : null)));
export const PAID: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "paid", main: "Nothing is out of the ordinary. Leads from ads: 31 in the four weeks up to Feb 28, 2027.",
    numbers: [number("paid_people", "Leads from ads", 31, 29), number("paid_cost", "Cost per lead", 29_032, 30_100, money), number("paid_spend", "Ad spend", 900_000, 873_000, money), number("paid_clicks", "Ad clicks", 1_420, 1_390), number("paid_platform_leads", "Leads the platforms count", 37, 35)],
    standouts: PIPELINE.report.standouts, notes: ["Spend in EUR is left out, because amounts in different currencies can't be added up."],
    tables: [
      { id: "platforms", title: "Platforms", note: "Leads are people in your CRM. The last column is what each platform counts itself, and it differs: a platform counts each form again, on the day of the click, and also people who only saw an ad.", rowTitle: "Platform", bars: true, columns: AD_COLUMNS, rows: [ads("LinkedIn Ads", [600_000, 610, 18, 33_333, 21], "platform:LinkedIn"), ads("Google Ads", [300_000, 810, 13, 23_077, 16], "platform:Google Ads")] },
      { id: "terms", title: "Search terms", note: "In Google Ads.", rowTitle: "What people typed", bars: true, columns: AD_COLUMNS.filter((_, i) => i !== 2 && i !== 3), rows: [row("clinic scheduling software for more than one site", [120_000, 300, 4], [opens("ad_term_spend", "clinic scheduling software for more than one site"), null, null]), row("All others", [180_000, 510, 12], [null, null, null])] },
    ],
  },
};
const ANSWER_COLUMNS = [{ title: "Middle time to an answer", unit: "hours" as const }, { title: "New leads", unit: "count" as const }, { title: "Got an answer", unit: "count" as const }], NO_ROWS = [null, null, null];
export const FUNNEL: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "funnel", targets: [LEADS_GOAL], main: "Nothing is out of the ordinary. Became a lead: 29 in the four weeks up to Feb 28, 2027.",
    numbers: [number("funnel_lead", "Became a lead", 29, 31), number("funnel_qualified", "Were qualified", 21, 19), number("funnel_deal", "Got a deal", 20, 20), number("funnel_won", "Became a customer", 6, 7)],
    standouts: PIPELINE.report.standouts, notes: ["12 new contacts in these 28 days have no company in the CRM, so they aren't counted here."],
    tables: [{ id: "drop", title: "Where companies stop", note: "Companies that became a lead since Jan 1, 2027.", rowTitle: "Step", bars: true, columns: [{ title: "Companies", unit: "count" }, { title: "Of all of them", unit: "rate" }, { title: "Of the step before", unit: "rate" }], rows: [row("Became a lead", [60, 1, null], [opens("funnel_lead"), null, null]), row("Were qualified", [38, 0.63, 0.63], [null, null, null])] },
      { id: "answers_source", title: "How fast new leads hear back, by source", note: "The first email, call or meeting with them or their company. Only working hours count: Monday to Friday, 9 to 5. Half of the leads heard back faster than the middle time. Whoever still waits counts as the longest wait, so there is a dash where too few have an answer.", rowTitle: "Source", bars: false, columns: ANSWER_COLUMNS, rows: [row("LinkedIn", [3.25, 31, 26], NO_ROWS), row("Google Ads", [0.4, 12, 9], NO_ROWS), row("Events", [null, 4, 1], NO_ROWS), { ...row("All new leads", [1, 47, 36], NO_ROWS), total: true }] },
      { id: "answers_week", title: "How fast new leads hear back, by week", note: "By the week in which they were new. In the last weeks, some may still get an answer.", rowTitle: "Week from", bars: false, columns: ANSWER_COLUMNS, rows: [row("Feb 15, 2027", [2.1, 14, 12], NO_ROWS), row("Feb 22, 2027", [12.75, 11, 7], NO_ROWS)] }],
  },
};
const HALF_YEAR = { from: "2026-08-31", to: "2027-02-28" };
const ended = (show: string, part: string | null = null): Opens => ({ show, part, ...HALF_YEAR });
const GROUP_COLUMNS = [{ title: "Deals", unit: "count" as const }, { title: "Win rate", unit: "rate" as const }, { title: "Middle deal size", unit: "money" as const }, { title: "Middle time to close", unit: "days" as const }, { title: "Quotes", unit: "count" as const }];
const group = (label: string, part: string, values: [number, number, number, number, number]) => row(label, values, [ended("wl_deals", part), ended("wl_win_rate", part), null, null, ended("wl_quotes", part)]);
const few = (label: string, part: string, deals: number) => ({ ...row(label, [deals, null, null, null, 2], [ended("wl_deals", part), null, null, null, ended("wl_quotes", part)]), note: "Too few deals for a rate" });
export const WIN_LOSS: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "win-loss", period: HALF_YEAR, before: { from: "2026-03-02", to: "2026-08-30" }, main: "39 of 103 deals that ended in the 26 weeks up to Feb 28, 2027 were won, which is 38%. Do more: 50 to 99 people.", trend: null,
    numbers: [number("wl_win_rate", "Win rate", 0.379, 0.35, { unit: "rate", state: "unknown", say: "Of 103 deals won or lost.", opens: ended("wl_win_rate") }), number("wl_won", "Won deals", 39, 31, { state: "unknown", say: "Together worth $839,800.", opens: ended("wl_won") }),
      number("wl_lost", "Lost deals", 64, 58, { state: "unknown", say: "Together worth $1,296,900.", opens: ended("wl_lost") }), number("wl_size", "Middle deal size", 20_700_00, 0, { unit: "money", currency: "USD", before: null, state: "unknown", say: "103 of 103 deals have an amount.", opens: ended("wl_size") })],
    standouts: { state: "nothing", say: "", held: [], found: [] }, notes: ["A deal counts on the day it was won or lost, as your CRM says now. Middle means that half of the deals have more, and half have less."],
    tables: [
      { id: "verdicts", title: "Where to do more, and where to stop", rowTitle: "What to do", bars: false, columns: [{ title: "Win rate", unit: "rate" }, { title: "All other deals", unit: "rate" }, { title: "Deals", unit: "count" }],
        note: "A group is named here if it has at least 10 deals, its win rate is at least 10 points away from all other deals, and luck alone would do that less than once in twenty times. It shows what went together, not why. Read the deals before you act on it.",
        rows: [{ ...row("Do more: 50 to 99 people", [0.82, 0.26, 22], [ended("wl_win_rate", "size:50 to 99 people"), null, ended("wl_deals", "size:50 to 99 people")]), note: "It went together with winning more often." }, { ...row("Stop, or change how you sell: 100 to 249 people", [0.23, 0.5, 47], [ended("wl_win_rate", "size:100 to 249 people"), null, null]), note: "It went together with winning less often." }] },
      { id: "reasons", title: "Why, as your CRM says", note: "Picked or typed by your team in HubSpot. A reason that was used less than 3 times is in one row with the others, because it can be a sentence about a person.", rowTitle: "Reason", bars: true, columns: [{ title: "Lost deals", unit: "count" }, { title: "Won deals", unit: "count" }, { title: "Middle deal size", unit: "money" }, { title: "Quotes", unit: "count" }],
        rows: [row("Price", [17, 8, 21_100_00, 18], [ended("wl_lost", "reason:price"), ended("wl_won", "reason:price"), null, ended("wl_quotes", "reason:price")]), row("No decision", [12, 0, 19_550_00, 10], [ended("wl_lost", "reason:no decision"), null, null, null]), row("Rarer reasons", [9, 0, 23_400_00, 14], [ended("wl_lost", "rare:"), null, null, null])] },
      { id: "sizes", title: "By company size", note: null, rowTitle: "People", bars: true, columns: GROUP_COLUMNS, rows: [group("Under 50 people", "size:under 50 people", [34, 0.29, 20_350_00, 41, 64]), group("50 to 99 people", "size:50 to 99 people", [22, 0.82, 21_100_00, 29, 22]), group("100 to 249 people", "size:100 to 249 people", [47, 0.23, 20_300_00, 51, 85])] },
      { id: "competitors", title: "By competitor", note: "The 48 deals with a call we could read or a competitor in the reason. A competitor counts once a customer named it before the deal ended. A deal can name two.", rowTitle: "Competitor", bars: true, columns: GROUP_COLUMNS, rows: [group("Ovelshift", "competitor:ovelshift", [13, 0.38, 21_200_00, 46, 40]), few("Pellorota", "competitor:pellorota", 9)] },
      { id: "topics", title: "What came up on calls", note: "How many deals had each topic on a call before they ended, among the 48 deals with a call we could read.", rowTitle: "Topic", bars: true, columns: [{ title: "Lost deals", unit: "count" }, { title: "Won deals", unit: "count" }, { title: "Win rate", unit: "rate" }, { title: "Quotes", unit: "count" }],
        rows: [row("Objection", [13, 8, 0.38, 26], [ended("wl_lost", "topic:objection"), ended("wl_won", "topic:objection"), null, ended("wl_quotes", "topic:objection")]), row("Price", [10, 6, 0.375, 23], [null, null, null, null])] },
    ],
  },
};
export const LOST_BEHIND: Returns<"reportRows"> = {
  number: { id: "wl_lost", title: "Lost deals", unit: "count", text: "Deals that were lost in these days, as your CRM says now.", version: 1, factKey: null }, period: HALF_YEAR, currency: "USD", total: 2, next: null,
  rows: [{ id: "d1", kind: "deal", title: "Aspen Clinic: all sites", detail: "Aspen Clinic · Lost · $21,100 · 44 days to close · Price", on: "2027-02-11", value: 1 }, { id: "d2", kind: "deal", title: "Birchwood Dental: one site", detail: "Birchwood Dental · Lost · $14,000 · 1 day to close · Price", on: "2027-01-19", value: 1 }],
};
export const QUOTES_BEHIND: Returns<"reportRows"> = {
  number: { id: "wl_quotes", title: "Quotes from these deals", unit: "count", text: "What customers said on calls before the deal ended, picked out in Voices.", version: 1, factKey: null }, period: HALF_YEAR, currency: "USD", total: 2, next: null,
  rows: [{ id: "q1", kind: "quote", title: "“The price per person adds up quickly for us.”", detail: "Aspen Clinic · price", on: "2027-02-01", value: 1 }, { id: "q2", kind: "quote", title: "You can read this once an owner or editor clears it for use.", detail: "Birchwood Dental · price", on: "2027-01-12", value: 1 }],
};
export const SIGNUPS: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "signups", main: "Nothing is out of the ordinary. Signups: 58 in the four weeks up to Feb 28, 2027.",
    numbers: [number("signups", "Signups", 58, 52), number("signups_set_up", "Finished setting up", 21, 19), number("signups_used", "First real use", 17, 18)],
    standouts: PIPELINE.report.standouts, notes: ["Charts that you saved in PostHog aren't read. A chart there with other events, filters or days can show another number."],
    tables: [
      { id: "steps", title: "How far they got", note: "Everyone who signed up in these 28 days, and what they have done so far.", rowTitle: "Step", bars: true, columns: [{ title: "People", unit: "count" }, { title: "Of all of them", unit: "rate" }], rows: ([["Signed up", 58, "signed_up"], ["Added staff", 31, "s1"], ["First real use", 15, "use"], ["Came back later", 9, "back"]] as const).map(([name, n, part]) => row(name, [n, n / 58], [opens("signups_reached", part), null])) },
      { id: "stuck", title: "Who is stuck", note: "People who signed up at least 7 days ago, and haven't really used the product yet.", rowTitle: "The last thing they did", bars: true, columns: [{ title: "People", unit: "count" }, { title: "Average time since they signed up", unit: "days" }], rows: [row("Signed up", [22, 19], [opens("signups_stuck", "signed_up"), null])] },
      { id: "left_out", title: "From PostHog's number to this one", note: "An owner sets who doesn't count, under Connections.", rowTitle: "Signups in these 28 days", bars: false, columns: [{ title: "People", unit: "count" }], rows: [{ ...row("PostHog counts", [66], [null]), total: true }, row("Your own team, by the email domain of an owner here", [-5], [null]), row("Testers on your list", [-3], [null]), { ...row("Counted here", [58], [null]), total: true }] },
      { id: "crm", title: "In your CRM", note: "Found by email in HubSpot, as a one-way fingerprint. HubSpot is late: it last sent data on Feb 20, 2027. So this part can be too low. The rest of the page isn't affected.", rowTitle: "Signups in these 28 days", bars: true, columns: [{ title: "People", unit: "count" }], rows: [row("A contact there", [24], [null]), row("Not there, or without an email", [34], [null])] },
    ],
  },
};
export const EVENTS: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "events", main: "Nothing is out of the ordinary. Events: 18,420 in the four weeks up to Feb 28, 2027.",
    numbers: [number("event_count", "Events", 18_420, 17_900)], standouts: PIPELINE.report.standouts, notes: ["Only totals are kept, so nobody can see here who did something. Your own team and testers are in them."],
    tables: [{ id: "events", title: "Every event", note: "Names are as your product sends them.", rowTitle: "Event", bars: true, columns: [{ title: "Times", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "People on an average day", unit: "place" }], rows: [
      row("$pageview", [12_300, 11_950, 84.2], [opens("event_count", "$pageview"), null, null]), row("rota_shared", [310, 280, 9.5], [opens("event_count", "rota_shared"), null, null]), row("shift_swapped", [0, 44, 0], [null, null, null]), row("All others", [5_810, 5_626, null], [null, null, null]),
    ] }],
  },
};
const PLAN = "https://quillmere.example/guides/how-to-plan-shifts-in-a-clinic-with-more-than-one-site";
export const SEARCH: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "search", main: 'Nothing is out of the ordinary. Other search clicks: 2,960 in the four weeks up to Feb 28, 2027. The nearest win: "clinic staff shortage" is at place 12.6 and was seen 1,120 times.',
    numbers: [number("non_brand_clicks", "Other search clicks", 2_960, 2_910), number("brand_clicks", "Search clicks with your name", 1_720, 1_690)],
    standouts: { state: "none", say: "Nothing is out of the ordinary. Both numbers are close to the usual level.", held: [], found: [] },
    tables: [
      { id: "moved_pages", title: "Pages that won or lost clicks", note: "Only what moved by more than chance can explain. The largest change comes first.", rowTitle: "Page", bars: false,
        columns: [{ title: "Change", unit: "change" }, { title: "Clicks", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Place", unit: "place" }, { title: "Place before", unit: "place" }],
        rows: [row("/guides/on-call-schedules", [92, 180, 88, 4.9, 4.9], [null, opens("found_clicks", `${PLAN} `), null, null, null]), row("/guides/holiday-coverage", [-28, 12, 40, 6.4, 6.5], [null, null, null, null, null])] },
      { id: "competing", title: "Pages that compete for the same search", note: "No two of your pages share a search.", rowTitle: "Search", bars: false, columns: [{ title: "Pages", unit: "count" }], rows: [] },
      { id: "next_page", title: "Just below the first page", note: "On the second page of results, where few people look.", rowTitle: "Search", bars: true, columns: [{ title: "Seen", unit: "count" }, { title: "Clicks", unit: "count" }, { title: "Place", unit: "place" }],
        rows: [{ ...row("clinic staff shortage", [1_120, 12, 12.6], [opens("found_views", "x clinic staff shortage"), null, null]), note: "/guides/how-to-plan-shifts-in-a-clinic-with-more-than-one-site" }] },
    ],
    notes: ["Google doesn't name rare searches, so the lists add up to less than all clicks."],
  },
};
export const CONTENT: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "content", period: { from: "2026-12-07", to: "2027-02-28" }, before: { from: "2026-09-14", to: "2026-12-06" }, main: "2 of your 3 articles need work: 1 to refresh and 1 to remove.",
    numbers: [number("article_clicks", "Clicks on articles", 6_100, 6_400), number("article_views", "Views of articles", 160_000, 158_000)], standouts: { state: "none", say: "Both numbers are close to the usual level.", held: [], found: [] },
    tables: (["Refresh", "Remove", "Keep"] as const).map((title, i) => ({
      id: title.toLowerCase(), title: `${title}: 1`, note: "What to do with these.", rowTitle: "Article", bars: false,
      columns: [{ title: "Clicks", unit: "count" as const }, { title: "84 days before", unit: "count" as const }, { title: "Seen", unit: "count" as const }, { title: "Place", unit: "place" as const }, { title: "Websites that link", unit: "count" as const }],
      rows: [{ ...row(["How to plan shifts in a clinic with more than one site", "Welcome to our blog", "Overtime rules for nurses"][i]!, [[72, 192, 5_040, 7.2, 11], [0, 0, 12, 71, 0], [264, 262, 18_000, 4.6, null]][i]!, [null, null, null, null, null]), link: i === 0 ? PLAN : `https://quillmere.example/guides/${i}`,
        note: ["Clicks from Google fell from 192 to 72 in 12 weeks. It was last changed on Apr 6, 2025. Bring it up to date.", "Nobody came from Google in 24 weeks. No other website links to it either, so nothing is lost.", "It does its work: 264 clicks in 12 weeks, next to 262 before."][i]! }],
    })),
    notes: ["Rules in code pick what to do with each article, and the same numbers always give the same answer."],
  },
};
const since = "Visits from AI assistants are counted on their own from the week of Feb 1, 2027. Earlier ones are still in the channel that Google Analytics gave them, mostly Referral, and aren't in this report.";
const LOGO = "Shift tips: A word about our new logo", TIP = "Shift tips: Start the year with a plan", LETTER = "Monthly newsletter";
const emailColumns: Saved["report"]["tables"][number]["columns"] = [{ title: "Delivered", unit: "count" }, { title: "Arrived", unit: "rate" }, { title: "Clicked", unit: "count" }, { title: "Click rate", unit: "rate" }, { title: "Replies", unit: "count" }, { title: "Unsubscribed", unit: "rate" }, { title: "Leads", unit: "count" }];
const mailed = (label: string, note: string, values: (number | null)[]) => ({ ...row(label, values, [opens("email_delivered", label), null, opens("email_clicks", label), null, opens("email_replies", label), null, values[6] ? opens("email_people", label) : null]), note });
export const EMAIL: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "email", main: `Nothing is out of the ordinary. Click rate: 2.8% in the four weeks up to Feb 28, 2027. Look first at the message of "${LOGO}".`,
    numbers: [
      number("email_click_rate", "Click rate", 0.0279, 0.0325, { unit: "rate", say: "Close to the usual 3.1%." }), number("email_people", "Leads from email", 12, 9, { say: "Close to the usual 2 a week. This is 3 a week." }),
      number("email_delivered", "Delivered emails", 12_837, 12_527, { state: "unknown", say: "How many you send is up to you, so it isn't compared." }), number("email_arrived_rate", "Arrived", 0.986, 0.985, { unit: "rate", say: "Close to the usual 99%." }), number("email_unsubscribe_rate", "Unsubscribe rate", 0.002, 0.002, { unit: "rate", say: "Close to the usual 0.2%." }),
    ],
    trend: { title: "Click rate", note: "People who clicked, as a share of the emails delivered in each week. A week without an email has none.", unit: "rate", currency: null, usual: 0.031, points: ["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"].map((weekStart, i) => ({ weekStart, value: [0.031, null, 0.011, 0.034][i]!, complete: true })) },
    standouts: { state: "none", say: "Nothing is out of the ordinary. All 4 numbers we could compare are close to the usual level.", held: [], found: [] },
    tables: [
      { id: "look", title: "What to look at first", note: "The message. One thing at a time: whether it arrives, then who gets it, then what it says, then the day.", rowTitle: "Email", bars: false, columns: [{ title: "Clicked", unit: "rate" }, { title: "Your other emails", unit: "rate" }],
        rows: [{ ...row(LOGO, [0.0113, 0.0323], [null, null]), note: "It arrived, and people stayed on the list. 52 of 4,586 clicked. That is fewer than luck explains. Change one thing, such as the first lines or what you ask people to do, and test it against this version." }] },
      { id: "emails", title: "Email by email", note: "The newest first. Leads are new people in your CRM. They stand beside an email if the campaign in its links has the same name.", rowTitle: "Email", bars: false, columns: emailColumns,
        rows: [mailed(LETTER, "Feb 25, 2027, Mailchimp", [3_641, 0.987, 138, 0.038, 7, 0.0022, 11]), mailed(TIP, "Feb 23, 2027, Mailchimp", [4_610, 0.987, 143, 0.031, 5, 0.0022, 0]), mailed(LOGO, "Feb 16, 2027, Mailchimp", [4_586, 0.986, 52, 0.0113, 4, 0.002, 0]),
          { ...row("Leads from other emails", [null, null, null, null, null, null, 1], Array.from({ length: 7 }, () => null)), note: "Sent before these days, or the links name another campaign." }, { ...row("All emails", [12_837, 0.986, 333, 0.0259, 16, 0.0021, 12], [opens("email_delivered"), null, opens("email_clicks"), null, opens("email_replies"), null, opens("email_people")]), total: true }] },
      { id: "crm", title: "What came of it in your CRM", note: "Everyone and every deal that your CRM puts down to the channel Email, whenever the email was sent.", rowTitle: "Days", bars: false, columns: [{ title: "Leads", unit: "count" }, { title: "Qualified leads", unit: "count" }, { title: "New deals", unit: "count" }, { title: "Won revenue", unit: "money" }], rows: [row("These 28 days", [12, 1, 2, 1_240_000], [opens("email_people"), null, null, null]), row("The 28 days before", [9, 2, 0, 0], [null, null, null, null])] },
    ],
    notes: ["Click, reply and unsubscribe rates are shares of the emails that were delivered, not of those that were sent.", "Opens: 43% of delivered emails. It isn't among the numbers, because some mail programs, such as Apple Mail, open emails by themselves. So it says little about who read one."],
  },
};
export const ASSISTANTS: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "assistants", main: "Nothing to compare yet. Visits from AI assistants: 212 in the four weeks up to Feb 28, 2027.",
    numbers: [number("ai_sessions", "Visits from AI assistants", 212, 0, { before: null, state: "too_short", say: "Too early to compare.", notes: [since] }), number("ai_key_events", "Key actions from AI assistants", 9, 0, { before: null, state: "too_short", say: "Too early to compare." })],
    standouts: { state: "nothing", say: "There is nothing to compare with yet.", held: [], found: [] }, notes: [since],
    tables: [{ id: "assistants", title: "Which assistant", note: "The website a visit came from.", rowTitle: "Assistant", bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }], rows: [row("ChatGPT", [160, null, 7], [opens("ai_sessions", "ChatGPT"), null, opens("ai_key_events", "ChatGPT")]), row("Perplexity", [52, null, 2], [opens("ai_sessions", "Perplexity"), null, null])] }],
  },
};
const MONTH = { from: "2027-02-01", to: "2027-02-28" };
const paid = (show: string, part: string, month = MONTH): Opens => ({ show, part, ...month });
const moved = (month: string, currency: string, [start, added, grown, shrunk, lost, end]: [number, number, number, number, number, number]) => row(month, [start, added, grown, shrunk, lost, end], [paid("rev_recurring", currency), added ? paid("rev_new", currency) : null, grown ? paid("rev_grown", currency) : null, shrunk ? paid("rev_shrunk", currency) : null, lost ? paid("rev_lost", currency) : null, paid("rev_recurring", currency)]);
const MOVED = ["At the start", "New", "Grown", "Shrunk", "Lost", "At the end"].map((title) => ({ title, unit: "money" as const }));
const BILLED = [{ title: "Billed", unit: "money" as const }, { title: "Paid so far", unit: "money" as const }];
const gap = (label: string, note: string, part: string, values: [number, number]) => ({ ...row(label, values, [paid("rev_gap", `${part}:USD`), null]), note });
export const REVENUE: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "revenue", period: MONTH, before: { from: "2027-01-01", to: "2027-01-31" }, currency: "USD", trend: null,
    main: "At the end of February 2027, $80,500 came in each month from 39 customers. That is $10,758 more than a month before. 2 customers that were won more than a month ago have no invoice yet.",
    numbers: ([["rev_recurring", "Monthly recurring revenue", 80_500_00, 69_742_00, "From 39 customers."], ["rev_new", "New recurring revenue", 12_488_00, 12_392_00, "From 7 customers."], ["rev_grown", "Grown recurring revenue", 500_00, 2_117_00, "From 1 customer."], ["rev_shrunk", "Shrunk recurring revenue", 500_00, 0, "From 1 customer."], ["rev_lost", "Lost recurring revenue", 1_730_00, 2_480_00, "From 1 customer."]] as const)
      .map(([id, title, value, before, say]) => number(id, title, value, before, { unit: "money", currency: "USD", state: "unknown", say, opens: paid(id, "USD") })),
    standouts: { state: "nothing", say: "", held: [], found: [] },
    notes: ["Customers pay in USD and CAD. Amounts in different currencies are never added together, so each has tables of its own. The numbers at the top are in USD."],
    tables: [
      { id: "bridge_USD", title: "How recurring revenue moved, USD", currency: "USD", rowTitle: "Month", bars: false, note: "From what came in each month at the start to what came in each month at the end.", columns: MOVED, rows: [moved("December 2026", "USD", [46_422_00, 10_792_00, 500_00, 0, 0, 57_714_00]), moved("January 2027", "USD", [57_714_00, 12_391_00, 2_117_00, 0, -2_480_00, 69_742_00]), moved("February 2027", "USD", [69_742_00, 12_488_00, 500_00, -500_00, -1_730_00, 80_500_00])] },
      { id: "billed_USD", title: "Billed and paid, USD", currency: "USD", rowTitle: "Month of the invoice", bars: true, note: "By the month in which the invoice was sent, without tax. What a yearly customer is billed is all in one month.", columns: BILLED, rows: [row("January 2027", [127_450_00, 127_450_00], [paid("rev_billed", "USD"), paid("rev_paid", "USD")]), row("February 2027", [105_100_00, 102_472_00], [paid("rev_billed", "USD"), paid("rev_paid", "USD")])] },
      { id: "bridge_CAD", title: "How recurring revenue moved, CAD", currency: "CAD", rowTitle: "Month", bars: false, note: "From what came in each month at the start to what came in each month at the end.", columns: MOVED, rows: [moved("January 2027", "CAD", [3_726_00, 0, 0, 0, 0, 3_726_00]), moved("February 2027", "CAD", [3_726_00, 0, 70_00, 0, 0, 3_796_00])] },
      { id: "won_billed", title: "Won deals beside what was billed, USD", currency: "USD", rowTitle: "What the two say", bars: false, note: "For companies whose first deal was won in the last two years: what was won and what was billed in the year from then on. Customers without a won deal are here with what they were billed in the last 12 months. A gap is a question, and not always a mistake. Open one to see whom it is about.",
        columns: [{ title: "Customers", unit: "count" }, { title: "Amount", unit: "money" }], rows: [gap("Won, and nothing billed", "Was the invoice forgotten, or is it in another tool?", "nothing", [2, 45_200_00]), gap("Won, and billed in another currency", "Which of the two currencies is right? The amounts aren't compared.", "other_currency", [1, 24_500_00]), gap("Billed what was won", "The two are at most 10% apart.", "agree", [20, 412_300_00])] },
    ],
  },
};
export const NOT_BILLED_BEHIND: Returns<"reportRows"> = {
  period: MONTH, currency: "USD", total: 2, next: null, number: { id: "rev_gap", title: "Won deals beside what was billed", unit: "money", text: "Customers by what the CRM and the billing tool say about them.", version: 1, factKey: null },
  rows: [["a", "Aspen Clinic", 23_800_00, "2026-09-03"], ["b", "Harborlane Pediatrics", 21_400_00, "2026-07-02"]].map(([id, title, value, on]) => ({ id: String(id), kind: "company" as const, title: String(title), detail: `Won $${(Number(value) / 100).toLocaleString("en-US")}, billed $0`, on: String(on), value: Number(value) })),
};
export const NO_WEBSITE: Saved = { ...WEBSITE, report: { ...WEBSITE.report, main: "No connected tool has brought visits yet. Connect Google Analytics under Connections.", numbers: WEBSITE.report.numbers.map((one) => ({ ...one, value: null, before: null, state: "unknown", say: "Nothing to compare yet." })), trend: null, tables: [], asOf: null, standouts: { state: "nothing", say: "There are no numbers for these days yet.", held: [], found: [] } } };

const sub = (name: string, title: string, section: string, description: string) => ({ name, title, section, description, needs: ["daily_metrics"], reads: [] as string[], dataReady: true });
export const reportsModule = { ...homeModule, name: "reports", title: "Reports", description: "How your marketing and your sales did in the last weeks, and what to do next.", pages: [sub("website", "Website", "Marketing", "Visitors, channels, landing pages, devices and key actions."), sub("paid", "Paid media", "Marketing", "Ad spend, clicks, leads and cost per lead."), { ...sub("email", "Email", "Marketing", "What came of the emails you sent, and what to look at first."), reads: ["leads", "deals"] }, { ...sub("ab", "A/B test", "Marketing", "Which of two emails, ads or pages won, or how many more people it takes to tell."), needs: [], reads: ["daily_metrics"] }, sub("search", "Search", "Marketing", "Clicks from Google, and what moved."), sub("content", "Content", "Marketing", "One thing to do for every article."), sub("groups", "Page groups", "Marketing", "Pages that were launched together."), sub("assistants", "AI assistants", "Marketing", "Which AI assistants sent visits, where they started and what they led to."), sub("pipeline", "Pipeline", "Sales", "Open deals by stage and source."), sub("funnel", "Funnel", "Sales", "How many companies got to each step."), sub("win-loss", "Win and loss", "Sales", "Which deals were won and lost, and what they had in common."), sub("events", "Product events", "Marketing", "How often each event of your product happened."), { ...sub("revenue", "Revenue", "Sales", "What comes in each month from subscriptions, what of it is new, grown, shrunk and lost, and whether won deals were billed."), needs: ["revenue_months"] }, { ...sub("signups", "Signups", "Product", "Who signed up, how far they got, and who is stuck."), needs: ["signups"] }] };
const connections = { ...homeModule, name: "connections", title: "Connections", menu: { group: "setup" as const, note: null } };
export const withReports = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [homeModule, reportsModule, connections] });
export const reportPage = (saved: Saved, more: Partial<Returns<"subPage">> = {}): Returns<"subPage"> => {
  const name = saved.report.report;
  return { module: reportsModule, page: reportsModule.pages.find((one) => one.name === name)!, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { page: name, ...saved }, ...more } as Returns<"subPage">;
};
type Groups = Extract<Body, { page: "groups" }>;
const QUEUE = "Last night, 500 pages were checked and 120 pages still wait. Google allows 2,000 checks a day for a website. Groundroot sends at most 500, for all groups together. At that pace it takes about 1 more night.";
export const GROUP: NonNullable<Groups["group"]> = {
  id: "g1", name: "Pages for each specialty", sample: false, launchedOn: "2027-01-18", covers: "Addresses that start with /for/", mayDecide: true,
  main: "The rule isn't met. 11 of 18 pages are in Google's index.", decision: null,
  rule: { decideOn: "2027-02-18", state: "not_met", fixedOn: "2027-02-18", checks: [{ id: "indexed", title: "At least 70% of the pages are in Google's index", now: "11 of 18", state: "not_met" }, { id: "clicks", title: "At least 40 clicks from Google in 4 weeks", now: "49", state: "met" }] },
  numbers: { pages: 18, checked: 18, indexed: 11, clicks: 94, views: 2_310, visits: null },
  states: [{ id: "indexed", title: "In the index", text: "They can show up in search.", count: 11 }, { id: "seen", title: "Read, but left out", text: "Google read them and didn't keep them. Often they are too much alike, or say too little.", count: 7 }],
  waves: [{ week: "2027-01-18", pages: 6, checked: 6, indexed: 5, first: { pages: 6, seen: 5 / 6, clicks: 0.83, views: 10 }, clicks: 60, views: 1_300 }, { week: "2027-02-22", pages: 6, checked: 6, indexed: 2, first: null, clicks: 0, views: 0 }],
  usual: { pages: 5, seen: 1, clicks: 2.4, views: 160 },
  pages: [{ url: "https://quillmere.example/for/sleep-clinics", title: "Scheduling for sleep clinics", on: "2027-01-18", state: "Read, but left out", clicks: 0, views: 0 }, { url: "https://quillmere.example/for/dental-clinics", title: "Scheduling for dental clinics", on: "2027-01-18", state: "In the index", clicks: 13, views: 230 }], more: 16,
  notes: ["Visits are only counted on days when a page was among the 25 where most visits start."],
};
export const groupsPage = (group: Groups["group"] = null, more: Partial<Groups> = {}): Returns<"subPage"> => ({
  module: reportsModule, page: reportsModule.pages.find((one) => one.name === "groups")!, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false,
  body: { page: "groups", groups: [{ id: "g1", name: GROUP.name, sample: false, launchedOn: GROUP.launchedOn, main: GROUP.main, decision: null }], queue: QUEUE, group, ...more },
});
type Tested = Extract<Body, { page: "ab" }>["emails"];
export const EMAILS_TO_TEST: Tested = [
  { id: "e1", name: "Open house, short version", day: "2027-02-23", tool: "Mailchimp", delivered: 1_000, did: 85, what: "clicks" }, { id: "e2", name: "Open house, long version", day: "2027-02-23", tool: "Mailchimp", delivered: 1_000, did: 50, what: "clicks" }, { id: "e3", name: "Hello from Quillmere", day: "2027-02-16", tool: "Smartlead", delivered: 380, did: 19, what: "replies" },
];
export const abPage = (emails: Tested = EMAILS_TO_TEST): Returns<"subPage"> => ({ module: reportsModule, page: reportsModule.pages.find((one) => one.name === "ab")!, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { page: "ab", emails } });
export const allReports: Returns<"module"> = { module: reportsModule, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { page: "all", reports: [WEBSITE, PAID, EMAIL, SEARCH, CONTENT, PIPELINE, FUNNEL].map(({ report: { report, main, period } }) => ({ report, main, period })) } };
export const BEHIND: Returns<"reportRows"> = {
  number: { id: "sessions", title: "Visits", unit: "count", text: "Visits to your website, as your analytics tool counts them.", version: 1, factKey: null }, period, currency: "USD", total: 29, next: "2027-02-27~m2",
  rows: [{ id: "m1", kind: "day", title: "LinkedIn", detail: null, on: "2027-02-28", value: 61 }, { id: "m2", kind: "day", title: "LinkedIn", detail: null, on: "2027-02-27", value: 58 }],
};
