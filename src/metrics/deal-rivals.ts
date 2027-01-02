// Which competitors came up on an open deal, and how earlier deals against
// them ended. A plan for a deal is worked out from this each time it is
// opened. Nothing is saved, so a second mention can't make a second plan.
import { sql, type SQL } from "drizzle-orm";
import { crmText } from "../crm-text/store.ts";
import type { TextKind } from "../connectors/types.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { mentionsOn, readRivals, rivalsIn, type Rival } from "./said-on-deals.ts";

const DAY = 86_400_000;
/** Deals that ended longer ago than this say little about today. */
export const RECORD_MONTHS = 24;
/** With fewer deals than this, a rate says more than we know. The same as in the Win and loss report. */
const LEAST_FOR_RATE = 10;
/** The first load of a tool brings years of calls. Only what happened lately is news. */
const NEWS_DAYS = 3;

export type OpenDeal = { id: string; companyId: string | null; createdOn: Date };
/** One place where a competitor's name was found. `from` is "call" for a customer's own words, and else the kind of text in the CRM. */
export type Named = { deal: string; id: string; at: number; text: string; rivals: Rival[]; from: "call" | `crm_${TextKind}`; /** Opens the call. */ call: string | null };
type At = { db: Db; now: Date; /** How many days the texts of a CRM are kept. */ keepDays: number };

