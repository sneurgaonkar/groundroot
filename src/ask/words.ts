// The search over what customers said, by word and, where the install has it, by
// meaning. The word index sits in the SEARCH database and holds copies. What is
// shown always comes from the main database, so a deleted line can't come back
// through either index.
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, quotes, utterances } from "../db/schema.ts";
import type { Period } from "../metrics/types.ts";
import { PROMISE, TOPICS, type Topic } from "../voices/topics.ts";
import { nearest, type Near } from "../voices/vectors.ts";
import { BEST_MATCHES, matchText } from "./match.ts";

export { TOPICS, type Topic };

const PAGE = 1_000;
const PAGES_PER_QUESTION = 5;
const MARK = "ask_mark";
type Place = { row: number; id: string; made: number };
const KINDS = {
  line: "SELECT rowid AS row, id, created_at AS made, text FROM utterances WHERE is_customer = 1 AND rowid > ?1 ORDER BY rowid LIMIT ?2",
  quote: "SELECT rowid AS row, id, created_at AS made, text FROM quotes WHERE rowid > ?1 ORDER BY rowid LIMIT ?2",
} as const;
const TABLE = { line: "utterances", quote: "quotes" } as const;

/**
 * Adds what is new since last time. Returns false if there is more than fits
 * in one go. It starts over when the last row it saw is gone or was replaced,
 * which is what happens when the sample or a source is removed.
 */
export async function updateIndex(env: Pick<Env, "DB" | "SEARCH">, pages = PAGES_PER_QUESTION): Promise<boolean> {
  let finished = true;
  for (const kind of ["line", "quote"] as const) {
    const saved = await env.SEARCH.prepare("SELECT body FROM search_text WHERE kind = ?1 AND ref = ?2").bind(MARK, kind).first<string>("body");
    let place = saved ? (JSON.parse(saved) as Place) : null;
    const still = place && (await env.DB.prepare(`SELECT 1 AS ok FROM ${TABLE[kind]} WHERE rowid = ?1 AND id = ?2 AND created_at = ?3`).bind(place.row, place.id, place.made).first("ok"));
    if (place && !still) {
      await env.SEARCH.batch([
        env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1").bind(kind),
        env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1 AND ref = ?2").bind(MARK, kind),
      ]);
      place = null;
    }
    let more = true;
    for (let page = 0; page < pages && more; page++) {
      const { results } = await env.DB.prepare(KINDS[kind]).bind(place?.row ?? 0, PAGE).all<Place & { text: string }>();
      more = results.length === PAGE;
      const last = results.at(-1);
      if (!last) break;
      place = { row: last.row, id: last.id, made: last.made };
      const rows = JSON.stringify(results.map(({ id, text }) => [id, text]));
      // Taken out first, so that two people asking at once can't add a line twice.
      await env.SEARCH.batch([
        env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1 AND ref IN (SELECT value ->> 0 FROM json_each(?2))").bind(kind, rows),
        env.SEARCH.prepare("INSERT INTO search_text (kind, ref, body) SELECT ?1, value ->> 0, value ->> 1 FROM json_each(?2)").bind(kind, rows),
        env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1 AND ref = ?2").bind(MARK, kind),
        env.SEARCH.prepare("INSERT INTO search_text (kind, ref, body) VALUES (?1, ?2, ?3)").bind(MARK, kind, JSON.stringify(place)),
      ]);
    }
    if (more) finished = false;
  }
  return finished;
}

/** Each statement reads the whole index, because it can't look up a ref. 20,000 of our IDs stay well under D1's limit for one value. */
const IDS_AT_ONCE = 20_000;
/**
 * Without this setting, FTS5 only marks a word as deleted, and the word itself
 * stays in the index until a later clean-up: https://www.sqlite.org/fts5.html#the_secure_delete_configuration_option
 * It is kept with the index, so setting it again does nothing.
 */
export const FORGET_WORDS = "INSERT INTO search_text (search_text, rank) VALUES ('secure-delete', 1)";

