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

const kept = new Map<string, { data: unknown; at: number; /** Nobody has seen it yet. */ early: boolean }>();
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
export function keep(key: Key, name: string, data: unknown, since: number, early = false): void {
  if (NEVER_KEPT.has(key) || since !== times) return;
  kept.delete(name); // it moves to the end
  kept.set(name, { data, at: Date.now(), early });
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
  coming.clear();
}

// --- Started early, for a page that someone is about to open ---

const JUST_NOW_MS = 10_000;
const coming = new Map<string, Promise<unknown>>();

/** Asks once, and not for what this tab got a moment ago or is waiting for. */
export function start(key: Key, name: string, ask: () => Promise<unknown>): void {
  if (coming.has(name) || NEVER_KEPT.has(key) || isNew(kept.get(name))) return;
  const since = times, asking = ask();
  coming.set(name, asking);
  const arrived = () => { if (coming.get(name) === asking) coming.delete(name); };
  // A failure isn't shown to someone who only pointed at a link. The page asks again when it opens, and shows it then.
  asking.then((data) => { arrived(); keep(key, name, data, since, true); }, arrived);
}
/** What is on its way for this question, if it was started early. */
export const onItsWay = (name: string): Promise<unknown> | undefined => coming.get(name);
const isNew = (one: { at: number } | undefined): boolean => one !== undefined && Math.abs(Date.now() - one.at) < JUST_NOW_MS;
/** Did the answer come in just before the page opened? Then it isn't asked for a second time. True only once. */
export function justCame(name: string): boolean {
  const one = kept.get(name);
  if (!one?.early) return false;
  one.early = false;
  return isNew(one);
}
