// What stands out in a period: the numbers that the noise rule in usual.ts calls
// unusual, how far off they are, and which part most of that is in. All of it
// is arithmetic. It says where a difference is, and never why it is there.
import { formatValue } from "./format.ts";
import type { MetricId, Part, Unit } from "./types.ts";
import type { Card } from "./board.ts";

export const MOST_STANDOUTS = 3;

/** First contact and money come before what leads up to them, so that with more than three the ones that matter most are named. */
export const STANDOUT_ORDER: readonly MetricId[] = [
  "leads", "qualified_leads", "won_revenue", "open_pipeline", "deals_created_value", "deals_created", "win_rate", "pushed_value", "pushed_deals",
  "cost_per_qualified_lead", "ad_spend", "key_events", "sessions", "brand_clicks", "non_brand_clicks",
];

/** `difference` is `value` less `usual`. Together the parts add up to the number, its usual level and its difference. */
export type PartMove = { label: string; value: number; usual: number; difference: number };
export type Standout<Id extends string = MetricId> = { id: Id; title: string; state: "above" | "below"; say: string; /** The same in fewer words, to open a page with. */ short?: string | undefined; where: string | null };
export type Standouts<Id extends string = MetricId> = {
  /** "none" means compared and found ordinary. "nothing" means there was nothing to compare, and `say` tells why. */
  state: "found" | "none" | "nothing";
  say: string; found: Standout<Id>[];
  /** Numbers that are left out, because what they come from is late or not all there yet. */
  held: string[];
};

/** What the rule needs to know about a number. The reports have a few numbers of their own, and they are judged the same way. `expected` is the usual level for the whole period. */
export type Judged<Id extends string = MetricId> = Omit<Card, "definition"> & { definition: { id: Id; title: string; unit: Unit }; expected: number | null };

/** Splits a level by each part's share of the weeks it comes from, in steps that add up to it exactly. */
export function usualParts(usual: number, weeks: readonly (readonly Part[])[], unit: Unit): Part[] {
  const sums = new Map<string, number>();
  for (const part of weeks.flat()) sums.set(part.label, (sums.get(part.label) ?? 0) + part.value);
  const all = [...sums.values()].reduce((sum, value) => sum + value, 0);
  if (all <= 0) return [];
  // Whole dollars where the level is whole dollars, else cents. Counts go to one decimal, as they are shown.
  const step = unit === "count" ? 0.1 : usual % 100 === 0 ? 100 : 1;
  const steps = usual / step;
  const exact = [...sums].map(([label, value]) => { const share = (steps * value) / all; return { label, whole: Math.floor(share), rest: share - Math.floor(share) }; });
  // What rounding down left over goes to the parts that lost the most by it.
  let left = steps - exact.reduce((sum, part) => sum + part.whole, 0);
  for (const part of exact.toSorted((a, b) => b.rest - a.rest || (a.label < b.label ? -1 : 1))) {
    const more = Math.min(1, left);
    part.whole += more;
    left -= more;
  }
  return exact.map(({ label, whole }) => ({ label, value: tidy(whole * step) }));
}
const tidy = (value: number) => Math.round(value * 100) / 100;

/** Largest difference first. A part with nothing now or nothing before is there too. */
export function partMoves(now: readonly Part[], usual: readonly Part[]): PartMove[] {
  const of = (list: readonly Part[], label: string) => list.find((part) => part.label === label)?.value ?? 0;
  return [...new Set([...now, ...usual].map((part) => part.label))]
    .map((label) => ({ label, value: of(now, label), usual: of(usual, label), difference: tidy(of(now, label) - of(usual, label)) }))
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || b.value - a.value || (a.label < b.label ? -1 : 1));
}

/** "17.5", "$2,400" or "6 points": how far apart two values are. */
export function sizeOf(difference: number, unit: Unit, currency: string | null): string {
  const size = Math.abs(difference);
  if (unit !== "rate") return formatValue(size, unit, currency);
  const points = formatValue(size * 100, "count", null);
  return `${points} ${points === "1" ? "point" : "points"}`;
}

