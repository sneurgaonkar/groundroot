// Made-up answers for the Clean-up page.
import type { Returns } from "../../src/core/contract.ts";
import type { AutomationRow } from "../../src/automations/shapes.ts";
import type { Batch, Shown } from "../../src/cleanup/shapes.ts";
import type { Body } from "../../src/modules/clean-up/output.ts";
import { EDITOR, homeModule, OWNER } from "./mock.ts";

export const cleanUpModule = { ...homeModule, name: "clean-up", title: "Clean-up", description: "Tidy the records in your CRM, and let small things happen by themselves.", release: 4, order: 900, menu: { group: "work" as const, note: null } };
export const AS_OWNER: Returns<"session"> = { ...OWNER, sampleLoaded: false, sampleMixed: false, modules: [homeModule, cleanUpModule] };
export const AS_EDITOR: Returns<"session"> = { ...EDITOR, modules: [homeModule, cleanUpModule] };

const NAMES = ["Vantrell Dental", "Quillfold Clinics", "Harrow & Finch", "Marlowe Street Care", "Tamsin Family Practice", "Osterby Health", "Pell & Rowan", "Larkmoor Therapy"];
const link = (type: string, n: number) => `https://app-na2.hubspot.com/contacts/1234567/record/${type}/${900 + n}`;
export const row = (n: number, more: Partial<Shown> = {}): Shown => ({
  id: `p${n}`, kind: "stale_deal", why: "Nothing on this open deal has changed since Dec 12, 2026. It was due to close on Feb 1, 2027.", tool: "HubSpot", sample: false,
  records: [{ name: NAMES[n % NAMES.length]!, detail: "Contract sent", link: link("0-3", n) }],
  old: "2027-02-01", next: null, canChange: false, state: "open", problem: null, canUndo: false, by: null, at: null, ...more,
});
const pair = (n: number): Shown => row(n, {
  kind: "duplicate_contact", why: "Both have the same email address.", old: null,
  records: [{ name: "Odalys Brennick", detail: "Vantrell Dental", link: link("0-1", n) }, { name: "O. Brennick", detail: null, link: link("0-1", n + 1) }],
});
const TOOL = { id: "s1", writes: false };
export const EMPTY: Body = { today: "2027-03-01", tool: TOOL, open: [], counts: [], sorted: [], batches: [], automations: [], slack: true, currency: "USD" };
const DEALS = [1, 2, 3, 4, 5, 6, 7].map((n) => row(n));
export const READ_ONLY: Body = {
  ...EMPTY, open: [...DEALS, pair(20), row(30, { kind: "no_domain", why: "All 4 of its contacts have an email address there.", old: null, next: "harrowfinch.example", records: [{ name: "Harrow & Finch", detail: null, link: link("0-2", 30) }] })],
  counts: [{ kind: "stale_deal", n: 7 }, { kind: "duplicate_contact", n: 1 }, { kind: "no_domain", n: 1 }],
};
export const WRITES: Body = { ...READ_ONLY, tool: { ...TOOL, writes: true }, open: READ_ONLY.open.map((one) => ({ ...one, canChange: one.kind === "stale_deal" })) };

const done = (n: number, state: Shown["state"], more: Partial<Shown> = {}) => row(n, { state, next: "2027-05-14", by: "Maya Okafor", at: "2027-03-01T14:40:00.000Z", canUndo: ["changed", "unknown"].includes(state), ...more });
const MEANWHILE = { what: "Someone changed this deal in HubSpot after Groundroot last read it, so it was left alone.", next: "It comes back to the list after the next sync if it still needs attention." };
const NOT_SURE = { what: "HubSpot stopped answering, so we can't tell whether this change arrived.", next: "Open the deal in HubSpot to see. Undo puts the old date back if the change did arrive." };
export const RUNNING: Batch = { id: "b2", at: "2027-03-01T14:40:00.000Z", by: "Maya Okafor", running: true, rows: [done(1, "changed"), done(2, "waiting"), done(3, "waiting")] };
export const FINISHED: Batch = { ...RUNNING, running: false, rows: [done(1, "changed"), done(2, "changed"), done(3, "not_changed", { problem: MEANWHILE }), done(4, "unknown", { problem: NOT_SURE })] };
export const UNDONE: Batch = { ...FINISHED, rows: [done(1, "undone"), done(2, "undone")] };

export const PLACES: Returns<"automationPlaces"> = {
  chats: ["slack"], app: true, channels: [{ id: "G0MARKET01", label: "#marketing (private)" }, { id: "C0SALES001", label: "#sales" }], people: [{ id: "u2", name: "Dev Kowalczyk" }, { id: "u1", name: "Maya Ortiz" }], problem: null,
};
export const AUTOMATION: AutomationRow = {
  id: "a1", on: true, by: "Dev Kowalczyk", sentence: "When a deal of $25,000 or more has had no change for 60 days, post a note to Slack.", total: 2,
  rule: { when: "deal_stale", then: "slack_note", amount: 25_000, names: false, to: { to: "chat" } },
  runs: [
    { id: "r2", at: "2027-02-28T15:00:00.000Z", done: false, waits: false, problem: { what: "Neither Slack nor Teams is connected, so the note wasn't sent.", next: "Connect one under Connections. The next event sends a note again." } },
    { id: "r1", at: "2027-02-20T15:00:00.000Z", done: true, waits: false, problem: null },
  ],
};
export const FULL: Body = { ...WRITES, batches: [FINISHED], automations: [AUTOMATION, { ...AUTOMATION, id: "a2", on: false, sentence: "When a tool stops syncing, write it down in the list of changes.", rule: { when: "sync_failed", then: "add_change", amount: null, names: false, to: { to: "chat" } }, runs: [], total: 0 }], sorted: [row(40, { state: "left_out", by: "Maya Okafor" }), row(41, { state: "done" })] };

export const cleanUpPage = (body: Body, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: cleanUpModule, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body, ...more });
