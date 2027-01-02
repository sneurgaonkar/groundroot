// What customers said while a deal was going on, and which competitor they
// named. A call counts for the deal it belongs to. One that the tool tied to a
// company only counts for that company's deal of those days. Only customers'
// words, and only from calls whose recording was agreed to.
import { sql, type SQL } from "drizzle-orm";
import { names } from "../answers/names.ts";
import { subjectOf } from "../brain/playbook.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { PROMISE } from "../voices/topics.ts";

/** Shorter names would be found in ordinary words. */
const SHORTEST = 3;
/** More lines than this with a competitor's name in them, and the oldest are left out. */
const MOST_LINES = 20_000;

/** A competitor someone approved in Brain. Its key is the fact's. */
export type Rival = { key: string; name: string };

/** The sample's competitors go with the sample's deals, and yours with yours. Never mixed. */
export async function readRivals(db: Db, sample: boolean): Promise<Rival[]> {
  const rows = await db.all<{ key: string; value: string | null }>(sql`select key, value_json as value from facts where type = 'competitor' and status = 'approved' and (id glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0} order by key`);
  const seen = new Set<string>();
  return rows.flatMap(({ key, value }) => {
    const valueJson: unknown = value === null ? null : JSON.parse(value);
    const own = (valueJson as { name?: unknown } | null)?.name;
    // A fact without a name has one in its key, written small. A name in a sentence has a capital.
    const name = typeof own === "string" && own.trim() !== "" ? own.trim() : subjectOf({ key, valueJson }).replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
    if (name.length < SHORTEST || seen.has(name.toLowerCase())) return [];
    seen.add(name.toLowerCase());
    return [{ key, name }];
  });
}
/** Whole words only. */
export const rivalsIn = (text: string, rivals: readonly Rival[]): Rival[] => rivals.filter((one) => names(text, one.name));

/** `picked` gives one row per deal: id, company_id, created_on, and `until`, the last moment that counts for it. */
const talks = (picked: SQL): SQL => sql`picked as materialized (${picked}),
  talks as materialized (
    select d.id as deal, c.id as call, c.started_at as at from picked d join calls c on c.deal_id = d.id where c.consent_confirmed = 1 and c.left_out is null and c.started_at <= d.until
    union select d.id, c.id, c.started_at from picked d join calls c on c.company_id = d.company_id and c.deal_id is null
      where c.consent_confirmed = 1 and c.left_out is null and c.started_at >= d.created_on and c.started_at <= d.until)`;
/** A quote outlives its transcript, and then knows its call or at least its company and day. */
const quoted = sql`quoted as materialized (
    select t.deal, q.id, q.topic, t.at from talks t join quotes q on q.call_id = t.call left join utterances u on u.id = q.utterance_id where coalesce(u.is_customer, 1) = 1
    union select t.deal, q.id, q.topic, t.at from talks t join utterances u on u.call_id = t.call join quotes q on q.utterance_id = u.id where u.is_customer = 1
    union select d.id, q.id, q.topic, unixepoch(q.said_on) * 1000 from picked d join quotes q on q.company_id = d.company_id and q.call_id is null and q.utterance_id is null
      where q.said_on between date(d.created_on / 1000, 'unixepoch') and date(d.until / 1000, 'unixepoch'))`;

export type SaidQuote = { deal: string; id: string; topic: string; at: number };
/** One line or quote in which a customer named a competitor. */
export type Mention = { deal: string; id: string; text: string; at: number; /** null when only a quote is left of the call. */ call: string | null; cleared: boolean; rivals: Rival[] };
export type SaidOnDeals = { /** Deals with a call we could read, or a quote. */ heard: Set<string>; quotes: SaidQuote[]; mentions: Mention[] };

export async function saidOnDeals(db: Db, picked: SQL, rivals: readonly Rival[]): Promise<SaidOnDeals> {
  const [heard, quotes, mentions] = await Promise.all([
    db.all<{ deal: string }>(sql`with ${talks(picked)}, ${quoted}
      select deal from talks t where exists (select 1 from utterances u where u.call_id = t.call and u.is_customer = 1) union select deal from quoted`),
    db.all<SaidQuote>(sql`with ${talks(picked)}, ${quoted} select deal, id, topic, at from quoted where topic <> ${PROMISE}`),
    mentionsOn(db, picked, rivals),
  ]);
  return { heard: new Set(heard.map((row) => row.deal)), quotes, mentions };
}

/** Newest first. The same words are there once, as a line of the call or as the quote that is left of it. */
export async function mentionsOn(db: Db, picked: SQL, rivals: readonly Rival[]): Promise<Mention[]> {
  if (rivals.length === 0) return [];
  const has = (text: SQL) => sql`exists (select 1 from json_each(${JSON.stringify(rivals.map((one) => one.name.toLowerCase()))}) n where instr(lower(${text}), n.value) > 0)`;
  const rows = await db.all<Omit<Mention, "rivals" | "cleared"> & { cleared: number }>(sql`with ${talks(picked)}, ${quoted}
    select t.deal, u.id, u.text, t.at, t.call, exists (select 1 from quotes q where q.utterance_id = u.id and q.approved_for_use = 1) as cleared
      from talks t join utterances u on u.call_id = t.call where u.is_customer = 1 and ${has(sql`u.text`)}
    union all select k.deal, q.id, q.text, k.at, null, q.approved_for_use from quoted k join quotes q on q.id = k.id where q.utterance_id is null and q.topic <> ${PROMISE} and ${has(sql`q.text`)}
    order by 4 desc, 2 limit ${MOST_LINES}`);
  return rows.flatMap(({ cleared, ...row }) => { const named = rivalsIn(row.text, rivals); return named.length > 0 ? [{ ...row, cleared: cleared === 1, rivals: named }] : []; });
}
