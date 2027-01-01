// What is new since the last run: calls, notes about changes, new stages and
// forms in the CRM, and what changed on the company's own web pages. Code
// decides here who said something. The AI never does.
import { and, eq, sql } from "drizzle-orm";
import { unsafe } from "../ask/words.ts";
import type { Db } from "../db/index.ts";
import { facts, outputs, SAMPLE_PREFIX, watchedPages, type FACT_TYPES } from "../db/schema.ts";
import { onlySampleHeard } from "../metrics/voices.ts";
import type { SPEAKERS } from "./shape.ts";

type FactType = (typeof FACT_TYPES)[number];
export type Speaker = (typeof SPEAKERS)[number];
/** Where the words are. Only a public web page's own words are copied: the rest is read again each time it is shown. */
export type Ref = { line: string } | { message: string } | { change: string } | { row: string } | { url: string; quote: string };
export type Item = { who: Speaker; text: string; ref: Ref };

const DAY_MS = 24 * 60 * 60_000;
/** Rows can come in while a run is under way, so each run looks a day further back than the last one began. */
const OVERLAP_MS = DAY_MS;
const FIRST_MS = 7 * DAY_MS;
const LONGEST_MS = 14 * DAY_MS;
/** A call from long ago that is brought in today says how things were. */
const CALL_DAYS = 30;
const MOST_CALLS = 40;
const LINE_CHARS = 2_000;

export const RECORDS = "records";
export const MESSAGES = "messages";
const MOST_MESSAGES = 400;
/** What the last run left. It holds no words, only which rows were read. */
export type State = { since: number; seen: Record<string, number>; unread: { what: string; why: string }[] };
export type Half = { sample: boolean };
export async function halfOf(db: Db): Promise<Half> {
  const [has] = await db.all<{ own: number; sample: number }>(sql`select exists (select 1 from sources where route <> 'sample' and kind not in ('slack', 'teams', 'bigquery_copy')) as own, exists (select 1 from sources where route = 'sample') as sample`);
  return { sample: has!.sample === 1 && has!.own === 0 && await onlySampleHeard(db) };
}
/** The sample company's rows and your own are never read together. */
export const inHalf = (column: string, { sample }: Half) => sql.raw(`(${column} glob '${SAMPLE_PREFIX}*') = ${sample ? 1 : 0}`);

export function windowOf(last: State | null, now: Date): number {
  if (!last) return now.getTime() - FIRST_MS;
  return Math.max(last.since - OVERLAP_MS, now.getTime() - LONGEST_MS);
}

/** The calls with lines that weren't there the last time, oldest first, and how many don't fit in one night. */
export async function newCalls(db: Db, since: number, last: State | null, now: Date, half: Half): Promise<{ calls: { id: string; newest: number }[]; more: number }> {
  const rows = await db.all<{ id: string; newest: number }>(sql`
    select c.id as id, max(u.created_at) as newest from calls c join utterances u on u.call_id = c.id
    where c.consent_confirmed = 1 and c.left_out is null and ${inHalf("c.id", half)} and c.started_at between ${now.getTime() - CALL_DAYS * DAY_MS} and ${now.getTime()}
    group by c.id having max(u.created_at) >= ${since} order by c.started_at, c.id`);
  const fresh = rows.filter(({ id, newest }) => (last?.seen[id] ?? 0) < newest);
  return { calls: fresh.slice(0, MOST_CALLS), more: Math.max(0, fresh.length - MOST_CALLS) };
}

const nameKey = (name: string | null) => (name ?? "").trim().toLowerCase();
/** Whoever is named as the owner of a feature or a product fact speaks for the product. Names count only if exactly one person has them. */
export async function readCallItems(db: Db, callId: string): Promise<Item[]> {
  const [lines, product, sellers] = await Promise.all([
    db.all<{ id: string; text: string; customer: number; name: string }>(sql`
      select u.id as id, u.text as text, u.is_customer as customer, coalesce(p.name, u.speaker_ref) as name
      from utterances u join calls c on c.id = u.call_id left join people p on p.id = u.speaker_ref
      where u.call_id = ${callId} and c.consent_confirmed = 1 order by u.position`),
    db.all<{ name: string }>(sql`select w.name as name from user w where w.id in (select owner_id from facts where status = 'approved' and type in ('feature', 'product')) and (select count(*) from user x where lower(trim(x.name)) = lower(trim(w.name))) = 1`),
    db.all<{ name: string | null }>(sql`select name from owners where is_active = 1`),
  ]);
  const makers = new Set(product.map(({ name }) => nameKey(name))), sales = new Set(sellers.map(({ name }) => nameKey(name)));
  return lines.filter(({ text }) => text.trim() !== "" && !unsafe(text)).map(({ id, text, customer, name }) => ({
    who: customer ? "customer" : makers.has(nameKey(name)) ? "product" : sales.has(nameKey(name)) ? "sales" : "team", text: text.slice(0, LINE_CHARS), ref: { line: id },
  }));
}

