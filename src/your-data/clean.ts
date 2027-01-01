// Finds a person in text and takes them out: their full name, their emails, and
// anything they said that was copied word for word. A first name alone stays,
// because nobody can tell whose it is.
export const REMOVED = "[removed]";
/**
 * This many of someone's words in a row are a copy, not chance. Fewer could be
 * a turn of phrase, such as "at the end of the day", that others use too. A
 * whole line counts from six words on.
 */
const COPIED_WORDS = 8;
const SHORTEST_LINE = 6;

export type Cleaned<T> = { value: T; /** Their name or email was in it. */ named: boolean; /** Their own words were in it. */ quoted: boolean };
export type Cleaner = { text(value: string): Cleaned<string>; json<T>(value: T): Cleaned<T> };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const forms = (text: string) => [...new Set([text.normalize("NFC"), text.normalize("NFD")])];
const wordsOf = (name: string) => name.normalize("NFC").split(/[\s,]+/).filter((word) => /[\p{L}\p{N}]/u.test(word));

/** A name we can look for has at least two words. Also without the middle ones. */
function variants(name: string): string[][] {
  const words = wordsOf(name);
  if (words.length < 2) return [];
  return words.length === 2 ? [words] : [words, [words[0]!, words.at(-1)!]];
}
export const isFullName = (name: string): boolean => variants(name).length > 0;

function namePattern(names: readonly string[], emails: readonly string[]): RegExp | null {
  const either = (word: string) => `(?:${forms(word).map(escaped).join("|")})`;
  const gap = "[\\s._+-]+";
  const people = names.flatMap(variants).flatMap((words) => {
    const [first, last] = [words.slice(0, -1).map(either).join(gap), either(words.at(-1)!)];
    return [`${first}${gap}${last}`, `${last},\\s*${first}`];
  });
  const parts = [
    ...(people.length > 0 ? [`(?<![\\p{L}\\p{N}])(?:${people.join("|")})(?![\\p{L}\\p{N}\\p{M}])`] : []),
    ...emails.map((email) => `(?<![\\p{L}\\p{N}._%+-])${escaped(email)}(?![\\p{L}\\p{N}-]|\\.[\\p{L}\\p{N}])`),
  ];
  return parts.length > 0 ? new RegExp(parts.join("|"), "giu") : null;
}

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;
const wordsIn = (text: string): string[] => (text.replaceAll("’", "'").match(WORD) ?? []).map((word) => word.toLowerCase());

/** A number for the letters and digits from `from` to `to`, in any case. Two words can share one, so it only rules words out. */
function numberOf(text: string, from: number, to: number): number {
  let number = 7;
  for (let i = from; i < to; i++) number = (Math.imul(number, 31) + (text.charCodeAt(i) | 32)) | 0;
  return number;
}
const isPlain = (code: number) => (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57);

const pairOf = (before: number, word: number): number => (Math.imul(before, 1_000_003) + word) | 0;

/**
 * Could this text hold `least` words in a row, each next to one it is known to follow, or nothing but such words? It
 * goes through a long text many times as fast as taking it apart into words does, and it says yes too often rather
 * than too seldom: whatever isn't a to z or a digit in there counts as known, and so do the letters next to it.
 */
function mayHoldRun(text: string, pairs: ReadonlySet<number>, least: number): boolean {
  let inRow = 0, broken = false, before: number | null = null;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 127) { before = null; if (++inRow >= least) return true; continue; }
    if (!isPlain(code)) continue;
    const from = i;
    while (i + 1 < text.length && isPlain(text.charCodeAt(i + 1))) i++;
    const unsure = (from > 0 && text.charCodeAt(from - 1) > 127) || (i + 1 < text.length && text.charCodeAt(i + 1) > 127);
    const word = unsure ? null : numberOf(text, from, i + 1);
    if (before !== null && word !== null && !pairs.has(pairOf(before, word))) { inRow = 0; broken = true; }
    before = word;
    if (++inRow >= least) return true;
  }
  // The shortest line that counts has three.
  return !broken && inRow >= 3;
}

