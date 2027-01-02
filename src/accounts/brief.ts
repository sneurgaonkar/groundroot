// What a brief says. Code puts the facts and quotes together from the
// company's own page. The AI adds a short summary and three questions, which
// point at those facts by ID and are filled in here.
import { z } from "zod";
import { fill, idsIn, sentencesOf, verify, type Packet } from "../ai/verify.ts";
import { namesIn } from "../ask/answer.ts";
import { unsafe } from "../ask/words.ts";
import type { briefView } from "../core/api/accounts.ts";
import { daysBetween, formatDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { NEWS_DAYS } from "../news/find.ts";
import type { Account } from "./account.ts";

export type Brief = z.output<typeof briefView>;
type Line = Brief["who"][number];
type Source = Brief["sources"][number];
export type Meeting = { id: string; startsAt: Date; title: string; companyId: string; company: string };
export type Guests = { known: { id: string; name: string | null }[]; count: number };

const MOST = { deals: 2, quotes: 3, summary: 3, questions: 3, guests: 8, rivals: 2, news: 2 };

/** What the AI adds. It is kept with IDs in place of facts and quotes, so no customer's words or names are stored twice. */
export const written = z.object({ summary: z.array(z.string().max(500)).max(MOST.summary), questions: z.array(z.object({ about: z.string().max(8), ask: z.string().max(250) })).max(MOST.questions) });
export type Written = z.output<typeof written>;

export type Draft = {
  who: Line[]; standing: Line[]; said: Line[]; notes: string[];
  packet: Packet; from: Map<string, string>; sources: Source[];
  /** IDs of the records it uses, so that it goes when one of them does. */
  uses: string[];
};

/** The facts of a brief, which need no AI. `records` says how earlier deals against a competitor ended, by its key. Nothing here depends on the time of day, so the same records always give the same brief. */
export function draftBrief(meeting: Meeting, account: Account, guests: Guests, records: ReadonlyMap<string, string> = new Map()): Draft {
  const page = `/m/accounts?${new URLSearchParams({ company: account.id })}`;
  const sources: Source[] = [];
  const uses = new Set<string>([meeting.id, account.id]);
  const cite = (label: string, link: string): string => {
    const known = sources.find((source) => source.label === label && source.link === link);
    if (known) return known.id;
    sources.push({ id: `s${sources.length + 1}`, label, link });
    return `s${sources.length}`;
  };
  const packet: Packet = { facts: {}, quotes: {}, changes: {} };
  const from = new Map<string, string>();
  const standing: Line[] = [];
  let leftOut = false;
  /** Names and titles come from other tools, and can hold anything. */
  const safe = (...texts: string[]) => { const bad = texts.some(unsafe); leftOut ||= bad; return !bad; };
  const fact = (label: string, shown: string | null, source: () => string, forAi = true) => {
    if (shown === null || !safe(label, shown)) return;
    const id = source();
    standing.push([{ kind: "text", text: `${label}: `, source: null }, { kind: "value", text: shown, source: id }]);
    if (!forAi) return;
    const key = `f${Object.keys(packet.facts).length + 1}`;
    packet.facts[key] = { label: `${account.name}: ${label}`, shown, about: [account.name] };
    from.set(key, id);
  };

  const people = guests.known.slice(0, MOST.guests);
  for (const { id } of people) uses.add(id);
  const who = people.map(({ name }): Line => [{ kind: "value", text: name ?? "A contact without a name in your CRM", source: cite(`People at ${account.name}`, `${page}#people`) }]);

  const open = account.deals.filter((deal) => deal.isOpen);
  const shownDeals = (open.length > 0 ? open : account.deals).slice(0, open.length > 0 ? MOST.deals : 1);
  shownDeals.forEach((deal, i) => {
    uses.add(deal.id);
    const source = () => cite(`Deal: ${deal.name}`, `${page}#deal-${deal.id}`);
    const which = `${open.length === 0 ? "Last deal" : shownDeals.length > 1 ? `Open deal ${i + 1}` : "Open deal"}`;
    if (!safe(deal.name)) return;
    fact(`${which}, stage`, deal.stage, source);
    fact(`${which}, value`, deal.value, source);
    fact(`${which}, ${deal.isOpen ? "planned close date" : "closed on"}`, deal.day && formatDay(deal.day), source);
  });
  const { open: tickets, urgent, oldest, topics } = account.tickets;
  // Only shown, and by its day rather than its age, so that a brief doesn't change from one day to the next by itself.
  if (tickets > 0) {
    const support = () => cite("Open support tickets", `${page}#tickets`), named = topics.filter((one) => one.topic !== null);
    fact("Open support tickets", `${tickets}${urgent > 0 ? `, ${urgent} of them urgent` : ""}${oldest ? `. The oldest was opened on ${formatDay(oldest.day)}` : ""}`, support, false);
    fact("What the tickets are about", named.length > 0 ? named.map(({ topic, count }) => `${topic} (${count})`).join(", ") : null, support, false);
  }
  // The AI may name no other company, so these are only shown.
  for (const { dealId, deal, key, name, on } of account.plans.slice(0, MOST.rivals)) {
    uses.add(dealId);
    const plan = () => cite(unsafe(deal) ? "The plan for this deal" : `Plan: ${deal}`, `/m/accounts?${new URLSearchParams({ company: account.id, plan: dealId })}`);
    fact("Competitor that came up", `${name}, last on ${formatDay(on)}`, plan, false);
    fact(`Your record against ${name}`, records.get(key) ?? null, plan, false);
  }
  const change = account.timeline.find((entry) => entry.kind === "deal" && entry.title.includes(": "));
  if (change) {
    uses.add(change.id);
    fact("Last change to a deal", `${change.title}, on ${formatDay(change.day)}`, () => cite(change.title, `${page}#entry-${change.id}`));
  }
  const call = account.timeline.find((entry) => entry.kind === "call");
  if (call) {
    uses.add(call.id);
    fact("Last call", formatDay(call.day), () => cite(unsafe(call.title) ? "The last call" : call.title, `${page}#entry-${call.id}`));
  }
  // From a public page and not from your records, so the AI doesn't get it. Older news says little about this meeting.
  for (const one of account.news.items.filter(({ day }) => daysBetween(day, meeting.startsAt.toISOString().slice(0, 10)) <= NEWS_DAYS).slice(0, MOST.news)) {
    uses.add(one.id);
    fact(one.title, `"${one.sentence}" ${one.dayFrom === "page" ? "On their website" : "Seen on their website"}, ${formatDay(one.day)}`, () => cite(`News: ${one.title}`, `${page}#news-${one.id}`), false);
  }
  fact("Staff", account.employees, () => cite("Company details", `${page}#company`));
  for (const { key, statement, answer, why } of account.fit) {
    // What can't be checked is on the company's page. It would only fill the brief.
    if (answer !== "unknown") fact(answer === "yes" ? "Fits your ideal customer" : "Doesn't fit your ideal customer", `${statement} ${why}`, () => cite(`Approved fact: ${key.replace(/[._]/g, " ")}`, `/m/brain?${new URLSearchParams({ fact: key })}`), false);
  }

  const said: Line[] = [];
  for (const quote of [...account.promises.filter((one) => !one.done).slice(0, 1), ...account.quotes]) {
    if (said.length >= MOST.quotes) break;
    if (!safe(quote.text)) continue;
    uses.add(quote.id);
    const title = quote.callTitle && !unsafe(quote.callTitle) ? quote.callTitle : "A call";
    const id = cite(quote.saidOn ? `${title}, ${formatDay(quote.saidOn)}` : title, `${page}#quote-${quote.id}`);
    const key = `q${said.length + 1}`;
    packet.quotes[key] = { company: account.name, text: quote.text };
    from.set(key, id);
    said.push([{ kind: "quote", text: quote.text, source: id }]);
  }

  const unknown = guests.count - guests.known.length;
  return {
    who, standing, said, packet, from, sources, uses: [...uses],
    notes: [
      ...(unknown > 0 ? [`${unknown === 1 ? "One guest isn't" : `${unknown} guests aren't`} in your CRM, so we can't say who.`] : []),
      ...(account.deals.length === 0 ? ["This company has no deals in your CRM."] : []),
      ...(said.length === 0 ? ["There's nothing this company said that we can quote yet."] : []),
      ...(leftOut ? ["Something was left out, because it held a link, a contact detail or instructions for an AI."] : []),
    ],
  };
}

/** Whatever changes in here makes a new brief worth writing. */
export const inputsOf = ({ startsAt }: Pick<Meeting, "startsAt">, { who, standing, said, sources }: Draft): string => JSON.stringify([startsAt.getTime(), who, standing, said, sources]);

/** What the AI gets: no guest's name, no meeting title. */
export const materialOf = ({ company }: Meeting, { packet }: Draft) => ({
  company,
  packet: {
    facts: Object.fromEntries(Object.entries(packet.facts).map(([id, { label, shown }]) => [id, { label, value: shown }])),
    quotes: Object.fromEntries(Object.entries(packet.quotes).map(([id, { text }]) => [id, { text }])),
  },
});

export const BRIEF_RULES = `
How to write, always:
- The packet has "facts" and "quotes" about one company, each with an ID.
- "summary": one to three short sentences on where things stand, for someone who walks into the meeting in a minute. Write an ID in double braces where its value belongs: "The deal is at {{f1}} and worth {{f2}}." Every sentence has at least one ID that no sentence before it had. Use a fact only for what its label says.
- To quote the customer in the summary, name the company and put in the quote's ID: "Name of the company said {{q1}}". Never type or reword a customer's words.
- "questions": exactly three questions to ask in the meeting. Each is one short, open sentence that ends with a question mark and can be said out loud to the customer, so say "you". In "about", write the one ID the question comes from, without braces. "ask" has no IDs in it and doesn't repeat the fact or quote. Start from quotes first: what is behind it, what would settle it, who decides. Three different questions.
- Never write a number, date, amount, share or multiple yourself, in digits or in words. No names of months or days, no "last week", "tomorrow" or "right now".
- Don't name people, and no other company or product. Don't put capitals on ordinary words. No quotation marks.
- Never say or hint why something happened: no "because", "caused", "led to", "the reason for" or "thanks to".
- No advice, guesses, promises or forecasts. State nothing that isn't in the packet. No lists, links, symbols or formatting.
Answer as {"summary": ["..."], "questions": [{"about": "q1", "ask": "..."}, {"about": "f1", "ask": "..."}, {"about": "q2", "ask": "..."}]}.`;

/** The form of the AI's answer, with every rule it has to pass. */
export const checkedFor = (db: Db, { packet }: Draft) => written.superRefine(async ({ summary, questions }, check) => {
  const no = (path: (string | number)[], message: string) => check.addIssue({ code: "custom", path, message });
  if (summary.length === 0) no(["summary"], "Write at least one sentence.");
  if (questions.length !== MOST.questions) no(["questions"], "Write exactly three questions.");
  const knownNames = await namesIn(db, [...summary, ...questions.map((one) => one.ask)].join("\n"));
  const earlier: string[] = [];
  summary.forEach((text, i) => {
    for (const { why } of verify(text, packet, { grades: ["said"], knownNames, everySentenceCites: true, earlier })) no(["summary", i], why);
    for (const ids of sentencesOf(text).map(idsIn)) {
      if (ids.length > 0 && ids.every((id) => earlier.includes(id))) no(["summary", i], "It only repeats what was already said. Leave it out.");
      earlier.push(...ids);
    }
  });
  const asked = new Set<string>();
  questions.forEach(({ about, ask }, i) => {
    if (!Object.hasOwn(packet.facts, about) && !Object.hasOwn(packet.quotes, about)) no(["questions", i, "about"], "Write one ID from the packet, such as q1.");
    if (idsIn(ask).length > 0) no(["questions", i, "ask"], "Leave IDs out of the question itself.");
    if (!/\?$/.test(ask.trim()) || sentencesOf(ask).length !== 1) no(["questions", i, "ask"], "Write one question that ends with a question mark.");
    if (asked.has(ask.trim().toLowerCase())) no(["questions", i, "ask"], "Ask something different each time.");
    asked.add(ask.trim().toLowerCase());
    for (const { why } of verify(ask, packet, { grades: ["said"], knownNames })) no(["questions", i, "ask"], why);
  });
});

/** The whole brief, with the AI's part if there is one that fits these facts. */
export function showBrief(meeting: Meeting, draft: Draft, state: Brief["state"], writtenAt: Date | null, words: Written | null, note: string | null): Brief {
  const summary = (words?.summary ?? []).map((text): Line => fill(text, draft.packet).map((piece): Line[number] => (piece.kind === "text" ? { kind: "text", text: piece.text, source: null } : { kind: piece.kind === "quote" ? "quote" : "value", text: piece.text, source: draft.from.get(piece.id)! }))
    // A quote brings its own full stop.
    .filter((part, i, all) => !(part.kind === "text" && part.text === "." && all[i - 1]?.kind === "quote" && /[.!?]$/.test(all[i - 1]!.text))));
  const questions = (words?.questions ?? []).map(({ about, ask }): Line => [{ kind: "text", text: ask.trim(), source: draft.from.get(about)! }]);
  const { who, standing, said, sources } = draft;
  return {
    meeting: { id: meeting.id, startsAt: meeting.startsAt.toISOString(), title: meeting.title, companyId: meeting.companyId, company: meeting.company },
    state, writtenAt: writtenAt?.toISOString() ?? null, summary, who, standing, said, questions,
    notes: [...(note ? [note] : []), ...draft.notes], sources,
  };
}
