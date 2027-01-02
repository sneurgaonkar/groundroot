// Support tickets of the companies you know: how many are open, since when and
// about what. The one place that says what "open" and "urgent" mean for a
// ticket, for the company's page, the briefs and the renewals.
import { and, eq, sql, type SQL } from "drizzle-orm";
import { isSyncLate } from "../connectors/late.ts";
import { TICKET_KINDS } from "../connectors/types.ts";
import { daysBetween, localDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { jsonChunks } from "../db/bulk.ts";
import { companies, tickets, type sources } from "../db/schema.ts";
import { LIVE } from "./open-deals.ts";

const MOST = { listed: 5, topics: 5 };
/** A file says how tickets stood when it was made. After a week that says little. */
const OLD_FILE_DAYS = 7;

/** A ticket that isn't closed, from a tool that is still connected. One that waits for the customer is open too. */
const isOpen: SQL = sql`${tickets.state} <> 'closed' and ${tickets.sourceId} in (select id from ${LIVE})`;

/**
 * Which of these companies have an urgent ticket open. Nobody should suggest selling more to them. It knows only tickets that
 * were matched with a company, so "no" means "none that we know of".
 */
export async function withUrgentTicket(db: Db, companyIds: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const chunk of jsonChunks([...new Set(companyIds)])) {
    const rows = await db.selectDistinct({ id: tickets.companyId }).from(tickets).where(and(sql`${tickets.companyId} in (select value from json_each(${chunk}))`, eq(tickets.isUrgent, true), isOpen));
    for (const { id } of rows) if (id) found.add(id);
  }
  return found;
}
/** The same for one company. */
export const hasUrgentTicket = async (db: Db, companyId: string): Promise<boolean> => (await withUrgentTicket(db, [companyId])).has(companyId);

export type OpenTickets = {
  /** "none": no support tool is connected. "waiting": one is, and nothing came in yet. "old_file": the newest file is over a week old. */
  state: "none" | "waiting" | "ok" | "late" | "old_file";
  /** The oldest of the last good syncs. */
  asOf: string | null;
  open: number; urgent: number; waiting: number;
  oldest: { day: string; days: number } | null;
  /** The most frequent ones. null is for tickets without one. */
  topics: { topic: string | null; count: number }[];
  /** Urgent ones first, then the oldest. */
  listed: { id: string; day: string; days: number; topic: string | null; isUrgent: boolean; isWaiting: boolean }[];
};

/** As `isOpen`, for the plain question below. */
const MINE = sql`from tickets t where t.company_id = companies.id and t.state <> 'closed' and t.source_id in (select id from ${LIVE})`;
/**
 * All of it in one question, for a batch of someone else's: a run that writes many briefs may only ask so many.
 * `openTickets` reads the answer.
 */
export const ticketQuery = (db: Db, companyId: string) => db.select({
  topics: sql<string>`(select json_group_array(json_object('topic', topic, 'count', n, 'urgent', urgent, 'waiting', waiting, 'oldest', oldest)) from
    (select t.topic, count(*) as n, sum(t.is_urgent) as urgent, sum(t.state = 'waiting') as waiting, min(t.opened_at) as oldest ${MINE} group by t.topic order by n desc, t.topic is null, t.topic))`,
  listed: sql<string>`(select json_group_array(json_object('id', id, 'at', opened_at, 'topic', topic, 'isUrgent', is_urgent, 'state', state)) from
    (select t.* ${MINE} order by t.is_urgent desc, t.opened_at, t.id limit ${MOST.listed}))`,
  tools: sql<string>`(select json_group_array(json_object('kind', kind, 'route', route, 'status', status, 'lastOkAt', last_ok_at, 'createdAt', created_at, 'syncHours', sync_hours)) from sources
    where status <> 'disconnected' and (route = 'sample' or kind in (select value from json_each(${JSON.stringify(TICKET_KINDS)}))))`,
}).from(companies).where(eq(companies.id, companyId));

type Topic = { topic: string | null; count: number; urgent: number; waiting: number; oldest: number };
type Listed = { id: string; at: number; topic: string | null; isUrgent: number; state: string };
type Tool = Pick<typeof sources.$inferSelect, "kind" | "route" | "status" | "syncHours"> & { lastOkAt: number | null; createdAt: number };

export function openTickets(found: { topics: string; listed: string; tools: string } | undefined, zone: string, now: Date): OpenTickets {
  const [topics, listed, tools] = found ? [JSON.parse(found.topics) as Topic[], JSON.parse(found.listed) as Listed[], JSON.parse(found.tools) as Tool[]] : [[], [], []];
  const today = localDay(now, zone), dayOf = (at: number) => localDay(new Date(at), zone);
  const age = (at: number) => ({ day: dayOf(at), days: Math.max(0, daysBetween(dayOf(at), today)) });
  const add = (of: (one: Topic) => number) => topics.reduce((sum, one) => sum + of(one), 0);
  // Next to a tool of your own, the sample says nothing about how fresh the tickets are.
  const own = tools.filter((one) => one.route !== "sample"), all = own.length > 0 ? own : tools;
  const read = all.flatMap(({ lastOkAt }) => lastOkAt ?? []);
  const state = all.length === 0 ? "none" : all.some((one) => isSyncLate(one, now)) ? "late" : read.length === 0 ? "waiting"
    : all.some((one) => one.route === "csv" && one.lastOkAt !== null && daysBetween(dayOf(one.lastOkAt), today) > OLD_FILE_DAYS) ? "old_file" : "ok";
  return {
    state, asOf: read.length > 0 ? new Date(Math.min(...read)).toISOString() : null,
    open: add((one) => one.count), urgent: add((one) => one.urgent), waiting: add((one) => one.waiting),
    oldest: topics.length === 0 ? null : age(Math.min(...topics.map((one) => one.oldest))),
    topics: topics.slice(0, MOST.topics).map(({ topic, count }) => ({ topic, count })),
    listed: listed.map(({ id, at, topic, isUrgent, state: how }) => ({ id, topic, ...age(at), isUrgent: isUrgent === 1, isWaiting: how === "waiting" })),
  };
}