export function cleaner({ names = [], emails = [], said = [] }: { names?: readonly string[]; emails?: readonly string[]; said?: readonly string[] }): Cleaner {
  const pattern = namePattern(names, emails);
  const runs = new Set<string>();
  const sizes = new Set<number>();
  /** The first word of each run, with the words that follow it. Most places in a text can't start a run, so this saves gluing eight words together at each. */
  const starts = new Map<string, Set<string>>();
  /** Lines too short for a run count only when they are the whole text. */
  const short = new Set<string>();
  /** Every two words that follow each other in these, as a number. A word such as "don't" is two. */
  const pairs = new Set<number>();
  for (const line of said) {
    const words = wordsIn(line);
    words.flatMap((word) => word.match(/[a-z0-9]+/g) ?? []).map((part) => numberOf(part, 0, part.length)).forEach((number, i, all) => { if (i > 0) pairs.add(pairOf(all[i - 1]!, number)); });
    if (words.length < SHORTEST_LINE) { if (words.length >= 3) short.add(words.join(" ")); continue; }
    const size = Math.min(words.length, COPIED_WORDS);
    sizes.add(size);
    for (let i = 0; i + size <= words.length; i++) {
      starts.set(words[i]!, (starts.get(words[i]!) ?? new Set()).add(words[i + 1]!));
      runs.add(words.slice(i, i + size).join(" "));
    }
  }

  const least = Math.min(...sizes);

  function withoutWords(value: string): string {
    if (runs.size + short.size === 0 || !mayHoldRun(value, pairs, least)) return value;
    const words = wordsIn(value);
    if (words.length <= SHORTEST_LINE && short.has(words.join(" "))) return REMOVED;
    const copied = new Set<number>();
    for (let i = 0; i + 1 < words.length; i++) {
      if (!starts.get(words[i]!)?.has(words[i + 1]!)) continue;
      for (const size of sizes) if (i + size <= words.length && runs.has(words.slice(i, i + size).join(" "))) for (let n = i; n < i + size; n++) copied.add(n);
    }
    if (copied.size === 0) return value;
    const found = [...value.matchAll(WORD)].map((match) => ({ from: match.index, to: match.index + match[0].length }));
    let out = "";
    let at = 0;
    for (const n of [...copied].sort((a, b) => a - b)) {
      if (!copied.has(n - 1)) out += value.slice(at, found[n]!.from) + REMOVED;
      at = found[n]!.to;
    }
    return out + value.slice(at);
  }

  const text = (value: string): Cleaned<string> => {
    const unquoted = withoutWords(value);
    const unnamed = pattern ? unquoted.replace(pattern, REMOVED) : unquoted;
    return { value: unnamed, named: unnamed !== unquoted, quoted: unquoted !== value };
  };
  return {
    text,
    json<T>(value: T): Cleaned<T> {
      const seen = { named: false, quoted: false };
      const note = (one: string): string => {
        const { value: next, named, quoted } = text(one);
        seen.named ||= named;
        seen.quoted ||= quoted;
        return next;
      };
      const walk = (one: unknown): unknown => {
        if (typeof one === "string") return note(one);
        if (Array.isArray(one)) return one.map(walk);
        if (one !== null && typeof one === "object" && Object.getPrototypeOf(one) === Object.prototype) return Object.fromEntries(Object.entries(one).map(([key, inner]) => [note(key), walk(inner)]));
        return one;
      };
      return { value: walk(value) as T, ...seen };
    },
  };
}

/** For a column that may hold plain text or JSON. */
export function cleanColumn(clean: Cleaner, value: string): Cleaned<string> {
  if (/^\s*[[{"]/.test(value)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return clean.text(value); // ordinary text that starts with a bracket or a quotation mark
    }
    const { value: next, ...found } = clean.json(parsed);
    return { value: found.named || found.quoted ? JSON.stringify(next) : value, ...found };
  }
  return clean.text(value);
}

/** D1 takes 50 bytes at most behind LIKE. */
const LIKE_LETTERS = 48;

/**
 * The part of the search that the database can do: which rows may hold the
 * person. It finds too many rather than too few, since `lower()` there knows
 * only the letters a to z. Returns conditions on `column`, and the values to bind.
 *
 * LIKE looks in half the time, but stops at a zero byte. So a text whose length in
 * letters isn't its length in bytes is searched the exact way too.
 */
export function mayHold(names: readonly string[], emails: readonly string[], firstBound: number): { where(column: string): string; values: string[] } {
  const values: string[] = [];
  const bound = (value: string) => {
    if (!values.includes(value)) values.push(value);
    return `?${firstBound + values.indexOf(value)}`;
  };
  type Test = { quick(column: string): string; exact(column: string): string };
  /** `text` without capitals, and the longest part of it that LIKE takes as it is: a to z and digits. */
  const holds = (text: string): Test | null => {
    const letters = (text.normalize("NFC").toLowerCase().match(/[a-z0-9]+/g) ?? []).sort((a, b) => b.length - a.length)[0];
    if (!letters) return null;
    const [like, at] = [bound(`%${letters.slice(0, LIKE_LETTERS)}%`), bound(text.includes("@") ? text.toLowerCase() : letters)];
    const exact = (column: string) => `instr(lower(${column}), ${at}) > 0`;
    return { quick: (column) => (text.includes("@") ? `(${column} LIKE ${like} AND ${exact(column)})` : `${column} LIKE ${like}`), exact };
  };
  const word = (one: string): Test => {
    const found = holds(one);
    if (found) return found;
    const all = [one, one.toLowerCase(), one.toUpperCase()].map(bound);
    const either = (column: string) => `(${all.map((at) => `instr(${column}, ${at}) > 0`).join(" OR ")})`;
    return { quick: either, exact: either };
  };
  // The version without middle names finds the full one too.
  const tests = [...names.flatMap((name) => variants(name).slice(-1)).map((words) => words.map(word)), ...emails.map((email) => [word(email)])];
  const any = (way: keyof Test, column: string) => `(${tests.map((all) => `(${all.map((test) => test[way](column)).join(" AND ")})`).join(" OR ")})`;
  return { where: (column) => (tests.length > 0 ? `(${any("quick", column)} OR (octet_length(${column}) <> length(${column}) AND ${any("exact", column)}))` : "0"), values };
}
