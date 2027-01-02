// What sets off a rule right now, one entry for each record, with its deal and
// whose it is. Each has a key that stays the same for as long as the same
// thing is true: a deal that goes quiet has one key for that silence, and a
// new one after the next. Two questions are asked of this list: what is new,
// and, after some days, whether something is still on it.
//
// A new trigger is one more case in `look` and one line in EVENTS
// (src/core/api/automations.ts) and in the words (./words.ts).
import { and, eq, gt, isNotNull, sql, type SQL } from "drizzle-orm";
import { EVENTS, ONE_OF, type Condition, type Rule } from "../core/api/automations.ts";
import { addDays, formatDay, instantOf, localDay, weekdayOf, weekStart } from "../core/dates.ts";
import { campaigns, companies, dealEvents, deals, leads, people, SAMPLE_PREFIX, sources, stages } from "../db/schema.ts";
import { readCampaignLeads, readCampaignResults, readWaiting, type Waiting } from "../metrics/index.ts";
import { formatValue, minorUnits } from "../metrics/format.ts";
import { eventsOf, unownedLeads, unownedSay, type EventContext } from "./events.ts";

const DAY = 24 * 60 * 60_000;
/** The first load of a tool brings years of history. */
const NEWS_DAYS = 3;
/** How many deals a list names. */
const MOST_LISTED = 10;

/** Something that happened to a record. `say` never holds a name. */
export type Found = {
  key: string; at: Date; say: string;
  /** "deal:", "lead:", "email:", "meeting:", "campaign:" or "owner:" with its ID. */
  subject: string | null;
  deal: string | null; company: { id: string; name: string } | null; amount: string | null; stage: string | null;
  /** In the CRM. */
  ownerIds: string[];
};
export type Look = {
  /** Only what happened after this. */
  since: Date;
  /** The made-up company too, for a test. */
  sample: boolean;
};
/** `through`: up to when we know what happened. null if the CRM doesn't say enough, and then `blind` says so. */
export type Happenings = { found: Found[]; through: Date | null; blind: boolean };

type Facts = { id: string; name: string; amount: number | null; currency: string; stage: string; stageId: string | null; pipelineId: string | null; ownerId: string | null; source: string | null; companyId: string | null; company: string | null; industry: string | null };
/** Before the conditions are looked at. What the record says about itself is added later, for all at once. */
type Raw = { key: string; at: number; say: (deal: Facts | undefined) => string; subject: string | null; dealId: string | null; leadId?: string; company?: Found["company"]; ownerIds?: string[] };

const among = (column: SQL | { getSQL(): SQL }, ids: readonly string[]) => sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;

export async function findHappenings(context: EventContext, rule: Omit<Rule, "title" | "steps" | "anytime"> & { steps?: Rule["steps"] }, look: Look): Promise<Happenings> {
  const { db, workspace: { currency } } = context;
  const quietAsked = Math.max(0, ...rule.only.map((one) => (one.about === "quiet" ? one.days : 0)));
  const wait = Math.max(0, ...(rule.steps ?? []).map(({ after }) => after ?? 0));
  const needsContact = quietAsked > 0 || NEEDS_CONTACT.has(rule.when);
  const contact = needsContact ? await readWaiting(context, { quietDays: rule.days ?? 7, lookBack: Math.max(rule.days ?? 0, quietAsked) + wait + NEWS_DAYS + (look.sample ? 30 : 0) }) : null;
  // Real and made-up companies never stand in one list.
  if (contact && (contact.knowledge.state !== "ok" || (contact.knowledge.sample && !look.sample))) return { found: [], through: null, blind: contact.knowledge.state !== "ok" };
  const raw = (await collect(context, rule, look, contact)).filter((one) => one.at > look.since.getTime());

  const [facts, origins, synced] = await Promise.all([dealFacts(db, raw.flatMap(({ dealId }) => dealId ?? [])), leadFacts(db, raw.flatMap(({ leadId }) => leadId ?? [])), contact ? null : syncedThrough(db, EVENTS[rule.when].about === "lead" ? "leads" : "deals")]);
  const open = new Map(contact?.open.map((one) => [one.id, one]));
  const silence = (id: string) => { const since = open.get(id)?.since; return since === undefined ? 0 : daysSince(since, contact!.knowledge.through!, context.workspace.timeZone); };
  const found = raw.flatMap((one): (Found & { deal_: Facts | undefined })[] => {
    const deal = one.dealId ? facts.get(one.dealId) : undefined, lead = one.leadId ? origins.get(one.leadId) : undefined;
    const ownerIds = lead?.ownerId ? [lead.ownerId] : one.ownerIds?.length ? one.ownerIds : deal?.ownerId ? [deal.ownerId] : [];
    const about = { stage: deal?.stageId ?? null, pipeline: deal?.pipelineId ?? null, source: lead?.source ?? deal?.source ?? null, industry: lead?.industry ?? deal?.industry ?? null, owners: ownerIds, amount: deal && deal.currency === currency ? deal.amount ?? 0 : null, silence: one.dealId ? silence(one.dealId) : 0 };
    if (!fits(rule.only, about, currency)) return [];
    const company = one.company ?? (deal?.companyId && deal.company ? { id: deal.companyId, name: deal.company } : null);
    return [{ key: one.key, at: new Date(one.at), say: one.say(deal), subject: one.subject, deal: deal?.name ?? null, company, amount: deal?.amount == null ? null : formatValue(deal.amount, "money", deal.currency), stage: deal?.stage ?? null, ownerIds, deal_: deal }];
  });
  return { found: (rule.when === "quiet_list" ? listed(found, rule, context) : rule.when === "lead_unowned" ? byHour(found) : found.map(({ deal_: _deal, ...one }) => one)).sort((a, b) => b.at.getTime() - a.at.getTime() || (a.key < b.key ? -1 : 1)), through: contact ? contact.knowledge.through : synced, blind: false };
}
const NEEDS_CONTACT: ReadonlySet<Rule["when"]> = new Set(["deal_quiet", "deal_no_meeting", "quiet_list", "email_waiting", "guest_missed", "lead_waiting"]);
/** Can this be told at all without knowing emails, calls and meetings? */
export const needsContact = ({ when, only }: Pick<Rule, "when" | "only">): boolean => NEEDS_CONTACT.has(when) || only.some(({ about }) => about === "quiet");
const daysSince = (since: number, until: Date, zone: string) => Math.round((Date.parse(localDay(until, zone)) - Date.parse(localDay(new Date(since), zone))) / DAY);

