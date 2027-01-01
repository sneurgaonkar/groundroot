import { describe, expect, test } from "vitest";
import { abInWords, about, abTest, chanceOfLuck, MOST_PEOPLE, peopleNeeded, wrongWith, type AbKind, type AbResult } from "./ab.ts";

/**
 * Worked out without this code, in Python: the chance with whole-number
 * fractions over every split, and the people needed from the textbook formula.
 * For four sizes, adding up every outcome of the test itself gave a power of
 * 80.0% to 81.4%, so "four times out of five" holds.
 */
const KEY: [kind: AbKind, a: [number, number], b: [number, number], difference: number, chance: number, needed: number | null, verdict: AbResult["verdict"], title: string][] = [
  ["email", [50, 1_000], [85, 1_000], 0.3, 0.002335, 2_838, "b", "B won"],
  ["page", [120, 1_500], [80, 1_500], 0.3, 0.00421, 2_877, "a", "A won"],
  ["ad", [400, 20_000], [520, 20_000], 0.1, 0.000071, 70_799, "b", "B won"],
  ["email", [96, 2_400], [88, 2_400], 0.5, 0.598839, 2_052, "none", "No difference yet"],
  ["page", [610, 12_000], [604, 12_100], 0.2, 0.746069, 8_292, "none", "No difference yet"],
  ["email", [3, 40], [5, 40], 0.3, 0.711872, 1_841, "early", "Too early, about 1,900 more delivered emails needed for each version"],
  ["email", [38, 1_900], [52, 1_880], 0.3, 0.135456, 8_471, "early", "Too early, about 6,600 more delivered emails needed for each version"],
  ["ad", [9, 4_000], [11, 4_100], 0.3, 0.823854, 83_683, "early", "Too early, about 80,000 more clicks needed for each version"],
  ["page", [25, 500], [26, 510], 0.3, 1, 3_872, "early", "Too early, about 3,400 more visitors needed for each version"],
  ["page", [0, 300], [0, 300], 0.3, 1, null, "early", "Too early"],
];

describe("ten pairs with an answer key", () => {
  test("five of them are too early to call", () => expect(KEY.filter(([, , , , , , verdict]) => verdict === "early")).toHaveLength(5));
  test.each(KEY)("%s %j against %j", (kind, [did, base], [did2, base2], difference, chance, needed, verdict, title) => {
    const a = { did, base }, b = { did: did2, base: base2 };
    const result = abTest(a, b, difference);
    expect(result.chance).toBeCloseTo(chance, 5);
    expect([result.verdict, result.needed]).toEqual([verdict, needed]);
    expect(abInWords(kind, result, difference).title).toBe(title);
    // Which of the two is called A makes no difference.
    expect(abTest(b, a, difference)).toMatchObject({ verdict: { a: "b", b: "a", none: "none", early: "early" }[verdict], needed });
  });
});

test("small counts, where a bell curve would be wrong, and all or nothing", () => {
  expect(chanceOfLuck({ did: 1, base: 12 }, { did: 6, base: 11 })).toBeCloseTo(0.027191, 5);
  expect(chanceOfLuck({ did: 7, base: 10 }, { did: 9, base: 10 })).toBeCloseTo(0.582043, 5);
  expect(chanceOfLuck({ did: 0, base: 1 }, { did: 1, base: 1 })).toBe(1);
  expect(chanceOfLuck({ did: 10, base: 10 }, { did: 10, base: 10 })).toBe(1);
  expect(chanceOfLuck({ did: 0, base: 5_000 }, { did: 5_000, base: 5_000 })).toBe(0);
  // A win in a small test says that it is one.
  expect(abInWords("email", abTest({ did: 1, base: 12 }, { did: 6, base: 11 }, 0.5), 0.5).why).toContain("still a small test");
});

test("the largest counts are quick, and give the same as the bell curve, which is right there", () => {
  const started = performance.now();
  // 2.0% and 2.02% of ten million each: z is 3.187, and both tails together are 0.00144.
  expect(chanceOfLuck({ did: 200_000, base: MOST_PEOPLE }, { did: 202_000, base: MOST_PEOPLE })).toBeCloseTo(0.00144, 4);
  expect(performance.now() - started).toBeLessThan(500);
});

test("the people needed: the same four sizes as in the key's own sums, and down where there is no room up", () => {
  expect([[0.05, 0.5], [0.1, 0.5], [0.3, 0.3], [0.8, 0.3]].map(([rate, difference]) => peopleNeeded(rate!, difference!))).toEqual([1_550, 726, 459, 67]);
  expect(peopleNeeded(1, 0.3)).toBeGreaterThan(0);
});

test("what can't be a result is refused", () => {
  expect([{ did: 1, base: 0 }, { did: 1, base: 2.5 }, { did: 1, base: MOST_PEOPLE + 1 }, { did: 3, base: 2 }, { did: -1, base: 2 }, { did: NaN, base: 2 }, { did: 2, base: 2 }].map(wrongWith)).toEqual(["base", "base", "base", "did", "did", "did", null]);
  expect(() => abTest({ did: 3, base: 2 }, { did: 1, base: 2 }, 0.3)).toThrow(RangeError);
  expect(() => abTest({ did: 1, base: 2 }, { did: 1, base: 2 }, 0)).toThrow(RangeError);
});

test("an estimate is rounded up to two digits", () => expect([0, 7, 42, 387, 1_801, 79_683].map(about)).toEqual([0, 7, 42, 390, 1_900, 80_000]));
