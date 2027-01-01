import { expect, test } from "vitest";
import { dayIn } from "./when.ts";

// A Tuesday.
const SAID = "2027-01-12";
const day = (words: string, line = words, said = SAID) => { const from = line.indexOf(words); return dayIn(line, [from, from + words.length], said); };

test("words that mean one day become that day", () => {
  expect(Object.fromEntries(["today", "tomorrow", "by Friday", "on Monday.", "by the end of the week", "end of next week", "end of the month", "by the end of March", "end of next month", "January 20", "by Jan 20th", "the 3rd of February", "20 January", "March 5, 2028", "January 5", "by the 15th", "the 5th", "in two weeks", "within 10 days", "three days from now"].map((words) => [words, day(words)]))).toEqual({
    today: SAID, tomorrow: "2027-01-13", "by Friday": "2027-01-15", "on Monday.": "2027-01-18", "by the end of the week": "2027-01-15", "end of next week": "2027-01-22", "end of the month": "2027-01-31", "by the end of March": "2027-03-31", "end of next month": "2027-02-28",
    "January 20": "2027-01-20", "by Jan 20th": "2027-01-20", "the 3rd of February": "2027-02-03", "20 January": "2027-01-20", "March 5, 2028": "2028-03-05",
    // Already over, so next year's, or next month's.
    "January 5": "2028-01-05", "by the 15th": "2027-01-15", "the 5th": "2027-02-05", "in two weeks": "2027-01-26", "within 10 days": "2027-01-22", "three days from now": "2027-01-15",
  });
  expect(day("end of November", "end of November", "2027-12-10")).toBe("2028-11-30");
  expect(day("the 5th", "the 5th", "2027-12-10")).toBe("2028-01-05");
  expect(day("end of the month", "end of the month", "2028-02-10")).toBe("2028-02-29");
  expect(day("two weeks", "We want it in two weeks")).toBe("2027-01-26");
});

test("anything that could mean two days, or moves the day, has none", () => {
  for (const words of ["next week", "next Friday", "soon", "after the board meets", "in spring", "Tuesday", "February 30", "the 32nd", "in a few weeks", "two weeks", "March", "early March", "this quarter", ""]) expect(day(words), words).toBeNull();
  for (const line of ["not before March 5", "after March 5", "around March 5", "Not until March 5"]) expect(day("March 5", line), line).toBeNull();
  expect(day("end of the week", "end of the week", "2027-01-16"), "on a Saturday").toBeNull();
});
