// Checks what an AI wrote before anyone sees it. The AI gets a packet of facts,
// quotes and changes, each with an ID, and writes sentences with the IDs in
// place of numbers and quotes: "Qualified leads fell to {{f1}}." Anything that
// states a number, a name, a quote or a cause by itself is refused.
// Drafts in Write are free text, so claims.ts looks at them with the same lists
// and marks what has no source, in place of refusing it.

import { forTimes, isTime, timesFit, type When } from "./times.ts";

export type PacketFact = {
  /** What the number is: "Qualified leads, last week". */
  label: string;
  /** How it reads once filled in: "22", "$12,400" or an approved fact's sentence. */
  shown: string;
  /** Words that belong to this fact and not to others, such as its metric, period or channel. */
  about?: string[];
  /** Which way it moved. Then a sentence can't say the opposite. */
  direction?: "up" | "down" | "same";
  /** The days it covers. Without it, no time word but "now" may stand beside it. */
  when?: When;
};
export type PacketQuote = { company: string; text: string; when?: When };
export type PacketChange = { on: string; title: string; when?: When };
export type Packet = { facts: Record<string, PacketFact>; quotes: Record<string, PacketQuote>; changes: Record<string, PacketChange> };

/** What the evidence allows someone to say. See "Weekly review" in docs/plan.md. */
export type Grade = "shown" | "said" | "same_time";
export type VerifyOptions = {
  grades?: readonly Grade[];
  /** Names from the database that turn up in the text, in any case. */
  knownNames?: readonly string[];
  /** Every sentence must point at something in the packet. */
  everySentenceCites?: boolean;
  /** IDs in the text before this one, so that "that week" can mean a week from there. */
  earlier?: readonly string[];
};
export type Problem = { code: "empty" | "hidden_text" | "odd_characters" | "number" | "unknown_id" | "glued" | "changed_quote" | "cause" | "unknown_name" | "link" | "wrong_fact" | "wrong_direction" | "wrong_time" | "no_source"; why: string };

const PLACEHOLDER = /\{\{\s*([a-z]\d{1,3})\s*\}\}/g;
// Stand-ins inside this file. Both are in a range that input may not use.
const HOLE = "\uE000";
const NAME = "\uE001";

const NUMBER_WORDS = [
  "zero|nil|nought|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen",
  "twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|trillions?|dozens?|twenties|thirties|forties|fifties",
  "twos|threes|fours|fives|sixes|sevens|eights|nines|tens",
  "second|seconds|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|hundredth|thousandth|millionth",
  "fourths|fifths|sixths|sevenths|eighths|ninths|tenths|hundredths|thousandths|thirds",
  "twice|thrice|half|halfway|halves|halve|halved|halving|double|doubles|doubled|doubling|triple|triples|tripled|tripling|treble|trebled|quadruple|quadrupled|quintuple|quintupled|sextuple|duo|trio|handful|majority|minority|percent|percents|pct|bps",
].join("|");
export const NUMBERS: RegExp[] = [
  new RegExp(`\\b(?:${NUMBER_WORDS})\\b`),
  /\bthird\b(?![ -]part(?:y|ies)\b)/,
  // "One" is a count unless it stands for a person or a thing already named.
  /(?<!\b(?:no|this|that|each|which|every|any|another|by|the|last|next|new|old|other) )\bone\b(?! (?:another|by|of|day)\b)/,
  /\b(?:a|one|by) quarter\b/, /\bquarters of\b/, /\ba (?:couple|pair)\b/, /\b(?:a|just|only) single\b/, /\bper cent\b/, /\bpercentage points?\b/,
  /\b(?!manifold|scaffold|unfold|fold|blindfold|billfold|twofold\b)\w+fold\b|\btwofold\b/,
];
const ROMAN = /\b(?=[IVXLCDM]{2,}\b)M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})\b/g;
const NOT_ROMAN = new Set(["CI", "CD", "DM", "CM", "MC", "DC", "CV", "MD", "MM", "DI", "LI", "MI", "MIX", "DIM"]);

