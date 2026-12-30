import { expect, test } from "vitest";
import { errorLine, missed, table, timed, within } from "./report.ts";

const hundred = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);

test("95 in 100 is the 95th fastest, in any order", () => {
  expect(within(hundred)).toBe(950);
  expect(within([...hundred].reverse())).toBe(950);
  expect(within([7])).toBe(7);
  expect(() => within([])).toThrow("Nothing was measured.");
});

test("a time at the target is a miss, and the first try stays visible", () => {
  expect(timed("Home", [hundred], 951).pass).toBe(true);
  expect(timed("Home", [hundred], 950).pass).toBe(false);
  const again = timed("Home", [hundred.map((ms) => ms * 2), hundred], 1500);
  expect(again).toMatchObject({ pass: true, measured: "0.95 s" });
  expect(again.note).toContain("first try 1.90 s");
  expect(timed("Home", [hundred], null)).not.toHaveProperty("pass");
});

test("one error in 1,000 is already a miss, and so is no traffic", () => {
  expect(errorLine("a", 1000, 1).pass).toBe(false);
  expect(errorLine("a", 1001, 1).pass).toBe(true);
  expect(errorLine("a", 0, 0).pass).toBe(false);
});

test("the table shows every miss", () => {
  const lines = [errorLine("Good", 10, 0), errorLine("Bad", 10, 5), timed("Extra", [[1]], null)];
  expect(missed(lines).map(({ what }) => what)).toEqual(["Bad"]);
  expect(table(lines).split("\n").map((line) => line.includes("MISS"))).toEqual([false, false, false, true, false]);
});
