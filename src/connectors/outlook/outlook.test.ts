import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { accessFor } from "../access.ts";
import { AppError } from "../../core/errors.ts";
import { appErrors, meetings, user } from "../../db/schema.ts";
import { addWorkspace, db } from "../../ops/test-helpers.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { ReadContext } from "../../core/module.ts";
import { job } from "../../modules/accounts/job.ts";
import { company } from "../../sync/fake-connector.ts";
import { addSource, later, noted, runOf, sourceOf, sync } from "../../sync/test-kit.ts";
import { syncCalendars } from "../../sync/index.ts";
import { openConnector, tidyKey } from "../index.ts";
import { answerWith, context, OUTLOOK_LINK, OUTLOOK_PERSONAL, source, type Sent } from "../test-helpers.ts";
import { TryAgain, type MeetingRecord, type Page } from "../types.ts";

afterEach(() => void vi.restoreAllMocks());

const SECOND = OUTLOOK_LINK.replaceAll("2c", "4d"), THIRD = OUTLOOK_LINK.replaceAll("2c", "5e");
/** As Outlook writes it: a zone with a name of its own, explained in the same file. */
const EASTERN = ["BEGIN:VTIMEZONE", "TZID:Eastern Standard Time", "BEGIN:STANDARD", "DTSTART:16010101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"];
const PRIYA = "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Priya Nair:mailto:priya@company1.example", MAYA = "ORGANIZER;CN=Maya Okafor:mailto:maya@harborlane.example";
const event = (uid: string, start: string, ...more: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:Meeting ${uid}`, "DESCRIPTION:The door code is 4471", "LOCATION:Suite 5", `DTSTART;TZID=Eastern Standard Time:${start}`, "CLASS:PUBLIC", MAYA, PRIYA, ...more, "END:VEVENT"];
const published = (...lines: string[]) => new Response(["BEGIN:VCALENDAR", "METHOD:PUBLISH", "PRODID:Microsoft Exchange Server 2010", "VERSION:2.0", "X-WR-CALNAME:Calendar", ...EASTERN, ...lines, "END:VCALENDAR", ""].join("\r\n"), { headers: { "content-type": "text/calendar; charset=utf-8" } });
const NAMELESS = ["BEGIN:VEVENT", "UID:n", "SUMMARY:Busy", "DTSTART;TZID=Eastern Standard Time:20270113T100000", "END:VEVENT"];
const open = async (...links: string[]) => openConnector(context, await source("outlook_calendar", "direct", { key: links.join(" ") }));
const read = async (position: string | null, ...links: string[]): Promise<Page<MeetingRecord>> => (await open(...links)).read("meetings.page", { position, from: "2027-01-05", to: "2027-01-26" });
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof AppError || error instanceof TryAgain ? error.code : String(error)));

describe("the link", () => {
  test("is taken as people copy it, one or several", () => {
    const tidy = (pasted: string) => tidyKey("outlook_calendar", pasted);
    expect(tidy(`  ${OUTLOOK_LINK}\n`)).toBe(OUTLOOK_LINK);
    expect(tidy(OUTLOOK_LINK.replace("https:", "webcal:"))).toBe(OUTLOOK_LINK);
    expect(tidy(OUTLOOK_LINK.replace("https:", "http:"))).toBe(OUTLOOK_LINK);
    expect(tidy(OUTLOOK_LINK.replace("calendar.ics", "reachcalendar.ics"))).toContain("/reachcalendar.ics");
    // Line breaks are gone once they were pasted into a field of one line.
    expect(tidy(`${OUTLOOK_LINK}${SECOND},${OUTLOOK_PERSONAL} ${OUTLOOK_LINK}`)).toBe(`${OUTLOOK_LINK} ${SECOND} ${OUTLOOK_PERSONAL}`);
  });

  test("anything else is refused, and the answer never repeats it", () => {
    const code = (pasted: string) => { try { return tidyKey("outlook_calendar", pasted); } catch (error) { expect(JSON.stringify([(error as AppError).what, (error as AppError).next])).not.toContain("3d4e5f60"); return (error as AppError).code; } };
    expect(code(OUTLOOK_LINK.replace("calendar.ics", "calendar.html"))).toBe("outlook_link_html");
    for (const wrong of [
      "", "hello", "https://planted.example/calendar.ics", `${OUTLOOK_LINK} https://planted.example/calendar.ics`, OUTLOOK_LINK.replace(".com/", ".com./"), OUTLOOK_LINK.replace(".com/", ".com:443/"), OUTLOOK_LINK.replace(".com/", ".com.planted.example/"), OUTLOOK_LINK.replace("office365.com", "office365%2ecom"),
      OUTLOOK_LINK.replace("https://", "https://me@"), OUTLOOK_LINK.replace("https://", "https://planted.example\\@"), `${OUTLOOK_LINK}?x=1`, `${OUTLOOK_LINK}#x`, OUTLOOK_LINK.replace("/calendar.ics", "/../calendar.ics"), OUTLOOK_LINK.replace("harborlane.example", "harborlane..example"),
    ]) expect(code(wrong), wrong).toBe("outlook_link_form");
    const many = Array.from({ length: 21 }, (_, i) => OUTLOOK_LINK.replaceAll("2c", (i + 16).toString(16))).join(" ");
    expect(code(many)).toBe("outlook_too_many");
  });
});

