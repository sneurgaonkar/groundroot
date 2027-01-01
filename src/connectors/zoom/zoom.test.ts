import { afterEach, expect, test, vi } from "vitest";
import { answerWith, json, timeOut, type Sent } from "../test-helpers.ts";
import { callRecord, type Action } from "../types.ts";
import { ZOOM_RIGHTS } from "./call.ts";
import { zoomConnector } from "./index.ts";
import { readZoomKey, tidyZoomKey } from "./key.ts";

afterEach(() => void vi.restoreAllMocks());
const KEY = tidyZoomKey(" made-up-secret ", "made-up-account", "made-up-client");
const connector = () => zoomConnector({ key: KEY });
const WEEK = { from: "2027-01-08T05:00:00.000Z", to: "2027-01-13T05:00:00.000Z" };
const read = (position: string | null = null, range = WEEK) => connector().read("calls.page", { position, ...range });
const FILE = "https://us02web.zoom.us/rec/meeting/transcript/download/made-up.File_1";
const meeting = (uuid: string, more: object = {}) => ({ meeting_uuid: uuid, meeting_id: 1, meeting_topic: "Shift planning", meeting_host_email: "maya@harborlane.example", meeting_start_time: "2027-01-11T16:00:00Z", meeting_end_time: "2027-01-11T16:30:00Z", ...more });
const PEOPLE = [{ name: "Maya Ortiz", user_email: "maya@harborlane.example", internal_user: true }, { name: "bram tallowell (ops)", user_email: "bram@larkhollow.example", internal_user: false }];
const VTT = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nMaya Ortiz: Hello.\n\n2\n00:00:06.000 --> 00:00:09.000\nbram tallowell (ops): We use: a spreadsheet.\n\n3\n00:00:10.000 --> 00:00:12.000\nNobody knows who said this.\n";
const TOKEN = { access_token: "made-up-token", expires_in: 3600, scope: ZOOM_RIGHTS.join(" ") };

type Zoom = { list?: (sent: Sent) => Response; people?: (uuid: string, sent: Sent) => Response; info?: (uuid: string) => Response; file?: (sent: Sent) => Response; token?: () => Response };
const twice = (path: string) => decodeURIComponent(decodeURIComponent(path.split("/")[3]!));
const zoom = ({ list = () => json({ summaries: [meeting("aaaaaaaaaaaa==")] }), people = () => json({ participants: PEOPLE }), info = () => json({ can_download: true, download_url: FILE }), file = () => new Response(VTT), token = () => json(TOKEN) }: Zoom = {}) =>
  answerWith((sent) => {
    if (sent.path === "/oauth/token") return token();
    if (sent.path === "/v2/meetings/meeting_summaries") return list(sent);
    if (sent.path.endsWith("/participants")) return people(twice(sent.path), sent);
    return sent.path.endsWith("/transcript") ? info(twice(sent.path)) : file(sent);
  });
const short = (sent: Sent[]) => sent.map((one) => `${one.method} ${one.url.origin}${one.path}`);

test("reads one call: who was there, then its words, and nothing else", async () => {
  const sent = zoom({ list: () => json({ summaries: [meeting("/a+b/cccccccc==")] }) });
  const page = await read();
  expect(page).toMatchObject({ skipped: [], next: null });
  expect(callRecord.parse(page.records[0])).toEqual({
    externalId: "/a+b/cccccccc==", title: "Shift planning", startedAt: "2027-01-11T16:00:00.000Z", minutes: 30, internalOnly: false,
    guests: [{ name: "Maya Ortiz", email: "maya@harborlane.example", internal: true }, { name: "bram tallowell (ops)", email: "bram@larkhollow.example", internal: false }],
    // A line without a name isn't given to whoever spoke before.
    lines: [{ speaker: "Maya Ortiz", email: null, startSecond: 1, text: " Hello." }, { speaker: "bram tallowell (ops)", email: null, startSecond: 6, text: " We use: a spreadsheet." }, { speaker: "", email: null, startSecond: 10, text: "Nobody knows who said this." }],
  });
  const id = "%252Fa%252Bb%252Fcccccccc%253D%253D";
  expect(short(sent)).toEqual(["POST https://zoom.us/oauth/token", "GET https://api.zoom.us/v2/meetings/meeting_summaries", `GET https://api.zoom.us/v2/past_meetings/${id}/participants`, `GET https://api.zoom.us/v2/meetings/${id}/transcript`, `GET ${FILE}`]);
  // The secret goes to one address, and everything after that gets the token.
  expect(sent.map((one) => one.headers.get("authorization"))).toEqual([`Basic ${btoa("made-up-client:made-up-secret")}`, ...Array(4).fill("Bearer made-up-token")]);
  expect(sent[0]!.body).toEqual({ grant_type: "account_credentials", account_id: "made-up-account" });
  expect(Object.fromEntries(sent[1]!.url.searchParams)).toEqual({ from: "2027-01-08T05:00:00Z", to: "2027-01-13T05:00:00Z", page_size: "300" });
  expect(short(sent).join()).not.toMatch(/recordings|meeting_summary\b|users/);
});