/** Everything that names one of these competitors on these deals, newest first. */
export async function namedOn({ db, now, keepDays }: At, deals: readonly OpenDeal[], rivals: readonly Rival[]): Promise<Named[]> {
  if (deals.length === 0 || rivals.length === 0) return [];
  const rows = deals.map((one) => [one.id, one.companyId, one.createdOn.getTime()] as const);
  const [said, written] = await Promise.all([
    mentionsOn(db, sql`select value ->> 0 as id, value ->> 1 as company_id, value ->> 2 as created_on, ${now.getTime()} as until from json_each(${JSON.stringify(rows)})`, rivals),
    crmText.named({ DB: db.$client }, { words: rivals.map((one) => one.name), deals: rows, keepDays, now }),
  ]);
  return [
    ...said.map(({ deal, id, at, text, call, rivals: named }): Named => ({ deal, id, at, text, call, rivals: named, from: "call" })),
    ...written.flatMap(({ deal, id, text, kind, happenedAt }): Named[] => { const named = rivalsIn(text, rivals); return named.length > 0 ? [{ deal, id, at: happenedAt.getTime(), text, call: null, rivals: named, from: `crm_${kind}` }] : []; }),
  ].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

export type PastDeal = { id: string; companyId: string | null; company: string | null; won: boolean; closedAt: number; reason: string | null };
/** `rate` is null with too few deals. `deals` has the newest first. */
export type RivalRecord = { won: number; lost: number; rate: number | null; deals: PastDeal[] };

/** How the deals of one CRM ended in which a customer named the competitor before the end, or the reason names it. By the competitor's key. */
export async function recordsAgainst({ db, now }: Pick<At, "db" | "now">, sourceId: string, rivals: readonly Rival[]): Promise<Map<string, RivalRecord>> {
  const from = new Date(now); from.setUTCMonth(from.getUTCMonth() - RECORD_MONTHS);
  const ended = sql`d.source_id = ${sourceId} and d.is_open = 0 and d.deleted_at is null and d.closed_at >= ${from.getTime()} and d.closed_at <= ${now.getTime()}`;
  const found = new Map<string, RivalRecord>(rivals.map((one) => [one.key, { won: 0, lost: 0, rate: null, deals: [] }]));
  if (rivals.length === 0) return found;
  const [rows, said] = await Promise.all([
    db.all<Omit<PastDeal, "won"> & { won: number }>(sql`select d.id, d.company_id as companyId, c.name as company, d.is_won as won, d.closed_at as closedAt, d.close_reason as reason from deals d left join companies c on c.id = d.company_id where ${ended} order by d.closed_at desc, d.id`),
    mentionsOn(db, sql`select d.id, d.company_id, d.created_on, d.closed_at as until from deals d where ${ended}`, rivals),
  ]);
  const named = new Map<string, Set<string>>();
  for (const one of said) named.set(one.deal, new Set([...named.get(one.deal) ?? [], ...one.rivals.map((rival) => rival.key)]));
  for (const { won, ...row } of rows) {
    for (const key of new Set([...named.get(row.id) ?? [], ...rivalsIn(row.reason ?? "", rivals).map((one) => one.key)])) {
      const record = found.get(key)!;
      record[won === 1 ? "won" : "lost"]++;
      record.deals.push({ ...row, won: won === 1 });
    }
  }
  for (const record of found.values()) if (record.deals.length >= LEAST_FOR_RATE) record.rate = record.won / record.deals.length;
  return found;
}

export type NewlyNamed = { deal: string; rival: string; at: Date; name: string; amount: number | null; currency: string };
/** Competitors that came up on an open deal for the first time, and came in after `since`. With `sample`, the made-up company's too, by when they were said. */
export async function newlyNamed(at: At, { since, sample }: { since: Date; sample: boolean }): Promise<NewlyNamed[]> {
  const { db, now } = at;
  const from = sample ? since : new Date(now.getTime() - NEWS_DAYS * DAY);
  const lately = (table: SQL, when: SQL, on: SQL) => sql`exists (select 1 from ${table} where ${on} and ${when} > ${from.getTime()} and ${when} <= ${now.getTime()})`;
  const kinds = await Promise.all((sample ? [false, true] : [false]).map(async (made) => {
    const [rivals, rows] = await Promise.all([
      readRivals(db, made),
      db.all<{ id: string; companyId: string | null; createdOn: number; name: string; amount: number | null; currency: string }>(sql`select d.id, d.company_id as companyId, d.created_on as createdOn, d.name, d.amount, d.currency from deals d join sources s on s.id = d.source_id
        where d.is_open = 1 and d.deleted_at is null and s.status <> 'disconnected' and (d.id glob ${`${SAMPLE_PREFIX}*`}) = ${made ? 1 : 0} and (${lately(sql`calls c`, sql`c.started_at`, sql`c.deal_id = d.id`)} or ${lately(sql`calls c`, sql`c.started_at`, sql`c.company_id = d.company_id and c.deal_id is null`)}
          or ${lately(sql`activities a`, sql`a.happened_at`, sql`a.deal_id = d.id`)} or ${lately(sql`activities a`, sql`a.happened_at`, sql`a.company_id = d.company_id and a.deal_id is null`)})`),
    ]);
    const about = new Map(rows.map((row) => [row.id, row])), first = new Map<string, Named & { rival: string }>();
    // Newest first, so the oldest stays.
    for (const one of await namedOn(at, rows.map((row) => ({ ...row, createdOn: new Date(row.createdOn) })), rivals)) for (const rival of one.rivals) first.set(`${one.deal}:${rival.key}`, { ...one, rival: rival.key });
    return [...first.values()].filter((one) => one.at > from.getTime()).map((one) => ({ id: one.id, found: { deal: one.deal, rival: one.rival, at: new Date(one.at), name: about.get(one.deal)!.name, amount: about.get(one.deal)!.amount, currency: about.get(one.deal)!.currency } }));
  }));
  const all = kinds.flat();
  if (all.length === 0 || sample) return all.map((one) => one.found);
  // A night's sync brings the calls of the day before, so they are new by when they arrived.
  const ids = sql`(select value from json_each(${JSON.stringify(all.map((one) => one.id))}))`;
  const arrived = new Set((await db.all<{ id: string }>(sql`select id from utterances where id in ${ids} and created_at > ${since.getTime()} union select id from quotes where id in ${ids} and created_at > ${since.getTime()} union select id from activity_text where id in ${ids} and created_at > ${since.getTime()}`)).map((row) => row.id));
  return all.filter((one) => arrived.has(one.id)).map((one) => one.found);
}
