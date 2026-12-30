import { afterEach, expect, test, vi } from "vitest";
import { answerWith, json, timeOut } from "../test-helpers.ts";
import { callRecord, type Action } from "../types.ts";
import { fathomConnector } from "./index.ts";

afterEach(() => void vi.restoreAllMocks());
const connector = () => fathomConnector({ key: "made-up" });
const RANGE = { from: "2026-07-13T04:00:00.000Z", to: "2027-01-13T05:00:00.000Z" };
const read = (position: string | null) => connector().read("calls.page", { position, ...RANGE });
const meeting = (id: number, more: object = {}) => ({
  recording_id: id, title: "Shift planning", meeting_title: "Shift planning, Larkhollow", created_at: "2027-01-11T17:10:00Z", recording_start_time: "2027-01-11T16:01:12Z", recording_end_time: "2027-01-11T16:31:00Z",
  calendar_invitees_domains_type: "one_or_more_external",
  calendar_invitees: [{ name: "Bram T", email: "bram@larkhollow.example", is_external: true, matched_speaker_display_name: "Bram Tallowell" }],
  recorded_by: { name: "Maya Ortiz", email: "maya@harborlane.example", team: "Sales" },
  transcript: [{ speaker: { display_name: "Maya Ortiz", matched_calendar_invitee_email: null }, text: "Hello.", timestamp: "00:00:01" }, { speaker: { display_name: "Bram Tallowell", matched_calendar_invitee_email: "bram@larkhollow.example" }, text: "We use a spreadsheet.", timestamp: "01:00:06" }], ...more,
});

test("reads meetings with their transcripts, page by page", async () => {
  const sent = answerWith((request) => json(request.url.searchParams.get("cursor") ? { items: [meeting(3, { calendar_invitees_domains_type: "only_internal" })], next_cursor: null } : { items: [meeting(1), meeting(2, { transcript: null })], next_cursor: "abc" }));
  const page = await read(null);
  expect(page).toMatchObject({ skipped: [{ ref: "2", why: "It has no transcript yet. The next syncs look again for five days." }], next: "abc" });
  expect(page.records).toHaveLength(1);
  expect(callRecord.parse(page.records[0])).toEqual({
    externalId: "1", title: "Shift planning, Larkhollow", startedAt: "2027-01-11T16:01:12.000Z", minutes: 30, internalOnly: false,
    guests: [{ name: "Bram Tallowell", email: "bram@larkhollow.example", internal: false }, { name: "Maya Ortiz", email: "maya@harborlane.example", internal: true }],
    lines: [{ speaker: "Maya Ortiz", email: null, startSecond: 1, text: "Hello." }, { speaker: "Bram Tallowell", email: "bram@larkhollow.example", startSecond: 3606, text: "We use a spreadsheet." }],
  });
  expect(await read("abc")).toMatchObject({ records: [{ externalId: "3", internalOnly: true }], next: null });
  expect(sent.map((one) => [one.method, one.url.origin + one.path, one.headers.get("x-api-key"), one.headers.get("authorization")])).toEqual([0, 1].map(() => ["GET", "https://api.fathom.ai/external/v1/meetings", "made-up", null]));
  expect(Object.fromEntries(sent[1]!.url.searchParams)).toEqual({ created_after: RANGE.from, created_before: RANGE.to, include_transcript: "true", cursor: "abc" });
});

test("one that can't be used is skipped and listed by its ID only", async () => {
  answerWith(() => json({ items: [meeting(1), meeting(9, { recording_start_time: "Marlow Tideswell" }), { title: "Marlow Tideswell" }] }));
  const page = await read(null);
  expect(page.records.map((one) => one.externalId)).toEqual(["1"]);
  expect(page.skipped[0]!.ref).toBe("9");
  expect(JSON.stringify(page.skipped)).not.toContain("Marlow");
});

test.each([
  [() => json({}, 401), "fathom_key_wrong"], [() => json({}, 403), "tool_no_permission"], [() => json({}, 404), "tool_refused"], [() => json({ items: 4 }), "tool_bad_answer"],
  [() => json({}, 429, { "retry-after": "7" }), "tool_slow_down"], [() => json({}, 503), "tool_unavailable"], [timeOut, "tool_timeout"],
])("a failure has its own code (%#)", async (reply, code) => {
  answerWith(reply);
  await expect(read(null)).rejects.toMatchObject({ code });
});

test("connects, reports its state, refuses anything else, and disconnects twice", async () => {
  answerWith(() => json({ items: [] }));
  await connector().connect();
  expect(await connector().status()).toEqual({ state: "connected" });
  await expect(connector().read("calls.delete" as Action, {} as never)).rejects.toMatchObject({ code: "tool_action_refused" });
  await connector().disconnect();
  await connector().disconnect();
  answerWith(() => json({}, 401));
  expect(await connector().status()).toEqual({ state: "broken", code: "fathom_key_wrong" });
  await expect(fathomConnector({}).connect()).rejects.toMatchObject({ code: "tool_signed_out" });
});
