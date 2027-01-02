// Who waits to hear from us: a customer's email without an answer, a new lead
// nobody got in touch with, a meeting where the guest didn't come, one with
// nothing after it, and an open deal gone quiet with nothing booked. The
// rules are in code and their numbers in an approved fact. It says nothing at
// all unless the CRM tells us about emails, calls and meetings, because what we
// can't see could have happened anyway.
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { CALENDAR_KINDS } from "../connectors/index.ts";
import { isSyncLate } from "../connectors/late.ts";
import { addBusinessDays, addDays, daysBetween, instantOf, localDay } from "../core/dates.ts";
import { domainOf, FREE_MAIL } from "../core/domains.ts";
import { facts, followupMarks, SAMPLE_PREFIX, sources } from "../db/schema.ts";
import { isNoShow, isNotice, isOff, readKnowledge, type ContactKind, type Knowledge } from "./contact.ts";
import { loadDefinitions } from "./definitions.ts";
import { firstContacts } from "./people.ts";
import { RULES } from "./rules.ts";
import type { MetricsContext } from "./types.ts";
import { workHours, type WorkHours } from "./work-hours.ts";

export const FOLLOWUP_KEY = "definition.follow_up";
export type FollowupRules = { replyDays: number; meetingDays: number; quietDays: number; /** In working hours. */ leadHours: number };
export const STANDARD_RULES: FollowupRules = { replyDays: 1, meetingDays: 3, quietDays: 7, leadHours: 4 };
/** Older meetings and emails are history, not something to follow up. */
export const LOOK_BACK_DAYS = 30;
/** Two copies of a meeting rarely differ by more. A call this close to its start is that same meeting, recorded or logged once more. */
const SAME_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export type FollowupKind = "answer" | "lead" | "no_show" | "meeting" | "deal";
export type Followup = {
  /** "email:", "lead:", "meeting:" or "deal:" with the ID of the record. */
  item: string;
  kind: FollowupKind;
  /** Everything this one stands for: other copies of the meeting, and what else is open for the same deal. */
  covers: string[];
  company: { id: string; name: string } | null;
  deal: { id: string; name: string; stage: string } | null;
  /** A contact in the CRM, when that is all we know them by. */
  person: string | null;
  /** The title of the meeting, or the subject of the email. */
  title: string | null;
  /** Only for a new lead. */
  lead: { /** What the CRM says brought them. */ channel: string | null; /** Working hours without an answer so far. */ hours: number; /** When that got longer than the rule allows. */ lateAt: number } | null;
  /** The day of the email, the lead, the meeting or the last contact. null if there was no contact that we know of. */
  since: string | null;
  /** Owners in the CRM. Empty when it names nobody. */
  ownerIds: string[];
};
export type Followups = { knowledge: Knowledge; rules: FollowupRules; rulesFrom: "standard" | "fact" | "unreadable"; items: Followup[] };

export async function readFollowupRules({ db }: Pick<MetricsContext, "db">): Promise<Pick<Followups, "rules" | "rulesFrom">> {
  const [fact] = await db.select({ value: facts.valueJson }).from(facts).where(and(eq(facts.key, FOLLOWUP_KEY), eq(facts.status, "approved")));
  if (!fact) return { rules: STANDARD_RULES, rulesFrom: "standard" };
  const read = RULES[FOLLOWUP_KEY].safeParse(fact.value);
  if (!read.success) return { rules: STANDARD_RULES, rulesFrom: "unreadable" };
  const { reply_business_days: replyDays, meeting_business_days: meetingDays, quiet_days: quietDays, lead_hours: leadHours = STANDARD_RULES.leadHours } = read.data;
  return { rules: { replyDays, meetingDays, quietDays, leadHours }, rulesFrom: "fact" };
}

type Links = { deal: string | null; company: string | null; companyName: string | null; domain: string | null; person: string | null; personName: string | null; owner: string | null };
type Deal = { id: string; name: string; stage: string; company: string | null; companyName: string | null; domain: string | null; owner: string | null; created: number; open: number; closed: number | null };
type Contact = Links & { id: string; subject: string | null; how: "in" | "out" | "call"; at: number };
type Meeting = Links & { id: string; at: number; title: string | null; persons: string; companies: string; /** Did the guest stay away? null for a calendar, which can't know. */ missed: number | null };
type Lead = Links & { id: string; at: number; channel: string };
/** Before duplicates of one deal are put together and marks are looked at. */
type Found = Omit<Followup, "covers" | "since" | "lead"> & { /** When it began to be too long. */ lateAt: number } & { lead?: Followup["lead"] } & { ids: string[]; at: number; known: boolean; scope: string };

