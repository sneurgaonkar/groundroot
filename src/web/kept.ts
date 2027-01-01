// What this tab has already loaded, so that a page someone opened before is
// there at once while it is asked for again. Only in memory, never on the
// computer's disk: closing or reloading the tab empties it. So does anything
// that could make it wrong or show it to somebody else. See `forget`.
import type { Key } from "./api.ts";

/** Half an hour later the numbers have often changed, and seeing them change is worse than waiting a moment. */
const KEPT_MS = 30 * 60_000;
/** A long day in one tab stays small. What was opened longest ago goes first. */
const MOST = 60;

/**
 * Asked for anew each time, because a form starts from it, and a form that
 * starts from an old answer would save it back. Links with a token in them are
 * sent with POST, so they are never kept either.
 */
const NEVER_KEPT: ReadonlySet<Key> = new Set<Key>(["connectionChoices", "signupRules", "copyOut", "calendars", "channels", "tables", "callChoices", "draft", "libraryFile", "document"]);

const kept = new Map<string, { data: unknown; at: number }>();
let times = 0;

/** The same question has the same name. */
export const nameOf = (key: Key, asked: string): string => `${key} ${asked}`;
/** How often everything was forgotten so far. An answer that was asked for before the last time may be wrong by now. */
export const forgotten = (): number => times;

export function look(name: string): unknown {
  const one = kept.get(name);
  if (!one) return null;
  // Counted from when it came in, also when the clock was set back.
  if (Math.abs(Date.now() - one.at) < KEPT_MS) return one.data;
  kept.delete(name);
  return null;
}

/** `since` is what `forgotten` said when the question was sent. */
export function keep(key: Key, name: string, data: unknown, since: number): void {
  if (NEVER_KEPT.has(key) || since !== times) return;
  kept.delete(name); // it moves to the end
  kept.set(name, { data, at: Date.now() });
  if (kept.size > MOST) kept.delete(kept.keys().next().value!);
}

/**
 * Empties it. Called after everything that is saved, because one change can
 * show on many pages, and when someone signs out, somebody else signs in, a
 * role changes, the sample comes or goes, or the server says no.
 */
export function forget(): void {
  times++;
  kept.clear();
}