test("a talk inside the team is left out without asking for its words", async () => {
  const sent = zoom({ people: () => json({ participants: [PEOPLE[0], { name: "Dev", user_email: "", internal_user: true }] }) });
  expect(await read()).toEqual({ records: [], skipped: [], next: null });
  expect(short(sent).join()).not.toMatch(/transcript/);
});

test("a meeting whose guests Zoom no longer tells is left to the check for guests from outside", async () => {
  zoom({ people: () => json({ code: 12702, message: "x" }, 400) });
  expect((await read()).records).toMatchObject([{ guests: [{ name: null, email: "maya@harborlane.example", internal: true }] }]);
});

test("many calls come in several pages, each once, and a stop of days doesn't matter", async () => {
  const all = Array.from({ length: 11 }, (_, i) => meeting(`meeting${String(i).padStart(4, "0")}`, { meeting_start_time: `2027-01-1${i % 3}T16:00:00Z`, meeting_end_time: null }));
  zoom({ list: ({ url }) => (url.searchParams.get("next_page_token") ? json({ summaries: all.slice(6) }) : json({ summaries: all.slice(0, 6), next_page_token: "more" })) });
  const ids: string[] = [];
  let position: string | null = null, pages = 0;
  do {
    const page: Awaited<ReturnType<typeof read>> = await read(position);
    expect(page.records.length).toBeLessThanOrEqual(4);
    ids.push(...page.records.map((one) => one.externalId));
    expect(page.next).not.toBe(position);
    position = page.next;
    expect(++pages).toBeLessThan(6);
  } while (position);
  expect(ids.toSorted()).toEqual(all.map((one) => one.meeting_uuid));
});

test("26 weeks are read a week at a time, without a gap", async () => {
  const sent = zoom({ list: () => json({ summaries: [] }) });
  const range = { from: "2026-07-13T04:00:00.000Z", to: "2027-01-13T05:00:00.000Z" };
  let position: string | null = null;
  do position = (await read(position, range)).next; while (position);
  const spans = sent.filter((one) => one.path.endsWith("summaries")).map(({ url }) => [url.searchParams.get("from"), url.searchParams.get("to")]);
  expect(spans).toHaveLength(27);
  expect([spans[0]![0], spans.at(-1)![1]]).toEqual(["2026-07-13T04:00:00Z", "2027-01-13T05:00:00Z"]);
  for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBe(spans[i - 1]![1]);
});

const WAIT = "It has no transcript yet. The next syncs look again for five days.";
test.each<[string, Zoom, string | null]>([
  ["deleted in Zoom", { info: () => json({ can_download: false, download_restriction_reason: "DELETED_OR_TRASHED" }) }, null],
  ["not ready", { info: () => json({ can_download: false, download_restriction_reason: "NOT_READY" }) }, WAIT],
  ["no transcript", { info: () => json({ code: 3322, message: "x" }, 404) }, WAIT],
  ["refused for this one", { info: () => json({ code: 300, message: "x" }, 400) }, "Zoom has no transcript of it."],
  ["nothing was said", { info: () => json({ can_download: false, download_restriction_reason: "NO_TRANSCRIPT_DATA" }) }, "Zoom has no transcript of it."],
  ["not allowed", { info: () => json({ code: 1, message: "x" }, 403) }, "Zoom doesn't let the app read its transcript."],
  ["empty", { file: () => new Response("WEBVTT\n") }, "Its transcript is missing or can't be read."],
  ["a page instead of a transcript", { file: () => new Response("<html>Marlow Tideswell</html>") }, "Its transcript is missing or can't be read."],
  ["a webinar", { people: () => json({ participants: Array(300).fill(PEOPLE[1]), next_page_token: "more" }) }, "Too many people were in it for a call."],
])("a call without words: %s", async (_name, answers, why) => {
  zoom(answers);
  expect(await read()).toEqual({ records: [], skipped: why ? [{ ref: "aaaaaaaaaaaa==", why }] : [], next: null });
});

const ELSEWHERE = ["https://us02web.zoom.us/rec/download/made-up", "https://zoom.us.evil.example/rec/meeting/transcript/download/x", "https://evilzoom.us/rec/meeting/transcript/download/x", "https://us02web.zoom.us/rec/meeting/transcript/download/../../download/x", "https://us02web.zoom.us/rec/meeting/transcript/download/%2e%2e", "http://zoom.us/rec/meeting/transcript/download/x", "https://a.b.zoom.us/rec/meeting/transcript/download/x", "https://zoom.us:8443/rec/meeting/transcript/download/x", "https://me@zoom.us/rec/meeting/transcript/download/x", "nonsense"];
test.each(ELSEWHERE)("the token never goes to another address that Zoom names: %s", async (address) => {
  for (const answers of [{ info: () => json({ can_download: true, download_url: address }) }, { file: () => new Response(null, { status: 302, headers: { location: address } }) }]) {
    const sent = zoom(answers);
    const page = await read();
    expect(page.records).toEqual([]);
    expect(page.skipped).toMatchObject([{ why: expect.stringContaining("at an address that isn't on our list") }]);
    expect(JSON.stringify(page.skipped)).not.toContain("http");
    expect(sent.filter((one) => one.url.href === address)).toEqual([]);
    vi.restoreAllMocks();
  }
});