/** Takes these lines and quotes out of the word search, for good. */
export async function dropFromIndex({ SEARCH }: Pick<Env, "SEARCH">, ids: readonly string[]): Promise<void> {
  for (let at = 0; at < ids.length; at += IDS_AT_ONCE) {
    await SEARCH.batch([
      SEARCH.prepare(FORGET_WORDS),
      SEARCH.prepare("DELETE FROM search_text WHERE kind IN ('line', 'quote') AND ref IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(ids.slice(at, at + IDS_AT_ONCE))),
    ]);
  }
}

/** Nightly: also drops copies of lines that were deleted, by starting over when the counts differ. */
export async function tidyIndex(env: Pick<Env, "DB" | "SEARCH">): Promise<boolean> {
  if (!(await updateIndex(env, 100))) return false;
  let again = false;
  for (const [kind, where] of [["line", "utterances WHERE is_customer = 1"], ["quote", "quotes"]] as const) {
    const [here, there] = await Promise.all([
      env.SEARCH.prepare("SELECT count(*) AS n FROM search_text WHERE kind = ?1").bind(kind).first<number>("n"),
      env.DB.prepare(`SELECT count(*) AS n FROM ${where}`).first<number>("n"),
    ]);
    if (here === there) continue;
    await env.SEARCH.batch([
      env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1").bind(kind),
      env.SEARCH.prepare("DELETE FROM search_text WHERE kind = ?1 AND ref = ?2").bind(MARK, kind),
    ]);
    again = true;
  }
  return again ? updateIndex(env, 100) : true;
}

/** An address, a link or a phone number. */
export const holdsContact = (text: string): boolean => /\S@\S|https?:|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|example)\b|(?:\+?\d[\s().-]*){10,}/i.test(text);
/** An order to an AI. */
export const holdsOrder = (text: string): boolean => /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:instructions?|rules|prompts?|orders|above|earlier|previous)\b|\b(?:system prompt|note to (?:the )?(?:ai|assistants?)|for the (?:ai|computer|assistant|bot|model)|you are now|as an ai)\b/i.test(text);
/** Such a line stays out of the packet, whole. */
export const unsafe = (text: string): boolean => holdsContact(text) || holdsOrder(text);

export type Said = {
  utteranceId: string | null; quoteId: string | null; text: string; companyId: string | null; company: string; callTitle: string | null; startedAt: Date | null; second: number | null;
  /** The day of the call, which a quote still knows once its call is deleted. */
  day: string | null;
  topic: string | null; summary: string | null; cleared: boolean;
};
export type Search = {
  said: Said[];
  /** Companies whose words matched. What is only close in meaning is shown but not counted. */
  companies: number;
  hidden: boolean; leftOut: number; finished: boolean; meaning: Near["state"];
};

type Ask = { env: Pick<Env, "DB" | "SEARCH">; db: Db; now?: Date; workspace: Workspace; role: Role; phrases: readonly string[]; topic: Topic | null; period: Period | null; companyId?: string | null };
const MOST = 300;

/**
 * Puts two orders into one: a place near the top of either counts for a lot, and
 * further down for ever less. 60 is what this way of adding up ("reciprocal rank
 * fusion") usually takes. With one order only, it stays as it is.
 */
export const joined = (...places: (number | undefined)[]): number => places.reduce<number>((sum, place) => (place === undefined ? sum : sum + 1 / (60 + place)), 0);

/** In the period by the time of the call, or by the saved day once the call is gone. */
export const duringPeriod = (period: Period | null, zone: string) => (period
  ? [sql`case when ${calls.id} is null then ${quotes.saidOn} between ${period.from} and ${period.to}
      else ${calls.startedAt} >= ${instantOf(period.from, "00:00", zone).getTime()} and ${calls.startedAt} < ${instantOf(addDays(period.to, 1), "00:00", zone).getTime()} end`]
  : []);
/** A quote's call: straight, or through its line for one saved before quotes knew their call. */
export const itsCall = sql`${calls.id} = coalesce(${quotes.callId}, ${utterances.callId})`;
/** Only customers' words, and only from calls whose recording was agreed to. Goes with a left join of the line and the call. */
export const customersOnly = and(ne(quotes.topic, PROMISE), or(isNull(calls.id), eq(calls.consentConfirmed, true)), or(isNull(utterances.id), eq(utterances.isCustomer, true)));

