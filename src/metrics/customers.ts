// Who is a customer, since when, and what we know of them: what they bought,
// when it renews, and the last contact. Then, from fixed rules, what is wrong
// and what may be a sign that they need more. There is no score anywhere. Each
// reason is one thing that someone can look at.
//
// A renewal date is only ever one from the CRM or a file. The end of a billing
// period isn't one, because many pay by the month under a contract of a year.
import { sql, type SQL } from "drizzle-orm";
import { addDays, daysBetween, localDay } from "../core/dates.ts";
import { FREE_MAIL } from "../core/domains.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { isNotice, isOff, onlySample, readKnowledge, type Knowledge } from "./contact.ts";
import { today } from "./periods.ts";
import { pickSources } from "./sources.ts";
import type { MetricsContext } from "./types.ts";

/** How long before a renewal it is time to look. */
export const RENEWAL_DAYS = 90;
/** When the brief is due. */
export const BRIEF_DAYS = [90, 30] as const;
/** Nobody talked to them for this long. */
export const QUIET_DAYS = 60;
/** Words on a call count for so long. */
const SAID_DAYS = { wrong: 90, more: 180 } as const;
/** A promise that is younger may still be on its way. */
const PROMISE_DAYS = 14;
/** People of one company who signed up in 30 days: at least so many, and at least twice as many as in the 30 before. */
const MORE_PEOPLE = { least: 3, times: 2, days: 30 } as const;
/** Nobody of a company that used the product was there for so long. */
const UNUSED_DAYS = 30;
const ACTIVE_DAYS = 28;

export const WRONG = ["ticket", "unpaid", "quiet", "unused", "complaint", "competitor", "promise"] as const;
export const MORE = ["grows", "people"] as const;
export type WrongKind = (typeof WRONG)[number];
export type MoreKind = (typeof MORE)[number];
export type QuoteAt = { id: string; text: string; on: string; call: string | null; cleared: boolean };
/** `on`: since when, or the day it was said. `quote` is there where a sentence from a call is the source. */
export type CustomerReason<Kind extends string = WrongKind | MoreKind> = { kind: Kind; on: string | null; count: number; before: number | null; quote: QuoteAt | null };
export type Bought = { /** A subscription's product, or a deal. */ from: "subscription" | "deal"; name: string | null; amount: number | null; currency: string };
export type ContactKindAt = "email" | "call" | "meeting";
export type Customer = {
  id: string; name: string; domain: string | null;
  since: string | null; bought: Bought[];
  /** As the CRM or a file says. null: nobody wrote one down. A day that has passed is probably an old one. */
  renewsOn: string | null; renewsIn: number | null;
  lastContact: { on: string; kind: ContactKindAt; call: string | null } | null;
  /** The tools say enough to tell that nobody was in contact. */
  contactKnown: boolean;
  openPromises: number; urgentTickets: number; /** The day the oldest urgent one came in. */ urgentSince: string | null;
  /** null: no tool says who of this company uses the product. */
  use: { people: number; active: number; /** Signed up in the last 30 days. */ fresh: number; lastOn: string | null } | null;
  praise: QuoteAt[]; promises: QuoteAt[];
  wrong: CustomerReason<WrongKind>[]; more: CustomerReason<MoreKind>[];
};
export type Customers = { sample: boolean; knowledge: Knowledge; customers: Customer[] };

/**
 * A company that says it grows: another place, another team, another region. The words have to stand together, so that
 * "the team" or "this region" alone is nothing.
 */