type About = Record<"stage" | "pipeline" | "source" | "industry", string | null> & { owners: readonly string[]; amount: number | null; silence: number };
/** An unknown value never fits. */
function fits(only: readonly Condition[], about: About, currency: string): boolean {
  const same = (one: Condition, field: (typeof ONE_OF)[number]) => one.about === field && (field === "owner" ? about.owners.includes(one.is) : about[field] === one.is);
  return ONE_OF.every((field) => { const asked = only.filter((one) => one.about === field); return asked.length === 0 || asked.some((one) => same(one, field)); })
    && only.every((one) => (one.about === "amount_from" ? about.amount !== null && about.amount >= minorUnits(one.value, currency) : one.about === "amount_to" ? about.amount !== null && about.amount <= minorUnits(one.value, currency) : one.about === "quiet" ? about.silence >= one.days : true));
}

async function dealFacts(db: EventContext["db"], ids: readonly string[]): Promise<Map<string, Facts>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: deals.id, name: deals.name, amount: deals.amount, currency: deals.currency, stage: deals.stage, stageId: deals.stageId, pipelineId: deals.pipelineId, ownerId: deals.ownerId, source: deals.source, companyId: deals.companyId, company: companies.name, industry: companies.segment })
    .from(deals).leftJoin(companies, eq(companies.id, deals.companyId)).where(among(deals.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}
async function leadFacts(db: EventContext["db"], ids: readonly string[]): Promise<Map<string, { source: string | null; industry: string | null; ownerId: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: leads.id, source: leads.source, industry: companies.segment, ownerId: sql<string | null>`coalesce(${leads.ownerId}, ${people.ownerId})` })
    .from(leads).leftJoin(companies, eq(companies.id, leads.companyId)).leftJoin(people, and(eq(people.sourceId, leads.sourceId), eq(people.externalId, leads.externalId))).where(among(leads.id, ids));
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}
/** When the slowest CRM was last read. */
async function syncedThrough(db: EventContext["db"], holds: "deals" | "leads"): Promise<Date | null> {
  const [row] = await db.select({ at: sql<number | null>`min(coalesce(${sources.lastOkAt}, 0))` }).from(sources)
    .where(sql`${sources.status} <> 'disconnected' and ${sources.route} <> 'sample' and exists (select 1 from ${sql.raw(holds)} held where held.source_id = ${sources.id})`);
  return row?.at ? new Date(row.at) : null;
}

const real = (id: SQL | { getSQL(): SQL }, { sample }: Look): SQL | undefined => (sample ? undefined : sql`substr(${id}, 1, ${SAMPLE_PREFIX.length}) <> ${SAMPLE_PREFIX}`);
const size = (deal: Facts | undefined, word = "A deal") => (deal?.amount == null ? `${word} without an amount` : `${word} of ${formatValue(deal.amount, "money", deal.currency)}`);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

