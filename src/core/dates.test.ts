import { describe, expect, test } from "vitest";
import { addDays, clockMinutes, dayRange, daysBetween, formatDateTime, formatDay, formatTime, instantOf, localDay, localParts, weekdayOf, weekStart, zoneLabel } from "./dates.ts";

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";
const MOUNTAIN = "America/Denver";
const PACIFIC = "America/Los_Angeles";
const ARIZONA = "America/Phoenix";
const iso = (day: string, clock: string, zone: string) => instantOf(day, clock, zone).toISOString();
const hours = (day: string, zone: string) => { const { from, to } = dayRange(day, zone); return (to.getTime() - from.getTime()) / 3_600_000; };

// In 2027, US clocks go forward on Sunday, March 14 and back on Sunday, November 7.
describe.each([[EASTERN, 5, "ET"], [CENTRAL, 6, "CT"], [MOUNTAIN, 7, "MT"], [PACIFIC, 8, "PT"]] as const)("%s", (zone, winter, label) => {
  const utc = (day: string, hour: number, minute = 0) => new Date(Date.parse(`${day}T00:00:00Z`) + (hour * 60 + minute) * 60_000).toISOString();

  test("clocks go forward", () => {
    expect(hours("2027-03-13", zone)).toBe(24);
    expect(hours("2027-03-14", zone)).toBe(23);
    expect(hours("2027-03-15", zone)).toBe(24);
    expect(iso("2027-03-14", "00:00", zone)).toBe(utc("2027-03-14", winter));
    expect(iso("2027-03-14", "01:59", zone)).toBe(utc("2027-03-14", winter + 1, 59));
    // 2:00 to 2:59 AM doesn't exist, so it moves forward an hour.
    expect(iso("2027-03-14", "02:00", zone)).toBe(utc("2027-03-14", winter + 2));
    expect(iso("2027-03-14", "02:30", zone)).toBe(utc("2027-03-14", winter + 2, 30));
    expect(localParts(instantOf("2027-03-14", "02:30", zone), zone).clock).toBe("03:30");
    expect(iso("2027-03-14", "03:00", zone)).toBe(utc("2027-03-14", winter + 2));
    expect(iso("2027-03-14", "06:00", zone)).toBe(utc("2027-03-14", winter + 5));
  });

  test("clocks go back", () => {
    expect(hours("2027-11-06", zone)).toBe(24);
    expect(hours("2027-11-07", zone)).toBe(25);
    expect(hours("2027-11-08", zone)).toBe(24);
    // 1:30 AM happens twice, and the first one counts.
    expect(iso("2027-11-07", "01:30", zone)).toBe(utc("2027-11-07", winter, 30));
    expect(iso("2027-11-07", "02:00", zone)).toBe(utc("2027-11-07", winter + 2));
    expect(iso("2027-11-07", "06:00", zone)).toBe(utc("2027-11-07", winter + 6));
  });

  test("every 15 minutes of both weekends belongs to exactly the day that holds it", () => {
    for (const start of ["2027-03-13", "2027-11-06"]) {
      const ranges = [0, 1, 2].map((n) => ({ day: addDays(start, n), ...dayRange(addDays(start, n), zone) }));
      for (let time = ranges[0]!.from.getTime(); time < ranges[2]!.to.getTime(); time += 15 * 60_000) {
        const holders = ranges.filter((range) => time >= range.from.getTime() && time < range.to.getTime());
        expect(holders.map((range) => range.day)).toEqual([localDay(new Date(time), zone)]);
      }
    }
  });

  test("shows the same short name all year", () => {
    expect(formatTime(instantOf("2027-01-04", "06:00", zone), zone)).toBe(`6:00 AM ${label}`);
    expect(formatTime(instantOf("2027-07-05", "18:05", zone), zone)).toBe(`6:05 PM ${label}`);
  });
});