/** Never allowed, whatever the evidence: the hub can't know why something happened. */
const CAUSE = /\b(?:caus(?:e|ed|es|ing|al)|because|cuz|due to|owing to|thanks to|on account of|(?:led|leads|lead|leading) (?:directly )?to|result(?:s|ed|ing)? (?:in|from)|(?:as|is|was|were|are) (?:a |the )?(?:direct )?results? of|as a result|consequently|therefore|hence|thus|driv(?:e|es|en|ing) (?:by|up|down|the)|drove|trigger(?:s|ed|ing)?|responsible for|attribut(?:e|ed|able) to|explain(?:s|ed)? (?:by|why|the|this|that)|the reasons? (?:is|was|for|why|behind)|that(?: i|')s why|which is why|stem(?:s|med|ming) from|contribut(?:e|es|ed|ing) to|brought about|spark(?:s|ed)|fuel(?:s|ed|led)|boost(?:s|ed)|to blame|blamed on|impact(?:s|ed)|affected|made (?:it|them|leads|sales|deals|spend|spending|clicks|visits) (?:fall|drop|rise|grow|go))\b/;
/** Allowed only when the evidence is of that kind. */
const NEEDS: [Grade, RegExp, string][] = [
  ["shown", /\b(?:came|comes|coming) (?:mostly |mainly |largely )?from\b|\baccount(?:s|ed|ing)? for\b|\bmade up\b/, "Nothing in the packet splits this number, so don't say where it came from."],
  ["said", /\b(?:customers?|compan(?:y|ies)|buyers?|clients?) (?:\w+ )?(?:said|say|says|told|mention(?:ed|s)?|complain(?:ed|s)?|asked|want(?:ed|s)?|feel|felt|like[ds]?|think|thought)\b/, "There is no quote in the packet, so don't say what customers said."],
  ["same_time", /\b(?:related|linked|connected|tied) to\b|\b(?:may|might|could) (?:be|have been) (?:related|linked|connected)\b|\bcoincid\w+|\bat the same time as\b|\blin(?:es?|ed) up with\b|\bin the wake of\b/, "There is no logged change in the packet, so don't link the number to an event."],
];

// "We hold no patient data." is a sentence. "data:text" is an address.
const LINK = /\b(?:https?|ftp|www|mailto|javascript)\s*[:/.]|\b(?:data|tel)\s*:(?=\S)|\b[a-z0-9-]+\.[a-z]{2,}\b|\/\/|\b(?:dot|at) (?:com|net|org|io|example)\b/i;

// Words that may start with a capital letter without being a name.
export const CAPITALS = new Set("i i'm i'd i'll i've us u.s crm ai ok et ct mt pt est edt cst cdt mst mdt pst pdt utc ceo cfo cto cmo hr it roi january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun english american q".split(" "));
// Words that may start a sentence. Another word there could be a name, and an
// honest writer loses little by starting with one of these.
const STARTERS = new Set(`a about above according across active actual ad ads after again against all almost along already also although altogether always among an and another any approved are around as at average based
be before behind below between beyond both brand brands but buyers by calls campaign campaigns canceled changes clicks close closed closing combined companies company compared comparing competitor competitors contacts cost costs counting created current currently customer customers daily data deal deals demo demos despite did do does down during each earlier either email even events every everything excluding expect finally first following for from further given go going google's good growth had has have her here here's highest his how however if in including instead is it it's its just key largest last late lately later leads least less let like looking lost lower lowest mainly many marketing meanwhile meetings mentions money month monthly more moreover most mostly much my nearly neither new newest next no nobody non non-brand none nor not note nothing now of on once one only open please opened opening organic other others otherwise our out over overall paid part people per pipeline plus prices pricing pushed qualified quarter quarterly quotes raised recent recently revenue sales same search searches separately sessions several she since smaller so social some spend spending spent still such than that that's the their them then there there's these they third-party this those though through throughout to today together top total totals traffic under unfortunately until up usually value versus views visitors visits was we we've web website week weekly weeks well were what what's when where whether which while who whole why win winning with within without won year yearly yes yesterday yet you you've your`.split(/\s+/));

export const plain = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’‘`´]/g, "'").toLowerCase();
const wordsOf = (text: string): string[] => plain(text).match(/[a-z][a-z'.-]*[a-z]|[a-z]/g) ?? [];
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase on its own, not inside a longer word. */
export const phrase = (text: string, flags = "giu"): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${escape(text)}(?![\\p{L}\\p{N}])`, flags);
export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?]["”')]?)\s+|\n+/).filter((part) => part.trim() !== "");
export const idsIn = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!);

function find(packet: Packet, id: string): PacketFact | PacketQuote | PacketChange | undefined {
  const list = { f: packet.facts, q: packet.quotes, c: packet.changes }[id[0]!];
  return list && Object.hasOwn(list, id) ? list[id] : undefined;
}

