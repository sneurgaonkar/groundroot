// Made-up calls for the browser tests.
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/voices/output.ts";
import { type Answers, askModule, CALLS_STATE, OWNER } from "./mock.ts";

const at = (day: string) => `${day}T17:00:00.000Z`;
type Item = Returns<"calls">["calls"][number];
const LARK = { id: "c1", name: "Larkhollow Clinic" };
const item = (id: string, title: string, more: Partial<Item> = {}): Item => ({ id, title, startedAt: at("2027-02-26"), minutes: 30, source: "Fireflies", company: LARK, deal: { id: "d1", name: "Larkhollow, 40 seats" }, transcript: "read", asks: null, noCustomer: false, leftOut: null, ...more });
export const ITEMS: Item[] = [
  item("k1", "Shift planning with Larkhollow", { deal: null, asks: "deal", transcript: "waiting" }),
  item("k2", "Fennimore, first call", { company: null, deal: null, source: "Uploaded calls", noCustomer: true, minutes: null }),
  item("k3", "Renewal talk", { transcript: "gone" }),
];
export const DETAIL: Returns<"callDetail"> = {
  call: ITEMS[0]!,
  transcript: {
    speakers: [{ ref: "Maya Ortiz", name: "Maya Ortiz", isCustomer: false, lines: 2 }, { ref: "p1", name: "Bram Tallowell", isCustomer: true, lines: 1 }],
    lines: [
      { position: 1, speaker: "Maya Ortiz", isCustomer: false, startSecond: 0, text: "How do you plan shifts today?" },
      { position: 2, speaker: "Bram Tallowell", isCustomer: true, startSecond: 66, text: "We use a spreadsheet, and it takes two days a week." },
    ],
    after: 2,
  },
};
export const PREVIEW: Returns<"previewCall"> = {
  title: "Shift planning, Larkhollow Clinic", day: "2027-02-26", minutes: 30, lines: 4, already: false,
  speakers: [{ name: "Maya Ortiz", lines: 2, example: "How do you plan shifts today?", customer: false }, { name: "Bram Tallowell", lines: 2, example: "We use a spreadsheet.", customer: true }],
  companies: [{ ...LARK, why: "Its name is in the file" }],
};
const voices = { ...askModule, name: "voices", title: "Voices", description: "What customers say on calls, in their own words." };
export const withVoices = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [...session.modules, voices] });
/** The Voices page before anything was read, so that the part about calls stands alone. */
const NOTHING_READ: Body = {
  canEdit: true, canOpen: true, when: "4w", period: { from: "2027-02-02", to: "2027-03-01" }, main: null, topics: [], unmatched: 0, companies: [],
  quotes: [], more: false, hidden: false, leftOut: 0, finished: true, meaning: "none", reading: { ai: "on", waiting: 0, failed: 0, calls: [], leftOut: { count: 0, calls: [] } },
};
export const VOICES_PAGE: Returns<"module"> = { module: voices, state: "ready", asOf: null, sample: false, body: NOTHING_READ };
export const CALLS: Answers = {
  callsState: CALLS_STATE, voices: NOTHING_READ,
  calls: ({ query }) => (query.only ? { calls: [ITEMS[0]!], before: null } : query.before ? { calls: [item("k9", "An older call")], before: null } : { calls: ITEMS, before: "1|k3" }),
  callDetail: ({ query }) => (query.after ? { call: ITEMS[0]!, transcript: { ...DETAIL.transcript!, lines: [{ position: 3, speaker: "Maya Ortiz", isCustomer: false, startSecond: null, text: "What would change?" }], after: null } } : DETAIL),
  callChoices: ({ query }) => ({ companies: [LARK], deals: query.company === "c2" ? [] : [{ id: "d1", name: "Larkhollow, 40 seats", stage: "Demo", fits: true }, { id: "d2", name: "Larkhollow, second site", stage: "Proposal", fits: true }, { id: "d0", name: "Larkhollow, 2025", stage: "Closed lost", fits: false }] }),
  findCompanies: { companies: [{ id: "c2", name: "Fennimore" }] },
  matchCall: { ok: true }, setCustomers: { ok: true }, deleteCall: { ok: true }, confirmConsent: { ok: true }, withdrawConsent: { ok: true }, keepCalls: { ok: true }, olderCalls: { calls: 0 },
  previewCall: PREVIEW, saveCall: { id: "k5", added: true, asks: false },
};
