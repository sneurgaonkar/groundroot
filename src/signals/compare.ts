// What really changed between two readings of a page. Lines are compared as a
// set, so moving a line isn't a change. Only simple rules decide what to leave
// out: a rule that guesses could hide a new price.

/** Lines shown of each kind, and letters of each line. */
export const MOST_LINES = 12;
export const LINE_LETTERS = 300;

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
/** Parts of a line that change by themselves. Never a price, a percentage or a plain number. */
const MOVING: RegExp[] = [
  new RegExp(`\\b${MONTH} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}\\b`, "g"), new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? ${MONTH},? \\d{4}\\b`, "g"),
  /\b\d{4}-\d{2}-\d{2}(?:t[\d:.]+z?)?\b/g, /\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]\.?m\b\.?)?/g,
  /\b(?:\d+|an?) (?:seconds?|minutes?|mins?|hours?|days?|weeks?|months?|years?) ago\b/g,
  /(?:©|\(c\)|\bcopyright)[ ©]{0,3}\d{4}(?: ?[-–] ?\d{4})?/g,
  /\b\d[\d.,]{0,15}[km]?\+? (?:views?|visits?|visitors?|downloads?|likes?|followers?|shares?|comments?|reads?|(?:people|users) (?:online|viewing|watching|are (?:online|viewing|watching)))\b/g,
];
const COOKIES = /\bcookies?\b.*\b(?:accept|agree|consent|settings|preferences|polic(?:y|ies)|reject|decline|manage|use)\b|\b(?:accept|agree|consent|settings|preferences|polic(?:y|ies)|reject|decline|manage|uses?)\b.*\bcookies?\b/;
/** A cookie notice is short. In a long text, looking for one would take a very long time. */
const NOTICE_LETTERS = 500;
const BANNER_BUTTON = /^(?:accept|allow|reject|decline|manage)(?: all| necessary| essential)?(?: choices| preferences| settings)?$/;

/** The line as it is compared. Null for a line that says nothing about the page. */
function keyOf(line: string): string | null {
  let key = line.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  if (!/[\p{L}\p{N}]/u.test(key) || (key.length <= NOTICE_LETTERS && COOKIES.test(key)) || BANNER_BUTTON.test(key)) return null;
  for (const pattern of MOVING) key = key.replace(pattern, "~");
  return /[\p{L}\p{N}]/u.test(key) ? key : null;
}
function linesOf(text: string): Map<string, string> {
  const lines = new Map<string, string>();
  for (const line of text.split("\n")) { const key = keyOf(line); if (key !== null && !lines.has(key)) lines.set(key, line.trim()); }
  return lines;
}

export type Reading = { text: string; /** The page is longer than we read, so its end is missing. */ cut: boolean };
export type Difference = { added: string[]; removed: string[]; /** Lines that changed and aren't shown. */ more: number };

/** Null when nothing worth telling changed. */
export function compare(before: Reading, after: Reading): Difference | null {
  const [old, now] = [linesOf(before.text), linesOf(after.text)];
  // A line that seems new may have stood in the part of the old page we never read, and the other way around.
  const added = before.cut ? [] : [...now].flatMap(([key, line]) => (old.has(key) ? [] : [line]));
  const removed = after.cut ? [] : [...old].flatMap(([key, line]) => (now.has(key) ? [] : [line]));
  if (added.length + removed.length === 0) return null;
  const short = (lines: string[]) => lines.slice(0, MOST_LINES).map((line) => (line.length > LINE_LETTERS ? `${line.slice(0, LINE_LETTERS - 1).replace(/\p{Surrogate}$/u, "")}…` : line));
  return { added: short(added), removed: short(removed), more: Math.max(0, added.length - MOST_LINES) + Math.max(0, removed.length - MOST_LINES) };
}
