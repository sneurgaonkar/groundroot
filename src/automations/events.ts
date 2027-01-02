// What can set off an automation, read from the tables that say it happened.
// Each event has a key that stays the same however often it is seen, so an
// automation acts on it once. Questions that an automation opened are left out,
// and nothing here reads the list of changes: what one does never sets off another.
import { and, desc, eq, gt, inArray, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { TOOLS, type ToolKind } from "../connectors/index.ts";
import { LATE_AFTER_HOURS } from "../connectors/late.ts";
import { syncs } from "../connectors/tools.ts";
import type { AutomationInput } from "../core/api/automations.ts";
import { formatDay, localDay } from "../core/dates.ts";
import type { JobContext } from "../core/module.ts";
import { alerts, dealEvents, deals, decisions, outputs, proposals, SAMPLE_PREFIX, sources } from "../db/schema.ts";
import { METRICS, presetPeriod, readBoard, readFollowups, readOwnerlessLeads } from "../metrics/index.ts";
import { newlyNamed } from "../metrics/deal-rivals.ts";
import { formatValue, minorUnits } from "../metrics/format.ts";
import { PAGES, type Happened } from "./words.ts";

const HOUR = 60 * 60_000, DAY = 24 * HOUR;
export const QUIET_DAYS = 60;
/** Of one kind at a time. */
export const MOST_EVENTS = 100;
/** The kind of a question that an automation opened. */
export const OWN = "automation";
/** The first load of a tool brings years of history. Only what happened lately is news. */
const NEWS_DAYS = 3;

type Look = { since: Date; /** The test run also shows what the made-up company would set off. */ sample: boolean };
export type EventContext = Pick<JobContext, "db" | "now" | "workspace">;
const real = (id: SQL | { getSQL(): SQL }, { sample }: Look): SQL | undefined => (sample ? undefined : sql`substr(${id}, 1, ${SAMPLE_PREFIX.length}) <> ${SAMPLE_PREFIX}`);

export async function eventsOf(context: EventContext, { when, amount }: Pick<AutomationInput, "when" | "amount">, look: Look): Promise<Happened[]> {
  const { db, now, workspace } = context;
  const { since } = look;
  const large = sql`${deals.isOpen} = 1 and ${deals.deletedAt} is null and ${deals.currency} = ${workspace.currency} and coalesce(${deals.amount}, 0) >= ${minorUnits(amount ?? 0, workspace.currency)} and ${real(deals.id, look) ?? sql`1`}
    and exists (select 1 from ${sources} where ${sources.id} = ${deals.sourceId} and ${sources.status} <> 'disconnected')`;
  // Nothing new arrives from a tool that stopped syncing, so there a deal only looks quiet.
  const fresh = sql`exists (select 1 from ${sources} where ${sources.id} = ${deals.sourceId} and (${sources.route} in ('sample', 'csv') or coalesce(${sources.lastOkAt}, ${sources.createdAt}) >= ${now.getTime() - LATE_AFTER_HOURS * 60 * 60_000}))`;
  const worth = (value: number | null) => (value === null ? "An open deal without an amount" : `An open deal of ${formatValue(value, "money", workspace.currency)}`);

  switch (when) {
    case "standout": {
      const tools = await db.select({ kind: sources.kind, route: sources.route }).from(sources);
      if (!look.sample && !tools.some(({ kind, route }) => syncs(kind) && route !== "sample")) return [];
      const period = presetPeriod({ now, workspace }, "last_week");
      const { standouts } = await readBoard({ db, now, workspace }, METRICS, period);
      return standouts.found.map(({ id, title, say }) => ({ key: `standout:${id}:${period.from}`, at: now, say: `${title} last week: ${say}`, name: null, next: "Open Numbers in Groundroot to see where the difference is." }));
    }
    case "sync_failed": {
      const rows = await db.select({ id: alerts.id, at: alerts.openedAt, alert: alerts.kind, kind: sources.kind }).from(alerts).innerJoin(sources, eq(sources.id, alerts.subject))
        .where(and(inArray(alerts.kind, ["sync_failed", "sync_late", "sync_stopped", "sync_no_new_days"]), gt(alerts.openedAt, since))).orderBy(desc(alerts.openedAt)).limit(MOST_EVENTS);
      // The tool's own name, not the label someone typed.
      return rows.map(({ id, at, alert, kind }) => ({ key: `sync_failed:${id}`, at, say: `${Object.hasOwn(TOOLS, kind) ? TOOLS[kind as ToolKind].title : "A tool"} ${alert === "sync_no_new_days" ? "brings no new days any more" : "stopped syncing"}.`, name: null, next: "Open Connections in Groundroot to see why. Until then, its numbers stay as they are." }));
    }
    case "deal_stale": {
      const last = db.$with("last").as(db.select({ dealId: dealEvents.dealId, at: sql<number>`max(${dealEvents.happenedAt})`.as("at") }).from(dealEvents).groupBy(dealEvents.dealId));
      const quiet = QUIET_DAYS * DAY;
      const rows = await db.with(last).select({ id: deals.id, name: deals.name, amount: deals.amount, owner: deals.ownerId, at: last.at }).from(deals).innerJoin(last, eq(last.dealId, deals.id))
        .where(and(large, fresh, sql`${last.at} > ${since.getTime() - quiet}`, sql`${last.at} <= ${now.getTime() - quiet}`)).orderBy(sql`${last.at} desc`).limit(MOST_EVENTS);
      return rows.map(({ id, name, amount: value, owner, at }) => ({ key: `deal_stale:${id}:${at}`, at: new Date(at + quiet), say: `${worth(value)} has had no change for ${QUIET_DAYS} days.`, name, next: "Open Clean-up in Groundroot to see it.", ownerIds: owner ? [owner] : [] }));
    }
    case "deal_pushed": {
      const month = (column: SQL | { getSQL(): SQL }) => sql`substr(${column}, 1, 7)`;
      const rows = await db.select({ id: dealEvents.id, dealId: deals.id, at: dealEvents.happenedAt, to: dealEvents.newValue, name: deals.name, amount: deals.amount, owner: deals.ownerId }).from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId))
        .where(and(large, eq(dealEvents.field, "close_date"), sql`${month(dealEvents.newValue)} > ${month(dealEvents.oldValue)}`,
          // A night's sync brings what happened the day before, so it is new by when it arrived.
          look.sample ? gt(dealEvents.happenedAt, since) : and(gt(dealEvents.createdAt, since), gt(dealEvents.happenedAt, new Date(now.getTime() - NEWS_DAYS * DAY)))))
        .orderBy(desc(dealEvents.happenedAt)).limit(MOST_EVENTS);
      return rows.map(({ id, dealId, at, to, name, amount: value, owner }) => ({ key: `deal_pushed:${dealId}:${id}`, at, say: `${worth(value)} moved to a later month. It is now due to close on ${formatDay(to!)}.`, name, next: "Open Numbers in Groundroot to see all deals that moved.", ownerIds: owner ? [owner] : [] }));
    }
    case "page_changed": {
      const rows = await db.select({ id: outputs.id, at: outputs.createdAt, body: outputs.bodyJson }).from(outputs)
        .where(and(eq(outputs.module, "signals"), eq(outputs.kind, "page_change"), gt(outputs.createdAt, since), real(outputs.id, look))).orderBy(desc(outputs.createdAt)).limit(MOST_EVENTS);
      return rows.map(({ id, at, body }) => ({ key: `page_changed:${id}`, at, say: `A page you watch${siteOf(body)} changed.`, name: null, next: "Open Signals in Groundroot to read what is new." }));
    }
    case "review_approved": {
      const rows = await db.select({ id: outputs.id, at: outputs.approvedAt }).from(outputs)
        .where(and(eq(outputs.module, "weekly-review"), eq(outputs.kind, "review"), eq(outputs.status, "approved"), isNotNull(outputs.approvedAt), gt(outputs.approvedAt, since), real(outputs.id, look))).orderBy(desc(outputs.approvedAt)).limit(MOST_EVENTS);
      return rows.map(({ id, at }) => ({ key: `review_approved:${id}`, at: at!, say: "A weekly review is approved.", name: null, next: "Open Weekly review in Groundroot to read it." }));
    }
    case "decision_opened": {
      const waiting = and(eq(decisions.status, "open"), ne(decisions.kind, OWN), real(decisions.id, look));
      // Several at once are one event, named after the newest.
      const [newest] = await db.select({ id: decisions.id, at: decisions.createdAt, open: sql<number>`(select count(*) from ${decisions} where ${waiting})` }).from(decisions)
        .where(and(waiting, gt(decisions.createdAt, since))).orderBy(desc(decisions.createdAt), desc(decisions.id)).limit(1);
      return newest ? [{ key: `decision_opened:${newest.id}`, at: newest.at, say: `A new question is waiting for an answer. ${newest.open === 1 ? "It is the only one." : `${newest.open} are open.`}`, name: null, next: "Open Brain in Groundroot to answer." }] : [];
    }
    case "proposals_waiting": {
      const waiting = and(eq(proposals.status, "open"), real(proposals.id, look));
      const [newest] = await db.select({ at: proposals.createdAt, open: sql<number>`(select count(*) from ${proposals} where ${waiting})` }).from(proposals)
        .where(and(waiting, gt(proposals.createdAt, since))).orderBy(desc(proposals.createdAt)).limit(1);
      return newest ? [{ key: `proposals_waiting:${localDay(newest.at, workspace.timeZone)}`, at: newest.at, say: `${newest.open === 1 ? "1 clean-up suggestion is" : `${newest.open} clean-up suggestions are`} waiting.`, name: null, next: "Open Clean-up in Groundroot to look at them." }] : [];
    }
    case "lead_waiting": {
      const { knowledge, rules, items } = await readFollowups({ db, now, workspace });
      if (knowledge.sample && !look.sample) return [];
      // Everyone who came in over a weekend has waited too long at the same moment, so one note is for all of one hour. Its key
      // doesn't change when some of them get their answer.
      const hours = new Map<number, number>();
      for (const { lead } of items) if (lead && lead.lateAt > since.getTime()) { const hour = Math.floor(lead.lateAt / HOUR); hours.set(hour, (hours.get(hour) ?? 0) + 1); }
      const limit = `${rules.leadHours} working ${rules.leadHours === 1 ? "hour" : "hours"}`;
      return [...hours].sort(([a], [b]) => b - a).slice(0, MOST_EVENTS).map(([hour, n]) => ({
        key: `lead_waiting:${hour}`, at: new Date(hour * HOUR), say: `${n === 1 ? "A new lead has" : `${n} new leads have`} waited more than ${limit} without an answer, as far as your CRM showed when it was last read.`, name: null,
        next: "Open Follow-ups in Groundroot to see who it is.",
      }));
    }
    case "lead_unowned": {
      const hours = new Map<string, number>();
      for (const { key } of await unownedLeads(context, look)) hours.set(key, (hours.get(key) ?? 0) + 1);
      return [...hours].slice(0, MOST_EVENTS).map(([key, n]) => ({
        key, at: new Date(Number(key.split(":")[1]) * HOUR), say: unownedSay(n), name: null,
        next: "Open New leads under Follow-ups in Groundroot to see who could take them.", page: PAGES.lead_unowned,
      }));
    }
    case "competitor_named":
      return (await newlyNamed({ db, now, keepDays: workspace.transcriptDays }, look)).slice(0, MOST_EVENTS).map(({ deal, rival, at, name, amount: value, currency }) => ({
        key: `competitor_named:${deal}:${rival}`, at, say: `A competitor came up on an open deal${value === null ? "" : ` of ${formatValue(value, "money", currency)}`}.`, name, next: "Open the company under Accounts in Groundroot to see the plan for it.",
      }));
  }
}

