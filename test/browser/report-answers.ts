// Made-up reports for the screens.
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
    report: "website", period, before, currency: "USD", asOf: "2027-03-01T08:10:00.000Z",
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
    ...WEBSITE.report, report: "pipeline", main: "Nothing is out of the ordinary. Open pipeline: $1,180,000 in the four weeks up to Feb 28, 2027.",
    numbers: [number("open_pipeline", "Open pipeline", 118_000_000, 116_500_000, { ...money, say: "Close to the usual $1,170,000." }), number("won_revenue", "Won revenue", 4_800_000, 5_200_000, { ...money, say: "Close to the usual $12,000 a week." }), number("win_rate", "Win rate", 0.31, 0.29, { unit: "rate", say: "Close to the usual 30%." })],
    standouts: { state: "none", say: "Nothing is out of the ordinary. All 3 numbers we could compare are close to the usual level.", held: [], found: [] },
    tables: [
      { id: "stages", title: "Open deals by stage", note: "As they stood at the end of Feb 28, 2027.", rowTitle: "Stage", bars: true, columns: [{ title: "Value", unit: "money" }, { title: "Deals", unit: "count" }, { title: "Middle time in stage", unit: "days" }], rows: [row("Single clinics: Demo", [70_000_000, 21, 12.5], [opens("stage_open", "stage_1"), null, null]), row("Clinic groups: Demo", [48_000_000, 9, 1], [opens("stage_open", "stage_2"), null, null])] },
      { id: "movement", title: "How open pipeline moved", note: null, rowTitle: "What happened", bars: false, columns: [{ title: "These 28 days", unit: "money" }, { title: "28 days before", unit: "money" }], rows: [{ ...row("Open at the start", [116_500_000, 112_000_000], [null, null]), total: true }, row("Plus new deals", [8_000_000, 9_000_000], [opens("bridge_new"), null]), row("Less won", [4_800_000, 5_200_000], [opens("bridge_won"), null]), { ...row("Open at the end", [118_000_000, 116_500_000], [opens("open_pipeline"), null]), total: true }] },
    ],
  },
};
export const FUNNEL: Saved = {
  builtAt: "2027-03-01T08:12:00.000Z", old: false,
  report: {
    ...WEBSITE.report, report: "funnel", main: "Nothing is out of the ordinary. Became a lead: 29 in the four weeks up to Feb 28, 2027.",
    numbers: [number("funnel_lead", "Became a lead", 29, 31), number("funnel_qualified", "Were qualified", 21, 19), number("funnel_deal", "Got a deal", 20, 20), number("funnel_won", "Became a customer", 6, 7)],
    standouts: PIPELINE.report.standouts, notes: ["12 new contacts in these 28 days have no company in the CRM, so they aren't counted here."],
    tables: [{ id: "drop", title: "Where companies stop", note: "Companies that became a lead since Jan 1, 2027.", rowTitle: "Step", bars: true, columns: [{ title: "Companies", unit: "count" }, { title: "Of all of them", unit: "rate" }, { title: "Of the step before", unit: "rate" }], rows: [row("Became a lead", [60, 1, null], [opens("funnel_lead"), null, null]), row("Were qualified", [38, 0.63, 0.63], [null, null, null])] }],
  },
};
export const NO_WEBSITE: Saved = { ...WEBSITE, report: { ...WEBSITE.report, main: "No connected tool has brought visits yet. Connect Google Analytics under Connections.", numbers: WEBSITE.report.numbers.map((one) => ({ ...one, value: null, before: null, state: "unknown", say: "Nothing to compare yet." })), trend: null, tables: [], asOf: null, standouts: { state: "nothing", say: "There are no numbers for these days yet.", held: [], found: [] } } };

const sub = (name: string, title: string, section: string, description: string) => ({ name, title, section, description, needs: ["daily_metrics"], reads: [] as string[], dataReady: true });
export const reportsModule = { ...homeModule, name: "reports", title: "Reports", description: "How your website, your pipeline and your funnel did in the last four weeks.", pages: [sub("website", "Website", "Marketing", "Visitors, channels, landing pages, devices and key actions."), sub("pipeline", "Pipeline", "Sales", "Open deals by stage and source."), sub("funnel", "Funnel", "Sales", "How many companies got to each step.")] };
const connections = { ...homeModule, name: "connections", title: "Connections", menu: { group: "setup" as const, note: null } };
export const withReports = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [homeModule, reportsModule, connections] });
export const reportPage = (saved: Saved, more: Partial<Returns<"subPage">> = {}): Returns<"subPage"> => {
  const name = saved.report.report;
  return { module: reportsModule, page: reportsModule.pages.find((one) => one.name === name)!, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { page: name, ...saved }, ...more } as Returns<"subPage">;
};
export const allReports: Returns<"module"> = { module: reportsModule, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { page: "all", reports: [WEBSITE, PIPELINE, FUNNEL].map(({ report: { report, main } }) => ({ report, main, period })) } };
export const BEHIND: Returns<"reportRows"> = {
  number: { id: "sessions", title: "Visits", unit: "count", text: "Visits to your website, as your analytics tool counts them.", version: 1, factKey: null }, period, currency: "USD", total: 29, next: "2027-02-27~m2",
  rows: [{ id: "m1", kind: "day", title: "LinkedIn", detail: null, on: "2027-02-28", value: 61 }, { id: "m2", kind: "day", title: "LinkedIn", detail: null, on: "2027-02-27", value: 58 }],
};
