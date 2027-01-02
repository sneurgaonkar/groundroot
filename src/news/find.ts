// Which sentences of a page could be news about the company, found by plain
// rules: words of one kind of news, the company as the one who did it, a fresh
// day, nobody's name and no orders. The AI only says which of these really are.
import { phrase, sentencesOf, verify, type Packet } from "../ai/verify.ts";
import { unsafe } from "../ask/words.ts";
import type { NewsKind } from "../core/api/news.ts";
import { addDays } from "../core/dates.ts";
import type { Line, NewsPage } from "./page.ts";

/** Older news isn't shown. */
export const NEWS_DAYS = 90;
const SHORTEST = 15, LONGEST = 400, LONGEST_JOB = 90;
/** Tools that say something about how a company sells, whose names mean nothing else. Your approved competitors are added. */
export const JOB_AD_TOOLS = ["HubSpot", "Salesforce", "Pipedrive", "Attio", "Google Analytics", "Google Ads", "PostHog"];

/** A team you serve: a persona in Brain, such as "office manager". */
export type Team = string;
export type About = { company: string; teams: readonly Team[]; tools: readonly string[] };
export type Candidate = { sentence: string; url: string; day: string | null; kinds: NewsKind[]; /** The tool or the team, which stands in the sentence. */ name: string | null };

