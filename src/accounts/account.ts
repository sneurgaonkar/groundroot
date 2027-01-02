// Everything the hub knows about one company. The page and the briefs both
// read it here, so a brief can't say something its sources don't.
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { readFacts } from "../brain/index.ts";
import type { accountView } from "../core/api/accounts.ts";
import { dayRange, formatDay, localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, dealEvents, deals, followupMarks, leads, meetings, people, quotes, utterances } from "../db/schema.ts";
import { formatValue } from "../metrics/index.ts";
import { openTickets, ticketQuery } from "../metrics/tickets.ts";
import { readRivals } from "../metrics/said-on-deals.ts";
import { newsOfCompany } from "../news/show.ts";
import { fitOf } from "./fit.ts";
import { isSample, plansOn } from "./plans.ts";

export type Account = z.output<typeof accountView>;
type Quote = Account["quotes"][number];
type Entry = Account["timeline"][number];
export type AccountContext = { db: Db; workspace: Workspace; role: Role; now: Date };

const MOST = { deals: 10, names: 30, quotes: 20, promises: 20, timeline: 100, meetings: 10 };
/** With no quotes picked out yet, the last few things the customer said. A shorter line than this is "Yes, sure." */
const LAST_LINES = 4;
const LINE_LENGTH = 30;

export async function readAccount({ db, workspace, role, now }: AccountContext, id: string): Promise<Account | null> {
  const zone = workspace.timeZone;
  const today = localDay(now, zone);
  const dayOf = (instant: Date) => localDay(instant, zone);
  const mayName = role !== "reader";
  // As in Ask: readers get what customers said only if an owner allows it, or once it's marked safe to use.
  const all = mayName || workspace.readersSeeTranscripts;
  const saidOn = sql<string | null>`coalesce(${quotes.saidOn}, date(${calls.startedAt} / 1000, 'unixepoch'))`;
  const isDone = sql<number>`exists (select 1 from ${followupMarks} where ${followupMarks.item} = 'promise:' || coalesce(${quotes.utteranceId}, ${quotes.id}) and ${followupMarks.action} = 'done')`;
  const saidIn = (promise: boolean) => db.select({ id: quotes.id, text: quotes.text, topic: quotes.topic, startedAt: calls.startedAt, day: quotes.saidOn, title: calls.title, cleared: quotes.approvedForUse, callId: calls.id, done: isDone })
    .from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, eq(calls.id, sql`coalesce(${quotes.callId}, ${utterances.callId})`))
    .where(and(eq(quotes.companyId, id), promise ? eq(quotes.topic, "promise") : sql`${quotes.topic} <> 'promise'`,
      // Only a customer's words, and only from a call whose recording was agreed to.
      or(isNull(calls.id), eq(calls.consentConfirmed, true)), promise ? undefined : or(isNull(utterances.id), eq(utterances.isCustomer, true))))
    .orderBy(desc(saidOn), asc(quotes.startSecond), asc(quotes.id)).limit(promise ? MOST.promises : MOST.quotes);
  const mine = db.select({ id: deals.id }).from(deals).where(eq(deals.companyId, id));

  // The quotes stay out of the batch: it loses columns that share a name, and they join three tables.
  const [[[company], [counted], names, dealRows, coming, past, callRows, leadRows, eventRows, [ticketRow]], said, promised, facts, rivals, news] = await Promise.all([
    db.batch([
      db.select().from(companies).where(eq(companies.id, id)),
      db.select({ rows: count() }).from(people).where(and(eq(people.companyId, id), eq(people.isInternal, false))),
      db.select({ name: people.name }).from(people).where(and(eq(people.companyId, id), eq(people.isInternal, false), sql`${people.name} IS NOT NULL`)).groupBy(people.name).orderBy(people.name).limit(mayName ? MOST.names : 0),
      db.select().from(deals).where(and(eq(deals.companyId, id), isNull(deals.deletedAt))).orderBy(desc(deals.isOpen), desc(deals.createdOn)).limit(MOST.deals),
      db.select({ id: meetings.id, startsAt: meetings.startsAt, title: meetings.title }).from(meetings).where(and(eq(meetings.companyId, id), gte(meetings.startsAt, dayRange(today, zone).from))).orderBy(meetings.startsAt).limit(MOST.meetings),
      db.select({ id: meetings.id, startsAt: meetings.startsAt, title: meetings.title }).from(meetings).where(and(eq(meetings.companyId, id), lt(meetings.startsAt, dayRange(today, zone).from))).orderBy(desc(meetings.startsAt)).limit(MOST.timeline),
      db.select({ id: calls.id, title: calls.title, startedAt: calls.startedAt, minutes: calls.minutes, agreed: calls.consentConfirmed }).from(calls).where(and(eq(calls.companyId, id), lte(calls.startedAt, now))).orderBy(desc(calls.startedAt)).limit(MOST.timeline + 1),
      db.select({ id: leads.id, createdOn: leads.createdOn, source: leads.source }).from(leads).where(eq(leads.companyId, id)).orderBy(desc(leads.createdOn)).limit(MOST.timeline + 1),
      db.select({ id: dealEvents.id, dealId: dealEvents.dealId, field: dealEvents.field, before: dealEvents.oldValue, after: dealEvents.newValue, at: dealEvents.happenedAt }).from(dealEvents)
        .where(inArray(dealEvents.dealId, mine)).orderBy(desc(dealEvents.happenedAt), desc(dealEvents.id)).limit(MOST.timeline * 2),
      ticketQuery(db, id),
    ]),
    saidIn(false), saidIn(true),
    readFacts(db, { types: ["ideal_customer"] }), mayName ? readRivals(db, isSample(id)) : [], newsOfCompany(db, workspace, id),
  ]);
  if (!company) return null;

  const quote = ({ id: quoteId, text, topic, startedAt, day, title }: Omit<(typeof said)[number], "cleared">): Quote => ({ id: quoteId, text, topic, saidOn: day ?? (startedAt && dayOf(startedAt)), callTitle: all ? title : null });
  const allowed = (rows: typeof said) => rows.filter((row) => all || row.cleared);
  const planned = plansOn({ db, workspace, now }, dealRows.filter((deal) => deal.isOpen), rivals);
  let shown = allowed(said).map(quote);
  const newest = callRows.find((call) => call.agreed);
  if (said.length === 0 && all && newest) {
    const lines = await db.select({ id: utterances.id, text: utterances.text }).from(utterances)
      .where(and(eq(utterances.callId, newest.id), eq(utterances.isCustomer, true), sql`length(${utterances.text}) >= ${LINE_LENGTH}`)).orderBy(desc(utterances.position)).limit(LAST_LINES);
    shown = lines.reverse().map((line) => ({ ...line, topic: null, saidOn: dayOf(newest.startedAt), callTitle: newest.title }));
  }

  const plans = await planned;
  const dealOf = new Map(dealRows.map((deal) => [deal.id, deal]));
  const entries: (Entry & { at: number })[] = [
    ...eventRows.flatMap((event) => { const deal = dealOf.get(event.dealId); const title = deal && eventTitle(event, deal.currency); return title ? [{ id: event.id, kind: "deal" as const, day: dayOf(event.at), title, detail: deal.name, at: event.at.getTime() }] : []; }),
    ...callRows.map((call) => ({ id: call.id, kind: "call" as const, day: dayOf(call.startedAt), title: all ? call.title : "A call", detail: call.minutes === null ? null : `${formatValue(call.minutes, "count", null)} min`, at: call.startedAt.getTime() })),
    ...past.map((meeting) => ({ id: meeting.id, kind: "meeting" as const, day: dayOf(meeting.startsAt), title: mayName ? meeting.title : "A meeting", detail: null, at: meeting.startsAt.getTime() })),
    ...oncePerDay(leadRows.map((lead) => ({ id: lead.id, day: dayOf(lead.createdOn), source: lead.source, at: lead.createdOn.getTime() }))),
  ].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));

  return {
    id, name: company.name, domain: company.domain, segment: company.segment,
    employees: company.employees === null ? null : formatValue(company.employees, "count", null),
    people: { count: counted!.rows, names: mayName ? names.flatMap(({ name }) => (name ? [name] : [])) : null },
    fit: fitOf(company, facts),
    deals: dealRows.map((deal) => ({ id: deal.id, name: deal.name, stage: deal.stage, value: deal.amount === null ? null : formatValue(deal.amount, "money", deal.currency), isOpen: deal.isOpen, day: deal.isOpen ? deal.closeDate : deal.closedAt && dayOf(deal.closedAt) })),
    // A title can hold a guest's name.
    meetings: coming.map((meeting) => ({ id: meeting.id, startsAt: meeting.startsAt.toISOString(), title: mayName ? meeting.title : null })),
    tickets: openTickets(ticketRow, zone, now),
    quotes: shown, promises: allowed(promised).map((row) => ({ ...quote(row), done: row.done === 1, callId: all ? row.callId : null })),
    quotesHidden: !all && [...said, ...promised].some((row) => !row.cleared),
    timeline: entries.slice(0, MOST.timeline).map(({ at: _at, ...entry }) => entry), older: entries.length > MOST.timeline, plans, news,
  };
}

