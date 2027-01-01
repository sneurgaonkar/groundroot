import { expect, test } from "vitest";
import { minorUnits } from "./money.ts";

test("amounts become whole minor units without rounding errors", () => {
  expect([
    minorUnits("19.99", "USD"), minorUnits("1234.5", "USD"), minorUnits("-20", "EUR"), minorUnits("1.005", "USD"), minorUnits("-1.005", "USD"),
    minorUnits("1200", "JPY"), minorUnits("1200.5", "JPY"), minorUnits("1.2345", "KWD"), minorUnits("0", "USD"), minorUnits("70000000000000.01", "USD"),
  ]).toEqual([1999, 123_450, -2000, 101, -101, 1200, 1201, 1235, 0, 7_000_000_000_000_001]);
});

test("anything else is refused, not guessed", () => {
  for (const text of ["", "abc", "1,200", "$5", "1e5", "999999999999999999"]) expect(minorUnits(text, "USD"), text).toBeNull();
  expect(minorUnits("5", "dollars")).toBeNull();
});
