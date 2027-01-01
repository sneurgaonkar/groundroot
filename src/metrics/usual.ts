// Is a number out of the ordinary? The noise rules are the plan's: a count has
// to be unlikely at the 5% level, and at least 20% and five away from usual.
// Money and rates have to be more than three typical deviations away. This says
// that a number moved, never why.
import type { Unit } from "./types.ts";

export const USUAL_WEEKS = 8;

export function middle(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** How likely a count at least this far from usual is by luck, on both sides. */
export function chanceOf(count: number, usual: number): number {
  // Large counts follow the bell curve closely, and the sum below would run into rounding.
  if (usual > 400) return Math.abs(count - usual) / Math.sqrt(usual) > 1.96 ? 0 : 1;
  let term = Math.exp(-usual), below = 0;
  for (let k = 0; k < Math.floor(count); k++) { below += term; term *= usual / (k + 1); }
  return 2 * Math.min(1 - below, below + term);
}

export type Move = { state: "above" | "below" | "usual" | "too_early"; usual: number | null };

/** `value` and `usual` cover `weeks` weeks. A level, such as the open pipeline, is always compared as it is. */
export function compare(unit: Unit, value: number, before: readonly (number | null)[], weeks = 1): Move {
  const known = before.filter((one) => one !== null);
  if (known.length < USUAL_WEEKS) return { state: "too_early", usual: null };
  const usual = middle(known);
  const spread = middle(known.map((one) => Math.abs(one - usual)));
  const [now, expected] = [value, usual * weeks];
  const away = Math.abs(now - expected);
  const real = unit === "count" ? away >= 5 && away >= expected * 0.2 && chanceOf(now, expected) < 0.05 : away > 3 * spread * weeks && away >= expected * 0.01;
  return { state: !real ? "usual" : now > expected ? "above" : "below", usual };
}

/**
 * Between two periods of the same length: did a count really move? Both can be high or low by luck, so both count. Lists look at
 * hundreds of pages at once, where the 5% level would find some by luck each time. So this asks for three deviations.
 */
export function moved(now: number, before: number): "up" | "down" | null {
  const away = Math.abs(now - before);
  if (away < 5 || away < before * 0.2 || away / Math.sqrt(now + before) < 3) return null;
  return now > before ? "up" : "down";
}
