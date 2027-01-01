// What a draft may be written from and checked against: approved facts, quotes
// marked safe to use, and a few numbers from src/metrics. Code picks it. The
// recipe says which kinds, and can't open anything else.
import { and, desc, eq, gte, inArray, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { findClaims, sentencesIn, type Claim, type ClaimSources, type Evidence } from "../ai/claims.ts";
import { plain } from "../ai/verify.ts";
import { namesIn } from "../ask/answer.ts";
import { look, realDoors } from "../ask/lookups.ts";
import { dates } from "../ask/periods.ts";
import { findTurn } from "../ask/chats.ts";
import { listAnswers } from "../ask/saved.ts";
import { unsafe } from "../ask/words.ts";
import { readFacts, type Fact, type ReadFact } from "../brain/index.ts";
import { mayBeWritten, outside, TEAM_DETAILS, textOf } from "../brain/playbook.ts";
import { addDays, formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { calls, campaigns, changes, companies, facts, quotes, SAMPLE_PREFIX, utterances } from "../db/schema.ts";
import { formatValue } from "../metrics/index.ts";
import type { Recipe } from "../recipes/format.ts";
import { withStories, type Voice } from "./voice.ts";

/** A line of material that isn't in the Brain. It is saved with the draft, because a number is another one next month. */
export type Extra = { label: string; text: string; link: string | null };
export type ClearedQuote = { id: string; company: string; topic: string; text: string };
export type MaterialContext = { env: Env; db: Db; workspace: Workspace; actor: Actor; now: Date };

const MOST_FACTS = 100;
const MOST_QUOTES = 24;
const DAYS_OF_CHANGES = 30;

export const factLabel = (key: string): string => `Approved fact: ${key.replace(/[._]/g, " ")}`;
export const factLink = (key: string): string => `/m/brain?${new URLSearchParams({ fact: key })}`;

/** Once a tool or a file of your own is here, the sample company's customers, campaigns and changes stay out of drafts. Its facts stay until the sample is removed, as Settings says. */
export const notMadeUp = (id: SQLWrapper) => sql`(${id} not glob ${`${SAMPLE_PREFIX}*`} or not exists (select 1 from sources where route <> 'sample' and kind not in ('slack', 'teams', 'bigquery_copy')))`;

/** Only quotes a person marked safe to use, only from calls whose recording was agreed to, and none that holds a contact detail or an order to an AI. */
export async function readCleared(db: Db, { topics, inText }: { topics?: readonly string[]; inText?: string }): Promise<ClearedQuote[]> {
  const rows = await db.select({ id: quotes.id, topic: quotes.topic, text: quotes.text, company: companies.name })
    .from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, eq(calls.id, sql`coalesce(${utterances.callId}, ${quotes.callId})`)).leftJoin(companies, eq(companies.id, quotes.companyId))
    .where(and(
      eq(quotes.approvedForUse, true), notMadeUp(quotes.id), or(isNull(calls.id), eq(calls.consentConfirmed, true)), or(isNull(utterances.id), eq(utterances.isCustomer, true)),
      topics && sql`${quotes.topic} in (select value from json_each(${JSON.stringify(topics)}))`,
      inText === undefined ? undefined : sql`instr(${inText}, ${quotes.text}) > 0`,
    )).orderBy(desc(sql`coalesce(${calls.startedAt}, ${quotes.createdAt})`), quotes.id).limit(300);
  return rows.flatMap((row) => (unsafe(row.text) || unsafe(row.company ?? "") ? [] : [{ ...row, company: row.company ?? "A customer" }]));
}

/** What the recipe asks for beyond facts and quotes. `notes` says what isn't there. */
export async function readExtras(ctx: MaterialContext, recipe: Recipe, picked: { campaign: string | null; company: string | null; answer: string | null }): Promise<{ extras: Extra[]; notes: string[]; quoted: string[] }> {
  const { env, db, workspace, actor, now } = ctx;
  const today = localDay(now, workspace.timeZone);
  const extras: Extra[] = [], notes: string[] = [], quoted: string[] = [];
  for (const { metric, period } of recipe.numbers) {
    const found = await look({ env, db, workspace, now, role: actor.role, doors: realDoors }, { kind: "metric", metric, when: { named: period }, compare: null, part: null });
    extras.push(...found.facts.map((fact) => ({ label: fact.label, text: `${fact.label}: ${fact.shown}`, link: fact.source.link })));
    notes.push(...found.notes, ...(found.missing ? [`${found.missing.what} ${found.missing.next}`] : []));
  }
  if (recipe.also.includes("campaign") && picked.campaign) {
    const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, picked.campaign)).limit(1);
    if (!campaign) throw new AppError("not_found");
    const { name, startsOn, endsOn } = campaign;
    const details: [string, string | null][] = [
      ["goal", campaign.goal], ["channel", campaign.channel], ["audience", campaign.audience],
      ["dates", startsOn ? (endsOn ? dates(startsOn, endsOn) : `since ${formatDay(startsOn)}`) : null],
      // What we spend is for texts that stay inside. Those are the ones that read our numbers.
      ["budget", recipe.numbers.length > 0 && campaign.budget !== null ? formatValue(campaign.budget, "money", campaign.currency) : null],
    ];
    extras.push(...details.flatMap(([what, value]) => (value ? [{ label: `Campaign: ${name}`, text: `${name}, ${what}: ${value}`, link: null }] : [])));
  }
  if (recipe.also.includes("company") && picked.company) {
    const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(and(notMadeUp(companies.id), sql`lower(${companies.name}) = ${picked.company.toLowerCase()}`)).limit(1);
    if (!company) notes.push("No company in your CRM has exactly that name, so only what you typed is used.");
    else {
      const [call] = await db.select({ startedAt: calls.startedAt }).from(calls).where(eq(calls.companyId, company.id)).orderBy(desc(calls.startedAt)).limit(1);
      extras.push({ label: `Company: ${company.name}`, text: call ? `${company.name}, last call: ${formatDay(localDay(call.startedAt, workspace.timeZone))}` : company.name, link: null });
    }
  }
  if (recipe.also.includes("changes")) {
    const rows = await db.select().from(changes).where(and(notMadeUp(changes.id), gte(changes.happenedOn, addDays(today, -DAYS_OF_CHANGES)))).orderBy(desc(changes.happenedOn), changes.id).limit(10);
    extras.push(...rows.map((row) => ({ label: "Change you logged", text: `${formatDay(row.happenedOn)}: ${row.title}`, link: null })));
  }
  if (picked.answer) {
    const saved = (await listAnswers(db, actor, workspace)).find((item) => item.id === picked.answer)?.answer;
    const answer = saved ?? await findTurn({ env, db, actor, workspace }, picked.answer);
    if (!answer) throw new AppError("not_found");
    const links = new Map(answer.sources.map((source) => [source.id, source.link]));
    const approved = new Map((await readFacts(db, {})).map((fact) => [factLink(fact.key), fact]));
    let [oldFacts, others] = [false, false];
    for (const line of answer.lines) {
      const said = line.filter((part) => part.kind === "quote").map((part) => part.text);
      // A quote comes along only if it is cleared, and then as a quote. The words around it go with it.
      if (said.length > 0) { quoted.push(...said); continue; }
      const stated = line.filter((part) => part.kind === "fact").map((part) => links.get(part.source ?? "") ?? "").filter((link) => link.startsWith("/m/brain?"));
      const known = stated.flatMap((link) => approved.get(link) ?? []);
      // One that was retired since, or that is for the team only, stays out, and so do the words around it.
      if (known.length < stated.length) { oldFacts = true; continue; }
      if (!saved) {
        // Nobody chose to keep this answer, so only what someone approved comes along, in the approved words.
        if (known.length === 0) others = true;
        extras.push(...known.map((fact) => ({ label: factLabel(fact.key), text: fact.statement, link: factLink(fact.key) })));
        continue;
      }
      const source = line.find((part) => part.source !== null)?.source;
      extras.push({ label: `Your saved answer: ${answer.question}`.slice(0, 200), text: line.map((part) => part.text).join(""), link: source ? links.get(source) ?? null : null });
    }
    if (oldFacts) notes.push("A fact in that answer was left out. It is for your team only, or isn't approved any more.");
    if (others) notes.push("Numbers and other details from the chat were left out. From a chat, a draft gets only approved facts and quotes marked safe to use.");
  }
  const safe = extras.filter((extra) => !unsafe(extra.text));
  if (safe.length < extras.length) notes.push("Something was left out, because it held a link, a contact detail or instructions for an AI.");
  return { extras: safe, notes: [...new Set(notes)], quoted };
}

