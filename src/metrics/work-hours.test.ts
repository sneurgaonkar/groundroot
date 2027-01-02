import { describe, expect, test } from "vitest";
import { nextWorkTime, workHours } from "./work-hours.ts";

const ET = "America/New_York";
const ms = (text: string) => Date.parse(text);
const between = (zone: string, from: string, to: string) => workHours(zone, ms(from), ms(to)).between(ms(from), ms(to));
const after = (zone: string, from: string, hours: number, to: string) => { const at = workHours(zone, ms(from), ms(to)).after(ms(from), hours); return at === null ? null : new Date(at).toISOString(); };

describe("working hours between two moments", () => {
  test.each([
    ["within a day", "2027-03-03T10:00:00-05:00", "2027-03-03T12:30:00-05:00", 2.5],
    ["a whole day, and not the evening", "2027-03-03T06:00:00-05:00", "2027-03-03T23:00:00-05:00", 8],
    ["at night it starts in the morning", "2027-03-03T23:40:00-05:00", "2027-03-04T09:15:00-05:00", 0.25],
    ["before the morning, the same", "2027-03-04T03:00:00-05:00", "2027-03-04T09:15:00-05:00", 0.25],
    ["over a weekend", "2027-03-05T16:00:00-05:00", "2027-03-08T10:00:00-05:00", 2],
    ["from a Saturday to Monday", "2027-03-06T12:00:00-05:00", "2027-03-08T11:00:00-05:00", 2],
    ["answered on the same Saturday", "2027-03-06T12:00:00-05:00", "2027-03-06T12:20:00-05:00", 0],
    ["exactly from open to close", "2027-03-03T09:00:00-05:00", "2027-03-03T17:00:00-05:00", 8],
    ["from close to the next open", "2027-03-03T17:00:00-05:00", "2027-03-04T09:00:00-05:00", 0],
    ["two weeks", "2027-03-01T09:00:00-05:00", "2027-03-12T17:00:00-05:00", 80],
    // The clocks go forward on Sunday, March 14, and back on Sunday, November 7.
    ["over the start of summer time", "2027-03-12T16:00:00-05:00", "2027-03-15T10:00:00-04:00", 2],
    ["over the end of summer time", "2027-11-05T16:00:00-04:00", "2027-11-08T10:00:00-05:00", 2],
    ["the wrong way round", "2027-03-04T12:00:00-05:00", "2027-03-04T12:00:00-05:00", 0],
  ])("%s", (_name, from, to, hours) => expect(between(ET, from, to)).toBe(hours));

  test("the clock is the workspace's, also where it is already the next day", () => {
    // 8 PM on Sunday in UTC is Monday morning in Tokyo, and half an hour can be part of a zone.
    expect(between("Asia/Tokyo", "2027-03-07T20:00:00Z", "2027-03-08T02:00:00Z")).toBe(2);
    expect(between("Asia/Kolkata", "2027-03-08T00:00:00Z", "2027-03-08T04:30:00Z")).toBe(1);
    expect(between("UTC", "2027-03-07T20:00:00Z", "2027-03-08T02:00:00Z")).toBe(0);
  });
  test("one that ends before it starts is no time at all", () => {
    const from = ms("2027-03-03T10:00:00-05:00"), to = ms("2027-03-03T16:00:00-05:00");
    expect(workHours(ET, from, to).between(to, from)).toBe(0);
  });
  test("many short waits add up to the long one", () => {
    const from = ms("2027-03-04T00:00:00-05:00"), step = 47 * 60_000, clock = workHours(ET, from, from + 400 * step);
    let sum = 0;
    for (let n = 0; n < 400; n++) sum += clock.between(from + n * step, from + (n + 1) * step);
    expect(sum).toBeCloseTo(clock.between(from, from + 400 * step), 6);
  });
});

describe("the moment when a number of working hours has passed", () => {
  const END = "2027-04-01T00:00:00Z";
  test.each([
    ["the same day", "2027-03-03T10:00:00-05:00", 4, "2027-03-03T19:00:00.000Z"],
    ["the rest the next day", "2027-03-03T15:00:00-05:00", 4, "2027-03-04T16:00:00.000Z"],
    ["from Friday to Monday", "2027-03-05T16:00:00-05:00", 4, "2027-03-08T17:00:00.000Z"],
    ["at night", "2027-03-03T22:00:00-05:00", 1, "2027-03-04T15:00:00.000Z"],
    ["exactly at closing time, and not the next morning", "2027-03-03T13:00:00-05:00", 4, "2027-03-03T22:00:00.000Z"],
    ["over the start of summer time", "2027-03-12T16:00:00-05:00", 4, "2027-03-15T16:00:00.000Z"],
  ])("%s", (_name, from, hours, at) => expect(after(ET, from, hours, END)).toBe(at));
  test("is unknown until it has come", () => {
    expect(after(ET, "2027-03-03T10:00:00-05:00", 4, "2027-03-03T13:59:00-05:00")).toBeNull();
    expect(after(ET, "2027-03-03T10:00:00-05:00", 4, "2027-03-03T14:00:00-05:00")).toBe("2027-03-03T19:00:00.000Z");
    expect(after(ET, "2027-03-06T10:00:00-05:00", 4, "2027-03-07T14:00:00-05:00")).toBeNull();
  });
});

test.each([
  ["during the day, right away", "2027-03-03T10:20:00-05:00", "2027-03-03T10:20:00-05:00"],
  ["early in the morning, at nine", "2027-03-03T06:00:00-05:00", "2027-03-03T09:00:00-05:00"],
  ["in the evening, the next morning", "2027-03-03T17:00:00-05:00", "2027-03-04T09:00:00-05:00"],
  ["on Friday evening, Monday", "2027-03-05T18:00:00-05:00", "2027-03-08T09:00:00-05:00"],
  ["over the night when clocks change", "2027-03-13T12:00:00-05:00", "2027-03-15T09:00:00-04:00"],
])("when people next are at work: %s", (_what, now, next) => {
  expect(nextWorkTime(new Date(now), ET)).toEqual(new Date(next));
});