const GROWS = /\b(?:(?:second|third|fourth|fifth|another|new|additional|more)\s+(?:\w+\s+)?(?:sites?|locations?|offices?|clinics?|branch(?:es)?|stores?|teams?|departments?|regions?|countr(?:y|ies)|markets?)|expand(?:s|ing)?\s+(?:to|into|our)|opening\s+(?:an?|our|in)\b)/i;
/** What takes the growth back: "we closed the second site", "no new offices". */
const NOT_GROWS = /\b(?:no|not|n't|never|without|clos(?:e|es|ed|ing)|sold|instead of)\b/i;
export const saysItGrows = (text: string): boolean => text.split(/[.!?]+/).some((sentence) => GROWS.test(sentence) && !NOT_GROWS.test(sentence));

type Row = { id: string; name: string; domain: string | null; starts: string | null; renews: string | null; won: number | null; began: string | null; late: number | null };

/** All customers, or one company if it is one. */
export async function readCustomers(ctx: MetricsContext, only?: string): Promise<Customers> {
  const { db, now, workspace: { timeZone } } = ctx, day = today(ctx), time = now.getTime();
  const [sample, knowledge, { sources }] = await Promise.all([onlySample(db), readKnowledge(ctx, ["email", "call", "meeting"]), pickSources(ctx, ["revenue", "deals", "signups"])]);
  const dayOf = (at: number) => localDay(new Date(at), timeZone), before = (days: number) => time - days * 86_400_000;
  const mine = only === undefined ? sql`c.id ${sql.raw(sample ? "" : "not")} glob ${`${SAMPLE_PREFIX}*`}` : sql`c.id = ${only}`;
  const billing = sources.revenue?.id ?? "", crm = sources.deals?.id ?? "", product = sources.signups?.id ?? "";
  // Someone whose subscriptions have all ended has left. A won deal says who a customer is only where no subscription does.
  const cust = sql`cust as materialized (select c.id, c.name, c.domain, c.contract_starts_on as starts, c.renews_on as renews, w.won, s.began, s.late from companies c
    left join (select company_id, min(closed_at) as won from deals where source_id = ${crm} and is_won = 1 and deleted_at is null and company_id is not null and closed_at <= ${time} group by 1) w on w.company_id = c.id
    left join (select company_id, min(started_on) as began, count(*) filter (where status in ('active', 'late', 'paused')) as runs, count(*) filter (where status <> 'trial') as n, count(*) filter (where status = 'late') as late
      from subscriptions where source_id = ${billing} and company_id is not null group by 1) s on s.company_id = c.id
    where ${mine} and (s.runs > 0 or (coalesce(s.n, 0) = 0 and (w.won is not null or c.contract_starts_on is not null or c.renews_on is not null))))`;
  const all = <T>(query: SQL) => db.all<T>(sql`with ${cust} ${query}`);
  const isDone = sql`exists (select 1 from followup_marks m where m.item = 'promise:' || coalesce(q.utterance_id, q.id) and m.action = 'done')`;
  const mail = JSON.stringify([...FREE_MAIL].flatMap((domain) => [domain, `www.${domain}`]));
  type Said = { id: string; company: string; topic: string; text: string; on: string; call: string | null; cleared: number };

  const [rows, products, deals, contacts, said, tickets, use] = await Promise.all([
    all<Row>(sql`select * from cust order by name collate nocase, id`),
    all<{ company: string; name: string | null; amount: number; currency: string }>(sql`select s.company_id as company, s.product as name, sum(s.monthly_amount) as amount, s.currency from subscriptions s
      where s.source_id = ${billing} and s.company_id in (select id from cust) and s.status in ('active', 'late', 'paused') group by 1, 2, 4 order by amount desc, name`),
    // SQLite takes the other columns from the row that holds the max.
    all<{ company: string; name: string; amount: number | null; currency: string; at: number }>(sql`select d.company_id as company, d.name, d.amount, d.currency, max(d.closed_at) as at from deals d
      where d.source_id = ${crm} and d.is_won = 1 and d.deleted_at is null and d.company_id in (select id from cust) and d.closed_at <= ${time} group by 1`),
    all<{ company: string; kind: ContactKindAt; call: string | null; at: number }>(sql`select company, kind, call, max(at) as at from (
      select a.company_id as company, a.kind, null as call, a.happened_at as at from activities a where a.company_id in (select id from cust) and a.kind in ('email', 'call', 'meeting') and a.happened_at <= ${time} and not ${isOff(sql`a.outcome`)} and not (a.kind = 'email' and ${isNotice(sql`a.subject`)})
      union all select k.company_id, 'call', k.id, k.started_at from calls k where k.company_id in (select id from cust) and k.started_at <= ${time}
      union all select m.company_id, 'meeting', null, m.starts_at from meetings m where m.company_id in (select id from cust) and m.starts_at <= ${time}) group by company`),
    // Only a customer's words, and only from a call whose recording was agreed to. A promise can be one of our own.
    all<Said>(sql`select q.id, q.company_id as company, q.topic, q.text, coalesce(q.said_on, date(k.started_at / 1000, 'unixepoch')) as "on", k.id as call, q.approved_for_use as cleared
      from quotes q left join utterances u on u.id = q.utterance_id left join calls k on k.id = coalesce(q.call_id, u.call_id)
      where q.company_id in (select id from cust) and coalesce(k.consent_confirmed, 1) = 1 and (q.topic = 'promise' or coalesce(u.is_customer, 1) = 1) and "on" >= ${addDays(day, -SAID_DAYS.more)} and "on" <= ${day} and not (q.topic = 'promise' and ${isDone})
      order by "on" desc, q.start_second, q.id`),
    all<{ company: string; n: number; since: number }>(sql`select t.company_id as company, count(*) as n, min(t.opened_at) as since from tickets t where t.company_id in (select id from cust) and t.state <> 'closed' and t.is_urgent = 1 and t.opened_at <= ${time} group by 1`),
    all<{ company: string; people: number; active: number; fresh: number; earlier: number; last: number | null }>(sql`select g.company_id as company, count(*) as people, count(*) filter (where g.last_seen_at >= ${before(ACTIVE_DAYS)}) as active,
      count(*) filter (where g.signed_up_at >= ${before(MORE_PEOPLE.days)}) as fresh, count(*) filter (where g.signed_up_at < ${before(MORE_PEOPLE.days)} and g.signed_up_at >= ${before(2 * MORE_PEOPLE.days)}) as earlier, max(g.last_seen_at) as last
      from signups g where g.source_id = ${product} and g.company_id in (select id from cust) and g.left_out is null and g.signed_up_at <= ${time} group by 1`),
  ]);
  const by = <T extends { company: string }>(list: readonly T[]) => { const found = new Map<string, T[]>(); for (const one of list) { const own = found.get(one.company); if (own) own.push(one); else found.set(one.company, [one]); } return found; };
  const bought = by(products), last = by(contacts), words = by(said), open = by(tickets), uses = by(use), dealt = by(deals), freeMail = new Set(JSON.parse(mail) as string[]);

  const customers = rows.map((row): Customer => {
    const [deal] = dealt.get(row.id) ?? [], [touch] = last.get(row.id) ?? [], [ticket] = open.get(row.id) ?? [], [used] = uses.get(row.id) ?? [];
    const since = [row.won === null ? null : dayOf(row.won), row.began, row.starts].filter((one): one is string => one !== null).sort()[0] ?? null;
    // A mail service isn't a company, so whoever writes from there may be anyone.
    const shared = row.domain !== null && freeMail.has(row.domain.toLowerCase());
    const lastContact = touch && !shared ? { on: dayOf(touch.at), kind: touch.kind, call: touch.call } : null;
    const contactKnown = knowledge.state === "ok" && !shared;
    // What they said before they bought is about the sale.
    const quotes = (words.get(row.id) ?? []).filter((one) => since === null || one.on >= since);
    const quote = ({ id, text, on, call, cleared }: Said): QuoteAt => ({ id, text, on, call, cleared: cleared === 1 });
    const recent = (topic: string) => quotes.filter((one) => one.topic === topic && one.on >= addDays(day, -SAID_DAYS.wrong));
    const promises = (words.get(row.id) ?? []).filter((one) => one.topic === "promise").map(quote);
    const reason = <Kind extends string>(kind: Kind, on: string | null, more: Partial<CustomerReason<Kind>> = {}): CustomerReason<Kind> => ({ kind, on, count: 1, before: null, quote: null, ...more });
    const fromQuotes = <Kind extends string>(kind: Kind, found: readonly Said[]) => (found[0] ? [reason(kind, found[0].on, { count: found.length, quote: quote(found[0]) })] : []);
    const through = knowledge.through ? localDay(knowledge.through, timeZone) : day, quietSince = lastContact?.on ?? null;
    const isQuiet = contactKnown && (since === null || daysBetween(since, through) >= QUIET_DAYS) && (quietSince === null || daysBetween(quietSince, through) >= QUIET_DAYS);
    const lastUse = used?.last ? dayOf(used.last) : null, old = promises.filter((one) => one.on <= addDays(day, -PROMISE_DAYS));
    return {
      id: row.id, name: row.name, domain: row.domain, since,
      bought: bought.get(row.id)?.map(({ name, amount, currency }) => ({ from: "subscription" as const, name, amount, currency })) ?? (deal ? [{ from: "deal", name: deal.name, amount: deal.amount, currency: deal.currency }] : []),
      renewsOn: row.renews, renewsIn: row.renews === null ? null : daysBetween(day, row.renews),
      lastContact, contactKnown, openPromises: promises.length, urgentTickets: ticket?.n ?? 0, urgentSince: ticket ? dayOf(ticket.since) : null,
      use: used ? { people: used.people, active: used.active, fresh: used.fresh, lastOn: lastUse } : null,
      praise: quotes.filter((one) => one.topic === "praise").map(quote), promises,
      wrong: [
        ...(ticket ? [reason("ticket", dayOf(ticket.since), { count: ticket.n })] : []),
        ...(row.late ? [reason("unpaid", null, { count: row.late })] : []),
        ...(isQuiet ? [reason("quiet", quietSince)] : []),
        ...(lastUse !== null && daysBetween(lastUse, day) >= UNUSED_DAYS ? [reason("unused", lastUse)] : []),
        ...fromQuotes("complaint", [...recent("objection"), ...recent("missing feature")].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))),
        ...fromQuotes("competitor", recent("competitor")),
        ...(old.length > 0 ? [reason("promise", old.at(-1)!.on, { count: old.length, quote: old.at(-1)! })] : []),
      ],
      more: [
        ...fromQuotes("grows", quotes.filter((one) => one.topic !== "promise" && saysItGrows(one.text))),
        ...(used && used.fresh >= MORE_PEOPLE.least && used.fresh >= MORE_PEOPLE.times * used.earlier ? [reason("people", null, { count: used.fresh, before: used.earlier })] : []),
      ],
    };
  });
  return { sample, knowledge, customers };
}

