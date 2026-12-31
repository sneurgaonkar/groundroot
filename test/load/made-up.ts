// The words, names and ids that the made-up company is built from. The same
// number always gives the same one, so every run fills the same database.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const DAY = 86_400_000;
export const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
/** The same on every run, and in no order, like the random ids the app makes. */
export const idOf = (kind: string, n: number): string => createHash("md5").update(`${kind}${n}`).digest("hex");
/** Spreads n over a range without a pattern that a person would notice. */
export const spread = (n: number, range: number, salt = 0): number => (n * 7919 + salt * 104_729) % range;
export const pick = <T>(list: readonly T[], n: number): T => list[n % list.length]!;

const SYLLABLES = ["ba", "do", "fe", "gi", "ku", "la", "mo", "ne", "pi", "ra", "su", "ta", "vo", "we", "zi", "yo"] as const;
export const word = (n: number): string => { const text = pick(SYLLABLES, n) + pick(SYLLABLES, Math.floor(n / 16)) + pick(SYLLABLES, Math.floor(n / 256)); return text[0]!.toUpperCase() + text.slice(1); };
/** One of a million made-up words, another for each n. */
export const rare = (n: number, salt: number): string => { const at = spread(n, 1_000_003, salt); return word(at % 4096) + word(Math.floor(at / 4096)).toLowerCase(); };
/** No two of the first 16 million share a name. */
export const personName = (n: number): string => `${word(n % 4096)}n ${word(Math.floor(n / 4096) * 37 + (n % 4096) * 5)}sk`;
export const personEmail = (n: number): string => `contact${n}@company${n % 20_000}.example`;

export const CHANNELS = ["LinkedIn", "Google Ads", "Organic search", "Referral", "Email", "Events"];
export const THINGS = ["the price of the yearly plan", "the evening shift schedule", "how fast support answers", "the export to our payroll tool", "the reports for each site", "the phone app for drivers", "the time it takes to train people", "what the competitor offered us", "the contract length", "the holiday calendar"];
const OPENINGS = ["We looked at", "Our team keeps asking about", "Honestly I worry about", "Last year we changed", "Nobody here enjoys", "The board wants to see", "I would pay more for", "It took us weeks to fix", "Everyone liked", "We still do by hand"];
const ENDINGS = ["before the summer starts", "since two managers left", "because the old tool was slow", "and it saves an hour a day", "but only for the smaller sites", "so we need an answer this month", "which surprised me a little", "after the first pilot", "when we compared three tools", "and that decides it for us"];
/**
 * No part is longer than seven words, and a made-up word stands between them. So eight words in a row are
 * hardly ever said by two people, as in real calls. The app takes eight in a row for a copy.
 */
export const say = (n: number): string => `${pick(OPENINGS, spread(n, 1_009))} ${rare(n, 0)} ${pick(THINGS, spread(n, 1_013, 1))} ${rare(n, 1)} ${pick(ENDINGS, spread(n, 1_019, 2))} ${rare(n, 2)}, about ${n % 90 + 2} times.`;
/** Long ones have a paragraph for each sentence. */
export const text = (n: number, sentences: number): string => Array.from({ length: sentences }, (_, i) => say(n * 100 + i)).join(sentences > 4 ? "\n\n" : " ");

export type Value = string | number | null;
export type Insert = (table: string, columns: string) => (...row: Value[]) => void;
/** Writes rows with a prepared statement, and counts them by table. */
export const writer = (db: DatabaseSync, counts: Record<string, number>): Insert => (table, columns) => {
  const names = columns.split(" ");
  const statement = db.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`);
  return (...row) => { statement.run(...row); counts[table] = (counts[table] ?? 0) + 1; };
};
