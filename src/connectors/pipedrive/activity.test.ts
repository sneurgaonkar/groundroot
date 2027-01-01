import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addWorkspace, db } from "../test-helpers.ts";
import type { ActivityRecord, Page } from "../types.ts";
import { pipedriveConnector } from "./read.ts";
import { AT, onPipedrive, OUTCOMES, settings, world, type Options, type Row } from "./test-fake.ts";

beforeEach(() => addWorkspace({ currency: "USD" }));
afterEach(() => void vi.restoreAllMocks());

const FROM = "2026-07-14T05:00:00.000Z";
async function read(kind: "call" | "meeting" | "task", activities: Row[], options?: Options, since: string | null = null) {
  const sent = onPipedrive(world({ activities }), options), all: ActivityRecord[] = [];
  let position: string | null = null, pages = 0;
  do {
    const page: Page<ActivityRecord> = await pipedriveConnector(db, settings).read(`activity_${kind}.page`, { position, from: FROM, since });
    expect(page.skipped).toEqual([]);
    all.push(...page.records);
    position = page.next;
    if (++pages > 10) throw new Error("no end");
  } while (position);
  return { all, sent };
}
const activity = (id: number, type: string, more: object = {}): Row => ({
  id, type, subject: `Activity ${id}`, owner_id: 1, add_time: AT, update_time: AT, due_date: "2026-12-02", due_time: "14:30", done: true, marked_as_done_time: "2026-12-03T10:00:00Z", deal_id: 4, person_id: 1, org_id: 2,
  participants: [{ person_id: 1, primary: true }, { person_id: 3, primary: false }], attendees: [{ email: "PLANTED@example.test" }], note: "PLANTED text", public_description: "PLANTED text", ...more,
});

test("a call that took place: when, with whom and its title", async () => {
  const { all, sent } = await read("call", [activity(1, "call"), activity(2, "call", { done: false }), activity(3, "meeting"), activity(4, "call", { due_date: "2026-01-02" }), activity(5, "call", { is_deleted: true })]);
  expect(all).toEqual([{ externalId: "call:1", kind: "call", direction: null, outcome: null, subject: "Activity 1", happenedAt: "2026-12-02T14:30:00.000Z", ownerExternalId: "1", companyExternalId: "2", dealExternalId: "4", contactExternalIds: ["1", "3"] }]);
  expect(JSON.stringify(all)).not.toContain("PLANTED");
  expect(Object.fromEntries(sent[0]!.url.searchParams)).toEqual({ limit: "500", sort_by: "id", sort_direction: "asc", done: "true" });
});

test("a meeting or a lunch with a customer, and never one of the team alone", async () => {
  const { all } = await read("meeting", [activity(1, "meeting", { due_time: "09:00:00" }), activity(2, "lunch", { due_time: null, done: false }), activity(3, "meeting", { deal_id: null, person_id: null, org_id: null, participants: null }), activity(4, "call")]);
  // A whole day starts at midnight where the company is.
  expect(all.map(({ externalId, happenedAt }) => [externalId, happenedAt])).toEqual([["meeting:1", "2026-12-02T09:00:00.000Z"], ["meeting:2", "2026-12-02T05:00:00.000Z"]]);
});

test("how it ended, in the words of the company, and a guest who didn't come as in other CRMs", async () => {
  const ended = (word: string) => OUTCOMES.indexOf(word) + 1;
  const { all, sent } = await read("meeting", [activity(1, "meeting", { outcome: ended("No-show") }), activity(2, "meeting", { outcome: ended("Cancelled") }), activity(3, "meeting", { outcome: 99 }), activity(4, "meeting", { outcome: null })]);
  expect(all.map(({ outcome }) => outcome)).toEqual(["No show", "Cancelled", null, null]);
  expect(sent.map(({ path }) => path)).toEqual(["/api/v2/activities", "/api/v2/activityFields"]);
  expect((await read("call", [activity(1, "call", { outcome: ended("Connected") })])).all).toMatchObject([{ outcome: "Connected" }]);
});

test("everything else is a task, and counts when it was done, or else when it is due", async () => {
  const { all } = await read("task", [activity(1, "task"), activity(2, "email", { done: false, marked_as_done_time: null }), activity(3, "demo_of_ours", { done: false, marked_as_done_time: null, due_date: null, due_time: null }), activity(4, "call")]);
  expect(all.map(({ externalId, outcome, happenedAt }) => [externalId, outcome, happenedAt])).toEqual([["task:1", "Completed", "2026-12-03T10:00:00.000Z"], ["task:2", "Open", "2026-12-02T14:30:00.000Z"], ["task:3", "Open", "2026-12-01T15:00:00.000Z"]]);
});

test("by day only what changed is asked for, page by page", async () => {
  const many = Array.from({ length: 1_200 }, (_, i) => activity(i + 1, "call"));
  const { all, sent } = await read("call", many, {}, "2026-11-30T06:00:00.123Z");
  expect(new Set(all.map((one) => one.externalId)).size).toBe(1_200);
  expect(sent).toHaveLength(3);
  expect(sent[0]!.url.searchParams.get("updated_since")).toBe("2026-11-30T06:00:00Z");
});

test("a user who may not see activities gets none, and it says so", async () => {
  await expect(read("call", [], { hidden: ["activities"] })).rejects.toMatchObject({ name: "MissingRight" });
});
