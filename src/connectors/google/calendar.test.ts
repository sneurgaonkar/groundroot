import { afterEach, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../index.ts";
import { context, googleFile, json, onGoogle, source, type Sent } from "../test-helpers.ts";
import type { MeetingRecord, Page } from "../types.ts";
import { calendarChoice } from "./calendar.ts";

afterEach(() => void vi.restoreAllMocks());

const MAYA = "maya@harborlane.example", DEV = "dev@harborlane.example";
const RANGE = { from: "2027-02-22", to: "2027-03-15" };
const open = async (...calendars: string[]) => openConnector(context, await source("google_calendar", "direct", { key: tidyKey("google_calendar", await googleFile()), ...(calendars.length > 0 && { choice: calendarChoice(calendars) }) }));
const read = async (position: string | null = null, ...calendars: string[]): Promise<Page<MeetingRecord>> => (await open(...calendars)).read("meetings.page", { position, ...RANGE });
const guest = (email: string, more: object = {}) => ({ email, responseStatus: "accepted", ...more });
const event = (id: string, more: object = {}) => ({ iCalUID: `${id}@google.example`, status: "confirmed", summary: `Meeting ${id}`, start: { dateTime: "2027-03-02T10:00:00-05:00" }, organizer: { email: MAYA }, attendees: [guest(MAYA, { self: true }), guest("priya@larkhollow.example")], ...more });
const list = (...items: object[]) => json({ accessRole: "reader", items });
const calendarOf = ({ path }: Sent) => decodeURIComponent(path.split("/")[4]!);
const refused = (status: number, reason: string) => json({ error: { code: status, errors: [{ reason }] } }, status);

test("asks for nothing but titles, times and guests of the days it needs", async () => {
  const sent = onGoogle(() => list(event("a")));
  const page = await read(null, MAYA);
  expect(page).toEqual({ skipped: [], next: null, records: [{ externalId: "a@google.example", title: "Meeting a", startsAt: "2027-03-02T15:00:00.000Z", guests: ["priya@larkhollow.example"] }] });
  const asked = sent.at(-1)!;
  expect([asked.method, asked.url.pathname]).toEqual(["GET", "/calendar/v3/calendars/maya%40harborlane.example/events"]);
  const { fields, ...query } = Object.fromEntries(asked.url.searchParams);
  expect(query).toEqual({ singleEvents: "true", showDeleted: "false", eventTypes: "default", timeMin: "2027-02-22T00:00:00.000Z", timeMax: "2027-03-16T00:00:00.000Z", maxResults: "250" });
  expect(fields).not.toMatch(/description|location|attachments|conferenceData|hangoutLink|htmlLink|displayName/);
  // The token can only read events.
  expect(JSON.parse(atob(sent[0]!.body.assertion.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"))).scope).toBe("https://www.googleapis.com/auth/calendar.events.readonly");
});

test("leaves out what isn't a meeting with someone from outside, without a word", async () => {
  onGoogle(() => list(
    event("private", { visibility: "private" }), event("confidential", { visibility: "confidential" }), event("whole-day", { start: { date: "2027-03-02" } }), event("canceled", { status: "cancelled" }), event("focus", { eventType: "focusTime" }),
    event("declined", { attendees: [guest(MAYA, { self: true, responseStatus: "declined" }), guest("priya@larkhollow.example")] }), event("colleagues", { attendees: [guest(MAYA, { self: true }), guest(DEV)] }), event("alone", { attendees: undefined }),
    event("they-declined", { attendees: [guest(MAYA, { self: true }), guest("priya@larkhollow.example", { responseStatus: "declined" })] }), event("room", { attendees: [guest(MAYA, { self: true }), guest("room-1@resource.calendar.google.com", { resource: true })] }),
  ));
  expect(await read(null, MAYA)).toEqual({ records: [], skipped: [], next: null });
});

test("a shared calendar isn't a guest, and a name that only looks like one is", async () => {
  onGoogle(() => list(...["team@group.calendar.google.com", "team@calendar.google.com", "ana@fakecalendar.google.com", "ana@calendar.google.com.larkhollow.example"].map((email, i) => event(`m${i}`, { attendees: [guest(MAYA, { self: true }), guest(email)] }))));
  expect((await read(null, MAYA)).records.map((one) => one.guests)).toEqual([["ana@fakecalendar.google.com"], ["ana@calendar.google.com.larkhollow.example"]]);
});

test("a meeting that was moved keeps its ID, and one that hides its guests counts whoever set it up", async () => {
  const start = (hour: string) => ({ dateTime: `2027-03-02T${hour}:00:00-05:00` });
  const weekly = (hour: string) => event("weekly", { recurringEventId: "weekly", originalStartTime: start("10"), start: start(hour) });
  onGoogle(() => list(weekly("16"), event("hidden", { attendees: [guest(MAYA, { self: true })], organizer: { email: "Priya@Larkhollow.example" } })));
  const { records } = await read(null, MAYA);
  expect(records.map(({ externalId, startsAt }) => [externalId, startsAt])).toEqual([["weekly@google.example|2027-03-02T15:00:00.000Z", "2027-03-02T21:00:00.000Z"], ["hidden@google.example", "2027-03-02T15:00:00.000Z"]]);
  expect(records[1]!.guests).toEqual(["priya@larkhollow.example"]);
});

test("goes through every calendar and page, and says which calendar it can't see", async () => {
  onGoogle((sent) => calendarOf(sent) === DEV ? refused(404, "notFound") : calendarOf(sent) === "sam@harborlane.example" ? json({ accessRole: "freeBusyReader", items: [{ start: {} }] })
    : json({ accessRole: "reader", items: [event(sent.url.searchParams.get("pageToken") ?? "first")], ...(!sent.url.searchParams.has("pageToken") && { nextPageToken: "second" }) }));
  const pages: Page<MeetingRecord>[] = [];
  let position: string | null = null;
  do pages.push(await read(position, DEV, MAYA, "sam@harborlane.example"));
  while ((position = pages.at(-1)!.next));
  expect(pages.flatMap((page) => page.records.map((one) => one.title))).toEqual(["Meeting first", "Meeting second"]);
  expect(pages.flatMap((page) => page.skipped.map((one) => one.ref))).toEqual(["Calendar 1", "Calendar 3"]);
  expect(JSON.stringify(pages.map((page) => page.skipped))).not.toContain("@");
});

test("when no calendar can be read, it fails instead of looking like an empty week", async () => {
  onGoogle(() => refused(404, "notFound"));
  await expect(read(null, MAYA)).rejects.toMatchObject({ code: "google_no_access_calendar" });
  expect(await (await open(MAYA)).status()).toEqual({ state: "broken", code: "google_no_access_calendar" });
});

test("checks a key before any calendar is added, and lists the ones that are shared", async () => {
  const sent = onGoogle((one) => (calendarOf(one) === DEV ? refused(404, "notFound") : json({ accessRole: "owner" })));
  await (await open()).connect();
  expect(calendarOf(sent.at(-1)!)).toBe("primary");
  expect(await (await open(MAYA, DEV)).read("choices", {})).toEqual([{ id: MAYA, label: MAYA }]);
  onGoogle(() => refused(403, "accessNotConfigured"));
  await expect((await open()).connect()).rejects.toMatchObject({ code: "google_api_off_calendar" });
  onGoogle(() => refused(403, "rateLimitExceeded"));
  await expect(read(null, MAYA)).rejects.toMatchObject({ code: "tool_slow_down" });
});

test("an event that can't be read is noted, and the rest comes in", async () => {
  onGoogle(() => list({ iCalUID: 5, summary: "secret" }, event("a")));
  const page = await read(null, MAYA);
  expect(page.records).toHaveLength(1);
  expect(page.skipped).toHaveLength(1);
  expect(JSON.stringify(page.skipped)).not.toContain("secret");
});