async function collect(context: EventContext, rule: Parameters<typeof findHappenings>[1], look: Look, contact: Awaited<ReturnType<typeof readWaiting>> | null): Promise<Raw[]> {
  const { db, now, workspace } = context;
  const zone = workspace.timeZone, today = localDay(now, zone), n = rule.days ?? 0;
  const startOf = (day: string) => instantOf(day, "00:00", zone).getTime();
  const waiting = (kind: Waiting["kind"], say: (one: Waiting) => Raw["say"]) => contact!.items.filter((one) => one.kind === kind).map((one): Raw => ({
    key: `${rule.when}:${one.item.slice(one.item.indexOf(":") + 1)}:${one.at}`, at: one.lateAt, say: say(one), subject: one.item, dealId: one.deal?.id ?? null, company: one.company, ownerIds: one.ownerIds, ...(kind === "lead" && { leadId: one.item.slice("lead:".length) }),
  }));
  const live = and(sql`exists (select 1 from ${sources} where ${sources.id} = ${deals.sourceId} and ${sources.status} <> 'disconnected')`, sql`${deals.deletedAt} is null`, real(deals.id, look));

  switch (rule.when) {
    case "deal_quiet": return waiting("deal", () => (deal) => `${size(deal, "An open deal")} has had no contact for ${days(n)}.`);
    case "deal_no_meeting": return contact!.open.filter((one) => !one.isBooked).flatMap((one): Raw[] => {
      const at = startOf(addDays(localDay(new Date(one.met), zone), n));
      return at > contact!.knowledge.through!.getTime() ? [] : [{ key: `deal_no_meeting:${one.id}:${one.met}`, at, say: (deal) => `${size(deal, "An open deal")} has no next meeting.`, subject: `deal:${one.id}`, dealId: one.id, company: one.company }];
    });
    case "email_waiting": return waiting("answer", () => () => `A customer's email has had no answer for ${contact!.rules.replyDays === 1 ? "more than a business day" : `more than ${contact!.rules.replyDays} business days`}.`);
    case "guest_missed": return waiting("no_show", () => () => "A guest didn't come to a meeting, and nothing has followed since.");
    case "lead_waiting": return waiting("lead", () => () => `A new lead has waited more than ${contact!.rules.leadHours} working ${contact!.rules.leadHours === 1 ? "hour" : "hours"} without an answer.`);
    // One for each lead here, so that conditions can be asked about it. Those of one hour become one at the end.
    case "lead_unowned": return (await unownedLeads(context, look)).map(({ id, key, at }): Raw => ({ key, at, say: () => unownedSay(1), subject: `lead:${id}`, dealId: null, leadId: id }));
    case "quiet_list": {
      const at = lastTime(rule.at!, zone, now);
      return contact!.items.filter((one) => one.kind === "deal").map((one) => ({ key: one.deal!.id, at: at.getTime(), say: () => "", subject: one.item, dealId: one.deal!.id, company: one.company, ownerIds: one.ownerIds }));
    }
    case "deal_close_passed": {
      const rows = await db.select({ id: deals.id, day: deals.closeDate }).from(deals).where(and(live, eq(deals.isOpen, true), isNotNull(deals.closeDate), sql`${deals.closeDate} < ${today}`, sql`${deals.closeDate} >= ${addDays(localDay(look.since, zone), -1)}`));
      return rows.map(({ id, day }) => ({ key: `deal_close_passed:${id}:${day}`, at: startOf(addDays(day!, 1)), say: (deal) => `${size(deal, "An open deal")} was due to close on ${formatDay(day!)}.`, subject: `deal:${id}`, dealId: id }));
    }
    case "deal_moved": {
      // Only where the deal is now. One that went on from there in the meantime isn't there any more.
      const before = sql`(select position from ${stages} s where s.pipeline_id = ${deals.pipelineId} and s.name = ${dealEvents.oldValue} limit 1)`;
      const isFurther = (how: SQL) => sql`${deals.isOpen} = 1 and (select position from ${stages} s where s.id = ${deals.stageId}) ${how} ${before}`;
      const way = { any: undefined, forward: isFurther(sql`>`), back: isFurther(sql`<`), won: eq(deals.isWon, true), lost: sql`${deals.isOpen} = 0 and ${deals.isWon} = 0` }[rule.move!];
      const rows = await db.select({ id: dealEvents.id, dealId: deals.id, at: dealEvents.happenedAt, from: dealEvents.oldValue, to: dealEvents.newValue, isOpen: deals.isOpen, isWon: deals.isWon }).from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId))
        .where(and(live, eq(dealEvents.field, "stage"), isNotNull(dealEvents.oldValue), eq(dealEvents.newValue, deals.stage), way, gt(dealEvents.happenedAt, new Date(look.since.getTime())),
          sql`not exists (select 1 from deal_events later where later.deal_id = ${deals.id} and later.field = 'stage' and later.happened_at > ${dealEvents.happenedAt})`));
      return rows.map(({ id, dealId, at, from, to, isOpen, isWon }) => ({
        key: `deal_moved:${dealId}:${id}`, at: at.getTime(), subject: `deal:${dealId}`, dealId,
        say: (deal) => (isOpen ? `${size(deal, "An open deal")} moved from ${from} to ${to}.` : `${size(deal)} was ${isWon ? "won" : "lost"}.`),
      }));
    }
    case "ad_spend_over": {
      const rows = await db.select().from(campaigns).where(and(eq(campaigns.status, "running"), isNotNull(campaigns.budget), eq(campaigns.currency, workspace.currency), real(campaigns.id, look)));
      const { results } = rows.length === 0 ? { results: new Map() } : await readCampaignResults(context, rows);
      const money = (value: number) => formatValue(value, "money", workspace.currency);
      return rows.flatMap(({ id, budget }): Raw[] => {
        const spend = results.get(id)?.spend ?? null;
        return spend === null || spend <= budget! ? [] : [{ key: `ad_spend_over:${id}:${budget}`, at: now.getTime(), say: () => `A campaign has spent ${money(spend)}. Its plan was ${money(budget!)}.`, subject: `campaign:${id}`, dealId: null }];
      });
    }
    case "campaign_no_leads": {
      const week = { from: addDays(today, -7), to: addDays(today, -1) };
      const rows = await db.select().from(campaigns).where(and(eq(campaigns.status, "running"), sql`${campaigns.startsOn} <= ${week.from}`, real(campaigns.id, look)));
      const counts = rows.length === 0 ? new Map<string, number | null>() : await readCampaignLeads(context, rows, week);
      return rows.filter(({ id }) => counts.get(id) === 0).map(({ id }) => ({ key: `campaign_no_leads:${id}:${weekStart(today, 1)}`, at: now.getTime(), say: () => "A running campaign brought no leads in the last 7 days.", subject: `campaign:${id}`, dealId: null }));
    }
    default: {
      // These were here before there were rules, and are found in the same way.
      const from = rule.only.find((one) => one.about === "amount_from");
      const isDeal = EVENTS[rule.when].about === "deal";
      return (await eventsOf(context, { when: rule.when, amount: isDeal && from?.about === "amount_from" ? from.value : 0 }, look)).map(({ key, at, say }) => ({ key, at: at.getTime(), say: () => say, subject: isDeal ? `deal:${key.split(":")[1]}` : null, dealId: isDeal ? key.split(":")[1]! : null }));
    }
  }
}