export type Material = { facts: ReadFact[]; quotes: ClearedQuote[] };
/** The facts and quotes a recipe reads. The ones closest to what the person typed come first. */
export async function readMaterial(db: Db, reads: Pick<Recipe, "facts" | "quotes">, about: string, quoted: readonly string[] = []): Promise<Material> {
  const [found, cleared, asked] = await Promise.all([
    readFacts(db, { types: [...new Set([...reads.facts, "tone" as const])] }),
    reads.quotes.length > 0 ? readCleared(db, { topics: reads.quotes }) : [],
    quoted.length > 0 ? readCleared(db, { inText: quoted.join("\n") }) : [],
  ]);
  const words = [...new Set(about.toLowerCase().match(/[a-z]{4,}/g) ?? [])];
  const near = (text: string) => { const low = text.toLowerCase(); return words.filter((word) => low.includes(word)).length; };
  const byNear = <T,>(items: readonly T[], text: (item: T) => string) => items.map((item) => ({ item, score: near(text(item)) })).sort((a, b) => b.score - a.score).map(({ item }) => item);
  const all = [...asked, ...byNear(cleared, (quote) => quote.text)];
  return { facts: byNear(found.filter(mayBeWritten), (fact) => `${fact.key} ${fact.statement}`).slice(0, MOST_FACTS), quotes: all.filter((quote, i) => all.findIndex((other) => other.text === quote.text) === i).slice(0, MOST_QUOTES) };
}