test("Arizona has no clock change", () => {
  for (const day of ["2027-03-14", "2027-11-07"]) {
    expect(hours(day, ARIZONA)).toBe(24);
    expect(iso(day, "02:30", ARIZONA)).toBe(`${day}T09:30:00.000Z`);
    expect(iso(day, "01:30", ARIZONA)).toBe(`${day}T08:30:00.000Z`);
  }
  expect(formatTime(instantOf("2027-07-05", "06:00", ARIZONA), ARIZONA)).toBe("6:00 AM MST");
});

test("a deal closed late on Sunday in California counts on Monday, and in the next week, for an Eastern workspace", () => {
  const closed = instantOf("2027-02-28", "23:30", PACIFIC);
  expect(localDay(closed, PACIFIC)).toBe("2027-02-28");
  expect(localDay(closed, EASTERN)).toBe("2027-03-01");
  expect(weekStart(localDay(closed, PACIFIC), 1)).toBe("2027-02-22");
  expect(weekStart(localDay(closed, EASTERN), 1)).toBe("2027-03-01");
});

test("local parts name the day, the time and the weekday", () => {
  expect(localParts(new Date("2027-03-01T04:59:59.999Z"), EASTERN)).toEqual({ day: "2027-02-28", clock: "23:59", weekday: 0 });
  expect(localParts(new Date("2027-03-01T05:00:00.000Z"), EASTERN)).toEqual({ day: "2027-03-01", clock: "00:00", weekday: 1 });
  expect(localParts(new Date("2027-03-01T05:00:00.000Z"), "Asia/Kolkata")).toEqual({ day: "2027-03-01", clock: "10:30", weekday: 1 });
});

test("days add up across year ends and leap days", () => {
  expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
  expect(addDays("2028-01-01", -1)).toBe("2027-12-31");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
  expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  expect(daysBetween("2028-01-01", "2029-01-01")).toBe(366);
  expect(daysBetween("2027-03-15", "2027-03-13")).toBe(-2);
  expect(localDay(new Date("2028-01-01T04:59:00Z"), EASTERN)).toBe("2027-12-31");
  expect(hours("2028-02-29", EASTERN)).toBe(24);
});

test("a week starts on the chosen weekday", () => {
  expect(weekdayOf("2027-03-01")).toBe(1);
  // The week of a year end belongs to the year it started in.
  expect(weekStart("2028-01-01", 1)).toBe("2027-12-27");
  for (let first = 0; first < 7; first++) {
    for (let n = 0; n < 14; n++) {
      const day = addDays("2027-12-25", n);
      const start = weekStart(day, first);
      expect(weekdayOf(start)).toBe(first);
      expect(daysBetween(start, day)).toBeGreaterThanOrEqual(0);
      expect(daysBetween(start, day)).toBeLessThan(7);
    }
  }
});

test("dates read the US way, with the month as a word", () => {
  expect(formatDay("2027-03-01")).toBe("Mar 1, 2027");
  expect(formatDay("2028-02-29")).toBe("Feb 29, 2028");
  expect(formatDateTime(new Date("2027-03-01T11:00:00Z"), EASTERN)).toBe("Mar 1, 2027, 6:00 AM ET");
  expect(formatDateTime(new Date("2028-01-01T04:59:00Z"), EASTERN)).toBe("Dec 31, 2027, 11:59 PM ET");
  expect(formatTime(new Date("2027-03-01T05:00:00Z"), EASTERN)).toBe("12:00 AM ET");
  expect(formatTime(new Date("2027-03-01T17:00:00Z"), EASTERN)).toBe("12:00 PM ET");
  expect(zoneLabel("UTC", new Date(0))).toBe("UTC");
  expect(zoneLabel("Asia/Kolkata", new Date(0))).toBe("GMT+5:30");
});

test("something that isn't a day or a time is refused", () => {
  for (const day of ["2027-02-29", "2027-02-30", "2027-13-01", "2027-3-1", "03/01/2027", ""]) expect(() => addDays(day, 1)).toThrow(RangeError);
  for (const clock of ["24:00", "6", "06:60", "6:5", ""]) expect(() => clockMinutes(clock)).toThrow(RangeError);
  expect(clockMinutes("6:05")).toBe(365);
});
