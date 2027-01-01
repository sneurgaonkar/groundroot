// The soft side of verify.ts, for drafts that people edit. It reads finished
// text, without anything the AI said about its sources, and looks at each
// sentence that states a number, a customer, a proof or a comparison. If an
// approved fact, a number or a cleared quote says the same, the sentence is
// linked to it. If not, it is marked, with a reason. Nothing is refused.
//
// It compares words, not meaning. It can miss a claim made in unusual words,
// and mark one that a person would accept. Both are measured in evals.
import { CAPITALS, NUMBERS, phrase, plain } from "./verify.ts";

export type Evidence = {
  id: string; text: string;
  /** More words it is known by, such as a fact's short name. */
  also?: string;
  /** The competitor it is about. Then it says nothing about us, and nothing about another one. */
  about?: string;
};
export type ClaimSources = {
  /** Our own company's name. Repeating it proves nothing. */
  us: string;
  facts: readonly Evidence[];
  /** Drafts of facts. They back nothing, but they explain a missing source. */
  waiting: readonly Evidence[];
  quotes: readonly { id: string; company: string; text: string }[];
  /** What the person typed for this draft. It settles names, dates and times, and never a result. */
  typed: string;
  /** Names from the database that turn up in the text. */
  knownNames: readonly string[];
};
export type ClaimKind = "number" | "quote" | "customer" | "competitor" | "comparison" | "proof" | "name" | "story";
/** `why` is null when it has a source. */
export type Claim = { start: number; end: number; text: string; kind: ClaimKind; why: string | null; from: string[] };

export const WHY: Record<ClaimKind, string> = {
  number: "No approved fact has this number.",
  quote: "These aren't, word for word, the words of a quote marked safe to use.",
  customer: "It says something about customers that no approved fact or cleared quote says.",
  competitor: "It says more about a competitor than your approved facts do.",
  comparison: "It says you are better or the only one, and no approved fact backs that.",
  proof: "It promises a result or a feature that no approved fact backs.",
  name: "It names someone who isn't in your approved facts or cleared quotes.",
  story: "It tells something that the person didn't approve as their story.",
};
const WAITING = "A draft in the Brain says this, but nobody has approved it yet.";
const TYPED = "Only your own answer says this. No approved fact does.";

// --- Words ---

