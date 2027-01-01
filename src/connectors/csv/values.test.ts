import { expect, test } from "vitest";
import { dateReader, isDayFirst, isShortenedNumber, numberStyle, readCount, readMoney, readYesNo, stageOutcome } from "./values.ts";

const chicago = dateReader("America/Chicago");
const value = <T>(reading: { value: T } | { why: string }) => ("value" in reading ? reading.value : null);

test.each([
  ["2027-03-01", "2027-03-01T06:00:00.000Z"], ["2027-03-01 14:05", "2027-03-01T20:05:00.000Z"], ["2027-03-01T14:05:09", "2027-03-01T20:05:09.000Z"], ["2027/3/1", "2027-03-01T06:00:00.000Z"],
  ["2027-03-01T14:05:00Z", "2027-03-01T14:05:00.000Z"], ["2027-03-01T14:05:00.123+02:00", "2027-03-01T12:05:00.000Z"], ["2027-03-01 14:05 UTC", "2027-03-01T14:05:00.000Z"],
  ["3/1/2027", "2027-03-01T06:00:00.000Z"], ["03/01/2027 2:05 PM", "2027-03-01T20:05:00.000Z"], ["3/1/27, 12:05 am", "2027-03-01T06:05:00.000Z"], ["3/1/2027 12:05 p.m.", "2027-03-01T18:05:00.000Z"], ["3-1-2027", "2027-03-01T06:00:00.000Z"],
  ["Mar 1, 2027", "2027-03-01T06:00:00.000Z"], ["March 1st, 2027 at 2:05\u202fPM", "2027-03-01T20:05:00.000Z"], ["Mon, Mar 1, 2027", "2027-03-01T06:00:00.000Z"], ["1 Mar 2027", "2027-03-01T06:00:00.000Z"], ["1-Sept-2027", "2027-09-01T05:00:00.000Z"],
  ["20270301", "2027-03-01T06:00:00.000Z"], ["1803909900000", "2027-03-01T14:05:00.000Z"],
  // Clocks change on Mar 14, 2027 at 2:00 AM and back on Nov 7, 2027.
  ["2027-03-14 14:05", "2027-03-14T19:05:00.000Z"], ["2027-03-14 02:30:10", "2027-03-14T08:30:10.000Z"], ["2027-11-07 01:30", "2027-11-07T06:30:00.000Z"], ["2027-11-07 14:05", "2027-11-07T20:05:00.000Z"],
])("the date %s", (text, instant) => expect(value(chicago.instant(text))).toBe(instant));

test.each(["", "soon", "2027-02-30", "2027-13-01", "2/30/2027", "13/1/2027", "1.3.2027", "3/1/2027 25:00", "3/1/2027 13:00 PM", "0000", "0001-01-01", "2027-03", "46082", "Mars 1, 2027"])("%s isn't a date", (text) => {
  expect(chicago.instant(text)).toHaveProperty("why");
  expect(chicago.day(text)).toHaveProperty("why");
});

test("a day is the one written, unless the value names its own zone", () => {
  expect(value(chicago.day("2027-03-01 23:30"))).toBe("2027-03-01");
  expect(value(chicago.day("20270301"))).toBe("2027-03-01");
  expect(value(chicago.day("2027-03-01T03:30:00Z"))).toBe("2027-02-28");
  expect(value(chicago.day("1803909900000"))).toBe("2027-03-01");
});

test("only a date that can't be month first counts as day first", () => {
  for (const text of ["25/12/2026", "25-12-2026", "1.3.2027", "31/1/27 14:05"]) expect(isDayFirst(text), text).toBe(true);
  for (const text of ["12/25/2026", "3/1/2027", "2026-12-25", "45/60/2026", "", "Mar 13, 2027"]) expect(isDayFirst(text), text).toBe(false);
});

test.each([
  ["12400", 1240000, "USD"], ["$12,400.00", 1240000, "USD"], ["US$ 1,234,567.8", 123456780, "USD"], ["0.29", 29, "USD"], [".5", 50, "USD"], ["1.005", 101, "USD"], ["-$20", -2000, "USD"], ["$-20.10", -2010, "USD"], ["(1,200.50)", -120050, "USD"],
  ["€12.50", 1250, "EUR"], ["12.50 GBP", 1250, "GBP"], ["JPY 1,200", 1200, "JPY"], ["1.2345 KWD", 1235, "KWD"], ["90,071,992,547,409.91", Number.MAX_SAFE_INTEGER, "USD"], ["4.35", 435, "USD"], ["-0.00", 0, "USD"],
])("the amount %s", (text, amount, currency) => expect(value(readMoney(text, "USD"))).toEqual({ amount, currency }));

test.each(["", "abc", "12,40", "1,23,456", "12.400,00", "1 of 2", "90,071,992,547,409.92", "9".repeat(5000), "$", "1e5", "NaN"])("%s isn't an amount", (text) => expect(readMoney(text, "USD")).toHaveProperty("why"));

test("how a column writes numbers", () => {
  for (const text of ["12.400,00", "12,5", "1.234.567", "€ 12,50", "1234,5678"]) expect(numberStyle(text), text).toBe("comma");
  for (const text of ["12.400", "$1.234"]) expect(numberStyle(text), text).toBe("either");
  for (const text of ["12.40", "12,400.00", "1234.567", "0.123"]) expect(numberStyle(text), text).toBe("point");
  for (const text of ["12400", "12,400", "", "--"]) expect(numberStyle(text), text).toBe(null);
});

test("counts", () => {
  expect(value(readCount("1,204"))).toBe(1204);
  expect(value(readCount("2.5", false))).toBe(2.5);
  for (const text of ["2.5", "-3", "", "9".repeat(400)]) expect(readCount(text), text).toHaveProperty("why");
});

test("yes and no", () => {
  for (const text of ["Yes", "TRUE", "y", "1"]) expect(value(readYesNo(text))).toBe(true);
  for (const text of ["No", "false", "0"]) expect(value(readYesNo(text))).toBe(false);
  expect(readYesNo("maybe")).toHaveProperty("why");
});

test.each([
  ["Closed won", "won"], ["closedwon", "won"], ["CLOSED_WON", "won"], ["Won", "won"], ["Closed Lost", "lost"], ["closedlost", "lost"], ["Lost to price", "lost"], ["Not won", "lost"],
  ["Contract sent", "open"], ["Wonderful fit", "open"], ["Closing", "open"], ["Closed", null],
] as const)("the stage %s is %s", (stage, result) => expect(stageOutcome(stage)).toBe(result));

test("a long ID that a spreadsheet shortened is noticed", () => {
  expect(["2.83135E+11", "3E+10"].every(isShortenedNumber)).toBe(true);
  expect(["283134862805", "E12", "2.5"].some(isShortenedNumber)).toBe(false);
});
