import { afterEach, expect, test, vi } from "vitest";
import { answerWith, json, timeOut, type Sent } from "../test-helpers.ts";
import { callRecord, type Action } from "../types.ts";
import { granolaConnector } from "./index.ts";

afterEach(() => void vi.restoreAllMocks());
const connector = () => granolaConnector({ key: "made-up" });
const RANGE = { from: "2026-07-13T04:00:00.000Z", to: "2027-01-13T05:00:00.000Z" };
const read = (position: string | null = null) => connector().read("calls.page", { position, ...RANGE });
const id = (n: number) => `not_${String(n).padStart(14, "0")}`;
const HOME = "https://public-api.granola.ai/v1/notes";
const listed = (n: number, more: object = {}) => ({ id: id(n), title: "Shift planning", created_at: "2027-01-11T16:31:00Z", deleted_at: null, ...more });
const said = (attribution: string, text: string, second: number, more: object = {}) => ({ speaker: { source: "speaker", attribution, ...more }, text, start_time: new Date(Date.parse("2027-01-11T16:00:00Z") + second * 1000).toISOString(), end_time: new Date(Date.parse("2027-01-11T16:00:00Z") + (second + 2) * 1000).toISOString() });
const LINES = [said("me", "Hello.", 0), said("them", "We use a spreadsheet.", 6, { name: "Bram Tallowell" }), said("them", "Who am I?", 9), said("them", "And I?", 1798, { diarization_label: "Speaker B" })];
const note = (n: number, more: object = {}) => ({
  ...listed(n), owner: { name: "Maya Ortiz", email: "maya@harborlane.example" }, summary_text: "A private summary", attachments: [{ url: "https://files.example/1" }],
  calendar_event: { event_title: "Shifts", invitees: [{ email: "bram@larkhollow.example" }, { email: "ida@larkhollow.example" }], organiser: "maya@harborlane.example", scheduled_start_time: "2027-01-11T15:55:00Z" },
  attendees: [{ name: "Maya Ortiz", email: "Maya@harborlane.example" }, { name: "Bram Tallowell", email: "bram@larkhollow.example" }], transcript: LINES, ...more,
});
const granola = (notes: unknown[], one: (sent: Sent) => Response = ({ path }) => json(note(Number(path.slice(-14))))) => answerWith((sent) => (sent.path === "/v1/notes" ? json({ notes, hasMore: false, cursor: null }) : one(sent)));

test("reads a note with its transcript, and keeps nothing else of it", async () => {
  const sent = granola([listed(1)]);
  const page = await read();
  expect(page).toMatchObject({ skipped: [], next: null });
  expect(callRecord.parse(page.records[0])).toEqual({
    externalId: id(1), title: "Shift planning", startedAt: "2027-01-11T16:00:00.000Z", minutes: 30, internalOnly: false,
    guests: [{ name: "Bram Tallowell", email: "bram@larkhollow.example", internal: null }, { name: null, email: "ida@larkhollow.example", internal: null }, { name: "Maya Ortiz", email: "maya@harborlane.example", internal: true }],
    // Of the others, only one has a name. Nobody is guessed.
    lines: [{ speaker: "Maya Ortiz", email: "maya@harborlane.example", startSecond: 0, text: "Hello." }, { speaker: "Bram Tallowell", email: null, startSecond: 6, text: "We use a spreadsheet." }, { speaker: "", email: null, startSecond: 9, text: "Who am I?" }, { speaker: "Speaker B", email: null, startSecond: 1798, text: "And I?" }],
  });
  expect(JSON.stringify(page)).not.toMatch(/summary|files\.example/);
  expect(sent.map((one) => [one.method, one.url.origin + one.path, one.headers.get("authorization")])).toEqual([["GET", HOME, "Bearer made-up"], ["GET", `${HOME}/${id(1)}`, "Bearer made-up"]]);
  expect(Object.fromEntries(sent[0]!.url.searchParams)).toEqual({ created_after: RANGE.from, created_before: RANGE.to, page_size: "5" });
  expect(sent[1]!.url.search).toBe("?include=transcript");
});

