import { describe, expect, test } from "vitest";
import { belongs } from "./members.ts";
import { decideOn, judge, lastDay, stateOf } from "./rule.ts";

const RULE = { weeks: 4, indexed: 70, clicks: 40 };
const FACTS = { pages: 10, checked: 10, indexed: 7, clicks: 40, most: 40, whole: true };
const met = (more: Partial<typeof FACTS> | { clicks: null; most: null }, rule: Partial<Record<"indexed" | "clicks", number | null>> = {}) => judge({ ...RULE, ...rule }, { ...FACTS, ...more } as typeof FACTS).met;

describe("the rule", () => {
  test("is met at exactly what was asked, and not below", () => {
    expect([met({}), met({ indexed: 6 }), met({ clicks: 39, most: 39 }), met({ indexed: 0 }, { indexed: null }), met({ clicks: 0, most: 0 }, { clicks: null })]).toEqual([true, false, false, true, true]);
  });
  test("what isn't known is never called met or not met", () => {
    expect(met({ checked: 9, indexed: 6 })).toBeNull(); // the last one can still tip it
    expect(met({ checked: 9, indexed: 5 })).toBe(false); // it can't any more
    expect(met({ clicks: 10, most: 10, whole: false })).toBeNull();
    expect(met({ clicks: 38, most: 45 })).toBeNull(); // a page was left out of a full week
    expect(met({ clicks: null, most: null })).toBeNull();
    expect(met({ pages: 0, checked: 0, indexed: 0 })).toBeNull();
  });
  test("one that failed settles it, whatever is still missing", () => expect(met({ indexed: 2, clicks: null as never })).toBe(false));
  test("its time is whole weeks, never shorter than asked, and waits for late numbers", () => {
    expect([lastDay("2027-03-01", 4, 1), lastDay("2027-03-03", 4, 1), lastDay("2027-03-01", 4, 0)]).toEqual(["2027-03-28", "2027-04-04", "2027-04-03"]);
    expect(decideOn("2027-03-01", 4, 1)).toBe("2027-04-01");
    expect(["2027-02-28", "2027-03-01", "2027-04-01"].map((day) => stateOf(day, "2027-03-01", "2027-04-01", true))).toEqual(["ahead", "early", "met"]);
  });
});

test("a group takes the pages that its pattern or its list names", () => {
  const of = (pattern: string | null, urls: string[] | null = null) => ["https://www.a.example/for/dentists", "https://a.example/for/", "https://a.example/eu/for/vets/", "https://a.example/forms"].map(belongs({ pattern, urls }));
  expect(of("/for/")).toEqual([true, false, false, false]);
  expect(of("/*/for/")).toEqual([false, false, true, false]);
  expect(of("https://a.example/for/*")).toEqual([true, false, false, false]);
  expect(of(null, ["https://a.example/for/dentists/", "https://a.example/forms"])).toEqual([true, false, false, true]);
});