function where({ definition: { unit }, currency, against }: Judged<string>, difference: number): string | null {
  const [largest] = against.filter((part) => Math.sign(part.difference) === Math.sign(difference));
  if (!largest) return null;
  const way = (value: number) => `${sizeOf(value, unit, currency)} ${value > 0 ? "more" : unit === "count" ? "fewer" : "less"}`;
  const rest = tidy(difference - largest.difference);
  const others = against.length === 1 ? "" : rest === 0 ? " The rest adds up to the usual." : ` The rest together: ${way(rest)}.`;
  return Math.abs(largest.difference) * 2 >= Math.abs(difference)
    ? `Most of the difference is in ${largest.label}: ${way(largest.difference)} than usual.${others}`
    : `The difference is spread out. The largest part is ${largest.label}: ${way(largest.difference)} than usual.${others}`;
}

/** For a period longer than a week, the usual level counts for each of its weeks. */
export const expectedOf = (usual: number, weeks: number): number => tidy(usual * weeks);

function standoutOf<Id extends string>(card: Judged<Id>, expected: number): Standout<Id> {
  const { definition: { id, title, unit }, currency, comparison } = card;
  const show = (value: number) => formatValue(value, unit, currency);
  const difference = unit === "rate" ? card.value! - expected : tidy(card.value! - expected);
  // A rate already is a percentage. Above ten times the usual, a percentage says less than the numbers.
  const percent = Math.round((Math.abs(difference) / expected) * 100);
  const share = unit === "rate" || percent < 1 || percent > 1000 ? "" : ` (${percent}%)`;
  const long = expected === comparison.usual ? "" : " for this many days";
  return {
    id, title, state: difference > 0 ? "above" : "below",
    short: expected === 0 ? undefined : `${show(card.value!)}, which is ${share ? `${percent}%` : sizeOf(difference, unit, currency)} ${difference > 0 ? "above" : "below"} the usual ${show(expected)}${long}.`,
    // With nothing as the usual level, the size of the difference is the number itself.
    say: expected === 0 ? `${show(card.value!)}. The usual is ${show(0)}.` : `${show(card.value!)}, which is ${sizeOf(difference, unit, currency)}${share} ${difference > 0 ? "above" : "below"} the usual ${show(expected)}${long}.`,
    where: where(card, difference),
  };
}

/** A number is only called ordinary or unusual when everything it comes from is here. */
const settled = (card: Pick<Card, "late" | "complete">) => !card.late && card.complete;

/** `order` says which ones are named first when there are more than fit. */
export function standoutsOf<Id extends string>(all: readonly Judged<Id>[], order: readonly string[] = STANDOUT_ORDER): Standouts<Id> {
  // Next to a real tool, the made-up company's ups and downs are nobody's news.
  const cards = all.filter((card) => !card.sample);
  const judged = judge(cards, order);
  return cards.length === all.length ? judged : { ...judged, say: `${judged.say} Numbers from the sample company are left out here.`.trim() };
}

function judge<Id extends string>(cards: readonly Judged<Id>[], order: readonly string[]): Standouts<Id> {
  const known = cards.filter((card) => card.value !== null);
  const comparable = known.filter((card) => card.comparison.usual !== null);
  const held = comparable.filter((card) => !settled(card)).map((card) => card.definition.title);
  const compared = comparable.filter(settled);
  const unusual = compared.filter((card) => card.comparison.state !== "usual").sort((a, b) => order.indexOf(a.definition.id) - order.indexOf(b.definition.id));
  const found = unusual.slice(0, MOST_STANDOUTS).map((card) => standoutOf(card, card.expected!));
  const base = { found, held };
  if (known.length === 0) return { ...base, state: "nothing", say: "There are no numbers for these days yet." };
  const ordinary = compared.length - unusual.length;
  if (found.length > 0) {
    const more = unusual.slice(MOST_STANDOUTS).map((card) => card.definition.title);
    return { ...base, state: "found", say: [more.length > 0 && `Also unusual: ${new Intl.ListFormat("en-US").format(more)}.`, ordinary > 0 && `${ordinary === 1 ? "One other number is" : `The other ${ordinary} numbers are`} close to usual.`].filter(Boolean).join(" ") };
  }
  if (compared.length > 0) return { ...base, state: "none", say: `Nothing is out of the ordinary. ${compared.length === 1 ? "The one number" : `All ${compared.length} numbers`} we could compare ${compared.length === 1 ? "is" : "are"} close to the usual level.` };
  // Every number is held, or has its own reason why it isn't compared. The first one speaks for the rest.
  return { ...base, state: "nothing", say: held.length > 0 ? "We can't say yet what stands out, because the data for these days is late or not all here." : (known.find((card) => card.comparison.state === "too_few") ?? known[0]!).comparison.say };
}