const nameOf = (value: unknown): string | undefined => { const name = (value as { name?: unknown } | null)?.name; return typeof name === "string" && name.trim() !== "" ? name.trim() : undefined; };
/** A competitor's name: the detail "name" of the fact, or else the short name if the fact says it. */
function rivalOf(fact: Pick<Fact, "type" | "key" | "statement" | "valueJson">): string | undefined {
  if (fact.type !== "competitor") return undefined;
  const short = fact.key.slice(fact.key.indexOf(".") + 1).replaceAll("_", " ");
  const at = fact.statement.toLowerCase().indexOf(short);
  // Without either, its first word is the best guess: "Brindlecrew has a large calendar view."
  return nameOf(fact.valueJson) ?? (at >= 0 ? fact.statement.slice(at, at + short.length) : fact.statement.split(/\s+/)[0]!.replace(/[^\p{L}\p{N}-]+$/u, ""));
}
const evidence = (fact: Pick<Fact, "id" | "type" | "key" | "statement" | "valueJson">): Evidence => ({ id: fact.id, text: fact.statement, also: fact.key, about: rivalOf(fact) });

const INTERNAL = "In the Brain, this is marked as internal, so it stays with your team.";
const LEAST_WORDS = 4;
const tidy = (text: string): string => plain(text).replace(/\s+/g, " ").replace(/[.!?"\s]+$/, "").trim();
/**
 * Sentences of a text that repeat, word for word, what the Brain keeps inside the
 * team. Nothing of ours puts them there, but a person can type or paste one.
 */
export async function teamNotesIn(db: Db, text: string): Promise<{ start: number; text: string }[]> {
  const rows = await db.select().from(facts).where(inArray(facts.status, ["approved", "draft"])).limit(2_000);
  const open = rows.flatMap((fact) => outside(fact)?.statement ?? []).map(tidy).join("\n");
  const notes = rows.flatMap((fact) => [
    ...(outside(fact)?.statement === fact.statement ? [] : [fact.statement]), ...(fact.audience === "internal" ? [fact.sayLine ?? ""] : []),
    ...TEAM_DETAILS.flatMap((name) => { const value = (fact.valueJson as Record<string, unknown> | null)?.[name]; return Array.isArray(value) ? value.filter((item) => typeof item === "string") : textOf(fact.valueJson, name) ?? []; }),
  ]).flatMap((note) => [...sentencesIn(note)].map((sentence) => tidy(sentence.text))).filter((note) => note.split(" ").length >= LEAST_WORDS && !open.includes(note));
  return [...sentencesIn(text)].filter((sentence) => { const said = tidy(sentence.text.replace(/[*_`]/g, "")); return notes.some((note) => said.includes(note)); }).map(({ start, text: words }) => ({ start, text: words }));
}
/** The text for an AI, without them. */
export async function withoutTeamNotes(db: Db, text: string): Promise<{ text: string; leftOut: boolean }> {
  const notes = await teamNotesIn(db, text);
  return { text: notes.toReversed().reduce((left, note) => left.slice(0, note.start) + left.slice(note.start + note.text.length), text), leftOut: notes.length > 0 };
}

type Checked = Omit<Claim, "from"> & { sources: { label: string; link: string | null }[] };
/** Every sentence that states something, with what backs it today: a fact that was retired since backs nothing. */
export async function checkText(db: Db, workspace: Workspace, text: string, { extras, typed, voice = null }: { extras: readonly Extra[]; typed: string; /** The person it is written for. Then each story in it has to be theirs. */ voice?: Pick<Voice, "stories"> | null }): Promise<Checked[]> {
  const [notes, known, waiting, used, retold, knownNames] = await Promise.all([
    teamNotesIn(db, text),
    readFacts(db, {}), db.select().from(facts).where(and(eq(facts.status, "draft"), eq(facts.audience, "public"))).limit(1000), readCleared(db, { inText: text }), readCleared(db, {}), namesIn(db, text),
  ]);
  // A feature that isn't live backs no sentence, whatever its fact says.
  const approved = known.filter(mayBeWritten);
  const sources: ClaimSources = {
    us: workspace.name,
    facts: [...approved.map(evidence), ...extras.map((extra, i) => ({ id: `extra-${i}`, text: extra.text, also: extra.label }))],
    waiting: waiting.flatMap((fact) => outside(fact) ?? []).map(evidence), quotes: [...used, ...retold.filter((quote) => !used.some((one) => one.id === quote.id))], typed, knownNames,
  };
  const named = new Map<string, { label: string; link: string | null }>([
    ...approved.map((fact) => [fact.id, { label: factLabel(fact.key), link: factLink(fact.key) }] as const),
    ...extras.map((extra, i) => [`extra-${i}`, { label: extra.label, link: extra.link }] as const),
    ...sources.quotes.map((quote) => [quote.id, { label: `Quote marked safe to use: ${quote.company}`, link: null }] as const),
  ]);
  const found = findClaims(text, sources).map(({ from, ...claim }): Checked => ({ ...claim, sources: from.map((id) => named.get(id)!) }));
  const told = voice ? withStories(text, found, voice.stories, used.map((quote) => quote.text)) : found;
  const inside = notes.map(({ start, text: words }): Checked => ({ start, end: start + words.length, text: words, kind: "proof", why: INTERNAL, sources: [] }));
  return [...told.filter((claim) => !inside.some((note) => note.start === claim.start)), ...inside].sort((a, b) => a.start - b.start);
}

/** Facts, quotes and voices as they stood when a draft was looked through. If one changes in the same moment, the look counts for nothing. */
export const sourcesNow = sql<string>`(select (select count(*) || ':' || coalesce(max(updated_at), 0) from facts) || '|' || (select count(*) || ':' || coalesce(max(updated_at), 0) from quotes) || '|' || (select count(*) || ':' || coalesce(max(updated_at), 0) from voice_profiles))`;