/** Everything wrong with a text. An empty list means it may be shown. `why` is written for the AI's second try. */
export function verify(text: string, packet: Packet, { grades = [], knownNames = [], everySentenceCites = false, earlier = [] }: VerifyOptions = {}): Problem[] {
  const problems = new Map<string, Problem>();
  const no = (code: Problem["code"], why: string) => void problems.set(`${code}|${why}`, { code, why });
  if (text.trim() === "") no("empty", "Nothing was written.");
  // Characters nobody can see, which could hide something or split a word.
  if (/[\p{Cf}\p{Co}\p{Cs}\p{Cn}]|(?!\n)\p{Cc}/u.test(text)) {
    no("hidden_text", "Leave out invisible characters.");
    return [...problems.values()];
  }

  const ids = idsIn(text);
  for (const id of ids) if (!find(packet, id)) no("unknown_id", `{{${id}}} isn't in the packet.`);
  const holed = text.replace(PLACEHOLDER, HOLE).normalize("NFKC");
  if (/[{}]/.test(holed)) no("unknown_id", "Write a placeholder as {{f1}}, with an ID from the packet.");
  if (new RegExp(`[\\p{L}\\p{N}$€£¥%~+×/-]${HOLE}|${HOLE}[\\p{L}\\p{N}$€£¥%+×/-]|${HOLE}${HOLE}`, "u").test(holed)) no("glued", "Leave a space around a placeholder and add nothing to it. It already has its unit.");
  if (new RegExp(`\\b(?:minus|negative|nearly|almost|roughly|approximately|just (?:over|under)) ${HOLE}`, "i").test(holed)) no("glued", "A placeholder is exact. Don't write minus, nearly or roughly before it.");

  // Names from the packet may hold digits or marks, such as "24/7 Care".
  const facts = Object.values(packet.facts), quotes = Object.values(packet.quotes);
  const names = [...new Set([...quotes.map((quote) => quote.company), ...facts.flatMap((fact) => fact.about ?? [])])]
    .filter((name) => (name.match(/\p{L}/gu)?.length ?? 0) >= 3).sort((a, b) => b.length - a.length);
  let bare = holed;
  for (const name of names) bare = bare.replace(phrase(name.normalize("NFKC")), NAME);

  checkQuotes(holed, packet, no);

  if (/\p{N}/u.test(bare)) no("number", "Write every number, date and amount as a placeholder.");
  const odd = [...new Set(bare.replace(/[A-Za-z\s.,;:!?'"“”‘’()–—/&-]|\p{N}/gu, "").replaceAll(HOLE, "").replaceAll(NAME, ""))].filter((mark) => !/^[a-z]+$/.test(plain(mark)) );
  if (odd.length > 0 || /(?:^|\n)\s*[-–—]\s|&\w+;/.test(bare)) no("odd_characters", "Write plain English sentences: no symbols, lists, tags or formatting.");
  if (LINK.test(bare)) no("link", "Leave out links and addresses.");

  const lower = plain(bare).replaceAll(/\s+/g, " ");
  // Read three ways, so that "fif-teen" and "t e n" don't slip through.
  const spelled = lower.replace(/\b(?:[a-z][ .-]){2,}[a-z]\b/g, (run) => run.replace(/[ .-]/g, ""));
  for (const way of [lower.replaceAll(/[-–—/]/g, " "), lower.replaceAll(/[-–—]/g, ""), spelled]) {
    if (NUMBERS.some((pattern) => pattern.test(way))) no("number", "Don't spell out numbers, shares or multiples (such as two, half, doubled or a dozen). Use a placeholder or leave it out.");
  }
  if ((bare.match(ROMAN) ?? []).some((found) => found !== "" && !NOT_ROMAN.has(found))) no("number", "Don't write Roman numerals.");

  if (CAUSE.test(lower)) no("cause", "Don't say or hint why something happened.");
  for (const [grade, pattern, why] of NEEDS) if (!grades.includes(grade) && pattern.test(lower)) no("cause", why);

  checkNames(bare, packet, knownNames, no);

  const before = [...earlier];
  for (const sentence of sentencesOf(text)) {
    checkSentence(sentence, packet, names, no);
    checkTimes(sentence, packet, before, no);
    before.push(...idsIn(sentence));
    if (everySentenceCites && idsIn(sentence).length === 0) no("no_source", "Every sentence needs at least one placeholder. Drop sentences that add nothing from the packet.");
  }
  return [...problems.values()];
}

type Report = (code: Problem["code"], why: string) => void;

/** Text in quotation marks must be somebody's exact words, or a title from the packet. */
function checkQuotes(holed: string, packet: Packet, no: Report) {
  const why = "Don't type a customer's words. Use the quote's placeholder.";
  const marks = holed.replace(/[“”„‟«»]/g, '"');
  if ((marks.match(/"/g)?.length ?? 0) % 2 === 1) no("changed_quote", why);
  const quoted = [...[...marks.matchAll(/"([^"]*)"/g)].map((match) => match[1]!), ...[...marks.matchAll(/(?:^|[\s(])['‘]([^"]{8,}?)['’](?=[\s.,;:!?)]|$)/g)].map((match) => match[1]!)];
  const exact = [...Object.values(packet.quotes).map((quote) => quote.text), ...Object.values(packet.changes).map((change) => change.title), ...Object.values(packet.facts).flatMap((fact) => [fact.label, fact.shown, ...(fact.about ?? [])])].map((item) => item.normalize("NFKC"));
  for (const part of quoted) {
    const said = part.trim();
    if (said === "" || said === HOLE) continue;
    if (!exact.some((item) => phrase(said.replace(/[.,!?]$/, ""), "u").test(item))) no("changed_quote", why);
  }
}

function checkNames(bare: string, packet: Packet, knownNames: readonly string[], no: Report) {
  const texts = [...Object.values(packet.facts).flatMap((fact) => [fact.label, fact.shown, ...(fact.about ?? [])]), ...Object.values(packet.quotes).flatMap((quote) => [quote.company, quote.text]), ...Object.values(packet.changes).map((change) => change.title)];
  const inPacket = new Set(texts.flatMap((text) => wordsOf(text)).map((word) => word.replace(/'s$/, "")));
  const why = "It names a person, a company or a product that isn't in the packet. Leave the name out, and don't capitalize ordinary words.";
  for (const sentence of sentencesOf(bare)) {
    let first = true;
    for (const [token] of sentence.matchAll(/[\p{L}\uE000\uE001][\p{L}\p{M}'’.-]*/gu)) {
      const atStart = first;
      first = false;
      if (!/\p{Lu}/u.test(token)) continue;
      const word = (part: string) => plain(part).replace(/[.'-]+$/, "").replace(/'s$/, "");
      const known = (part: string, starts: boolean) => { const name = word(part); return name === "" || CAPITALS.has(name) || inPacket.has(name) || (starts && (STARTERS.has(name) || STARTERS.has(plain(part)))); };
      // Each half of "Smith-Jones" counts.
      if (!known(token, atStart) && !token.split("-").every((part, i) => !/\p{Lu}/u.test(part) || known(part, atStart && i === 0))) no("unknown_name", why);
    }
  }
  const packetText = plain(texts.join("\n"));
  const written = plain(bare);
  for (const name of knownNames) if (phrase(plain(name)).test(written) && !phrase(plain(name)).test(packetText)) no("unknown_name", why);
}

const UP = /\b(?:rose|risen|rise[ns]?|rising|grew|grown?|grows|growing|increas(?:e|ed|es|ing)|climb(?:ed|s)?|jumped|up|higher|gained|improved|more)\b/;
const DOWN = /\b(?:fell|fallen|falls?|falling|drop(?:s|ped|ping)?|declin(?:e|ed|es|ing)|decreas(?:e|ed|es|ing)|down|lower|shrank|slipped|dipped|worse|fewer|less)\b/;

/** The right number next to the wrong name is still a wrong number. */
function checkSentence(sentence: string, packet: Packet, names: readonly string[], no: Report) {
  const cited = idsIn(sentence).filter((id) => id.startsWith("f") && Object.hasOwn(packet.facts, id));
  if (cited.length === 0) return;
  const belongs = (id: string, name: string) => (packet.facts[id]!.about ?? []).some((item) => item.toLowerCase() === name.toLowerCase());
  const why = "A sentence names something its placeholder isn't about. Check the label of each fact you use.";

  // Names and placeholders in the order they are written. The longest name wins: "qualified leads" isn't "leads".
  let left = sentence;
  const order: { at: number; name?: string; id?: string }[] = [...sentence.matchAll(PLACEHOLDER)].map((match) => ({ at: match.index, id: match[1]! })).filter((item) => cited.includes(item.id));
  for (const name of names) left = left.replace(phrase(name), (found, at: number) => { order.push({ at, name }); return "\0".repeat(found.length); });
  order.sort((a, b) => a.at - b.at);
  const said = order.filter((item) => item.name !== undefined);
  const isFact = (name: string) => Object.values(packet.facts).some((fact) => (fact.about ?? []).includes(name));
  if (said.some(({ name }) => isFact(name!) && !cited.some((id) => belongs(id, name!)))) no("wrong_fact", why);
  // "LinkedIn {{f1}} and Google Ads {{f2}}": each name goes with the number beside it.
  const pairs = order.length >= 4 && order.length % 2 === 0 && order.every((item, i) => (item.name === undefined) === (order[i % 2]!.name === undefined) && (i % 2 === 0 || (item.name === undefined) !== (order[i - 1]!.name === undefined)));
  // Skipped when two of the names describe the same number, as in "leads last week".
  if (pairs && cited.every((id) => said.filter(({ name }) => belongs(id, name!)).length <= 1)) {
    for (let i = 0; i < order.length; i += 2) {
      const [name, id] = [order[i]!.name ?? order[i + 1]!.name!, order[i]!.id ?? order[i + 1]!.id!];
      if (isFact(name) && !belongs(id, name) && said.some((other) => belongs(id, other.name!))) no("wrong_fact", why);
    }
  }

  const ways = new Set(cited.map((id) => packet.facts[id]!.direction).filter((way) => way !== undefined));
  if (ways.size !== 1) return;
  const [way] = ways;
  const lower = plain(sentence.replace(PLACEHOLDER, " "));
  const [up, down] = [UP.test(lower), DOWN.test(lower)];
  if ((way === "up" && down && !up) || (way === "down" && up && !down) || (way === "same" && up !== down)) no("wrong_direction", "A sentence says a number moved one way, and the packet says otherwise.");
}

/** A right number from January isn't last week's. */
function checkTimes(sentence: string, packet: Packet, earlier: readonly string[], no: Report) {
  // Names and titles may hold a month or a weekday of their own.
  const names = [...Object.values(packet.facts).flatMap((fact) => fact.about ?? []), ...Object.values(packet.quotes).map((quote) => quote.company), ...Object.values(packet.changes).map((change) => change.title)];
  // Text in quotation marks is somebody's exact words, as checked above.
  let left = sentence.replace(/["“]([^"“”{}]+)["”]/g, (quoted, inside: string) => (isTime(inside) ? quoted : "_"));
  for (const name of [...new Set(names)].filter((name) => name.length >= 3 && !isTime(name)).sort((a, b) => b.length - a.length)) left = left.replace(phrase(name), "_");
  const text = forTimes(left.replace(PLACEHOLDER, "{{$1}}"));
  const cited = [...text.matchAll(PLACEHOLDER)].flatMap((match) => { const item = find(packet, match[1]!); return item ? [{ id: match[1]!, at: match.index, when: item.when }] : []; });
  if (!timesFit(text, cited, earlier.flatMap((id) => find(packet, id)?.when ?? []))) no("wrong_time", "A sentence gives a time that doesn't fit the placeholder beside it. Use only the time in that fact's label, or leave the time out.");
}

// --- Filling in ---

export type Piece = { kind: "text"; text: string } | { kind: "number" | "quote" | "change"; id: string; text: string };

/** Puts the packet's own words in place of the IDs. Only for text that passed verify(). */
export function fill(text: string, packet: Packet): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  const add = (words: string) => { if (words !== "") pieces.push({ kind: "text", text: words }); };
  // Quotation marks around a quote's ID would double the ones we add.
  for (const match of text.matchAll(/["“”]?\{\{\s*([a-z]\d{1,3})\s*\}\}["“”]?/g)) {
    const id = match[1]!;
    const item = find(packet, id);
    if (!item) throw new Error("fill() was given text that verify() refuses");
    const isQuote = id.startsWith("q");
    const [before, after] = [/^["“”]/.test(match[0]) && !isQuote ? 1 : 0, /["“”]$/.test(match[0]) && !isQuote ? 1 : 0];
    add(text.slice(from, match.index + before));
    if ("company" in item) pieces.push({ kind: "quote", id, text: item.text });
    else if ("title" in item) pieces.push({ kind: "change", id, text: `${item.title} (${item.on})` });
    else pieces.push({ kind: "number", id, text: item.shown });
    from = match.index + match[0].length - after;
  }
  add(text.slice(from));
  return pieces;
}