describe("reading", () => {
  test("gives titles, times and guests, and nothing else that Microsoft sends", async () => {
    const sent = answerWith(() => published(
      ...event("a", "20270113T100000"), ...event("private", "20270113T100000", "CLASS:PRIVATE").filter((line) => line !== "CLASS:PUBLIC"), ...event("gone", "20270113T100000", "STATUS:CANCELLED"), ...event("day", "20270113T000000", "X-MICROSOFT-CDO-ALLDAYEVENT:TRUE"),
      ...event("us", "20270113T100000").map((line) => (line === PRIYA ? "ATTENDEE:mailto:dev@harborlane.example" : line)),
    ));
    const page = await read(null, OUTLOOK_LINK);
    // Colleagues are known by the company's domain in the link.
    expect(page).toEqual({ records: [{ externalId: "a", title: "Meeting a", startsAt: "2027-01-13T15:00:00.000Z", guests: ["priya@company1.example"] }], skipped: [], next: null });
    expect(sent.map((one) => [one.method, one.url.href, one.headers.get("accept"), one.headers.get("authorization")])).toEqual([["GET", OUTLOOK_LINK, "text/calendar", null]]);
  });

  test("a repeating meeting: some times canceled at once, and one that moved", async () => {
    answerWith(() => published(
      ...event("w", "20261201T090000", "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,WE,TH;WKST=SU", "EXDATE;TZID=Eastern Standard Time:20270106T090000,20270107T090000,20270112T090000"),
      ...event("w", "20270115T140000", "RECURRENCE-ID;TZID=Eastern Standard Time:20270113T090000"),
    ));
    const { records } = await read(null, OUTLOOK_LINK);
    expect(records.map((one) => one.startsAt.slice(5, 16))).toEqual(["01-05T14:00", "01-14T14:00", "01-19T14:00", "01-20T14:00", "01-21T14:00", "01-26T14:00", "01-15T19:00"]);
    expect(records.at(-1)!.externalId).toBe("w|2027-01-13T14:00:00.000Z");
  });

  test("of several calendars, one that can't be read is named by its place, and the others come in", async () => {
    answerWith(({ url }) => (url.href === OUTLOOK_LINK ? new Response("gone", { status: 404 }) : url.href === SECOND ? published(...NAMELESS) : published(...event("a", "20270113T100000"), ...event("odd", "20270113T100000", "RRULE:FREQ=HOURLY"))));
    const links = [OUTLOOK_LINK, SECOND, THIRD];
    const first = await read(null, ...links), second = await read(first.next, ...links), third = await read(second.next, ...links);
    expect([first, second, third].map((page) => page.records.length)).toEqual([0, 0, 1]);
    expect([first, second, third].flatMap((page) => page.skipped.map((one) => one.ref))).toEqual(["Calendar 1", "Calendar 2", "Calendar 3, entry 2"]);
    expect(third.next).toBeNull();
    // With none left, it is an error and no empty calendar.
    const only = await read(null, OUTLOOK_LINK, SECOND);
    expect(await codeOf(read(only.next, OUTLOOK_LINK, SECOND))).toBe("outlook_no_guests");
  });

  test.each<[string, (sent: Sent) => Response, string | null]>([
    ["nothing in it is fine", () => published(), null],
    ["it names nobody", () => published(...NAMELESS), "outlook_no_guests"],
    ["only who set it up", () => published(...NAMELESS.slice(0, -1), MAYA, "END:VEVENT"), "outlook_no_guests"],
    ["unpublished", () => new Response("", { status: 404 }), "outlook_link_gone"],
    ["a page to sign in", () => new Response("<html>Sign in</html>"), "outlook_link_gone"],
    ["sent elsewhere", () => new Response(null, { status: 302, headers: { location: "https://planted.example/" } }), "outlook_link_gone"],
    ["JSON", () => Response.json({ error: "x" }), "outlook_link_gone"],
    ["too large", () => new Response("x".repeat(12_000_001)), "outlook_too_large"],
    ["busy", () => new Response("", { status: 503 }), "tool_unavailable"],
    ["too many questions", () => new Response("", { status: 429 }), "tool_slow_down"],
  ])("connecting: %s", async (_name, answer, code) => {
    const sent = answerWith(answer);
    expect(await codeOf((await open(OUTLOOK_LINK)).connect())).toBe(code);
    expect(sent).toHaveLength(1);
  });

  test("connecting needs every link to work, and later one is enough", async () => {
    answerWith(({ url }) => (url.href === OUTLOOK_LINK ? new Response("", { status: 404 }) : published()));
    const connector = await open(OUTLOOK_LINK, SECOND);
    expect(await codeOf(connector.connect())).toBe("outlook_link_gone");
    expect(await connector.status()).toEqual({ state: "connected" });
    expect(await (await open(OUTLOOK_LINK)).status()).toEqual({ state: "broken", code: "outlook_link_gone" });
    expect(JSON.stringify(accessFor("outlook_calendar", "direct"))).toContain("unpublish the calendar");
  });
});

