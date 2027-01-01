import { expect, test } from "vitest";
import { readCalendar, readMeetings } from "./read.ts";

const NEAR = { from: new Date("2027-02-22T00:00:00Z"), to: new Date("2027-03-16T00:00:00Z"), zone: "America/New_York", me: "maya@harborlane.example", own: new Set(["harborlane.example"]) };
const GUEST = "ATTENDEE;PARTSTAT=ACCEPTED:mailto:priya@larkhollow.example";
const event = (uid: string, start: string, ...more: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:Meeting ${uid}`, `DTSTART${start}`, GUEST, ...more, "END:VEVENT"];
const file = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR", ""].join("\r\n");
const read = (...lines: string[]) => readCalendar(file(...lines), NEAR);
const times = (...lines: string[]) => read(...lines).records.map((one) => one.startsAt.slice(0, 16));
const code = (work: () => unknown) => { try { work(); return null; } catch (error) { return (error as { code: string }).code; } };

test("reads titles, times and guests, and never looks at the rest", () => {
  const { records, skipped } = read(...event("a", ";TZID=America/New_York:20270302T100000", "DESCRIPTION:The door code is 4471", "LOCATION:Suite 5", "SUMMARY:ignored", "ORGANIZER:mailto:maya@harborlane.example"));
  expect(records).toEqual([{ externalId: "a", title: "Meeting a", startsAt: "2027-03-02T15:00:00.000Z", guests: ["priya@larkhollow.example"] }]);
  expect(skipped).toEqual([]);
  expect(JSON.stringify(records)).not.toMatch(/4471|Suite/);
});

test("joins long lines and takes the marks out of a title", () => {
  const text = file("BEGIN:VEVENT", "UID:a", "SUMMARY:Rollout\\, step 1\\; ques", " tions", "DTSTART:20270302T150000Z", 'ATTENDEE;CN="Nair, Priya: Clinic";PARTSTAT=ACCEPTED:mail', "\tto:Priya@Larkhollow.example", "END:VEVENT");
  expect(readCalendar(text, NEAR).records).toMatchObject([{ title: "Rollout, step 1; questions", guests: ["priya@larkhollow.example"] }]);
});

test("leaves out private, canceled, declined and all-day entries, and colleagues", () => {
  const kept = event("kept", ":20270302T150000Z");
  expect(times(...kept,
    ...event("private", ":20270302T150000Z", "CLASS:PRIVATE"), ...event("canceled", ":20270302T150000Z", "STATUS:CANCELLED"), ...event("day", ";VALUE=DATE:20270302"), ...event("outlook-day", ":20270302T050000Z", "X-MICROSOFT-CDO-ALLDAYEVENT:TRUE"),
    ...event("declined", ":20270302T150000Z", "ATTENDEE;PARTSTAT=DECLINED:mailto:maya@harborlane.example"), "BEGIN:VEVENT", "UID:us", "DTSTART:20270302T150000Z", "ATTENDEE:mailto:dev@harborlane.example", "END:VEVENT",
  )).toEqual(["2027-03-02T15:00"]);
});

test("a repeating meeting keeps its clock time when the clocks change, and follows moves and cancelations", () => {
  const weekly = event("w", ";TZID=America/New_York:20260106T100000", "RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;TZID=America/New_York:20270302T100000");
  const moved = event("w", ";TZID=America/New_York:20270310T140000", "RECURRENCE-ID;TZID=America/New_York:20270309T100000");
  const { records } = readCalendar(file(...weekly, ...moved), { ...NEAR, to: new Date("2027-03-18T00:00:00Z") });
  // February 23 at UTC-5, March 2 canceled, March 9 moved a day, March 16 at UTC-4.
  expect(records.map((one) => one.startsAt.slice(0, 16))).toEqual(["2027-02-23T15:00", "2027-03-16T14:00", "2027-03-10T19:00"]);
  // The moved one is known by the time it was meant for, the same way as Google's own.
  expect(records.at(-1)!.externalId).toBe("w|2027-03-09T15:00:00.000Z");
});

test.each([
  ["FREQ=DAILY;INTERVAL=5;COUNT=3", ["02-24", "03-01", "03-06"]], ["FREQ=DAILY;UNTIL=20270225T150000Z", ["02-24", "02-25"]], ["FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,FR", ["02-24", "02-26", "03-10", "03-12"]],
  ["FREQ=MONTHLY;BYDAY=2TU", ["02-24", "03-09"]], ["FREQ=MONTHLY;BYDAY=-1WE", ["02-24"]], ["FREQ=MONTHLY;BYMONTHDAY=15", ["02-24", "03-15"]], ["FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1", ["02-24", "03-01"]], ["FREQ=YEARLY", ["02-24"]],
])("repeats as the rule says: %s", (rule, days) => {
  expect(times(...event("r", ":20270224T150000Z", `RRULE:${rule}`)).map((time) => time.slice(5, 10))).toEqual(days);
});

test("a series that began years ago is as quick as a new one, and a rule nobody writes is left out and named", () => {
  expect(times(...event("old", ":19700105T150000Z", "RRULE:FREQ=DAILY"))).toHaveLength(22);
  const { records, skipped } = read(...event("odd", ":20270302T150000Z", "RRULE:FREQ=HOURLY"), ...event("a", ":20270302T150000Z"), ...event("zone", ";TZID=Nowhere/Land:20270302T100000"));
  expect(records.map((one) => one.externalId)).toEqual(["a"]);
  expect(skipped.map((one) => one.ref)).toEqual(["Entry 1", "Entry 3"]);
});

test("understands a time zone that Outlook names in its own way and explains in the file", () => {
  const zone = ["BEGIN:VTIMEZONE", "TZID:Customized Zone", "BEGIN:STANDARD", "DTSTART:16011104T020000", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11", "TZOFFSETFROM:-0600", "TZOFFSETTO:-0700", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010311T020000", "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3", "TZOFFSETFROM:-0700", "TZOFFSETTO:-0600", "END:DAYLIGHT", "END:VTIMEZONE"];
  // The clocks change on March 14.
  expect(times(...zone, ...event("before", ";TZID=Customized Zone:20270312T090000"), ...event("after", ";TZID=Customized Zone:20270315T090000"))).toEqual(["2027-03-12T16:00", "2027-03-15T15:00"]);
});

test("a calendar that is read each night says what is in it, and never names an old entry it can't place", () => {
  const all = (...lines: string[]) => readMeetings(file(...lines), { ...NEAR, zone: null });
  const found = all(...event("old", ";TZID=Customized Time Zone:20250302T100000"), ...event("near", ";TZID=Customized Time Zone:20270302T100000"), ...event("floating", ":20270302T100000"), ...event("sure", ":20270302T150000Z"));
  // Without a zone nobody knows when it is, so it is left out and not guessed.
  expect(found.records.map((one) => one.externalId)).toEqual(["sure"]);
  expect(found.skipped.map((one) => one.ref)).toEqual(["Entry 2", "Entry 3"]);
  expect(all()).toEqual({ records: [], skipped: [], entries: 0, saysWho: false, nameless: 0 });
  expect(all("BEGIN:VEVENT", "UID:x", "SUMMARY:Busy", "DTSTART:20270302T150000Z", "END:VEVENT")).toMatchObject({ records: [], entries: 1, saysWho: false });
});

test("a file that can't help says why", () => {
  const plain = (start: string) => ["BEGIN:VEVENT", "UID:x", `DTSTART:${start}`, "END:VEVENT"];
  expect(code(() => readCalendar("Date,Title\n", NEAR))).toBe("ics_wrong_file");
  expect(code(() => read(...plain("20270302T150000Z")))).toBe("ics_no_guests");
  expect(code(() => read(...event("old", ":20250302T150000Z")))).toBe("ics_none_near");
  expect(code(() => read())).toBe("ics_none_near");
});