const FILLER = new Set("a an and are as at be been but by can could did do does for from get gets give go going had has have having here how if in into is it its just kind let like lot made make makes many may might more most much must my need needs next no not now of off on once one only or other our out over own per really s same see should so some still such t take takes than that the their them then there these they thing things this those through to too under until up us use used uses using very via want wants was way we well were what when where which while who whole why will with without won would yes yet you your also already always any anyone back because become before after about around both each either else enough even ever every everyone few first keep keeps know last least less look looks never nothing right say says show shows simply something sure tell tells think ask asks asked today together try turn while work works working find finds help helps people person team teams company companies business day days week weeks month months year years time times unlike versus vs compared against whereas".split(" "));
/** "filled", "fills" and "filling" are one word here. */
export const stem = (word: string): string => {
  let cut = word.replace(/'s$|'$/, "");
  if (cut.length > 4) cut = cut.replace(/ies$/, "y").replace(/(?:sses)$/, "ss").replace(/(?<=[^s])s$/, "").replace(/(?:ing|ed)$/, "").replace(/([b-df-hj-km-np-rtv-z])\1$/, "$1");
  else if (cut.length === 4) cut = cut.replace(/(?<=[^sui])s$/, ""); // "gaps", and not "plus"
  return cut.length > 3 ? cut.replace(/e$/, "") : cut;
};
export const allWords = (text: string): string[] => plain(text).replace(/[_/–—-]/g, " ").match(/[a-z][a-z']*|\d[\d,.]*/g) ?? [];
export const stemsOf = (text: string): Set<string> => new Set(allWords(text).filter((word) => /^[a-z]/.test(word) && word.length > 1 && !FILLER.has(word)).map(stem));

// --- Numbers ---

const SMALL: Record<string, number> = Object.fromEntries([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((word, i) => [word, i] as const),
  ..."twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((word, i) => [word, (i + 2) * 10] as const),
]);
const TIMES: Record<string, number> = { hundred: 100, thousand: 1_000, k: 1_000, million: 1_000_000, m: 1_000_000, billion: 1_000_000_000 };
const SPELLED = `(?:${Object.keys(SMALL).filter((word) => word !== "one" && word !== "zero").join("|")})(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?`;
const NUMBER = new RegExp(`([$€£])?\\s?(\\d[\\d,]*(?:\\.\\d+)?|\\b${SPELLED}\\b)(?:[ -]?(k|m|hundred|thousand|million|billion)\\b)?(\\s?%|[ -]?percent\\b|[ -]?per cent\\b|x\\b| dollars?\\b| points?\\b)?`, "g");
type Amount = { value: number; unit: string; start: number; end: number; before: string; after: string };

export function amountsIn(text: string): Amount[] {
  const lower = plain(text);
  return [...lower.matchAll(NUMBER)].flatMap((match) => {
    const [, sign, digits, times, mark] = match;
    const spelled = digits!.split(/[ -]/).map((word) => SMALL[word]);
    const value = /^\d/.test(digits!) ? Number(digits!.replace(/[,.]+$/, "").replaceAll(",", "")) : spelled.reduce<number>((sum, item) => sum + (item ?? 0), 0);
    if (!Number.isFinite(value)) return [];
    const unit = sign ?? (!mark ? "" : /dollar/.test(mark) ? "$" : /%|per ?cent/.test(mark) ? "%" : mark.trim());
    const next = lower.slice(match.index + match[0].length), prior = lower.slice(0, match.index);
    // "30 to 250 staff": what is counted stands after the second number.
    const counted = /^(?:[-–—\s]*(?:to|or|and|through|more|fewer|less|new|full|whole|extra)\b|[\s\d,.–—-])*\s*([a-z][a-z']*)/.exec(next)?.[1] ?? "";
    return [{ value: value * (times ? TIMES[times]! : 1), unit, start: match.index, end: match.index + match[0].length, before: stem(/([a-z']+)[^a-z]*$/.exec(prior)?.[1] ?? ""), after: stem(counted) }];
  });
}
const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|januar|februar|march|april|june|jul|august|septemb|octob|novemb|decemb)/;
const isWhen = (amount: Amount, text: string): boolean =>
  MONTH.test(amount.before) || MONTH.test(amount.after) || (amount.value >= 1990 && amount.value <= 2100 && amount.unit === "") || /^(?:am|pm|a\.m|p\.m|o'clock|:\d\d)/.test(plain(text).slice(amount.end).trimStart()) || /\d:$/.test(text.slice(0, amount.start));
const LASTS = /^(?:second|minut|hour|day|week|month|quart|year)s?$/;
/** "At six", "before 9": a time of day in a story. */
const isClock = ({ value, unit, before, after }: Amount): boolean => unit === "" && value <= 12 && /^(?:at|by|until|till|before|after|around|since)$/.test(before) && /^(?:|in|on|the|and|or|sharp|when)$/.test(after);
// Counting our own points, steps and minutes of a meeting says nothing about the product.
const COUNTED = /^(?:reason|step|question|point|part|option|sentenc|lin|tip|idea|post|subject|choic|item|bullet|version|heading|title|answ|email|word|paragraph|thought|messag|check|topic|vendor|slot|interview|quot|open|short|quick|simpl|thing|way)/;
const ORDERED = /^(?:step|question|option|part|version|day|week|month|phas|email|post|tip|reason|slid|point|stage|no|number)$/;
const MEETING = /\b(?:\d+|ten|fifteen|twenty|thirty)[ -]?minutes?\b[^.!?]{0,30}\b(?:call|chat|demo|talk|walkthrough|tour|conversation|look|meeting|slot)\b|\b(?:call|chat|demo|talk|walkthrough|tour|conversation|meeting)s?\b[^.!?]{0,20}\b(?:\d+|ten|fifteen|twenty|thirty)[ -]?minutes?\b|\b(?:have|spare|free|got|worth|for) (?:about |just |only )?(?:\d+|ten|fifteen|twenty|thirty) minutes?\b/;

// --- What makes a sentence a claim ---

/** Results and offers. The word itself has to stand in the source too. */
const PROOF = /\b(?:sav(?:e|es|ed|ing|ings)|cuts?|cutting|reduc(?:e|es|ed|ing|tion)|lower(?:s|ed|ing)?|slash(?:es|ed|ing)?|increas(?:e|es|ed|ing)|boost(?:s|ed|ing)?|improv(?:e|es|ed|ing|ement)|eliminat(?:e|es|ed|ing)|prevent(?:s|ed|ing)?|guarantee(?:s|d)?|proved|proven|certifi(?:ed|cation)|complian(?:t|ce)|hipaa|soc|gdpr|iso|award(?:s|ed)?|award-winning|secure|encrypt(?:s|ed|ion)|trusted|rated|ranked|integrat(?:e|es|ed|ion|ions)|sync(?:s|ed|ing)?|refund(?:s|ed|able)?|discount(?:s|ed)?|unlimited|faster|fastest|instant(?:ly)?|automatic(?:ally)?|doubl(?:e|es|ed|ing)|tripl(?:e|es|ed|ing)|halv(?:e|es|ed|ing))\b/g;
const OFFER = /\b(?:free (?:trial|plan|setup|training|month|support|migration)|money[ -]back|no (?:setup fees?|contracts?|credit card|commitment|hidden (?:fees|costs)|long[ -]term)|cancel (?:any ?time|whenever)|around the clock|24\/7|round[ -]the[ -]clock|never (?:miss|lose|worry|overpay|scramble|run short|pay)|works with your|connects? (?:to|with) your|in minutes|in seconds|overnight|risk[ -]free|years of experience|decades?)\b/;
/** A goal isn't a claim: "if you want to cut overtime". Nor is advice on what not to say, or a seat in a webinar. */
const NOT_PROOF = /\b(?:don't|do not|never) (?:promise|offer|mention|claim|say)\b[^.!?]*|\b(?:want(?:s|ed)?|try|tries|trying|look(?:s|ing)?|hop(?:e|es|ing)|need(?:s|ed)?|would like|asked?|aim(?:s|ing)?|goal is|plan(?:s|ning)?) to (?:\w+ )?(?:sav|cut|reduc|lower|increas|improv|eliminat|prevent|integrat|sync)\w*|\bsav(?:e|ed|ing) (?:your|my|a|the|this|you a) (?:seat|spot|place|date|post|email|page)\b|\bcut(?:s|ting)? (?:short|off|out|it|corners)\b/g;
/** Saying that someone else suits a buyer better hurts nobody. */
const CONCEDES = /\b(?:the |a )?(?:better|right|best|good|stronger|safer) (?:choice|fit|pick|option|match)\b/g;
/** What we will do next is for the person to say: "I'll send the price for 60 people", "the 60-person price". */
const PROMISE = /\b(?:i|we)(?:'ll| will)\b|-person (?:price|quote|proposal)\b|\b(?:price|quote|proposal) for\b/;
/** The word itself has to stand in the source: "the best", "easier". */
const SUPERIOR = /\b(?:(?:better|faster|easier|cheaper|simpler|smarter|quicker|safer|bigger|clearer|stronger|\w{3,}ier) than|(?:more|less) \w+ than|the only|only (?:tool|software|platform|vendor|product|company|one)|the best(?! (?:time|way|place|fit|moment|person|case|day))|best[ -]in[ -]class|(?:industry|market)[ -]lead(?:ing|er)|leading|world[ -]class|unmatched|unbeatable|unrivaled|number one|the (?:fastest|easiest|cheapest|simplest|largest|biggest|safest|smartest|most))\b/;
const OTHERS = /\b(?:unlike|versus|vs|compared (?:to|with)|most (?:\w+s|software)|no other|other (?:tools|vendors|software|products|platforms|systems|companies)|competitors?)\b/;
const CUSTOMER = /\b(?:our|these|many|most|hundreds of|thousands of|dozens of|existing|current|happy|other|some) (?:\w+ )?(?:customers?|clients?|users?|subscribers?)\b|\b(?:customers?|clients?|users?) (?:\w+ )?(?:said|say|says|tells?|told|loves?|reports?|sees?|saw|chose|chooses?|trusts?|found|finds?|gets?|saved?|cut|switched|switch|rely|prefer|like|spend|pay)\b|\b(?:a|one|another) (?:\w+ ){0,3}(?:customer|client|user)\b(?! (?:who|quote|story|asks?|calls?|names?|says yes))|\b\w+s (?:love|trust|swear by|rely on|choose|pick|switched to|prefer|rave about) (?:us|it|our|this)\b|\bcase stud(?:y|ies) shows?\b|\b(?:studies|research|surveys?|statistics|experts|analysts) (?:show|say|find|suggest|agree|prove)s?\b/;

/** Subject lines and titles in quotation marks are ours if nothing follows them, such as who says so. Elsewhere, long words in quotation marks are read as a customer's. */
const OWN_WORDS = /\b(?:subject|titles?|headlines?|first lines|button)\b/i;

/** A sentence for the person who writes, or a question, states less. */
const ASKS = /\?["”)*_\s]*$/;
const THEM = /\b(?:they|their|them|it|its)\b/;
const OURS = /\b(?:we|our|us|ours)\b/;

type Known = Evidence & { stems: Set<string>; amounts: Amount[] };
const known = (item: Evidence): Known => { const whole = `${item.text} ${item.also ?? ""}`; return { ...item, stems: stemsOf(whole), amounts: amountsIn(item.text) }; };

/** Every sentence of a text in light Markdown, with its place. Marks at the start of a line aren't part of it. */
export function* sentencesIn(text: string): Generator<{ start: number; text: string; heading: boolean }> {
  let at = 0;
  for (const line of text.split("\n")) {
    const mark = /^\s*(?:(#{1,6})\s+|[-*+]\s+|\d{1,2}[.)]\s+|>\s?)*/.exec(line)![0];
    const heading = /^\s*#/.test(line);
    let from = mark.length;
    for (const part of line.slice(mark.length).split(/(?<=[.!?]["”')*_]*)(\s+)/)) {
      if (part.trim() !== "") yield { start: at + from, text: part.trimEnd(), heading };
      from += part.length;
    }
    at += line.length + 1;
  }
}

/** Blanks for the writer, such as "[Your name]", say nothing yet. With a number inside they do. */
const COVER = "\uE000";
const withoutBlanks = (text: string): string => text.replace(/\[[^\]\n]*\]/g, (blank) => (/\d/.test(blank) ? blank : " ".repeat(blank.length)));

export function findClaims(text: string, sources: ClaimSources): Claim[] {
  const facts = sources.facts.map(known), waiting = sources.waiting.map(known);
  const rivals = [...new Set([...facts, ...waiting].flatMap((item) => item.about ?? []))];
  const own = new Set(allWords(sources.us).map(stem));
  const typed = known({ id: "", text: sources.typed });
  const quotes = [...sources.quotes].sort((a, b) => b.text.length - a.text.length);
  const allowedNames = new Set([sources.us, sources.typed, ...sources.facts.flatMap((item) => [item.text, item.about ?? ""]), ...sources.quotes.map((quote) => quote.company)].flatMap(allWords).map(stem));
  const namesText = plain([sources.us, sources.typed, ...sources.facts.map((item) => item.text), ...sources.quotes.map((quote) => quote.company)].join("\n"));

  // Cleared words are true as they stand, so they are covered up. What is left around them is ours.
  let covered = withoutBlanks(text);
  const places: { id: string; from: number; to: number }[] = [];
  for (const { id, text: words } of quotes) {
    for (let at = covered.indexOf(words); words !== "" && at >= 0; at = covered.indexOf(words, at + words.length)) {
      places.push({ id, from: at, to: at + words.length });
      covered = covered.slice(0, at) + COVER.repeat(words.length) + covered.slice(at + words.length);
    }
  }

  const claims: Claim[] = [];
  const headings = [...text.matchAll(/^#{1,6}\s+(.*)$/gm)].map((match) => plain(match[1]!));
  let ownWords = false;
  let rival: string | null = null; // who "they" are, in a list about one competitor
  for (const sentence of sentencesIn(covered)) {
    const end = sentence.start + sentence.text.length;
    if (sentence.heading) { rival = null; ownWords = OWN_WORDS.test(sentence.text); }
    const add = (kind: ClaimKind, why: string | null, from: readonly string[] = []) => claims.push({ start: sentence.start, end, text: text.slice(sentence.start, end), kind, why, from: [...new Set(from)] });
    const said = places.filter((place) => place.from < end && place.to > sentence.start).map((place) => place.id);
    const left = sentence.text.replaceAll(COVER, " ");
    const typedQuote = !(ownWords && /["”]\W*$/.test(left)) && [...left.replace(/[“”„«»]/g, '"').matchAll(/"([^"]*)"/g)].map((match) => match[1]!.trim()).some((part) => allWords(part).length >= 4 && !/\?$/.test(part) && !headings.includes(plain(part)) && !sources.facts.some((fact) => plain(fact.text).includes(plain(part).replace(/[.,!]$/, ""))));

    const low = plain(left).replace(/[*_`]/g, " ");
    const named = rivals.filter((name) => phrase(plain(name), "u").test(low));
    if (named.length > 0) rival = named.length === 1 ? named[0]! : null;
    const isQuestion = ASKS.test(left);
    const mine = OURS.test(low) || phrase(plain(sources.us), "u").test(low);
    const subject = named.length > 0 ? named : rival !== null && THEM.test(low) && !mine ? [rival] : [];
    /** Whose facts may back it: a competitor's only where the text is about them. */
    const fits = (item: Evidence) => item.about === undefined || named.includes(item.about) || (named.length === 0 && rival === item.about && !mine);
    const stems = new Set([...stemsOf(low)].filter((word) => !own.has(word) && !rivals.some((name) => allWords(name).map(stem).includes(word))));

    const backing: string[] = [];
    const open: [ClaimKind, string][] = [];
    const no = (kind: ClaimKind, from: readonly Known[] = []) => open.push([kind, from.length > 0 ? WAITING : WHY[kind]]);

    // 1. Numbers.
    const amounts = amountsIn(low);
    for (const [i, amount] of amounts.entries()) {
      if (amount.unit === "" && (COUNTED.test(amount.after) || ORDERED.test(amount.before))) continue;
      if (isClock(amount)) continue;
      if (amount.value === 2 && amount.unit === "" && amount.before === "the") continue; // "The two plans" points back at what was said.
      if (MEETING.test(low) && amount.unit === "" && /^minut/.test(amount.after)) continue;
      const matches = (item: Known) => holds(item, amounts, i, stems, low);
      const from = facts.filter((item) => fits(item) && matches(item));
      if (from.length > 0) backing.push(closest(from, stems).id);
      else if (typed.amounts.some((other) => other.value === amount.value)) { if (!isWhen(amount, low) && !(PROMISE.test(low) && amount.unit === "")) open.push(["number", TYPED]); }
      else no("number", waiting.filter(matches));
    }
    // Shares and multiples in words have to stand in the same fact, as they are.
    const spelled = low.replace(new RegExp(NUMBER), (found) => " ".repeat(found.length)).replace(/\b(?:second|seconds|one|single)\b/g, " ");
    for (const pattern of NUMBERS) {
      const found = pattern.exec(spelled)?.[0];
      if (!found || (Object.hasOwn(SMALL, found.split(/[ -]/)[0]!)) || /^(?:a|an) (?:couple|pair)$|^(?:handful|half an?|halfway|double[- ]check)$|^percent$|^double$/.test(found)) continue;
      const matches = (item: Known) => plain(item.text).includes(found) && [...stems].some((word) => item.stems.has(word));
      const from = facts.filter((item) => fits(item) && matches(item));
      if (from.length > 0) backing.push(closest(from, stems).id);
      else no("number", waiting.filter(matches));
    }

    const counted = backing.length > 0;

    // 2. Someone else's words, and names.
    if (typedQuote) no("quote");
    backing.push(...said);
    const strangers = sources.knownNames.some((name) => phrase(plain(name), "u").test(low) && !phrase(plain(name), "u").test(namesText));
    if (strangers) no("customer");
    else if (!sentence.heading && hasUnknownName(left, allowedNames)) no("name");

    // 3. What it says about a competitor, part by part, because a true half doesn't cover the other one.
    if (subject.length > 0 && !isQuestion && !sentence.heading) {
      const about = facts.filter((item) => item.about !== undefined && subject.includes(item.about));
      const cover = new Set(about.flatMap((item) => [...item.stems]));
      for (const part of low.split(/[,;:—–]|\b(?:and|but|so|while|because|whereas|which|if|when)\b/)) {
        const theirs = subject.some((name) => phrase(plain(name), "u").test(part)) || (THEM.test(part) && !OURS.test(part));
        const words = [...stemsOf(part.replace(CONCEDES, " "))].filter((word) => stems.has(word));
        if (!theirs || words.length === 0) continue;
        if (words.filter((word) => cover.has(word)).length * 2 < words.length) { no("competitor"); break; }
        backing.push(closest(about, stems).id);
      }
    }

    // 4. Results, comparisons and customers in words.
    if (!isQuestion) {
      const goalless = low.replace(NOT_PROOF, " ");
      const promised = [...goalless.matchAll(PROOF)].map((match) => stem(match[0].split("-")[0]!));
      const superior = SUPERIOR.exec(goalless)?.[0];
      const checks: [ClaimKind, boolean, string[]][] = [
        ["proof", promised.length > 0 || OFFER.test(goalless), promised],
        ["comparison", superior !== undefined && subject.length === 0, allWords(superior ?? "").filter((word) => !["the", "than", "in", "class"].includes(word))],
        ["comparison", OTHERS.test(goalless) && subject.length === 0, []],
        ["customer", !sentence.heading && CUSTOMER.test(goalless), []],
      ];
      for (const [kind, isClaim, need] of checks) {
        if (!isClaim) continue;
        // A cleared quote may be retold where the sentence is about a customer.
        const matches = (item: Known) => backs(item, stems, need);
        const from = [...facts, ...(kind === "customer" ? sources.quotes.map((quote) => known({ id: quote.id, text: `${quote.text} ${quote.company}` })) : [])].filter((item) => fits(item) && matches(item));
        if (from.length > 0) backing.push(closest(from, stems).id);
        else no(kind, waiting.filter(matches));
      }
    }

    if (open.length > 0) add(...open[0]!, backing);
    else if (backing.length > 0) add(said.length > 0 ? "quote" : counted ? "number" : subject.length > 0 ? "competitor" : "proof", null, backing);
    else if (!sentence.heading) {
      // Not a claim we look for, but it says what a fact says, so it gets the link. A heading says nothing yet.
      const from = facts.filter((item) => fits(item) && stems.size >= 2 && [...stems].filter((word) => item.stems.has(word)).length >= Math.max(2, stems.size * 0.6));
      if (from.length > 0) add("proof", null, [closest(from, stems).id]);
    }
  }
  return claims;
}

/** The same number of the same thing: "9" alone is in many facts. */
function holds(item: Known, amounts: readonly Amount[], i: number, stems: ReadonlySet<string>, text: string): boolean {
  const { value, unit, after } = amounts[i]!;
  const same = item.amounts.filter((other) => other.value === value && (other.unit === unit || (unit === "" && other.unit === "$")));
  if (same.length === 0) return false;
  if (isWhen(amounts[i]!, text)) return true;
  if (unit === "" && LASTS.test(after)) return same.some((other) => other.after === after);
  const counted = unit === "" && after !== "" && same.some((other) => other.after.startsWith(after));
  const inRange = [amounts[i - 1], amounts[i + 1]].some((near) => near && item.amounts.some((other) => other.value === near.value));
  return counted || inRange || [...stems].filter((word) => item.stems.has(word)).length >= (unit === "" ? 2 : 1);
}
/** At least half of what the sentence says, and the promise itself, stand in one source. */
function backs(item: Known, stems: ReadonlySet<string>, need: readonly string[]): boolean {
  const shared = [...stems].filter((word) => item.stems.has(word)).length;
  return need.every((word) => item.stems.has(word) || phrase(word, "u").test(plain(item.text))) && shared >= Math.min(2, stems.size) && shared * 2 >= stems.size && shared > 0;
}
const closest = (items: readonly Known[], stems: ReadonlySet<string>): Known => {
  const score = (item: Known) => [...stems].filter((word) => item.stems.has(word)).length / Math.sqrt(item.stems.size + 1);
  return items.reduce((best, item) => (score(item) > score(best) ? item : best));
};

/** Two words with a capital in a row, or one in the middle of a sentence, that nobody has heard of. */
function hasUnknownName(text: string, allowed: ReadonlySet<string>): boolean {
  // After ":", "(" or bold text, a capital is a new start.
  for (const part of text.split(/[:()“”"*_|]+|(?:^|\s)[-–—]\s/)) {
    const words = [...part.matchAll(/[\p{L}][\p{L}\p{M}'’.-]*/gu)].map(([word]) => ({ word, big: /^\p{Lu}/u.test(word), known: allWords(word).every((piece) => CAPITALS.has(piece) || FILLER.has(piece) || allowed.has(stem(piece)) || piece.length < 2) }));
    if (words.some(({ big, known: isKnown }, i) => big && !isKnown && (i > 0 || (words[1]?.big === true && !words[1].known)))) return true;
  }
  return false;
}