/** What happened to a deal, in a few words. What it was created with is no news. */
function eventTitle({ field, before, after }: { field: (typeof dealEvents.$inferSelect)["field"]; before: string | null; after: string | null }, currency: string): string | null {
  const money = (value: string | null) => (value === null || value === "" || Number.isNaN(Number(value)) ? "none" : formatValue(Number(value), "money", currency));
  const day = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDay(value) : "none");
  if (field === "created") return "Deal created";
  if (field === "deleted") return "Deal deleted in your CRM";
  if (before === null) return null;
  if (field === "stage") return `Stage: ${before} to ${after ?? "none"}`;
  if (field === "amount") return `Value: ${money(before)} to ${money(after)}`;
  if (field === "close_date") return `Planned close date: ${day(before)} to ${day(after)}`;
  return "The deal got a new owner";
}

/** Ten forms from one company in a day are one line. */
function oncePerDay(rows: { id: string; day: string; source: string | null; at: number }[]): (Entry & { at: number })[] {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) groups.set(`${row.day}|${row.source}`, [...(groups.get(`${row.day}|${row.source}`) ?? []), row]);
  return [...groups.values()].map((group) => ({ id: group[0]!.id, kind: "lead" as const, day: group[0]!.day, title: `${group.length === 1 ? "New lead" : `${formatValue(group.length, "count", null)} new leads`}${group[0]!.source ? ` from ${group[0]!.source}` : ""}`, detail: null, at: group[0]!.at }));
}