/**
 * New leads without an owner, newest first, by when they came to us: a night's sync brings those of the day before. All of one
 * hour have one key, and are there only once the hour is over, or those that come later in it would never be told.
 */
export async function unownedLeads(context: EventContext, look: Look): Promise<{ id: string; key: string; at: number }[]> {
  const { sample, leads } = await readOwnerlessLeads(context, Math.ceil((context.now.getTime() - look.since.getTime()) / DAY) + NEWS_DAYS);
  if (sample && !look.sample) return [];
  return leads.map(({ id, at, seen }) => ({ id, created: at, at: sample ? at : seen }))
    // One that was old when it came, as in a first load, is no news. That stays so however late someone looks.
    .filter(({ at, created }) => at > look.since.getTime() && (sample || look.sample || created > at - NEWS_DAYS * DAY) && (Math.floor(at / HOUR) + 1) * HOUR <= context.now.getTime())
    .map(({ id, at }) => ({ id, at, key: `lead_unowned:${Math.floor(at / HOUR)}` })).sort((a, b) => b.at - a.at);
}
export const unownedSay = (n: number): string => `${n === 1 ? "A new lead has" : `${n} new leads have`} come in that nobody owns in your CRM.`;

/** The address someone typed when they started watching the page, and nothing that the page itself says. */
function siteOf(body: unknown): string {
  const read = z.object({ url: z.url({ protocol: /^https?$/, hostname: z.regexes.domain }) }).safeParse(body);
  return read.success ? ` on ${new URL(read.data.url).hostname}` : "";
}
