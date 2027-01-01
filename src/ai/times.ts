// Time words in what an AI wrote: "last week", "in January", "that month".
// Each has to fit the days that a number beside it covers. Which names those
// days really have is worked out in src/ask/periods.ts, never guessed here.

export type When = {
  from: string; to: string;
  /** Every name these days have today, in the form that timesIn() gives: "last week", "january", "end of last month". */
  names: string[];
  /** Names of the time it is compared with. They only fit after words such as "from" or "than". */
  against?: string[];
  /** Something that happened on one day, and not a total. "Last month" fits any day in it. */
  event?: true;
};
export type TimeWord = { at: number; end: number; name: string; unit?: string; points?: "same" | "that"; edges: string[]; compared: boolean };

export const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const U = "(day|week|month|quarter|year)";
const M = `(${MONTHS.join("|").replace("|may|", "|may_month|")})`;
const D = `(${WEEKDAYS.join("|")})`;
/** In "last week after the event", the week is last week. */
const ALONE = "(?<!\\b(?:last|this|past|that|same) )";
const FULL = "(?:(?:full|whole|entire|complete|fiscal|business) )*";
/** No period ever has this name. */
const NEVER = "?";

// The first one that matches takes the words, so the longer ones come first.
const PATTERNS: [RegExp, (...parts: (string | undefined)[]) => string | Pick<TimeWord, "name" | "unit" | "points"> & { compared?: true }][] = ([
  [`same (?:days|day|point|time|stretch|part|period)(?: (?:of|in|from))? (?:the )?(?:${U} before|(?:last|previous|prior) ${U})`, (a, b) => `same days of the ${a ?? b} before`],
  ["day (?:before yesterday|after tomorrow)", () => NEVER],
  [`${U} (?:over|on|by) \\1`, (unit) => ({ name: `${unit} before`, compared: true })],
  [`${U} to date`, (unit) => `this ${unit}`],
  [`(?:as of|until|till|up to|through|to) (?:today|now)|right now|at (?:the moment|present)|so far|to date|now|currently|current(?! ${FULL}${U})|presently`, () => "now"],
  [`${U} before last`, (unit) => `${unit} before last`],
  [`(first|last|final) ${FULL}week (?:of|in) (?:the )?(?:month of )?(?:${M}|(last|this) month)`, (which, month, near) => `${which === "first" ? "first" : "last"} week of ${month ?? `${near} month`}`],
  [`(?:(\\d+) )?${U}s (?:before|earlier|prior)|(?:previous|prior|preceding) (?:(\\d+|few|several) )?${U}s`, (count, unit, other, unit2) => `${/\d/.test(count ?? other ?? "") ? `${count ?? other} ` : ""}${unit ?? unit2}s before`],
  [`${ALONE}${U} (?:before|earlier|prior)|(?:previous|prior|preceding) ${FULL}${U}`, (a, b) => `${a ?? b} before`],
  [`(?:next|coming|upcoming|following) (?:\\w+ )?${U}s?|${ALONE}${U}s? (?:after|later|ago|from now)|(?:last|this|previous|next) calendar ${U}`, () => NEVER],
  [`(?:last|past|recent|this past|these past|these last) (?:(\\d+)|few|several|many|couple of|recent)? ?${FULL}${U}s`, (count, unit) => `last ${count ? `${count} ` : ""}${unit}s`],
  [`(?:these|those|all|across the|over the|of the) ${U}s`, (unit) => `those ${unit}s`],
  [`(last|this past|past|this|current) ${FULL}${U}`, (which, unit) => `${which === "current" ? "this" : which === "this past" ? "past" : which} ${unit}`],
  [`(same|that|the|your|our) ${FULL}${U}`, (which, unit) => (unit === "day" && which !== "same" && which !== "that" ? { name: "that day", unit } : { name: `that ${unit}`, unit, ...((which === "same" || which === "that") && { points: which }) })],
  ["first quarter", () => "first quarter"],
  ["tomorrow|tonight|overnight|this (?:morning|afternoon|evening)|(?:last|this|next|the|over|in|during) (?:spring|summer|autumn|winter|weekend|holidays?)|(?:last|this|next) fall(?! (?:in|of)\\b)", () => NEVER],
  ["today|yesterday", (...parts) => parts.at(-1)!],
  [`(?:(last|this) )?${D}`, (near, day) => (near ? `last ${day}` : day!)],
  [`next (?:${D}|${M})`, () => NEVER],
  [`(?:(?:last|this|past) )?${M}`, (month) => month!],
  ["recently|lately|of late", () => "recently"],
] as [string, (...parts: (string | undefined)[]) => string][]).map(([source, name]) => [new RegExp(`(?<![\\w-])(?:${source})(?![\\w-])`, "g"), name]);