describe("night after night", () => {
  beforeEach(async () => {
    await addWorkspace();
    await db.insert(user).values({ id: "u1", name: "Maya", email: "maya@harborlane.example", role: "owner" });
    await addSource("s1");
    await sync({ companies: [company(1)] });
    await addSource("cal", { kind: "outlook_calendar", label: "Outlook calendar" }, { key: OUTLOOK_LINK });
  });
  const night = (day: number, answer: () => Response) => { answerWith(answer); return sync({ open: openConnector, reads: [] }, { id: "cal", now: later(day) }); };
  const saved = async () => (await db.select().from(meetings).orderBy(meetings.startsAt)).map((one) => [one.title, one.startsAt.toISOString().slice(5, 16), one.companyId !== null]);

  test("a meeting that moves in Outlook has moved here the next morning, and a canceled one is gone", async () => {
    expect((await night(0, () => published(...event("a", "20270113T100000"), ...event("b", "20270114T100000")))).status).toBe("ok");
    expect(await saved()).toEqual([["Meeting a", "01-13T15:00", true], ["Meeting b", "01-14T15:00", true]]);
    const [before] = await db.select({ id: meetings.id }).from(meetings).orderBy(meetings.startsAt);
    await night(1, () => published(...event("a", "20270115T163000")));
    expect(await saved()).toEqual([["Meeting a", "01-15T21:30", true]]);
    // It is the same meeting, so its brief stays with it.
    expect((await db.select({ id: meetings.id }).from(meetings))[0]).toEqual(before);
    expect(JSON.stringify(await db.select().from(meetings))).not.toMatch(/@|4471|Suite/);
    // An empty fortnight is no error.
    expect((await night(2, () => published())).status).toBe("ok");
    expect(await saved()).toEqual([]);
  });

  test("once it names no guests any more, the page says so and what was there stays", async () => {
    await night(0, () => published(...event("a", "20270113T100000")));
    const { runId } = await night(1, () => published(...NAMELESS));
    expect(await sourceOf("cal")).toMatchObject({ status: "needs_attention" });
    expect((await runOf(runId)).errorPlain).toContain("who is invited");
    expect(await saved()).toEqual([["Meeting a", "01-13T15:00", true]]);
    expect(JSON.stringify([await runOf(runId), await db.select().from(appErrors)])).not.toMatch(/owa|3d4e5f60/);
  });

  test("Accounts knows that there is a calendar, and when it is late", async () => {
    const state = async (now: Date) => (await job.read({ db, now, role: "reader", workspace: await getWorkspace(db), query: {} } as unknown as ReadContext)).calendar;
    expect(await state(later(0))).toBe("none");
    await night(0, () => published(...event("a", "20270113T100000")));
    expect(await state(later(0, 60))).toBe("ok");
    expect(await state(later(3))).toBe("late");
  });

  test("is read again in the early evening, like Google Calendar", async () => {
    await addSource("google", { kind: "google_calendar" });
    const { env: started, started: runs } = noted();
    await syncCalendars(started, db, later(1));
    expect(runs.map((one) => one.sourceId).sort()).toEqual(["cal", "google"]);
  });
});