const MONEY = /\b(?:funding|investment|investors?|series [a-h]|seed|round|financing|million|billion)\b/i;
const PLACE = /\b(?:offices?|locations?|clinics?|sites?|headquarters|hubs?|regions?|markets?|warehouses?|plants?|facilit(?:y|ies)|branch(?:es)?|stores?|countr(?:y|ies)|states?|cent(?:er|re)s?)\b/i;
type Dated = Exclude<NewsKind, "hiring" | "tool">;
const DID: Record<Dated, { verb: RegExp; also?: RegExp }> = {
  funding: { verb: /\b(?:rais(?:es?|ed|ing)|secur(?:es?|ed|ing)|clos(?:es?|ed|ing)|land(?:s|ed))\b/i, also: MONEY },
  product: { verb: /\b(?:launch(?:es|ed|ing)?|introduc(?:es?|ed|ing)|releas(?:es?|ed|ing)|unveil(?:s|ed|ing)?|roll(?:s|ed|ing)? out|now available)\b/i },
  place: { verb: /\b(?:(?:will|to) open|open(?:s|ed|ing)|expand(?:s|ed|ing)?|mov(?:es?|ed|ing)|new (?:office|location|region|headquarters))\b/i, also: PLACE },
  merger: { verb: /\b(?:acquir(?:es?|ed|ing)|acquisition of|merg(?:es?|ed|ing)|buys|bought|has agreed to buy)\b/i },
};
const NOT = /\b(?:not|never|no longer|no plans?|neither|nor|denie[sd]|rumou?rs?|could|might|may(?! \d)|would|if|canceled|cancelled|postponed)\b|n['’]t\b|\?/i;
/** A headline without a subject is about whoever's page it is. */
const NO_SUBJECT = /^(?:new|now|opening|introducing|launching|announcing|expanding|raising|series)\b/i;

// --- Names of people ---

const TITLED = /\b(?:mr|mrs|ms|dr|prof)\.? \p{Lu}|\b(?:c[efmot]o|coo|co-?founders?|founders?|president|chair(?:man|woman|person)?|vice president|vp|chief \p{L}+ officer|directors?|head of \p{L}+|managing partner)\b/iu;
const SPOKE = /\b(?:said|says|told|according to|joins|joined|appoint(?:s|ed)|promot(?:es|ed)|welcomes|welcomed|retires|retired|hires|hired|steps down|founded by)\b/i;
const FIRMS = "Ventures|Capital|Partners|Fund|Group|Bank|Holdings|Investments|Equity|Health|Labs|Software|Systems|Technologies|Inc|LLC|Ltd|Company|Series";
const PAIR = /(?<![\p{L}-])(\p{Lu}[\p{Ll}'’-]+) (?:\p{Lu}\. )?(\p{Lu}[\p{L}'’-]+)/gu;
/** What may stand before two words with capitals that are no person: a place, or what was launched or bought. */
const BEFORE = /(?:\b(?:in|at|to|near|from|across|into|of|launch\p{L}*|introduc\p{L}*|releas\p{L}*|unveil\p{L}*|acquir\p{L}*|buys?|bought|merg\p{L}* with|called|named|the|our|its|a|an|new)|^)\s*$/iu;
/** Better one piece of news too few than one person's name too many. */
export function namesSomeone(sentence: string, { company, tools }: About): boolean {
  if (TITLED.test(sentence) || SPOKE.test(sentence)) return true;
  const rest = [company, ...tools].reduce((text, name) => text.replace(phrase(name), (found) => found.toLowerCase()), sentence);
  const words = rest.match(/\p{L}+/gu) ?? [], big = words.filter((word) => /^\p{Lu}/u.test(word)).length;
  // In a headline every word may have a capital. There the other rules and the AI have to do.
  if (big > words.length / 2) return /\b(?:[Bb]y|[Ww]ith) \p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+/u.test(rest) && !new RegExp(`\\b(?:${FIRMS})\\b`).test(rest);
  return [...rest.matchAll(PAIR)].some((found) => {
    const before = rest.slice(0, found.index);
    return !new RegExp(`^(?:${FIRMS})$`).test(found[2]!) && !(before.trim() !== "" && BEFORE.test(before));
  });
}

// --- Candidates ---

/** "Fernhollow Clinics, Inc." is "Fernhollow" on its own page. */
export function callsItself(company: string): RegExp {
  const name = company.replace(/,? (?:inc|llc|ltd|corp|co|gmbh|plc)\.?$/i, "").trim(), [word = ""] = name.split(" ");
  const names = [name, ...(word.length >= 5 && word !== name ? [word] : [])].map((one) => phrase(one).source);
  return new RegExp(`${names.join("|")}|\\b(?:we|our)\\b`, "iu");
}
const words = (text: string): string[] => (text.toLowerCase().match(/\p{L}{2,}/gu) ?? []).map((word) => word.replace(/(?:ies|y)$/, "i").replace(/s$/, ""));
/** Every word of the team's name stands in the job's title. */
const teamIn = (title: string, teams: readonly Team[]): Team | null => { const there = new Set(words(title)); return teams.find((team) => words(team).every((word) => there.has(word))) ?? null; };

const isFresh = (day: string | null, today: string): day is string => day !== null && day <= today && day >= addDays(today, -NEWS_DAYS);
const starts = (sentence: string) => /^["“(]?[\p{Lu}\p{N}]/u.test(sentence);

/** News pages and articles. Each needs a day that stands on the page. */
export function newsOn({ url, lines }: NewsPage, about: About, today: string): Candidate[] {
  const itself = callsItself(about.company);
  // Whole sentences before headlines, because they say more about the same thing.
  return lines.toSorted((a, b) => Number(a.level > 0) - Number(b.level > 0)).flatMap((line) => (isFresh(line.day, today) && !unsafe(line.text) ? sentencesOf(line.text).map((text) => text.trim()) : []).flatMap((sentence): Candidate[] => {
    if (sentence.length < SHORTEST || sentence.length > LONGEST || !starts(sentence) || NOT.test(sentence) || namesSomeone(sentence, about)) return [];
    // "We launched in 2011" is a look back.
    if ([...sentence.matchAll(/\b(?:19|20)\d\d\b/g)].some(([year]) => year < line.day!.slice(0, 4))) return [];
    const who = itself.exec(sentence)?.index ?? (line.level > 0 && NO_SUBJECT.test(sentence) ? 0 : -1);
    if (who < 0) return [];
    const kinds = (Object.keys(DID) as Dated[]).filter((kind) => {
      const { verb, also } = DID[kind], at = verb.exec(sentence)?.index ?? -1;
      // Whoever does it comes first: "Harborlight buys Fernhollow's old office" is about someone else.
      return at >= 0 && (who <= at || NO_SUBJECT.test(sentence)) && (!also || also.test(sentence));
    });
    return kinds.length > 0 ? [{ sentence, url, day: line.day, kinds, name: null }] : [];
  }));
}

/** Careers pages and job ads. A job that is open today is news of today, so it needs no day of its own. */
export function jobsOn({ url, lines }: NewsPage, about: About, isAd: boolean): Candidate[] {
  const isTitle = (line: Line, i: number) => line.text.length <= LONGEST_JOB && !/[.!?:]$/.test(line.text) && (line.linked || (isAd && line.level > 0 && lines.findIndex((one) => one.level > 0) === i));
  return lines.flatMap((line, i): Candidate[] => {
    if (unsafe(line.text)) return [];
    const team = isTitle(line, i) ? teamIn(line.text, about.teams) : null;
    // "Assistant to" and two capitals is a job for one person, by name.
    if (team) return NOT.test(line.text) || SPOKE.test(line.text) || /\bto \p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+/u.test(line.text) ? [] : [{ sentence: line.text, url, day: null, kinds: ["hiring"], name: team }];
    if (!isAd) return [];
    return sentencesOf(line.text).map((text) => text.trim()).flatMap((sentence): Candidate[] => {
      const tool = about.tools.find((name) => phrase(name, "u").test(sentence));
      return tool && sentence.length >= SHORTEST && sentence.length <= LONGEST && !NOT.test(sentence) && !namesSomeone(sentence, about) ? [{ sentence, url, day: null, kinds: ["tool"], name: tool }] : [];
    });
  });
}

/** The line above the sentence. Code writes it, so the AI has no words on the page. */
export const titleOf = (kind: NewsKind, name: string | null): string => ({
  funding: "New funding", product: "New product", place: "New office or region", merger: "A merger or a purchase", hiring: `New job in a team you serve: ${name}`, tool: `A job ad names ${name}`,
})[kind];

/** The last look before something is kept: the sentence stands on the page as it was read, and the verifier finds nothing wrong. */
export function holds({ sentence, kinds, name }: Candidate, kind: NewsKind, { lines }: NewsPage, company: string): boolean {
  if (!kinds.includes(kind) || !lines.some((line) => line.text.includes(sentence))) return false;
  const packet: Packet = { facts: {}, quotes: { q1: { company, text: sentence } }, changes: {} };
  if (name) packet.facts.f1 = { label: "Name in the sentence", shown: name };
  return verify(`${titleOf(kind, name && "{{f1}}")}. ${company} wrote {{q1}}`, packet, { grades: ["said"] }).length === 0;
}
