// The math behind an A/B test: two results in, one verdict out. It works the
// same for emails, ads and pages. It imports no database, because the page
// uses it too.
//
// Why these methods. Tests here are often small, and the usual shortcut with a
// bell curve is wrong for small counts. So the verdict comes from Fisher's
// exact test. It takes the people in both versions and everyone who did it as
// given, goes through all the ways those could fall on A and B by luck, and
// adds up the chance of every split that is at most as likely as the one that
// was seen. Below 5%, luck is a poor explanation and the better version won.
//
// "No difference" is only worth saying if the test was large enough to see one.
// So someone says which difference would matter to them, and the usual formula
// for two shares gives how many people each version needs to find it four times
// out of five, with the correction by Fleiss that fits Fisher's test. With
// fewer, it is too early. The share to start from is that of both versions
// together, because a better guess isn't there.
import { formatValue } from "./format.ts";

/** Found by luck alone once in 20 tests of two versions that are the same. */
const LUCK = 0.05;
/** The bell curve at 5% on both sides, and at 80%. */
const Z_LUCK = 1.959964, Z_POWER = 0.841621;
/** More is a typing mistake. The sums below stay exact and quick up to here. */
export const MOST_PEOPLE = 10_000_000;
/** The difference that would matter, as a share of today's rate: 0.3 is from 10% to 13%. */
export const DIFFERENCES = [0.1, 0.2, 0.3, 0.5, 1] as const;

/** `base` is how many could have done it, such as delivered emails. `did` is how many did. */
export type Side = { did: number; base: number };
export type AbResult = {
  verdict: "a" | "b" | "none" | "early";
  /** How likely a difference this large is by luck alone, if A and B are the same. */
  chance: number;
  rates: [number, number];
  /** How many people each version needs in all, and still needs, to find the difference that matters. null while nobody did it, because then there is no rate to start from. */
  needed: number | null; more: number | null;
};

/** What can't be right about one side, or null. */
export function wrongWith({ did, base }: Side): "base" | "did" | null {
  const whole = (value: number, least: number) => Number.isInteger(value) && value >= least && value <= MOST_PEOPLE;
  return !whole(base, 1) ? "base" : !whole(did, 0) || did > base ? "did" : null;
}

/** Fisher's exact test, both sides. It starts at the most likely split and stops where nothing adds up any more, so it is quick for large counts too. */
export function chanceOfLuck(a: Side, b: Side): number {
  const all = a.base + b.base, did = a.did + b.did;
  const least = Math.max(0, did - b.base), most = Math.min(did, a.base);
  const middle = Math.min(most, Math.max(least, Math.floor(((did + 1) * (a.base + 1)) / (all + 2))));
  // The likelihood of each split, next to the most likely one. A number too small to matter counts as none.
  const splits = new Map([[middle, 1]]);
  for (let k = middle, w = 1; k < most && w > 1e-20; k++) { w *= ((a.base - k) * (did - k)) / ((k + 1) * (b.base - did + k + 1)); splits.set(k + 1, w); }
  for (let k = middle, w = 1; k > least && w > 1e-20; k--) { w *= (k * (b.base - did + k)) / ((a.base - k + 1) * (did - k + 1)); splits.set(k - 1, w); }
  const seen = (splits.get(a.did) ?? 0) * (1 + 1e-7); // two splits that are equally likely can differ in the last digit
  let sum = 0, rarer = 0;
  for (const w of splits.values()) { sum += w; if (w <= seen) rarer += w; }
  return Math.min(1, rarer / sum);
}

/** How many people each version needs, to find a change of `difference` from `rate` four times out of five. */
export function peopleNeeded(rate: number, difference: number): number {
  const other = rate * (1 + difference) < 1 ? rate * (1 + difference) : rate * (1 - difference);
  const gap = Math.abs(other - rate), middle = (rate + other) / 2;
  const plain = (Z_LUCK * Math.sqrt(2 * middle * (1 - middle)) + Z_POWER * Math.sqrt(rate * (1 - rate) + other * (1 - other))) ** 2 / gap ** 2;
  return Math.ceil((plain / 4) * (1 + Math.sqrt(1 + 4 / (plain * gap))) ** 2);
}

/** `difference` is the smallest one that would matter, as a share of today's rate. */
export function abTest(a: Side, b: Side, difference: number): AbResult {
  if (wrongWith(a) || wrongWith(b) || !(difference > 0 && difference <= 1)) throw new RangeError("not a result of a test");
  const chance = chanceOfLuck(a, b), rates: [number, number] = [a.did / a.base, b.did / b.base];
  const rate = (a.did + b.did) / (a.base + b.base);
  const needed = rate === 0 ? null : peopleNeeded(rate, difference);
  const more = needed === null ? null : Math.max(0, needed - Math.min(a.base, b.base));
  const verdict = chance < LUCK ? (rates[0] > rates[1] ? "a" : "b") : more === 0 ? "none" : "early";
  return { verdict, chance, rates, needed, more };
}

/** Rounded up to two digits, because the number is an estimate: 1,837 becomes 1,900. */
export function about(value: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, value))) - 1);
  return Math.ceil(value / step) * step;
}

/** What is tested: who could do it, and what they did. */
export const AB_KINDS = {
  email: { title: "Two emails", base: "Delivered", did: "Clicks", people: "delivered emails" },
  reply: { title: "Two cold emails", base: "Delivered", did: "Replies", people: "delivered emails" },
  ad: { title: "Two ads", base: "Clicks", did: "Leads", people: "clicks" },
  page: { title: "Two pages", base: "Visitors", did: "Key actions", people: "visitors" },
} as const;
export type AbKind = keyof typeof AB_KINDS;

const count = (value: number) => formatValue(value, "count", null);
/** Shares below 10% keep two digits, or 0.2% and 0.24% would look the same. */
export const shareOf = (value: number): string => value.toLocaleString("en-US", { style: "percent", maximumFractionDigits: value < 0.1 ? 2 : 1 });
const chanceInWords = (chance: number) => (chance < 0.001 ? "less than 1 in 1,000" : chance < 0.01 ? `about ${count(Math.max(1, Math.round(chance * 1000)))} in 1,000` : `about ${count(Math.round(chance * 100))} in 100`);

/** The verdict in one line, and why. */
export function abInWords(kind: AbKind, { verdict, chance, rates: [a, b], more }: AbResult, difference: number): { title: string; why: string } {
  const { people } = AB_KINDS[kind];
  const found = `A has ${shareOf(a)} and B has ${shareOf(b)}.`, luck = `If both were the same, luck alone would show a gap this large ${chanceInWords(chance)} times.`;
  const wanted = formatValue(difference, "rate", null);
  if (verdict === "a" || verdict === "b") return {
    title: `${verdict.toUpperCase()} won`,
    why: `${found} ${luck}${more ? " It is still a small test, so the real gap is probably smaller than this one." : ""}`,
  };
  if (verdict === "none") return { title: "No difference yet", why: `${found} ${luck} The test was large enough to find a difference of ${wanted}, and there is none that can be told from luck. Keep the one you like better.` };
  return more === null
    ? { title: "Too early", why: `Nobody has done it in either version yet, so we can't say how many more ${people} it takes.` }
    : { title: `Too early, about ${count(about(more))} more ${people} needed for each version`, why: `${found} ${luck} It takes that many more to find a difference of ${wanted}, four times out of five.` };
}
