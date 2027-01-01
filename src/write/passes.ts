// The parts of the quality check that need no AI: words that carry nothing,
// phrases that readers have come to know from machines, and blanks. Each comment
// holds the exact words of the draft, so the page can show them in the text.
import { sentencesIn } from "../ai/claims.ts";
import type { GRADES } from "../core/api/write.ts";

export type Pass = "filler" | "machine" | "buyer" | "stop";
export type Grade = (typeof GRADES)[number];
export type Comment = { pass: Pass; grade: Grade; quote: string; note: string };

/** What it is, and what to write in its place. No place means: cut it. */
const FILLER: [RegExp, string | null][] = [
  [/\bin order to\b/i, "to"], [/\b(?:due to|in light of|given) the fact that\b/i, "because"], [/\bin the event (?:that|of)\b/i, "if"],
  [/\bat (?:this|the present) (?:point|moment) in time\b|\bat the present time\b/i, "now"], [/\bon a (?:daily|weekly|monthly|regular) basis\b/i, "how often, in one word"],
  [/\b(?:has|have|had) the ability to\b|\b(?:is|are) able to\b/i, "can"], [/\bfor the purposes? of\b/i, "to or for"], [/\bwith (?:regard|respect) to\b|\bin (?:terms|regards?) (?:of|to)\b|\bwhen it comes to\b/i, "the subject itself"],
  [/\ba (?:wide|broad|vast) (?:range|variety|array|selection) of\b|\ba (?:number|variety|multitude|plethora|host) of\b/i, "how many, or which ones"],
  [/\b(?:it is|it's|it should be) (?:also )?(?:important|worth|crucial|essential|good) (?:to (?:note|remember|mention|know|understand|keep in mind)|noting|mentioning|remembering)(?: that)?/i, null],
  [/\bneedless to say\b|\bit goes without saying(?: that)?|\bas (?:you may know|we all know|mentioned (?:above|before|earlier))\b/i, null], [/\bat the end of the day\b|\bwhen all is said and done\b|\ball things considered\b/i, null],
  [/\bthe fact of the matter is\b|\bas a matter of fact\b|\bthe truth is\b|\blet's face it\b/i, null], [/\bfirst and foremost\b|\blast but not least\b|\beach and every\b/i, "one plain word"],
  [/\bplease (?:do not|don't) hesitate to\b|\bfeel free to\b/i, null], [/\bI (?:just )?wanted to (?:reach out|take a moment|let you know|follow up|check in)\b|\bjust (?:checking in|circling back|touching base|following up)\b/i, "the reason you write"],
];
const WEAK = /\b(?:very|really|quite|basically|actually|literally|simply|truly|extremely|incredibly|absolutely)\s+\w+/i;

const MACHINE: [RegExp, string][] = [
  [/\bin (?:today's|our|an?|the) (?:\w+[- ]){0,3}(?:fast[- ]paced|ever[- ](?:changing|evolving)|digital|modern|competitive|dynamic) (?:\w+ )?(?:world|landscape|environment|age|era|market(?:place)?)\b/i, "An opening that fits every text. Start with what happens to your reader."],
  [/\bit(?:'s| is) not (?:just|only|merely|simply) (?:about )?[^.!?\n]{2,60}[,;—–-]+ ?it(?:'s| is)\b|\bnot (?:just|only) [^.!?\n]{2,40}, but (?:also )?\b/i, "\"Not just this, but that\" is a pattern people skip. Say the second half alone."],
  [/\b(?:unlock|unleash|supercharge|elevate|empower|revolutioni[sz]e|streamline|leverage|harness|turbocharge|transform)(?:s|d|ing|ed)?\b(?! (?:the (?:door|phone|screen)))/i, "A big verb that shows nothing. Say what a person does differently."],
  [/\b(?:seamless(?:ly)?|robust|cutting[- ]edge|state[- ]of[- ]the[- ]art|game[- ]chang(?:er|ing)|next[- ]level|best[- ]in[- ]class|holistic|transformative|groundbreaking|unparalleled|effortless(?:ly)?)\b/i, "A word that praises and doesn't describe. Give the detail that would prove it."],
  [/\b(?:delve|dive deep|deep dive|let's (?:dive|explore|unpack)|look no further|say goodbye to|imagine a world|picture this)\b/i, "A phrase readers know from machines. Go straight to the point."],
  [/\b(?:a testament to|rich tapestry|ever[- ]evolving|the world of|navigat(?:e|ing) the (?:complex\w*|challeng\w*|landscape)|plays? an? (?:crucial|vital|pivotal|key) role)\b/i, "Grand and empty. Say it as you would across a table."],
  [/\bwhether you(?:'re| are) [^.!?\n]{3,80}\bor\b/i, "Speaking to everyone reaches nobody. Pick the reader you want."],
  [/(?:^|[.!?]\s+)(?:The (?:best part|result|catch|kicker|bottom line|takeaway)|But here's the (?:thing|catch)|Sound familiar)\s*[?:]/m, "A drum roll. Leave it out and say the next thing."],
  [/\b(?:in conclusion|in summary|to sum up|ultimately|moreover|furthermore|additionally)\b,?/i, "A word from a school essay. The text holds together without it."],
];
const BEATS = /\bNot [^.!?\n]{1,40}\. Not [^.!?\n]{1,40}\. (?:Just|Only) [^.!?\n]{1,60}\./g;
const PICTURE = /\p{Extended_Pictographic}/u;
const LONG = 35;
const MOST_QUOTE = 220;

/** A part of the text around what was found: the sentence, or if that is long, the words next to it. */
function around(sentence: string, from: number, to: number): string {
  if (sentence.length <= MOST_QUOTE) return sentence;
  const room = Math.max(0, Math.floor((MOST_QUOTE - (to - from)) / 2));
  const before = sentence.indexOf(" ", Math.max(0, from - room)), after = sentence.lastIndexOf(" ", to + room);
  return sentence.slice(from <= room ? 0 : before < from ? before + 1 : from, to + room >= sentence.length ? sentence.length : after > to ? after : to).trim();
}

export const BLANK = /\[[^\]\n]+\](?!\()|\{\{[^}\n]*\}\}/g;
export const blanksIn = (text: string): string[] => [...text.matchAll(BLANK)].map((match) => match[0]);

/** `theirs` are customers' exact words, which nobody may polish. `avoid` are the words that the writer never uses. */
export function codeComments(text: string, { theirs = [], avoid = [] }: { theirs?: readonly string[]; avoid?: readonly string[] } = {}): Comment[] {
  const found: Comment[] = [];
  const add = (one: Comment) => { if (!found.some((other) => other.pass === one.pass && other.quote === one.quote && other.note === one.note)) found.push(one); };
  // As long as the words are, so that places stay right.
  const withoutTheirs = (part: string) => theirs.reduce((left, words) => (words ? left.replaceAll(words, " ".repeat(words.length)) : left), part);
  let openings: { word: string; text: string }[] = [];
  for (const { text: sentence, heading } of sentencesIn(text)) {
    const own = withoutTheirs(sentence);
    const mark = (pass: Pass, grade: Grade, pattern: RegExp, note: (words: string) => string) => {
      const match = pattern.exec(own);
      if (match && match[0].trim() !== "") add({ pass, grade, quote: around(sentence, match.index, match.index + match[0].length), note: note(match[0].trim()) });
    };
    for (const [pattern, better] of FILLER) mark("filler", "should", pattern, (words) => (better === null ? `Cut "${words}". Nothing is lost.` : `"${words}" takes room. Write ${/^[a-z]+$/.test(better) ? `"${better}"` : better}.`));
    mark("filler", "small", WEAK, (words) => `Try "${words}" without its first word.`);
    if (!heading && (own.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu)?.length ?? 0) > LONG) add({ pass: "filler", grade: "should", quote: around(sentence, 0, 0), note: "This sentence is long. Break it where you would take a breath." });
    for (const [pattern, note] of MACHINE) mark("machine", "should", pattern, (words) => `"${words.length > 60 ? `${words.slice(0, 57)}…` : words}": ${note}`);
    if (/!/.test(own)) add({ pass: "machine", grade: "small", quote: around(sentence, own.indexOf("!"), own.indexOf("!") + 1), note: "The exclamation mark shouts. A period does." });
    mark("machine", "small", PICTURE, () => "Leave out the little picture, unless this person always uses them.");
    if ((own.match(/—|\s–\s/g)?.length ?? 0) > 1) add({ pass: "machine", grade: "small", quote: around(sentence, own.search(/—|\s–\s/), own.search(/—|\s–\s/) + 1), note: "More than one dash in a sentence reads like a machine. Use a period or a comma." });
    for (const word of avoid) mark("machine", "should", new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu"), (words) => `"${words}" is on the list of words that this person never uses.`);
    const word = /^\W*([\p{L}']+)/u.exec(own)?.[1]?.toLowerCase();
    openings = !heading && word && openings.at(-1)?.word === word ? [...openings, { word, text: sentence }] : word ? [{ word, text: sentence }] : [];
    if (openings.length === 3) add({ pass: "machine", grade: "small", quote: around(sentence, 0, 1), note: `Three sentences in a row start with "${openings[0]!.text.match(/[\p{L}']+/u)![0]}". Begin one of them another way.` });
  }
  for (const [beats] of withoutTheirs(text).matchAll(BEATS)) add({ pass: "machine", grade: "should", quote: beats, note: "Three short beats in a row sound like a machine. Make one sentence of them." });
  for (const blank of new Set(blanksIn(text))) add({ pass: "buyer", grade: "must", quote: blank, note: "This blank is still open. Your reader would see it." });
  return found;
}

/** The words of a comment as they really stand in the text, or null. Quotation marks, spaces and bold stars may differ. */
export function findQuote(text: string, quote: string): string | null {
  const wanted = quote.trim();
  if (wanted.length < 8 || wanted.length > 600) return null;
  if (text.includes(wanted)) return wanted;
  const bare = wanted.replace(/^["“”'‘’]+|["“”'‘’]+$/g, "").replace(/…$|\.\.\.$/, "").trim();
  if (bare.length < 8) return null;
  const pattern = [...bare].map((sign) => (/\s/.test(sign) ? "\\s" : /["“”]/.test(sign) ? "[\"“”]" : /['‘’]/.test(sign) ? "['‘’]" : /[-‐‑–—]/.test(sign) ? "[-‐‑–—]" : sign === "*" ? "" : `${sign.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*{0,2}`)).join("").replace(/(?:\\s)+/g, "\\s+\\*{0,2}");
  return new RegExp(pattern, "iu").exec(text)?.[0] ?? null;
}