/** Sentences from the team chat that weren't there the last time, oldest first, and how many don't fit in one night. Whoever keeps a product fact by now counts as product, matched by their account. */
export async function readMessages(db: Db, since: number, last: State | null, half: Half): Promise<{ items: Item[]; newest: number; more: number }> {
  const after = Math.max(last?.seen[MESSAGES] ?? 0, since - 1);
  const rows = await db.all<{ id: string; text: string; at: number; product: number; grp: string | null }>(sql`
    select m.id as id, m.text as text, m.created_at as at, m.role_group as grp, exists (select 1 from facts f where f.owner_id = m.user_id and f.status = 'approved' and f.type in ('feature', 'product')) as product
    from team_messages m where m.created_at > ${after} and ${inHalf("m.id", half)} order by m.created_at, m.said_at, m.id limit ${MOST_MESSAGES + 1}`);
  // Rows that were saved together have one time, so they are read together too.
  const cut = rows.length > MOST_MESSAGES ? rows.filter(({ at }) => at < rows.at(-1)!.at) : rows, some = cut.length > 0 ? cut : rows, newest = some.at(-1)?.at ?? after;
  const [left] = rows.length > MOST_MESSAGES ? await db.all<{ n: number }>(sql`select count(*) as n from team_messages m where m.created_at > ${newest} and ${inHalf("m.id", half)}`) : [];
  return {
    items: some.filter(({ text }) => !unsafe(text)).map(({ id, text, product, grp }): Item => ({ who: product ? "product" : grp === "sales" ? "sales" : "team", text: text.slice(0, LINE_CHARS), ref: { message: id } })),
    newest, more: left?.n ?? 0,
  };
}

/** Notes, CRM settings and own pages. A list that is there for the first time isn't news, so a tool counts from its second sync on. */
export async function readRecords(db: Db, since: number, half: Half): Promise<Item[]> {
  const [noted, settings, pages] = await Promise.all([
    db.all<{ id: string; title: string }>(sql`select id, title from changes where created_at >= ${since} and ${inHalf("id", half)} order by created_at, id limit 50`),
    db.all<{ id: string; text: string }>(sql`
      select x.id as id, x.text as text from (
        select id, source_id, created_at, 'New stage in the CRM: ' || name as text from stages
        union all select id, source_id, created_at, 'New pipeline in the CRM: ' || name from pipelines
        union all select id, source_id, created_at, 'New form on the website: ' || name from forms) x join sources s on s.id = x.source_id
      where x.created_at >= ${since} and s.created_at < ${since} and ${inHalf("x.id", half)} order by x.created_at, x.id limit 50`),
    db.select({ body: outputs.bodyJson }).from(outputs).innerJoin(watchedPages, eq(watchedPages.id, outputs.subjectRef))
      .where(and(eq(outputs.module, "signals"), eq(outputs.kind, "page_change"), eq(watchedPages.kind, "own"), sql`${outputs.createdAt} >= ${since}`, inHalf("outputs.id", half))).limit(20),
  ]);
  const items: Item[] = [
    ...noted.map(({ id, title }): Item => ({ who: "record", text: title, ref: { change: id } })), ...settings.map(({ id, text }): Item => ({ who: "record", text, ref: { row: id } })),
    ...pages.flatMap(({ body }) => {
      const { url, added } = (body ?? {}) as { url?: unknown; added?: unknown };
      return typeof url === "string" && Array.isArray(added) ? added.filter((line) => typeof line === "string").map((line): Item => ({ who: "website", text: line.slice(0, 500), ref: { url, quote: line.slice(0, 500) } })) : [];
    }),
  ];
  return items.filter(({ text }) => text.trim() !== "" && !unsafe(text));
}

/** Own pages that couldn't be read the last time, by address. */
export async function unreadPages(db: Db, half: Half): Promise<string[]> {
  const rows = await db.select({ url: watchedPages.url }).from(watchedPages).where(and(eq(watchedPages.kind, "own"), sql`${watchedPages.lastState} is not null and ${watchedPages.lastState} <> 'ok'`, inHalf("watched_pages.id", half))).limit(20);
  return rows.map(({ url }) => url);
}

export type Known = { id: string; key: string; type: FactType; statement: string; valueJson: unknown; status: "draft" | "approved" };
/** Approved facts and drafts. What counts as a lead and what the targets are is never up for a suggestion. */
export async function readKnown(db: Db, half: Half): Promise<Known[]> {
  const rows = await db.select({ id: facts.id, key: facts.key, type: facts.type, statement: facts.statement, valueJson: facts.valueJson, status: facts.status }).from(facts)
    .where(and(sql`${facts.status} <> 'retired' and ${facts.type} not in ('definition', 'target')`, inHalf("facts.id", half))).orderBy(facts.key).limit(400);
  return rows as Known[];
}
