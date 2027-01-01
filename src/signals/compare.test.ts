import { describe, expect, test } from "vitest";
import { compare, LINE_LETTERS, MOST_LINES } from "./compare.ts";

const read = (...lines: string[]) => ({ text: lines.join("\n"), cut: false });

test("tells what is new and what is gone, and moving a line is no change", () => {
  expect(compare(read("Pricing", "One plan at $12", "Free setup"), read("One plan at $14", "Pricing"))).toEqual({ added: ["One plan at $14"], removed: ["One plan at $12", "Free setup"], more: 0 });
  expect(compare(read("A plan", "B plan"), read("B plan", "A  PLAN"))).toBeNull();
});

test.each([
  ["Updated March 3, 2027", "Updated April 12, 2027"], ["Posted 3 Mar 2027", "Posted 14 Apr. 2027"], ["As of 2027-03-01", "As of 2027-03-02"], ["3/1/2027 at 9:05 AM", "3/2/27 at 10:17 pm"],
  ["Posted 3 hours ago", "Posted a day ago"], ["© 2026 Brindlecrew", "© 2026-2027 Brindlecrew"], ["Copyright 2026 Brindlecrew", "Copyright 2027 Brindlecrew"],
  ["1,204 views", "1,391 views"], ["12.4k followers", "12.6k followers"], ["17 people are viewing this page", "3 people are viewing this page"],
])("noise: %s", (before, after) => expect(compare(read("Pricing", before), read("Pricing", after))).toBeNull());

test.each(["We use cookies to improve this site.", "Cookie settings", "Accept all", "Reject all", "Manage preferences", "* * *", "→"])("left out: %s", (line) => expect(compare(read("Pricing"), read("Pricing", line))).toBeNull());

test.each([
  ["$12 per person", "$14 per person"], ["12", "14"], ["Save 10%", "Save 15%"], ["Up to 20 users", "Up to 25 users"], ["10,000 customers", "12,000 customers"], ["Free trial for 14 days", "Free trial for 7 days"], ["Our cookies are baked daily", "Our cookies are baked weekly"],
])("never taken for noise: %s", (before, after) => expect(compare(read(before), read(after))).toEqual({ added: [after], removed: [before], more: 0 }));

test("long lists and long lines are capped, and the rest is counted", () => {
  const found = compare(read("x"), read("x", ...Array.from({ length: 40 }, (_, i) => `Feature ${i} ${"word ".repeat(200)}`)))!;
  expect([found.added.length, found.more]).toEqual([MOST_LINES, 40 - MOST_LINES]);
  expect(found.added.every((line) => line.length <= LINE_LETTERS)).toBe(true);
});

describe("a page longer than we read", () => {
  test("a line pushed over the end isn't called gone", () => expect(compare(read("a line", "b line"), { text: "new line\na line", cut: true })).toEqual({ added: ["new line"], removed: [], more: 0 }));
  test("a line that came into view isn't called new", () => expect(compare({ text: "a line\ngone line", cut: true }, read("a line", "b line"))).toEqual({ added: [], removed: ["gone line"], more: 0 }));
});

test("a page made to be slow isn't", () => {
  for (const word of ["cookie ", "accept ", "1,", "© ", "1 ", "jan 1 ", "a:"]) {
    const long = word.repeat(Math.floor(199_000 / word.length));
    const started = performance.now();
    expect(compare(read(`${long}x`), read(`${long}y`))).not.toBeNull();
    expect(performance.now() - started, word).toBeLessThan(500);
  }
});
