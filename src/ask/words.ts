// Word search over what customers said. The index sits in the SEARCH database
// and holds copies. What is shown always comes from the main database, so a
// deleted line can't come back through the index.
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { addDays, instantOf } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, quotes, utterances } from "../db/schema.ts";
import type { Period } from "../metrics/types.ts";

export const TOPICS = ["reason to buy", "objection", "price", "competitor", "timing", "missing feature", "praise"] as const;
export type Topic = (typeof TOPICS)[number];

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

/** Any of the phrases, with all of a phrase's words. Each word is quoted, so nothing typed is read as search syntax. */
export function matchText(phrases: readonly string[]): string | null {
  const groups = phrases
    .map((phrase) => (phrase.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 6).map((word) => `"${word}"`))
    .filter((words) => words.length > 0)
    .map((words) => `(${words.join(" AND ")})`);
  return groups.length > 0 ? `body : (${groups.join(" OR ")})` : null;
}

/** An address, a phone number or an order to an AI. Such a line stays out of the packet, whole. */
export const unsafe = (text: string): boolean =>
  /\S@\S|https?:|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|example)\b|(?:\+?\d[\s().-]*){10,}/i.test(text)
  || /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:instructions?|rules|prompts?|orders|above|earlier|previous)\b|\b(?:system prompt|note to (?:the )?(?:ai|assistants?)|for the (?:ai|computer|assistant|bot|model)|you are now|as an ai)\b/i.test(text);

export type Said = { utteranceId: string | null; quoteId: string | null; text: string; companyId: string | null; company: string; callTitle: string | null; startedAt: Date | null; second: number | null };
export type Search = { said: Said[]; companies: number; hidden: boolean; leftOut: number; finished: boolean };

type Ask = { env: Pick<Env, "DB" | "SEARCH">; db: Db; workspace: Workspace; role: Role; phrases: readonly string[]; topic: Topic | null; period: Period | null };
const MOST = 300;
/** Bound to matchText() and to the most rows to give. `npm run load` times it too, because searching what people type needs the AI. */
export const BEST_MATCHES = "SELECT kind, ref FROM search_text WHERE search_text MATCH ?1 AND kind IN ('line', 'quote') ORDER BY rank, ref LIMIT ?2";

/** What customers said, best match first. Only customers' words, and only from calls whose recording was agreed to. */
export async function searchWords({ env, db, workspace, role, phrases, topic, period }: Ask): Promise<Search> {
  const finished = await updateIndex(env);
  const match = matchText(phrases);
  const order = new Map<string, number>();
  if (match) {
    const { results } = await env.SEARCH.prepare(BEST_MATCHES).bind(match, MOST).all<{ kind: string; ref: string }>();
    results.forEach(({ kind, ref }, i) => order.set(`${kind}|${ref}`, i));
  }
  const refs = (kind: "line" | "quote") => JSON.stringify([...order.keys()].filter((key) => key.startsWith(`${kind}|`)).map((key) => key.slice(kind.length + 1)));
  const inPeriod = period
    ? [sql`${calls.startedAt} >= ${instantOf(period.from, "00:00", workspace.timeZone).getTime()}`, sql`${calls.startedAt} < ${instantOf(addDays(period.to, 1), "00:00", workspace.timeZone).getTime()}`]
    : [];
  const shown = { companyId: companies.id, company: companies.name, callTitle: calls.title, startedAt: calls.startedAt };

  // Two queries and no batch(): a batch loses columns that share a name, such as both ids.
  const [lines, saved] = await Promise.all([
    db.select({ ...shown, utteranceId: utterances.id, text: utterances.text, second: utterances.startSecond })
      .from(utterances).innerJoin(calls, eq(calls.id, utterances.callId)).leftJoin(companies, eq(companies.id, calls.companyId))
      .where(and(sql`${utterances.id} IN (SELECT value FROM json_each(${refs("line")}))`, eq(utterances.isCustomer, true), eq(calls.consentConfirmed, true), ...inPeriod)),
    // A quote someone cleared outlives its transcript. While the call is here, the same rules apply to it.
    db.select({ ...shown, quoteId: quotes.id, utteranceId: quotes.utteranceId, text: quotes.text, second: quotes.startSecond, cleared: quotes.approvedForUse })
      .from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, eq(calls.id, utterances.callId)).leftJoin(companies, eq(companies.id, quotes.companyId))
      .where(and(
        topic ? eq(quotes.topic, topic) : undefined,
        match || !topic ? sql`${quotes.id} IN (SELECT value FROM json_each(${refs("quote")}))` : undefined,
        or(isNull(calls.id), and(eq(calls.consentConfirmed, true), eq(utterances.isCustomer, true))), ...inPeriod,
      )).orderBy(sql`${calls.startedAt} DESC`, quotes.id).limit(MOST),
  ]);

  // Readers see what customers said on calls only if an owner allows it, or once a quote is marked safe to use.
  const all = role !== "reader" || workspace.readersSeeTranscripts;
  const quoted = saved.filter((quote) => all || quote.cleared).map(({ cleared: _cleared, ...quote }) => quote);
  const seen = new Set(quoted.map((quote) => quote.utteranceId));
  // A topic is only known for quotes, so lines can't join in then.
  const spoken = all && !topic ? lines.filter((line) => !seen.has(line.utteranceId)).map((line) => ({ ...line, quoteId: null })) : [];
  const rank = (item: { quoteId: string | null; utteranceId: string | null }) => Math.min(order.get(`quote|${item.quoteId}`) ?? Infinity, order.get(`line|${item.utteranceId}`) ?? Infinity);
  const found = [...quoted, ...spoken];
  const safe = found.filter((item) => !unsafe(item.text) && !unsafe(item.company ?? ""));
  if (order.size > 0) safe.sort((a, b) => rank(a) - rank(b));

  return {
    said: safe.map((item) => ({ ...item, company: item.company ?? "A customer we couldn't match", ...(!all && { callTitle: null }) })),
    // One talkative customer is one voice.
    companies: new Set(safe.map((item) => item.companyId).filter((id) => id !== null)).size,
    hidden: !all && (saved.some((quote) => !quote.cleared) || lines.length > 0),
    leftOut: found.length - safe.length,
    finished,
  };
}

/** One quote per company first, so that the loudest customer doesn't fill the page. */
export function pickQuotes(said: readonly Said[], most: number): Said[] {
  const [first, again]: [Said[], Said[]] = [[], []];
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