/** The last time the clock showed this. */
export function lastTime({ weekday, clock }: NonNullable<Rule["at"]>, zone: string, now: Date): Date {
  let day = localDay(now, zone);
  while (weekdayOf(day) !== weekday || instantOf(day, clock, zone) > now) day = addDays(day, -1);
  return instantOf(day, clock, zone);
}

/** One for all leads of an hour. It tells how many, and never who. */
function byHour(found: readonly Found[]): Found[] {
  const hours = new Map<string, Found[]>();
  for (const one of found) hours.set(one.key, [...hours.get(one.key) ?? [], one]);
  return [...hours.values()].map((all) => ({ key: all[0]!.key, at: new Date(Math.max(...all.map(({ at }) => at.getTime()))), say: unownedSay(all.length), subject: null, deal: null, company: null, amount: null, stage: null, ownerIds: [] }));
}
/** One list for each owner if one of the steps goes to them, otherwise one for everybody. */
function listed(found: readonly Found[], rule: Parameters<typeof findHappenings>[1], { workspace }: EventContext): Found[] {
  const each = rule.steps?.some((one) => one.do === "note" && one.to.to === "owner") ?? false;
  const groups = new Map<string, Found[]>();
  for (const one of found) for (const owner of each ? one.ownerIds : ["all"]) groups.set(owner, [...groups.get(owner) ?? [], one]);
  return [...groups].map(([owner, all]) => {
    const names = all.map(({ deal, amount }) => `${deal}${amount ? `, ${amount}` : ""}`).sort();
    const shown = names.slice(0, MOST_LISTED).map((name) => `• ${name}`);
    return {
      key: `quiet_list:${owner}:${localDay(all[0]!.at, workspace.timeZone)}`, at: all[0]!.at, subject: each ? `owner:${owner}` : null, company: null, amount: null, stage: null, ownerIds: each ? [owner] : [],
      say: `${all.length === 1 ? `1 open deal${each ? " of yours" : ""} has` : `${all.length} open deals${each ? " of yours" : ""} have`} had no contact for ${days(rule.days!)}.`,
      deal: [...shown, ...(names.length > shown.length ? [`And ${names.length - shown.length} more.`] : [])].join("\n"),
    };
  });
}