test("a transcript that Zoom moved is left out and listed, even at an address of the right kind", async () => {
  const next = "https://us06web.zoom.us//rec/meeting/transcript/download/second?a=1";
  const sent = zoom({ file: ({ url }) => (url.href === next ? new Response(VTT) : new Response(null, { status: 302, headers: { location: next } })) });
  expect(await read()).toMatchObject({ records: [], skipped: [{ why: expect.stringContaining("isn't on our list") }] });
  expect(sent.every((one) => one.init.redirect === "manual" && one.url.href !== next)).toBe(true);
});

test("a token that ran out is asked for again, once", async () => {
  let n = 0;
  const sent = zoom({ list: () => (n++ === 0 ? json({ code: 124, message: "x" }, 401) : json({ summaries: [] })) });
  expect(await read()).toMatchObject({ records: [] });
  expect(sent.filter((one) => one.path === "/oauth/token")).toHaveLength(2);
});

test.each<[Zoom, string]>([
  [{ token: () => json({ reason: "x", error: "invalid_client" }, 400) }, "zoom_key_wrong"], [{ token: () => json({}, 401) }, "zoom_key_wrong"], [{ token: () => json({}, 429) }, "tool_slow_down"], [{ token: () => json({ no: 1 }) }, "tool_bad_answer"],
  [{ token: () => json({ ...TOKEN, scope: ZOOM_RIGHTS.slice(1).join(" ") }) }, "zoom_rights"], [{ list: () => json({ code: 4711, message: "x" }, 400) }, "zoom_rights"], [{ list: () => json({ code: 124 }, 401) }, "zoom_key_wrong"],
  [{ list: () => json({}, 403) }, "tool_no_permission"], [{ list: () => json({ code: 300 }, 400) }, "tool_refused"], [{ list: () => json({ summaries: 4 }) }, "tool_bad_answer"], [{ list: () => json({ summaries: [], next_page_token: "again" }) }, "zoom_too_many"],
  [{ list: () => json({}, 429, { "retry-after": "7" }) }, "tool_slow_down"], [{ people: () => json({}, 503) }, "tool_unavailable"], [{ file: timeOut }, "tool_timeout"], [{ people: () => json({ code: 4711 }, 400) }, "zoom_rights"], [{ info: () => json({ code: 4711 }, 400) }, "zoom_rights"],
])("a failure has its own code (%#)", async (answers, code) => {
  zoom(answers);
  await expect(read()).rejects.toMatchObject({ code });
});

test("one that can't be used is skipped and listed by its ID only", async () => {
  zoom({ list: () => json({ summaries: [meeting("aaaaaaaaaaaa=="), meeting("bad", { meeting_start_time: "Marlow Tideswell" }), { meeting_topic: "Marlow Tideswell" }] }) });
  const page = await read();
  expect(page.records).toHaveLength(1);
  expect(page.skipped.map(({ ref }) => ref)).toEqual(["bad", "A meeting"]);
  expect(JSON.stringify(page.skipped)).not.toContain("Marlow");
  for (const wrong of ["x", "{}"]) await expect(read(wrong)).rejects.toMatchObject({ code: "tool_refused" });
});

test("a key needs its three parts, each in its own field", () => {
  expect(readZoomKey(KEY)).toEqual({ account: "made-up-account", id: "made-up-client", secret: "made-up-secret" });
  for (const [secret, account, id] of [["made-up-secret", "", "made-up-client"], ["two words here", "made-up-account", "made-up-client"], ["made-up-client", "made-up-account", "made-up-client"], ["a:b:c:d:e:f", "made-up-account", "made-up-client"]]) expect(() => tidyZoomKey(secret!, account, id)).toThrow("zoom_key_form");
  for (const wrong of [undefined, "made-up", "{}"]) expect(() => readZoomKey(wrong)).toThrow("tool_signed_out");
});

test("connects, reports its state, refuses anything else, and disconnects twice", async () => {
  zoom({ list: () => json({ summaries: [] }) });
  await connector().connect();
  expect(await connector().status()).toEqual({ state: "connected" });
  await expect(connector().read("calls.delete" as Action, {} as never)).rejects.toMatchObject({ code: "tool_action_refused" });
  await connector().disconnect();
  await connector().disconnect();
  zoom({ token: () => json({}, 400) });
  expect(await connector().status()).toEqual({ state: "broken", code: "zoom_key_wrong" });
});
