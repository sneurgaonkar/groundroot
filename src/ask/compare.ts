// The arithmetic between two numbers from src/metrics. It lives here, in one
// place, so that neither the AI nor a page ever subtracts or divides.
import type { Unit } from "../metrics/types.ts";

export type Change = {
  direction: "up" | "down" | "same";
  /** Without a sign, in the metric's own unit. For a rate it is in points: from 24% to 30% is 0.06. */
  size: number;
  /** A share of the older number: 0.4 is 40%. Null when that was zero, and for rates, where it would mislead. */
  share: number | null;
};
export function change(now: number, then: number, unit: Unit): Change {
  const difference = now - then;
  return {
    direction: difference > 0 ? "up" : difference < 0 ? "down" : "same",
    size: Math.abs(difference),
    share: unit === "rate" || then <= 0 ? null : Math.abs(difference) / then,
  };
}

/** Null when there is nothing to average. Counts and money become whole again. */
export function average(values: readonly (number | null)[], unit: Unit): number | null {
  const known = values.filter((value) => value !== null);
  if (known.length === 0) return null;
  const mean = known.reduce((sum, value) => sum + value, 0) / known.length;
  return unit === "rate" ? mean : Math.round(mean);
}

/** Only for parts that add up to the whole. */
export const share = (part: number, whole: number): number | null => (whole > 0 && part >= 0 && part <= whole ? part / whole : null);

/** What is usual: the middle of the weeks before, the same as on the Numbers page. One odd week can't move it much. */
export function middle(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

export const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);
