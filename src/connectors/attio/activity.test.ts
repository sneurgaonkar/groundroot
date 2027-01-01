import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addWorkspace, db } from "../test-helpers.ts";
import type { ActivityRecord, Page } from "../types.ts";
import { attioConnector } from "./read.ts";
import { AT, id, idOf, member, onAttio, READS, select, settings, text, to, world, type Options, type Row, type World } from "./test-fake.ts";

beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-12T08:00:00Z") }); await addWorkspace({ currency: "USD" }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const FROM = "2026-07-14T05:00:00.000Z";
async function read(kind: "call" | "meeting" | "task", data: Partial<World>, options?: Options, since: string | null = null) {
  const sent = onAttio(world(data), options), all: ActivityRecord[] = [];
  let position: string | null = null, pages = 0;
  do {
    const page: Page<ActivityRecord> = await attioConnector(db, settings).read(`activity_${kind}.page`, { position, from: FROM, since });
    expect(page.skipped).toEqual([]);
    all.push(...page.records);
    position = page.next;
    if (++pages > 10) throw new Error("no end");
  } while (position);
  return { all, sent };
}
const linked = (slug: string, n: number) => ({ object_slug: slug, object_id: id("0", 7), record_id: idOf(slug as "people", n) });
const meeting = (n: number, more: object = {}) => ({ id: { workspace_id: id("0", 1), meeting_id: id("b0", n) }, title: `Meeting ${n}`, description: "PLANTED text", is_all_day: false, start: { datetime: "2026-12-01T15:00:00Z", timezone: "UTC" }, end: {}, participants: [{ status: "accepted", is_organizer: true, email_address: "Maya@harborlane.example", name: "PLANTED" }], linked_records: [linked("people", 1), linked("people", 2), linked("companies", 1)], created_at: AT, ...more });
const task = (n: number, more: object = {}) => ({ id: { workspace_id: id("0", 1), task_id: id("7a", n) }, content_plaintext: "PLANTED text", deadline_at: null, is_completed: false, completed_at: null, linked_records: [{ target_object_id: "deals", target_record_id: idOf("deals", 1) }], assignees: [{ referenced_actor_type: "workspace-member", referenced_actor_id: idOf("members", 1) }], created_by_actor: { type: "workspace-member", id: idOf("members", 2) }, created_at: AT, ...more });
const call = (n: number, values: Row["values"] = {}): Row => ({ id: id("ca", n), created_at: AT, values: { title: [text(`Call ${n}`)], timestamp: [{ value: "2026-12-01T14:30:00.000000000Z" }], direction: [select("Outbound")], outcome: [select("Left voicemail")], caller: [], participants: [to("people", 1)], linked_records: [to("companies", 1)], created_by: [member(1)], transcript: [text("PLANTED text")], ...values } });
const MEMBERS = [{ id: { workspace_member_id: idOf("members", 1) }, first_name: "Maya", last_name: "Lind", email_address: "maya@harborlane.example", access_level: "admin" }];

test("a call: when, with whom and how it ended", async () => {
  const { all } = await read("call", { calls: [call(1), call(2, { direction: [select("Internal")], outcome: [], created_by: [] }), { ...call(3), values: { ...call(3).values, timestamp: [{ value: "2026-01-01T14:30:00.000000000Z" }] } }] });
  expect(all).toEqual([
    { externalId: `call:${id("ca", 1)}`, kind: "call", direction: "out", outcome: "Left voicemail", subject: "Call 1", happenedAt: "2026-12-01T14:30:00.000Z", ownerExternalId: idOf("members", 1), companyExternalId: idOf("companies", 1), dealExternalId: null, contactExternalIds: [idOf("people", 1)] },
    expect.objectContaining({ direction: null, outcome: null, ownerExternalId: null }),
  ]);
  expect(JSON.stringify(all)).not.toContain("PLANTED");
});

test("a meeting with a customer, page by page, and never one of the team alone", async () => {
  const meetings = [meeting(1), meeting(2, { linked_records: [] }), meeting(3, { start: { date: "2026-12-05" }, participants: [] }), meeting(4, { title: null, linked_records: [linked("deals", 1)] }), meeting(5, { start: { datetime: "2027-06-01T15:00:00Z" } })];
  const { all, sent } = await read("meeting", { meetings, members: MEMBERS });
  expect(all).toEqual([
    { externalId: `meeting:${id("b0", 1)}`, kind: "meeting", direction: null, outcome: null, subject: "Meeting 1", happenedAt: "2026-12-01T15:00:00.000Z", ownerExternalId: idOf("members", 1), companyExternalId: idOf("companies", 1), dealExternalId: null, contactExternalIds: [idOf("people", 1), idOf("people", 2)] },
    // A whole day starts at midnight where the company is.
    expect.objectContaining({ externalId: `meeting:${id("b0", 3)}`, happenedAt: "2026-12-05T05:00:00.000Z", ownerExternalId: null }),
    expect.objectContaining({ externalId: `meeting:${id("b0", 4)}`, subject: null, dealExternalId: idOf("deals", 1), companyExternalId: null, contactExternalIds: [] }),
  ]);
  expect(JSON.stringify(all)).not.toContain("PLANTED");
  // Without the list of members, only who it was is missing.
  expect((await read("meeting", { meetings, members: MEMBERS }, { scopes: READS.filter((one) => !one.startsWith("user")) })).all.map((one) => one.ownerExternalId)).toEqual([null, null, null]);
  expect(sent.find(({ path }) => path === "/v2/meetings")!.url.searchParams.get("starts_before")).toBe("2027-01-26T08:00:00.000Z");
});

test("by day, meetings are read again from a week before", async () => {
  const { sent } = await read("meeting", {}, {}, "2027-01-12T06:00:00.000Z");
  expect(sent[0]!.url.searchParams.get("ends_from")).toBe("2027-01-05T06:00:00.000Z");
});

test("a task counts when it was done, or else when it is due, and its words stay in Attio", async () => {
  const { all } = await read("task", { tasks: [task(1, { is_completed: true, completed_at: "2026-12-03T10:00:00Z", deadline_at: "2026-12-02T10:00:00Z" }), task(2, { deadline_at: "2026-12-04T10:00:00Z", assignees: [] }), task(3), task(4, { created_at: "2026-01-01T00:00:00Z" })] });
  expect(all.map(({ outcome, subject, happenedAt, ownerExternalId, dealExternalId }) => [outcome, subject, happenedAt, ownerExternalId, dealExternalId])).toEqual([
    ["Completed", null, "2026-12-03T10:00:00.000Z", idOf("members", 1), idOf("deals", 1)], ["Open", null, "2026-12-04T10:00:00.000Z", null, idOf("deals", 1)], ["Open", null, "2026-12-01T15:00:00.123Z", idOf("members", 1), idOf("deals", 1)],
  ]);
  expect(JSON.stringify(all)).not.toContain("PLANTED");
});

test("each kind needs a scope of its own", async () => {
  for (const kind of ["call", "meeting", "task"] as const) await expect(read(kind, {}, { scopes: READS.slice(0, 3) })).rejects.toMatchObject({ name: "MissingRight" });
});