/** The next renewals with something wrong, the soonest first. */
export const atRisk = (all: readonly Customer[]): Customer[] => all.filter((one) => isComing(one) && one.wrong.length > 0).sort(soonest);
/** Never someone with whom something is wrong, whenever they renew: first that gets fixed. */
export const readyForMore = (all: readonly Customer[]): Customer[] => all.filter((one) => one.more.length > 0 && one.wrong.length === 0).sort(soonest);
export const isComing = ({ renewsIn }: Pick<Customer, "renewsIn">): boolean => renewsIn !== null && renewsIn >= 0 && renewsIn <= RENEWAL_DAYS;
/** What comes next first, then the days that have passed, and those without a day last. */
export const soonest = (a: Customer, b: Customer): number => place(a) - place(b) || (a.renewsIn ?? 0) - (b.renewsIn ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1);
const place = ({ renewsIn }: Customer): number => (renewsIn === null ? 2 : renewsIn < 0 ? 1 : 0);

/**
 * For automations: renewals that come within 90 or 30 days since `after`, a day on which someone last looked, until today.
 * `key` is the same each time, so that one is told only once.
 */
export type RenewalDue = { key: string; company: string; name: string; renewsOn: string; days: (typeof BRIEF_DAYS)[number]; wrong: boolean };
export function renewalsDue(all: readonly Customer[], after: string, day: string): RenewalDue[] {
  return all.filter((one) => isComing(one)).sort(soonest).flatMap((one) => BRIEF_DAYS.flatMap((days) => {
    const due = addDays(one.renewsOn!, -days);
    return due > after && due <= day ? [{ key: `renewal:${one.id}:${one.renewsOn}:${days}`, company: one.id, name: one.name, renewsOn: one.renewsOn!, days, wrong: one.wrong.length > 0 }] : [];
  }));
}
