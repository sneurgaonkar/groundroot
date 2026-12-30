import { afterEach, expect, test, vi } from "vitest";
import { answerWith, json, timeOut } from "../test-helpers.ts";
import { callRecord, type Action } from "../types.ts";
import { firefliesConnector } from "./index.ts";

afterEach(() => void vi.restoreAllMocks());
const connector = () => firefliesConnector({ key: "made-up" });
const RANGE = { from: "2026-07-13T04:00:00.000Z", to: "2027-01-13T05:00:00.000Z" };
const read = (position: string | null) => connector().read("calls.page", { position, ...RANGE });
const transcript = (id: string, more: object = {}) => ({
  id, title: "Shift planning", date: Date.parse("2027-01-11T16:00:00Z"), duration: 29.6, is_live: false, organizer_email: "maya@harborlane.example",
  participants: ["maya@harborlane.example", "bram@larkhollow.example"], workspace_users: ["maya@harborlane.example"],
  meeting_attendees: [{ displayName: "Bram Tallowell", email: "bram@larkhollow.example", name: null }],
  sentences: [{ speaker_name: "Maya Ortiz", text: "Hello.", start_time: 0.4 }, { speaker_name: "Bram Tallowell", text: "We use a spreadsheet.", start_time: 6.9 }], ...more,
});
const answer = (transcripts: unknown[], more: object = {}) => json({ data: { transcripts }, ...more });

test("reads finished transcripts page by page until an empty page, and asks for nothing else", async () => {
  const sent = answerWith((request) => answer(request.body.variables.skip === 0 ? [transcript("a"), transcript("live", { is_live: true }), transcript("silent", { sentences: [] })] : request.body.variables.skip === 10 ? [transcript("b")] : []));
  const first = await read(null);
  expect(first).toMatchObject({ skipped: ["live", "silent"].map((ref) => ({ ref, why: "It has no transcript yet. The next syncs look again for five days." })), next: "10" });
  expect(first.records).toHaveLength(1);
  expect(callRecord.parse(first.records[0])).toMatchObject({
    externalId: "a", title: "Shift planning", startedAt: "2027-01-11T16:00:00.000Z", minutes: 30,
    lines: [{ speaker: "Maya Ortiz", email: null, startSecond: 0, text: "Hello." }, { speaker: "Bram Tallowell", startSecond: 6 }],
  });
  expect(first.records[0]!.guests).toContainEqual({ name: "Bram Tallowell", email: "bram@larkhollow.example", internal: null });
  expect(first.records[0]!.guests).toContainEqual({ name: null, email: "maya@harborlane.example", internal: true });
  expect(await read("10")).toMatchObject({ records: [{ externalId: "b" }], next: "20" });
  expect(await read("20")).toEqual({ records: [], skipped: [], next: null });
  expect(sent.map((one) => [one.method, one.url.href, one.headers.get("authorization"), one.body.variables])).toEqual([0, 10, 20].map((skip) => ["POST", "https://api.fireflies.ai/graphql", "Bearer made-up", { fromDate: RANGE.from, toDate: RANGE.to, limit: 10, skip }]));
  // Never the recording, their summary, or anything that changes something.
  expect(sent[0]!.body.query).not.toMatch(/mutation|audio_url|video_url|summary/);
});

test("one that can't be used is skipped and listed by its ID only", async () => {
  answerWith(() => answer([transcript("a"), transcript("bad", { date: "Marlow Tideswell" }), { title: "Marlow Tideswell" }, null]));
  const page = await read(null);
  expect(page.records.map((one) => one.externalId)).toEqual(["a"]);
  expect(page.skipped.length).toBeGreaterThanOrEqual(1);
  expect(page.skipped[0]!.ref).toBe("bad");
  expect(JSON.stringify(page.skipped)).not.toContain("Marlow");
});

test.each([
  [() => json({ errors: [{ code: "auth_failed" }] }, 401), "fireflies_key_wrong"], [() => json({ errors: [{ extensions: { code: "auth_failed" } }] }), "fireflies_key_wrong"],
  [() => json({ errors: [{ code: "too_many_requests" }] }, 200, { "retry-after": "7200" }), "tool_slow_down"], [() => json({}, 429, { "retry-after": "7" }), "tool_slow_down"],
  [() => json({ errors: [{ code: "forbidden" }] }, 403), "tool_no_permission"], [() => json({ errors: [{ code: "something" }] }), "tool_refused"], [() => json({ data: { transcripts: 4 } }), "tool_bad_answer"], [() => json({ data: null }), "tool_bad_answer"],
  [() => json({}, 503), "tool_unavailable"], [timeOut, "tool_timeout"],
])("a failure has its own code (%#)", async (reply, code) => {
  answerWith(reply);
  await expect(read(null)).rejects.toMatchObject({ code });
});

test("an error next to good transcripts doesn't lose them", async () => {
  answerWith(() => answer([transcript("a"), null], { errors: [{ code: "object_not_found" }] }));
  expect((await read(null)).records).toHaveLength(1);
});

test("connects, reports its state, refuses anything else, and disconnects twice", async () => {
  answerWith(() => answer([]));
  await connector().connect();
  expect(await connector().status()).toEqual({ state: "connected" });
  await expect(connector().read("calls.delete" as Action, {} as never)).rejects.toMatchObject({ code: "tool_action_refused" });
  await expect(connector().read("contacts.page", { position: null })).rejects.toMatchObject({ code: "tool_action_refused" });
  await connector().disconnect();
  await connector().disconnect();
  answerWith(() => json({}, 401));
  expect(await connector().status()).toEqual({ state: "broken", code: "fireflies_key_wrong" });
  await expect(firefliesConnector({}).connect()).rejects.toMatchObject({ code: "tool_signed_out" });
});
