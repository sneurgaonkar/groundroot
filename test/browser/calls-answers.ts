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
type WriteUp = NonNullable<Returns<"callWriteUp">["writeUp"]>;
const said = (text: string, isCustomer = true, startSecond: number | null = 66) => ({ text, speaker: isCustomer ? "Bram Tallowell" : "Maya Ortiz", isCustomer, startSecond });
const PROMISE = "I'll send you the security answers by Friday.", SIGN = "If those look fine, we want to sign by the end of March.";
export const NOT_WRITTEN: WriteUp = {
  state: "none", writtenAt: null, ai: "on", trouble: null, summary: [], agreed: [], steps: [], changes: [], notes: [],
  promises: [{ id: "q5", text: PROMISE, done: false }], quotes: [{ id: "q1", text: "We use a spreadsheet, and it takes two days a week." }],
  company: LARK, deal: { id: "d1", name: "Larkhollow, 40 seats", link: "https://app.hubspot.com/contacts/1234567/record/0-3/77" },
};
export const WRITTEN: WriteUp = {
  ...NOT_WRITTEN, state: "ready", writtenAt: "2027-03-01T15:00:00.000Z",
  summary: [{ text: "They plan shifts in a spreadsheet and lose time to it.", said: said("We use a spreadsheet, and it takes two days a week.") }, { text: "They want to sign once the security answers look fine.", said: said(SIGN, true, 910) }],
  agreed: [{ text: "The trial starts at their first clinic.", said: said("Yes, the first clinic is fine for the trial.", true, 1_204) }],
  steps: [{ text: "Send the security answers.", who: "us", when: "by Friday", day: "2027-03-05", promise: "q5", said: said(PROMISE, false, 850) }, { text: "Ask the IT lead to look at it.", who: "customer", when: "next week", day: null, promise: null, said: said("I'll ask our IT lead to look at it next week.", true, null) }],
  changes: [
    { field: "next_step", before: null, after: "Send the security answers (by Friday)", said: said(PROMISE, false, 850) },
    { field: "close_date", before: "Apr 15, 2027", after: "Mar 31, 2027", said: said(SIGN, true, 910) }, { field: "stage", before: "Demo", after: "Proposal", said: said(SIGN, true, 910) },
  ],
  notes: ["One point was left out, because its words aren't in the call or it broke a rule."],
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
  callWriteUp: { writeUp: NOT_WRITTEN }, writeUpCall: { writeUp: WRITTEN },
  matchCall: { ok: true }, setCustomers: { ok: true }, deleteCall: { ok: true }, confirmConsent: { ok: true }, withdrawConsent: { ok: true }, keepCalls: { ok: true }, olderCalls: { calls: 0 },
  previewCall: PREVIEW, saveCall: { id: "k5", added: true, asks: false },
};
