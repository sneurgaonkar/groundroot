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
const tokens = (text: string) => [...text.matchAll(WORD)].map((match) => ({ word: match[0].toLowerCase().replaceAll("’", "'"), from: match.index, to: match.index + match[0].length }));

export function cleaner({ names = [], emails = [], said = [] }: { names?: readonly string[]; emails?: readonly string[]; said?: readonly string[] }): Cleaner {
  const pattern = namePattern(names, emails);
  const runs = new Set<string>();
  const sizes = new Set<number>();
  /** Lines too short for a run count only when they are the whole text. */
  const short = new Set<string>();
  for (const line of said) {
    const words = tokens(line).map(({ word }) => word);
    if (words.length < SHORTEST_LINE) { if (words.length >= 3) short.add(words.join(" ")); continue; }
    const size = Math.min(words.length, COPIED_WORDS);
    sizes.add(size);
    for (let i = 0; i + size <= words.length; i++) runs.add(words.slice(i, i + size).join(" "));
  }

  function withoutWords(value: string): string {
    if (runs.size + short.size === 0) return value;
    const found = tokens(value);
    if (short.has(found.map(({ word }) => word).join(" "))) return REMOVED;
    const copied = new Set<number>();
    for (const size of sizes) for (let i = 0; i + size <= found.length; i++) {
      if (runs.has(found.slice(i, i + size).map(({ word }) => word).join(" "))) for (let n = i; n < i + size; n++) copied.add(n);
    }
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

/**
 * The part of the search that the database can do: which rows may hold the
 * person. It finds too many rather than too few, since `lower()` there knows
 * only the letters a to z. Returns conditions on `column`, and the values to bind.
 */
export function mayHold(names: readonly string[], emails: readonly string[], firstBound: number): { where(column: string): string; values: string[] } {
  const values: string[] = [];
  const bound = (value: string) => {
    if (!values.includes(value)) values.push(value);
    return `?${firstBound + values.indexOf(value)}`;
  };
  type Test = (column: string) => string;
  const word = (one: string): Test => {
    const plain = (one.normalize("NFC").toLowerCase().match(/[a-z0-9]+/g) ?? []).sort((a, b) => b.length - a.length)[0];
    if (plain) { const at = bound(plain); return (column) => `instr(lower(${column}), ${at}) > 0`; }
    const all = [one, one.toLowerCase(), one.toUpperCase()].map(bound);
    return (column) => `(${all.map((at) => `instr(${column}, ${at}) > 0`).join(" OR ")})`;
  };
  // The version without middle names finds the full one too.
  const tests: Test[] = [
    ...names.flatMap((name) => variants(name).slice(-1)).map((words) => { const all = words.map(word); return (column: string) => `(${all.map((test) => test(column)).join(" AND ")})`; }),
    ...emails.map((email) => { const at = bound(email.toLowerCase()); return (column: string) => `instr(lower(${column}), ${at}) > 0`; }),
  ];
  return { where: (column) => (tests.length > 0 ? `(${tests.map((test) => test(column)).join(" OR ")})` : "0"), values };
}