/** A mail service in place of a company would make strangers colleagues, so then only the person counts. */
const realCompany = (id: string | null, domain: string | null) => (id !== null && !(domain !== null && FREE_MAIL.has(domainOf(domain).replace(/^www\./, ""))) ? id : null);
/** How a record can be recognized as being about the same people as another. */
const keysOf = (one: Pick<Links, "deal" | "company" | "domain" | "person">): string[] => {
  const company = realCompany(one.company, one.domain);
  return [...(one.deal ? [`d:${one.deal}`] : []), ...(company ? [`c:${company}`, ...(one.deal ? [] : [`loose:${company}`])] : []), ...(one.person ? [`p:${one.person}`] : [])];
};

/** The latest time for each key. */
class Latest {
  readonly #at = new Map<string, number>();
  add(keys: readonly string[], at: number) { for (const key of keys) if (at > (this.#at.get(key) ?? -Infinity)) this.#at.set(key, at); }
  of(keys: readonly string[]): number { return Math.max(-Infinity, ...keys.map((key) => this.#at.get(key) ?? -Infinity)); }
}

const mine = (id: string, sample: boolean) => sql.raw(`${id} ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
const among = (column: string, ids: readonly string[]) => sql`${sql.raw(column)} in (select value from json_each(${JSON.stringify(ids)}))`;
const PERSON = "case when p.is_internal then null else coalesce(p.email_hash, p.id) end";

async function readRecords({ db }: MetricsContext, { sample, sourceIds }: Knowledge, from: number, at: number, imports: boolean) {
  const links = sql.raw(`a.deal_id as deal, coalesce(a.company_id, d.company_id, p.company_id) as company, c.name as companyName, c.domain, ${PERSON} as person, case when p.is_internal then null else p.name end as personName, coalesce(a.owner_id, d.owner_id) as owner`);
  const joins = sql.raw("from activities a left join deals d on d.id = a.deal_id left join people p on p.id = a.person_id left join companies c on c.id = coalesce(a.company_id, d.company_id, p.company_id)");
  // With max() SQLite takes the other columns from the same row, so this is the newest one for each group.
  const contacts = db.all<Contact>(sql`select a.id, a.subject, case when a.kind = 'call' then 'call' when a.direction = 'in' then 'in' else 'out' end as how, max(a.happened_at) as at, ${links} ${joins}
    where a.happened_at >= ${from} and a.happened_at <= ${at} and a.kind in ('email', 'call') and ${among("a.source_id", sourceIds)} and not (a.kind = 'email' and ${isNotice(sql`a.subject`)})
    group by how, a.deal_id, company, person`);
  const crmMeetings = db.all<Meeting>(sql`select a.id, a.happened_at as at, a.subject as title, '[]' as persons, '[]' as companies, ${isNoShow(sql`a.outcome`)} as missed, ${links} ${joins}
    where a.happened_at >= ${from} and a.kind = 'meeting' and ${among("a.source_id", sourceIds)} and (not ${isOff(sql`a.outcome`)} or ${isNoShow(sql`a.outcome`)})`);
  // A guest with a free address is known by who they are in the CRM, never by the address's domain.
  const guests = sql`from json_each(m.guests_hash_json) g join people p on p.email_hash = g.value where not p.is_internal`;
  const calendar = db.all<Meeting>(sql`select m.id, m.starts_at as at, m.title, null as deal, m.company_id as company, c.name as companyName, c.domain, null as person, (select p.name ${guests} and p.name is not null limit 1) as personName, null as owner,
      (select json_group_array(distinct p.email_hash) ${guests}) as persons,
      (select json_group_array(json_array(pc.id, pc.name, pc.domain)) from json_each(m.guests_hash_json) g join people p on p.email_hash = g.value join companies pc on pc.id = p.company_id where not p.is_internal) as companies, null as missed
    from meetings m left join companies c on c.id = m.company_id where m.starts_at >= ${from} and ${mine("m.id", sample)}`);
  // Another tool may have recorded a call that the CRM knows nothing of.
  const recorded = db.all<{ deal: string | null; company: string | null; domain: string | null; at: number }>(sql`select k.deal_id as deal, k.company_id as company, c.domain, max(k.started_at) as at
    from calls k left join companies c on c.id = k.company_id where k.started_at >= ${from} and k.started_at <= ${at} and ${mine("k.id", sample)} group by k.deal_id, k.company_id`);
  // Of the closed ones, only those from these weeks can explain why nothing followed.
  const deals = db.all<Deal>(sql`select d.id, d.name, d.stage, d.company_id as company, c.name as companyName, c.domain, d.owner_id as owner, d.created_on as created, d.is_open as open, d.closed_at as closed
    from deals d left join companies c on c.id = d.company_id where ${among("d.source_id", sourceIds)} and d.deleted_at is null and (d.is_open or d.closed_at >= ${from}) order by d.created_on desc, d.id`);
  // New people only, by the same rule as the number of leads. Those of a file or another CRM aren't here, because nothing says who wrote to them.
  const leads = Promise.all(sourceIds.map((sourceId) => db.all<Lead>(sql`with ${firstContacts({ sourceId, imports }, { from, to: at + 1 })}
    select n.id, n.at, n.channel, null as deal, n.company_id as company, c.name as companyName, c.domain, coalesce(n.email_hash, n.person) as person, p.name as personName, null as owner
    from new_people n left join people p on p.id = n.person left join companies c on c.id = n.company_id where not coalesce(p.is_internal, 0)`))).then((all) => all.flat());
  const [a, b, c, d, e, f] = await Promise.all([contacts, crmMeetings, calendar, recorded, deals, leads]);
  return { contacts: a, meetings: [...b, ...c], recorded: d, deals: e, leads: f };
}
type Records = Awaited<ReturnType<typeof readRecords>>;

type Event = { ids: string[]; keys: string[]; at: number; company: Followup["company"]; person: string | null; title: string | null; deal: string | null; owners: string[]; missed: boolean | null };
const both = <T>(a: readonly T[], b: readonly T[]): T[] => [...new Set([...a, ...b])];

/** One entry for each meeting that took place or will, or that the guest missed, however many calendars and colleagues noted it. */
function eventsOf(meetings: Records["meetings"]): Event[] {
  const found: Event[] = [];
  for (const one of [...meetings].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) {
    const theirs = (JSON.parse(one.companies) as [string, string, string | null][]).filter(([id, , domain]) => realCompany(id, domain));
    const own = realCompany(one.company, one.domain);
    // Guests of two companies: we don't guess which one it was about.
    const company = own ? { id: own, name: one.companyName! } : new Set(theirs.map(([id]) => id)).size === 1 ? { id: theirs[0]![0], name: theirs[0]![1] } : null;
    const keys = [...keysOf({ ...one, company: company?.id ?? null, domain: null }), ...(JSON.parse(one.persons) as string[]).map((person) => `p:${person}`)];
    // Someone we know nothing about.
    if (keys.length === 0) continue;
    const next: Event = { ids: [`meeting:${one.id}`], keys, at: one.at, company, person: one.personName, title: one.title, deal: one.deal, owners: one.owner ? [one.owner] : [], missed: one.missed === null ? null : one.missed === 1 };
    const same = found.findLast((other) => next.at - other.at <= SAME_MS && other.keys.some((key) => keys.includes(key)));
    if (!same) { found.push(next); continue; }
    Object.assign(same, { ids: both(same.ids, next.ids), keys: both(same.keys, next.keys), owners: both(same.owners, next.owners), company: same.company ?? next.company, person: same.person ?? next.person, title: same.title ?? next.title, deal: same.deal ?? next.deal,
      // The CRM knows more than a calendar, and if one colleague says that it took place, it did.
      missed: same.missed === null ? next.missed : same.missed && next.missed !== false });
  }
  return found;
}

/** An open deal and its silence. The times are those of the last contact and the last meeting that we can see, or of the deal's own first day. */
export type OpenDeal = { id: string; name: string; stage: string; company: Followup["company"]; ownerId: string | null; known: boolean; since: number; met: number; /** A meeting lies ahead. */ isBooked: boolean };
function findAll({ contacts, meetings, recorded, deals, leads }: Records, rules: FollowupRules, at: number, zone: string, hours: WorkHours, lookBack = LOOK_BACK_DAYS): { found: Found[]; open: OpenDeal[] } {
  const today = localDay(new Date(at), zone);
  const oldest = at - lookBack * DAY_MS;
  const startOf = (day: string) => instantOf(day, "00:00", zone).getTime();
  /** The first moment after this many business days. */
  const lateAfter = (from: number, count: number) => startOf(addDays(addBusinessDays(localDay(new Date(from), zone), count), 1));
  const overdue = (from: number, count: number) => addBusinessDays(localDay(new Date(from), zone), count) < today;
  const events = eventsOf(meetings);
  const wrote = new Latest(), called = new Latest(), met = new Latest(), booked = new Latest(), heard = new Latest(), missed = new Latest();
  for (const one of contacts) (one.how === "in" ? heard : one.how === "call" ? called : wrote).add(keysOf(one), one.at);
  for (const one of recorded) called.add(keysOf({ ...one, person: null }), one.at);
  for (const one of events) (one.missed ? missed : one.at <= at ? met : booked).add(one.keys, one.at);

  const open = new Map(deals.filter((one) => one.open).map((one) => [one.id, one]));
  const dealOf = new Map<string, Deal>();
  const closed = new Latest();
  for (const one of deals) {
    const keys = keysOf({ ...one, deal: one.id, person: null }).filter((key) => !key.startsWith("loose:"));
    // The newest comes first, and is the one people work on.
    if (one.open) for (const key of keys) { if (!dealOf.has(key)) dealOf.set(key, one); }
    else closed.add(keys, one.closed ?? at);
  }
  /** The open deal it is about. undefined if there is none because it was closed since, so nobody waits any more. */
  const about = (keys: readonly string[], deal: string | null, since: number): Deal | null | undefined => {
    if (deal && open.has(deal)) return open.get(deal);
    const other = deal ? undefined : keys.map((key) => dealOf.get(key)).find((one) => one !== undefined);
    return other ?? (closed.of(deal ? [`d:${deal}`] : keys) > since ? undefined : null);
  };
  const show = (deal: Deal | null | undefined): Followup["deal"] => (deal ? { id: deal.id, name: deal.name, stage: deal.stage } : null);
  const ownersOf = (owners: readonly string[], deal: Deal | null | undefined) => (owners.length > 0 ? [...owners] : deal?.owner ? [deal.owner] : []);
  const scopeOf = (deal: Deal | null | undefined, keys: readonly string[]) => (deal ? `d:${deal.id}` : keys.find((key) => key.startsWith("c:")) ?? keys[0]!);

  const answers = contacts.filter((one) => one.how === "in").flatMap((one): Found[] => {
    const keys = keysOf(one);
    if (keys.length === 0 || one.at < oldest || !overdue(one.at, rules.replyDays) || Math.max(wrote.of(keys), called.of(keys), met.of(keys)) > one.at) return [];
    const deal = about(keys, one.deal, one.at);
    const company = realCompany(one.company, one.domain);
    return deal === undefined ? [] : [{ item: `email:${one.id}`, kind: "answer", ids: [`email:${one.id}`], company: company ? { id: company, name: one.companyName! } : null, deal: show(deal), person: one.personName, title: one.subject, at: one.at, lateAt: lateAfter(one.at, rules.replyDays), known: true, ownerIds: ownersOf(one.owner ? [one.owner] : [], deal), scope: scopeOf(deal, keys) }];
  });
  const fresh = leads.flatMap((one): Found[] => {
    const keys = keysOf(one), day = localDay(new Date(one.at), zone);
    const lateAt = keys.length === 0 || one.at < oldest ? null : hours.after(one.at, rules.leadHours);
    if (lateAt === null) return [];
    /** A meeting that the guest missed was an answer too. */
    const reached = (of: readonly string[]) => Math.max(...[wrote, called, met, booked, missed].map((times) => times.of(of)));
    // People often write first and put someone in the CRM afterwards, so with the person themselves the whole day counts.
    if (reached(keys) > one.at || (one.person && reached([`p:${one.person}`]) >= instantOf(day, "00:00", zone).getTime())) return [];
    const deal = about(keys, null, one.at), company = realCompany(one.company, one.domain);
    return deal === undefined ? [] : [{ item: `lead:${one.id}`, kind: "lead", ids: [`lead:${one.id}`], company: company ? { id: company, name: one.companyName! } : null, deal: show(deal), person: one.personName, title: null, at: one.at, lateAt, known: true, ownerIds: ownersOf([], deal), scope: scopeOf(deal, keys),
      lead: { channel: one.channel || null, hours: hours.between(one.at, at), lateAt } }];
  });
  // Nobody can say yet that nothing followed on the day itself.
  const noShows = events.flatMap((one): Found[] => {
    if (!one.missed || one.at < oldest || localDay(new Date(one.at), zone) >= today) return [];
    if (Math.max(wrote.of(one.keys), called.of(one.keys), met.of(one.keys), booked.of(one.keys), missed.of(one.keys)) > one.at) return [];
    const deal = about(one.keys, one.deal, one.at);
    return deal === undefined ? [] : [{ item: one.ids[0]!, kind: "no_show", ids: one.ids, company: one.company, deal: show(deal), person: one.person, title: one.title, at: one.at, lateAt: lateAfter(one.at, 0), known: true, ownerIds: ownersOf(one.owners, deal), scope: scopeOf(deal, one.keys) }];
  });
  const after = events.flatMap((one): Found[] => {
    if (one.missed || one.at > at || one.at < oldest || !overdue(one.at, rules.meetingDays)) return [];
    if (wrote.of(one.keys) > one.at || Math.max(called.of(one.keys), met.of(one.keys), booked.of(one.keys)) > one.at + SAME_MS) return [];
    const deal = about(one.keys, one.deal, one.at);
    return deal === undefined ? [] : [{ item: one.ids[0]!, kind: "meeting", ids: one.ids, company: one.company, deal: show(deal), person: one.person, title: one.title, at: one.at, lateAt: lateAfter(one.at, rules.meetingDays), known: true, ownerIds: ownersOf(one.owners, deal), scope: scopeOf(deal, one.keys) }];
  });
  const all = [...open.values()].map((deal): OpenDeal => {
    const company = realCompany(deal.company, deal.domain);
    // What belongs to another deal of the same company isn't about this one.
    const keys = [`d:${deal.id}`, ...(company ? [`loose:${company}`] : [])];
    const last = Math.max(wrote.of(keys), called.of(keys), met.of(keys), heard.of(keys));
    return { id: deal.id, name: deal.name, stage: deal.stage, company: company ? { id: company, name: deal.companyName! } : null, ownerId: deal.owner, known: last > -Infinity, since: Math.max(last, deal.created), met: Math.max(met.of(keys), deal.created), isBooked: booked.of(keys) > at };
  });
  const quiet = all.flatMap((deal): Found[] => {
    const from = localDay(new Date(deal.since), zone);
    if (deal.isBooked || daysBetween(from, today) < rules.quietDays) return [];
    return [{ item: `deal:${deal.id}`, kind: "deal", ids: [`deal:${deal.id}`], company: deal.company, deal: { id: deal.id, name: deal.name, stage: deal.stage }, person: null, title: null, at: deal.since, lateAt: startOf(addDays(from, rules.quietDays)), known: deal.known, ownerIds: deal.ownerId ? [deal.ownerId] : [], scope: `d:${deal.id}` }];
  });
  return { found: [...answers, ...fresh, ...noShows, ...after, ...quiet], open: all };
}

type Mark = Pick<typeof followupMarks.$inferSelect, "action" | "until" | "updatedAt">;
/** Done counts as contact at that moment, before the CRM knows about it. So a deal comes back once it has been quiet again for long enough. */
function isCleared(one: Found, marks: ReadonlyMap<string, Mark>, { now, workspace: { timeZone } }: MetricsContext, quietDays: number): boolean {
  return both(one.ids, one.deal ? [`deal:${one.deal.id}`] : []).some((id) => {
    const mark = marks.get(id);
    // Something newer than the mark is news.
    if (!mark || one.at > mark.updatedAt.getTime()) return false;
    if (mark.action === "snooze") return mark.until !== null && mark.until > now;
    return one.kind !== "deal" || daysBetween(localDay(mark.updatedAt, timeZone), localDay(now, timeZone)) < quietDays;
  });
}

const ORDER: readonly FollowupKind[] = ["answer", "lead", "no_show", "meeting", "deal"];
/** Whoever waits longest comes first. A new lead is worth most while it is new, so there it is the other way round. */
const byTime = (a: Found, b: Found) => (a.kind === "lead" ? b.at - a.at : a.at - b.at);
/** One line for each deal, with the most pressing reason. Whoever is named by one of them sees it. */
function together(found: readonly Found[], zone: string): Followup[] {
  const groups = new Map<string, Found[]>();
  for (const one of [...found].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || byTime(a, b) || (a.item < b.item ? -1 : 1))) groups.set(one.scope, [...groups.get(one.scope) ?? [], one]);
  return [...groups.values()].map((all) => {
    const [{ ids: _ids, at, lateAt: _late, known, scope: _scope, ...first }] = all as [Found, ...Found[]];
    return { ...first, lead: first.lead ?? null, since: known ? localDay(new Date(at), zone) : null, covers: both(all.flatMap((one) => one.ids), first.deal ? [`deal:${first.deal.id}`] : []), ownerIds: [...new Set(all.flatMap((one) => one.ownerIds))].sort() };
  });
}

const isCalendar = and(inArray(sources.kind, [...CALENDAR_KINDS]), eq(sources.route, "direct"), ne(sources.status, "disconnected"));
/** Who tells us about meetings: a calendar, which knows those of every deal, or else the CRMs that bring their own. */
export async function knowsMeetings(ctx: MetricsContext): Promise<{ knowledge: Knowledge; calendar: boolean }> {
  const [calendars, knowledge] = await Promise.all([ctx.db.select().from(sources).where(isCalendar), readKnowledge(ctx, ["meeting"])]);
  const isLate = !knowledge.sample && calendars.some((one) => isSyncLate(one, ctx.now));
  return { knowledge: isLate ? { ...knowledge, late: true } : knowledge, calendar: knowledge.sample || calendars.some((one) => one.lastOkAt) };
}
/** Is a meeting booked for this deal? One that names no deal counts for each deal of its company, as in the follow-ups. */
export async function readMeetingsAhead(ctx: MetricsContext, knowledge: Knowledge): Promise<(deal: { deal: string; company: string | null; domain: string | null }) => boolean> {
  const now = ctx.now.getTime(), booked = new Latest();
  for (const one of eventsOf((await readRecords(ctx, knowledge, now, now, false)).meetings)) if (!one.missed && one.at > now) booked.add(one.keys, one.at);
  return ({ deal, company, domain }) => { const own = realCompany(company, domain); return booked.of([`d:${deal}`, ...(own ? [`loose:${own}`] : [])]) > now; };
}

/** Does the CRM tell us enough to say that nobody answered? The list and the time to a first answer both ask this. */
export async function knowsAnswers(ctx: MetricsContext): Promise<{ knowledge: Knowledge }> {
  const { db, now } = ctx;
  const connected = db.select().from(sources).where(isCalendar).then((rows) => rows);
  // The next meeting can also stand in a calendar.
  const wanted = connected.then((calendars): ContactKind[] => (calendars.some((one) => one.lastOkAt) ? ["email", "call"] : ["email", "call", "meeting"]));
  const [calendars, knowledge] = await Promise.all([connected, readKnowledge(ctx, wanted)]);
  return { knowledge: knowledge.state === "ok" && !knowledge.sample && calendars.some((one) => isSyncLate(one, now)) ? { ...knowledge, late: true } : knowledge };
}

/** `marked: false` also lists what someone dealt with or put off. */
export async function readFollowups(ctx: MetricsContext, { marked = true }: { marked?: boolean } = {}): Promise<Followups> {
  const { db, workspace: { timeZone } } = ctx;
  const [read, { knowledge }, { settings }] = await Promise.all([readFollowupRules(ctx), knowsAnswers(ctx), loadDefinitions(ctx)]);
  if (knowledge.state !== "ok" || !knowledge.through) return { ...read, knowledge, items: [] };
  const at = knowledge.through.getTime();
  const today = localDay(knowledge.through, timeZone);
  const from = instantOf(addDays(today, -Math.max(LOOK_BACK_DAYS, read.rules.quietDays) - 1), "00:00", timeZone).getTime();
  const [records, rows] = await Promise.all([readRecords(ctx, knowledge, from, at, settings.countImports), marked ? db.select().from(followupMarks) : []]);
  const { found } = findAll(records, read.rules, at, timeZone, workHours(timeZone, from, at));
  const marks = new Map(rows.map((row) => [row.item, row]));
  return { ...read, knowledge, items: together(found.filter((one) => !isCleared(one, marks, ctx, read.rules.quietDays)), timeZone) };
}

/** One thing that waits, with the moments a program needs: since when, and when it became too long. */
export type Waiting = Pick<Followup, "item" | "kind" | "company" | "deal" | "person" | "ownerIds"> & { at: number; lateAt: number };
/**
 * The same as the list above, each for itself and with the moments, for automations. Quiet deals are found by `quietDays` and not by
 * the rule, and how long each open deal has been silent comes along. `lookBack`: the longest silence that has to be told apart.
 */
export async function readWaiting(ctx: MetricsContext, { quietDays, lookBack }: { quietDays: number; lookBack: number }): Promise<{ knowledge: Knowledge; rules: FollowupRules; items: Waiting[]; open: OpenDeal[] }> {
  const { db, workspace: { timeZone } } = ctx;
  const [{ rules }, { knowledge }, { settings }] = await Promise.all([readFollowupRules(ctx), knowsAnswers(ctx), loadDefinitions(ctx)]);
  if (knowledge.state !== "ok" || !knowledge.through) return { knowledge, rules, items: [], open: [] };
  const at = knowledge.through.getTime(), days = Math.max(LOOK_BACK_DAYS, quietDays, lookBack);
  const from = instantOf(addDays(localDay(knowledge.through, timeZone), -days - 1), "00:00", timeZone).getTime();
  const [records, rows] = await Promise.all([readRecords(ctx, knowledge, from, at, settings.countImports), db.select().from(followupMarks)]);
  const { found, open } = findAll(records, { ...rules, quietDays }, at, timeZone, workHours(timeZone, from, at), days);
  const marks = new Map(rows.map((row) => [row.item, row]));
  return { knowledge, rules, open, items: found.filter((one) => !isCleared(one, marks, ctx, quietDays)).map(({ item, kind, company, deal, person, ownerIds, at, lateAt }) => ({ item, kind, company, deal, person, ownerIds, at, lateAt })) };
}

/** When a quiet deal's customer was last in contact, however long ago. Only for the few that are shown. */
export async function lastContacts({ db, workspace }: MetricsContext, { through }: Knowledge, dealIds: readonly string[]): Promise<Map<string, string>> {
  if (dealIds.length === 0 || !through) return new Map();
  const taken = sql`a.kind in ('email', 'call', 'meeting') and a.happened_at <= ${through.getTime()} and not ${isOff(sql`a.outcome`)} and not (a.kind = 'email' and ${isNotice(sql`a.subject`)})`;
  // What belongs to no deal counts for the company, as in the list. A mail service is no company.
  const mail = JSON.stringify([...FREE_MAIL].flatMap((domain) => [domain, `www.${domain}`]));
  const rows = await db.all<{ id: string; at: number | null }>(sql`select d.id, max(coalesce((select max(a.happened_at) from activities a where a.deal_id = d.id and ${taken}), 0),
    coalesce((select max(a.happened_at) from activities a join companies c on c.id = a.company_id where a.company_id = d.company_id and a.deal_id is null and coalesce(lower(c.domain), '') not in (select value from json_each(${mail})) and ${taken}), 0),
    coalesce((select max(k.started_at) from calls k where k.deal_id = d.id and k.started_at <= ${through.getTime()}), 0)) as at from deals d where ${among("d.id", dealIds)}`);
  return new Map(rows.filter((row) => row.at).map((row) => [row.id, localDay(new Date(row.at!), workspace.timeZone)]));
}