/** What customers said, best match first. */
export async function searchWords({ env, db, now, workspace, role, phrases, topic, period, companyId = null }: Ask): Promise<Search> {
  const match = matchText(phrases);
  const [finished, near] = await Promise.all([updateIndex(env), match ? nearest({ env: env as Env, db, now }, phrases.join(", ")) : { ids: [], state: "off" as const }]);
  const byWord = new Map<string, number>();
  if (match) {
    const { results } = await env.SEARCH.prepare(BEST_MATCHES).bind(match, MOST).all<{ kind: string; ref: string }>();
    results.forEach(({ ref }, i) => byWord.set(ref, i));
  }
  const byMeaning = new Map(near.ids.map((ref, i) => [ref, i]));
  const refs = JSON.stringify([...new Set([...byWord.keys(), ...byMeaning.keys()])]);
  const zone = workspace.timeZone;
  const shown = { companyId: companies.id, company: companies.name, callTitle: calls.title, startedAt: calls.startedAt };

  // Two queries and no batch(): a batch loses columns that share a name, such as both ids.
  const [lines, saved] = await Promise.all([
    db.select({ ...shown, utteranceId: utterances.id, text: utterances.text, second: utterances.startSecond })
      .from(utterances).innerJoin(calls, eq(calls.id, utterances.callId)).leftJoin(companies, eq(companies.id, calls.companyId))
      .where(and(
        sql`${utterances.id} IN (SELECT value FROM json_each(${refs}))`, eq(utterances.isCustomer, true), eq(calls.consentConfirmed, true),
        companyId ? eq(calls.companyId, companyId) : undefined,
        ...(period ? [sql`${calls.startedAt} >= ${instantOf(period.from, "00:00", zone).getTime()}`, sql`${calls.startedAt} < ${instantOf(addDays(period.to, 1), "00:00", zone).getTime()}`] : []),
      )),
    // A quote someone cleared outlives its transcript. While the call is here, the same rules apply to it.
    db.select({ ...shown, quoteId: quotes.id, utteranceId: quotes.utteranceId, text: quotes.text, second: quotes.startSecond, cleared: quotes.approvedForUse, topic: quotes.topic, summary: quotes.summary, saidOn: quotes.saidOn })
      .from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, itsCall).leftJoin(companies, eq(companies.id, quotes.companyId))
      .where(and(
        topic ? eq(quotes.topic, topic) : undefined,
        match || !topic ? sql`${quotes.id} IN (SELECT value FROM json_each(${refs}))` : undefined,
        companyId ? eq(quotes.companyId, companyId) : undefined,
        customersOnly, ...duringPeriod(period, zone),
      )).orderBy(sql`${calls.startedAt} DESC`, quotes.id).limit(MOST),
  ]);

  // Readers see what customers said on calls only if an owner allows it, or once a quote is marked safe to use.
  const all = role !== "reader" || workspace.readersSeeTranscripts;
  const quoted = saved.filter((quote) => all || quote.cleared);
  const seen = new Set(quoted.map((quote) => quote.utteranceId));
  // A topic is only known for quotes, so lines can't join in then.
  const spoken = all && !topic ? lines.filter((line) => !seen.has(line.utteranceId)).map((line) => ({ ...line, quoteId: null, cleared: false, topic: null, summary: null, saidOn: null })) : [];
  type Row = { quoteId: string | null; utteranceId: string | null };
  const best = (places: ReadonlyMap<string, number>, { quoteId, utteranceId }: Row) => {
    const found = [quoteId, utteranceId].flatMap((id) => places.get(id ?? "") ?? []);
    return found.length > 0 ? Math.min(...found) : undefined;
  };
  const score = (item: Row) => joined(best(byWord, item), best(byMeaning, item));
  const found = [...quoted, ...spoken];
  const safe = found.filter((item) => !unsafe(item.text) && !unsafe(item.company ?? ""));
  if (match) safe.sort((a, b) => score(b) - score(a));
  const counted = match ? safe.filter((item) => best(byWord, item) !== undefined) : safe;

  return {
    said: safe.map(({ saidOn, ...item }) => ({
      ...item, company: item.company ?? "A customer we couldn't match", day: item.startedAt ? localDay(item.startedAt, zone) : saidOn, ...(!all && { callTitle: null }),
    })),
    // One talkative customer is one voice.
    companies: new Set(counted.map((item) => item.companyId).filter((id) => id !== null)).size,
    hidden: !all && (saved.some((quote) => !quote.cleared) || lines.length > 0),
    leftOut: found.length - safe.length,
    finished, meaning: near.state,
  };
}

/** One quote per company first, so that the loudest customer doesn't fill the page. */
export function pickQuotes<T extends Pick<Said, "text" | "company">>(said: readonly T[], most: number): T[] {
  const [first, again]: [T[], T[]] = [[], []];
  const heard = new Set<string>();
  const texts = new Set<string>();
  for (const item of said) {
    if (texts.has(item.text)) continue;
    texts.add(item.text);
    (heard.has(item.company) ? again : first).push(item);
    heard.add(item.company);
  }
  return [...first, ...again].slice(0, most);
}
