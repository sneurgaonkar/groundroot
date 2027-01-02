// What the server would say about lost deals worth another look.
import type { Returns } from "../../src/core/contract.ts";
import { OWNER } from "./mock.ts";

const page = { name: "reopen", title: "Lost deals", description: "Lost deals worth another look: what they missed is live now, the date they named has come, or the company got active again.", section: "Look back", needs: [], reads: [], dataReady: true };
const followUps = { ...OWNER.modules[0]!, name: "follow-ups", title: "Follow-ups", description: "Which customers wait to hear from you.", menu: { group: "work" as const, note: "Who waits to hear from you" }, release: 3, needs: ["deals"], pages: [page] };
const others = ["accounts", "write", "brain", "connections"].map((name) => ({ ...OWNER.modules[0]!, name, title: name[0]!.toUpperCase() + name.slice(1), menu: { group: "work" as const, note: null } }));
export const withReopen = (session: Returns<"session">): Returns<"session"> => ({ ...session, sampleLoaded: false, modules: [OWNER.modules[0]!, ...others, followUps] });
const item = (n: number, more: Partial<Returns<"reopens">["items"][number]> = {}): Returns<"reopens">["items"][number] => ({
  item: `reopen:d${n}`, company: { id: `c${n}`, name: `Aspenfield Clinic ${n}` }, deal: { id: `d${n}`, name: `Aspenfield ${n}: all sites`, value: "$18,400" }, lostOn: "2026-10-02", reason: "Missing feature: shift trades", reasonHidden: false,
  changes: [{ kind: "feature", says: "Shift trades is live now, as your Playbook says." }], quote: { text: "Without shift trades, the night staff won't use it.", on: "2026-09-24" }, owner: "Ari Falk", ...more,
});
export const REOPENS: Returns<"reopens"> = {
  linked: true, canMark: true, today: "2027-03-01", total: 3, all: { lost: 41, noReason: 6, notLive: 4, optedOut: 1 },
  items: [
    item(1, { changes: [{ kind: "feature", says: "Shift trades is live now, as your Playbook says." }, { kind: "active", says: "They got active again: 6 leads in 7 days. Usually less than one a week." }] }),
    item(2, { reason: "Bad timing: ask again in February 2027", changes: [{ kind: "date", says: "The time they named has come: Feb 1, 2027." }], quote: null }),
    item(3, { reason: null, deal: { id: "d3", name: "Aspenfield 3: one site", value: null }, changes: [{ kind: "active", says: "They got active again: 5 leads and 1 call in 7 days. Nothing in the eight weeks before." }], owner: "Nobody owns it in the CRM" }),
  ],
};
export const reopenPage = (reopen: Returns<"reopens"> | null = REOPENS): Returns<"module"> => ({ module: followUps, page, state: "ready", asOf: null, sample: false, body: { list: null, setup: null, own: null, team: null, reopen } });