const SHORT: Record<string, string> = Object.fromEntries([...MONTHS, ...WEEKDAYS].map((name) => [name.slice(0, 3), name]));
/** Short names in full, and "May" told apart from "may". One form for dashes and spaces. */
export const forTimes = (text: string): string => text
  .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Mon|Tues?|Wed|Thur?s?|Fri|Sat|Sun)\b\.?/g, (name) => SHORT[name.slice(0, 3).toLowerCase()]!)
  .replace(/\bMay\b(?! (?:we|i|you|it|be|have)\b)|(?<=\b(?:in|of|since|from|until|through|during|for|last|this|next|by|mid|early|late|between|than) )may\b(?! (?:be|have|not)\b)/gi, (word, at: number, whole: string) => (word === "may" && !/\b(?:in|of|since|from|until|through|during|for|last|this|next|by|mid|early|late|between|than) $/i.test(whole.slice(0, at)) ? word : "may_month"))
  .normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’‘`´]/g, "'").toLowerCase()
  .replace(/(?<=[a-z])[-\u2010\u2011](?=[a-z])/g, " ").replace(/\s/g, " ").replace(/ {2,}/g, " ");

/** `text` has been through forTimes(). */
export function timesIn(text: string): TimeWord[] {
  const found: TimeWord[] = [];
  let left = text;
  for (const [pattern, name] of PATTERNS) {
    left = left.replace(pattern, (word: string, ...rest: unknown[]) => {
      const at = rest.find((part) => typeof part === "number")!;
      const parts = rest.slice(0, rest.indexOf(at)) as (string | undefined)[];
      const named = name(...parts, word);
      const before = text.slice(0, at);
      const edges = [""];
      if (/\b(?:end|close) of (?:the )?$/.test(before)) edges.push("end of ");
      if (/\b(?:start|beginning) of (?:the )?$/.test(before)) edges.push("start of ");
      if (/\b(?:early|late|mid|middle|part|weeks?|days?) (?:(?:of|in) )?(?:the )?$/.test(before)) edges.push("part of ", "start of ", "end of ");
      if (/\b(?:from|since|between) $/.test(before)) edges.push("start of ");
      if (/\b(?:to|through|until|and) $/.test(before)) edges.push("end of ");
      const compared = /\b(?:from|than|versus|vs|against|over|since|with|on|unlike|(?:compared|relative) to) (?:(?:in|the|that of|those of|at) )*$/.test(before);
      const plain = typeof named === "string" ? { name: named } : named;
      found.push({ at, end: at + word.length, edges, compared, ...plain, name: plain.name.replace("may_month", "may") });
      return "\0".repeat(word.length);
    });
  }
  return found.sort((a, b) => a.at - b.at);
}

/** Is a name nothing but a time, such as "the week before"? Then it isn't a name to look past. */
export function isTime(name: string): boolean {
  const text = forTimes(name);
  let left = text;
  for (const { at, end } of timesIn(text)) left = left.slice(0, at) + " ".repeat(end - at) + left.slice(end);
  return left !== text && !/[a-z0-9]/.test(left.replace(/\bthe\b/g, ""));
}

export type Cited = { id: string; at: number; when?: When };
const BREAK = /[,;:()]| [–—-] |—|\b(?:and|but|while|whereas|compared|versus|vs|against|than|with)\b/g;
const COMPARED = /\b(?:from|than|against|versus|vs|compared|usual|usually|average|above|below|over|under|beat|typical|normal)\b/;
const sameDays = (a: When, b: When) => (a.event || b.event ? (a.event ? b.from <= a.from && a.to <= b.to : a.from <= b.from && b.to <= a.to) : a.from === b.from && a.to === b.to);

/**
 * Does every time word fit? `text` is one sentence after forTimes(), `cited`
 * what it points at, in order, and `earlier` what the sentences before did.
 */
export function timesFit(text: string, cited: readonly Cited[], earlier: readonly When[]): boolean {
  // "From A to B" goes forward in time, whatever else it says.
  const at = new Map(cited.map((item) => [`{{${item.id}}}`, item]));
  const pair = (pattern: RegExp, first: number, second: number) => [...text.matchAll(pattern)].map((match) => [at.get(match[first]!), at.get(match[second]!)] as const);
  const pairs = [...pair(/\bfrom (?:\w+ ){0,3}(\{\{\w+\}\})[^,;.{]{0,40} to (?:\w+ ){0,3}(\{\{\w+\}\})/g, 1, 2), ...pair(/\bto (?:\w+ ){0,3}(\{\{\w+\}\})[^;.{]{0,40} from (?:\w+ ){0,3}(\{\{\w+\}\})/g, 2, 1)];
  if (pairs.some(([a, b]) => a?.when && b?.when && a.when.from > b.when.from)) return false;

  const times = timesIn(text);
  if (times.length === 0) return true;
  if (cited.length === 0) return false;

  const breaks = [...text.matchAll(BREAK)].map((match) => match.index);
  const clause = (place: number) => breaks.filter((index) => index < place).length;
  const fits = (time: TimeWord, item: Cited): boolean => {
    // A price or a deal's stage has no days of its own. It holds now.
    if (!item.when) return time.name === "now" || time.name === "today";
    const names = time.compared ? [...item.when.names, ...(item.when.against ?? [])] : item.when.names;
    if (!time.edges.some((edge) => names.includes(edge + time.name))) return false;
    // "The same week" is a week that was already spoken of.
    return !time.points || earlier.length === 0 || earlier.some((other) => sameDays(item.when!, other));
  };

  const owned = new Set<Cited>();
  for (const [i, time] of times.entries()) {
    const here = cited.filter((item) => clause(item.at) === clause(time.at));
    const back = here.findLast((item) => item.at < time.at);
    const next = times[i + 1]?.at ?? Infinity;
    /** Those after the word, up to the next time word if there are any before it. */
    const after = (items: Cited[]) => { const near = items.filter((item) => item.at < next); return near.length > 0 ? near : items; };
    const ahead = cited.filter((item) => item.at > time.at);
    const group = back ? [back]
      : here.length > 0 ? after(here)
        : ahead.length > 0 ? after(ahead.filter((item) => clause(item.at) === clause(ahead[0]!.at)))
          : cited.filter((item) => clause(item.at) === clause(cited.at(-1)!.at));
    // In "last week it fell from A to B", last week is B's.
    const candidates = group.filter((item) => !pairs.some(([a, b]) => a === item && b && group.includes(b)));
    const right = candidates.filter((item) => fits(time, item));
    if (right.length === 0) return false;
    for (const item of right) owned.add(item);
  }
  // "The week before" speaks of one number only. The others in the sentence are read with the same time words, unless they are only compared with. A logged change shows its own date.
  const shared = times.filter((time) => !time.name.endsWith(" before"));
  return shared.length === 0 || cited.every((item, i) => owned.has(item) || !item.when || item.id.startsWith("c")
    || shared.some((time) => fits(time, item) && (!time.points || [...owned].every((other) => !other.when || sameDays(item.when!, other.when))))
    || COMPARED.test(text.slice(i > 0 ? cited[i - 1]!.at : 0, item.at)));
}