test("goes on where the last page ended", async () => {
  const sent = answerWith(({ url, path }) => (path !== "/v1/notes" ? json(note(Number(path.slice(-14)))) : url.searchParams.get("cursor") ? json({ notes: [listed(2)], hasMore: false, cursor: "end" }) : json({ notes: [listed(1)], hasMore: true, cursor: "abc" })));
  expect(await read()).toMatchObject({ records: [{ externalId: id(1) }], next: "abc" });
  expect(await read("abc")).toMatchObject({ records: [{ externalId: id(2) }], next: null });
  expect(sent[2]!.url.searchParams.get("cursor")).toBe("abc");
});

test("a deleted note is left out without a word, and one without words is named", async () => {
  const sent = granola([listed(1, { deleted_at: "2027-01-12T00:00:00Z" }), listed(2), listed(3), listed(4), listed(5), { id: "other", title: "Marlow Tideswell" }], ({ path }) => {
    const n = Number(path.slice(-14));
    return n === 2 ? json(note(2, { deleted_at: "2027-01-12T00:00:00Z" })) : n === 3 ? json({}, 404) : n === 4 ? json(note(4, { transcript: null })) : json(note(5, { transcript: [] }));
  });
  const page = await read();
  const wait = "It has no transcript yet. The next syncs look again for five days.";
  expect(page).toEqual({ records: [], skipped: [{ ref: id(3), why: wait }, { ref: id(4), why: expect.stringContaining("no transcript for it. An admin") }, { ref: "other", why: "It isn't in a form we can read." }, { ref: id(5), why: wait }], next: null });
  expect(sent.map((one) => one.path)).not.toContain(`/v1/notes/${id(1)}`);
});

test("a long transcript comes in pages", async () => {
  const sent = granola([listed(1)], ({ path, url }) => (path.endsWith("/transcript") ? json(url.searchParams.get("cursor") ? { transcript: LINES.slice(2), hasMore: false, cursor: null } : { transcript: LINES.slice(0, 2), hasMore: true, cursor: "x" }) : url.search ? json({ error: { code: "TRANSCRIPT_TOO_LARGE" } }, 413) : json(note(1, { transcript: undefined }))));
  const page = await read();
  expect(page.records[0]!.lines).toHaveLength(4);
  expect(sent.map((one) => one.path.replace(id(1), "1") + one.url.search)).toEqual([expect.stringContaining("/v1/notes?"), "/v1/notes/1?include=transcript", "/v1/notes/1", "/v1/notes/1/transcript?page_size=100", "/v1/notes/1/transcript?page_size=100&cursor=x"]);
  vi.restoreAllMocks();
  granola([listed(1)], ({ path, url }) => (path.endsWith("/transcript") ? json({ transcript: LINES, hasMore: true, cursor: "again" }) : url.search ? json({}, 413) : json(note(1))));
  expect(await read()).toMatchObject({ records: [], skipped: [{ ref: id(1) }] });
});

test("one that can't be used is skipped and listed by its ID only", async () => {
  granola([listed(1), listed(2)], ({ path }) => json(path.endsWith("1") ? note(1, { title: "Fine" }) : note(2, { transcript: [{ ...said("me", "Marlow Tideswell", 0), start_time: "Marlow Tideswell" }] })));
  const page = await read();
  expect(page.records.map((one) => one.title)).toEqual(["Fine"]);
  expect(page.skipped).toEqual([{ ref: id(2), why: "Its start time is missing or can't be read." }]);
});

test.each([
  [() => json({}, 401), "granola_key_wrong"], [() => json({}, 403), "granola_refused"], [() => json({}, 404), "tool_refused"], [() => json({ notes: 4 }), "tool_bad_answer"],
  [() => json({}, 429, { "retry-after": "7" }), "tool_slow_down"], [() => json({}, 503), "tool_unavailable"], [timeOut, "tool_timeout"],
])("a failure has its own code (%#)", async (reply, code) => {
  answerWith(reply);
  await expect(read()).rejects.toMatchObject({ code });
});

test("connects, reports its state, refuses anything else, and disconnects twice", async () => {
  granola([]);
  await connector().connect();
  expect(await connector().status()).toEqual({ state: "connected" });
  await expect(connector().read("calls.delete" as Action, {} as never)).rejects.toMatchObject({ code: "tool_action_refused" });
  await connector().disconnect();
  await connector().disconnect();
  answerWith(() => json({}, 401));
  expect(await connector().status()).toEqual({ state: "broken", code: "granola_key_wrong" });
  await expect(granolaConnector({}).connect()).rejects.toMatchObject({ code: "tool_signed_out" });
});
