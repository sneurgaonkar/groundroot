import { expect, test } from "vitest";
import { bytes, day, dayOf, when, words } from "./format.ts";

test("times are shown in the workspace's zone and name it", () => {
  expect(when("2027-03-01T11:00:00.000Z", "America/New_York")).toBe("Mar 1, 2027, 6:00 AM EST");
  expect(when("2027-07-01T11:00:00.000Z", "America/Phoenix")).toBe("Jul 1, 2027, 4:00 AM MST");
  expect(dayOf("2027-03-01T03:00:00.000Z", "America/Los_Angeles")).toBe("Feb 28, 2027");
});

test("a stored day never moves", () => {
  expect(day("2027-03-01")).toBe("Mar 1, 2027");
});

test("sizes and codes read as words", () => {
  expect([bytes(0), bytes(999), bytes(3_420_000), bytes(48_300_000), bytes(10_000_000_000)]).toEqual(["0 bytes", "999 bytes", "3.4 MB", "48 MB", "10 GB"]);
  expect([words("backup.start"), words("google_ads"), words("linkedin")]).toEqual(["Backup start", "Google ads", "LinkedIn"]);
});
