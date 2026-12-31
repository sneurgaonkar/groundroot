// How far the look for internal links is. One round goes over the website's
// pages once, or over as many as fit, and the rest is first in the next one.
export type LookState = "ok" | "failed" | "refused" | "unanswered";
export type Looked = { url: string; at: Date; state: LookState; cut: boolean };
export type Round = {
  pages: number;
  /** Looked at since the round began, whatever came of it. */
  done: number;
  /** Still to look at in this round, in this order. */
  left: string[];
  /** Pages that don't fit into this round. */
  later: number;
  failed: number; refused: number; unanswered: number; cut: number;
};

/** `startedAt` is null before the first round. */
export function countRound(pages: readonly string[], looked: readonly Looked[], startedAt: Date | null, perRound: number): Round {
  const last = new Map(looked.map((one) => [one.url, one]));
  const known = pages.flatMap((url) => last.get(url) ?? []);
  const done = startedAt === null ? [] : known.filter((one) => one.at >= startedAt);
  const isDone = new Set(done.map((one) => one.url));
  const waiting = pages.filter((url) => !isDone.has(url)).sort((a, b) => (last.get(a)?.at.getTime() ?? 0) - (last.get(b)?.at.getTime() ?? 0) || (a < b ? -1 : 1));
  const left = startedAt === null ? [] : waiting.slice(0, Math.max(0, perRound - done.length));
  const how = (state: LookState) => done.filter((one) => one.state === state).length;
  return { pages: pages.length, done: done.length, left, later: waiting.length - left.length, failed: how("failed"), refused: how("refused"), unanswered: how("unanswered"), cut: done.filter((one) => one.cut).length };
}
