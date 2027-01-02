// Which source fills each kind of number. Two tools can hold the same deals or
// visits, so one is picked and never added to another: the CRM for leads and
// deals, the analytics tool for visits. Ad spend is the exception: each ad
// platform has one source, and the platforms are added together.
import { sql, type SQL } from "drizzle-orm";
import { isSyncLate, LATE_AFTER_HOURS, newestDays } from "../connectors/late.ts";
import { readsSheet, TOOLS } from "../connectors/tools.ts";
import { addDays, formatDateTime, formatDay, instantOf, localDay } from "../core/dates.ts";
import type { Family } from "./definitions.ts";
import { LEFT_OUT, LEFT_OUT_LEADS, leadCounts, leftOutOf, type LeftOut, type LeftOutRow } from "./left-out.ts";
import type { Span } from "./periods.ts";
import type { MetricsContext, Period } from "./types.ts";

const LATE_AFTER_MS = LATE_AFTER_HOURS * 60 * 60_000;
/** Search numbers are not settled before this. */
export const SEARCH_DELAY_DAYS = TOOLS.search_console.daysBehind!;

/** With fewer contacts or deals than this, one more or less already looks like a big change. */
export const ENOUGH_ROWS = 20;

/** Counted from rows of their own, and not from daily numbers. */
const BY_ROW = ["leads", "deals", "signups", "revenue"] as const;
type RowFamily = (typeof BY_ROW)[number];
const isByRow = (family: Family): family is RowFamily => (BY_ROW as readonly Family[]).includes(family);
/** Best first. */
const KINDS: Record<Family, readonly string[]> = {
  leads: ["hubspot", "salesforce", "attio", "pipedrive", "other_crm", "bigquery"], deals: ["hubspot", "salesforce", "attio", "pipedrive", "other_crm", "bigquery"], visits: ["google_analytics"], search: ["search_console"], spend: ["google_ads", "ad_spend"], signups: ["posthog", "other_product"], events: ["posthog"], emails: ["email_files"], revenue: ["stripe", "billing_files"],
};
export const DAY_METRICS: Record<Exclude<Family, RowFamily>, readonly string[]> = { visits: ["sessions", "key_events"], search: ["search_clicks"], spend: ["ad_spend"], events: ["event_count"], emails: ["email_sent"] };
const WORDS: Record<Family, { rows: string; tool: string }> = {
  leads: { rows: "contacts", tool: "your CRM" }, deals: { rows: "deals", tool: "your CRM" }, visits: { rows: "visits", tool: "Google Analytics" },
  search: { rows: "search clicks", tool: "Google Search Console" }, spend: { rows: "ad spend", tool: "Google Ads or upload a file with your ad spend" }, signups: { rows: "signups", tool: "PostHog or another product tool" }, events: { rows: "events", tool: "PostHog" },
  emails: { rows: "emails", tool: "Email results, with a file from your email tool," }, revenue: { rows: "invoices or subscriptions", tool: "Stripe or another billing tool" },
};

type Row = {
  id: string; kind: string; route: string; label: string; status: string; lastOkAt: number | null; createdAt: number; syncHours: number | null; has: number;
  /** Daily numbers only: the first and last day there is anything, and for ad spend the same without Google Ads. */
  first: string | null; last: string | null; firstMore: string | null; lastMore: string | null;
  /** Ad spend only: does it hold any of Google Ads? */
  google: number;
} & LeftOutRow;
export type Picked = {
  family: Family; id: string; kind: string; label: string; route: string; status: string; lastOkAt: number | null; createdAt: number; syncHours: number | null;
  /** Leads and deals only: what an owner left out. */
  leftOut?: LeftOut;
  /** Sources that hold the same kind of rows and are left out. */
  others: string[];
  /** How many contacts, deals or signups it holds, counted up to ENOUGH_ROWS. null for daily numbers. */
  rows: number | null;
  /** For daily numbers, the first and last day there is anything. */
  firstDay: string | null; lastDay: string | null;
  /** It syncs, and yet no new days come in. See connectors/late.ts. */
  stopped: boolean;
  /** Ad spend only: a second source, for the platforms that this one doesn't bring. */
  also?: Picked;
  /** Ad spend only: a platform that is left out of this source, because the other one brings it. */
  skips?: string;
};
export type Sources = Partial<Record<Family, Picked>>;
/** A connected tool that could hold this kind of rows and has none. `off`: because an owner left all of them out. */
export type Without = Partial<Record<Family, { label: string; off: string | null }>>;

/** A source and the one that adds to it. Everything read for the family comes from these. */
export const allOf = (source: Picked | undefined): Picked[] => (source ? [source, ...(source.also ? [source.also] : [])] : []);
/** Which rows of `daily_metrics` count for a picked source. `table` is the name it has in the question. */
export const comesFrom = (source: Picked, table = "daily_metrics"): SQL =>
  sql`(${sql.join(allOf(source).map(({ id, skips }) => sql`(${sql.raw(table)}.source_id = ${id}${skips ? sql` and ${sql.raw(table)}.source <> ${skips}` : sql``})`), sql` or `)})`;
/** The last good sync of the one that is furthest behind. null while one of them has had none. */
export const lastOkOf = (sources: readonly Picked[]): number | null => (sources.length === 0 || sources.some((one) => one.lastOkAt === null) ? null : Math.min(...sources.map((one) => one.lastOkAt!)));

const isSample = (row: Pick<Row, "route">) => row.route === "sample";

export async function pickSources({ db }: Pick<MetricsContext, "db">, families: readonly Family[]): Promise<{ sources: Sources; without: Without }> {
  const without: Without = {};
  // All at once, because each trip to the database takes time. So every source says more than the picked one needs.
  const [days, ...rowsOf] = await Promise.all([newestDays(db), ...families.map((family) => rowsFor(db, family))]);
  const found = families.map((family, at): [Family, Picked | undefined] => {
    const kinds = KINDS[family];
    const all = rowsOf[at]!;
    const rows = all.filter((row) => row.has > 0);
    const waiting = all.find((row) => row.has === 0 && !isSample(row) && row.status === "connected");
    if (waiting) { const out = leftOutFrom(family, waiting); without[family] = { label: waiting.label, off: out?.all ? out.note : null }; }
    // A real tool beats the sample, a connected one beats one that was disconnected, then the order above.
    const rank = (row: Row) => [Number(isSample(row)), Number(row.status === "disconnected"), kinds.indexOf(row.kind), row.createdAt];
    rows.sort((a, b) => { const [x, y] = [rank(a), rank(b)]; const i = x.findIndex((value, n) => value !== y[n]); return i < 0 ? 0 : x[i]! - y[i]!; });
    if (rows.length === 0) return [family, undefined];
    const { used, others } = family === "spend" ? shareAds(rows) : { used: [{ row: rows[0]!, skips: undefined }], others: rows.slice(1) };
    const [first, second] = used.map(({ row: best, skips }): Picked => {
      const { id, kind, label, route, status, lastOkAt, createdAt, syncHours } = best, leftOut = leftOutFrom(family, best);
      return { family, id, kind, label, route, status, lastOkAt, createdAt, syncHours, ...(leftOut && { leftOut }), stopped: days.get(id)?.stopped ?? false, others: [], rows: isByRow(family) ? best.has : null, firstDay: skips ? best.firstMore : best.first, lastDay: skips ? best.lastMore : best.last, ...(skips && { skips }) };
    });
    return [family, { ...first!, others: others.map((row) => row.label), ...(second && { also: second }) }];
  });
  return { sources: Object.fromEntries(found.filter(([, picked]) => picked)), without };
}

const leftOutFrom = (family: Family, row: Row): LeftOut | null => (family === "leads" || family === "deals" ? leftOutOf(family, row.label, row) : null);

/** The sources that could fill this kind, each with what it holds. */
function rowsFor(db: MetricsContext["db"], family: Family): Promise<Row[]> {
  const byRow = isByRow(family);
  const metrics = byRow ? "[]" : JSON.stringify(DAY_METRICS[family]);
  const has = byRow
    ? sql`(select count(*) from (select 1 from ${sql.identifier(family === "revenue" ? "revenue_months" : family)} r where r.source_id = s.id ${family === "leads" ? sql`and ${sql.raw(leadCounts("r"))}` : family === "deals" ? sql`and r.deleted_at is not 0` : sql``} limit ${ENOUGH_ROWS}))`
    : sql`exists(select 1 from json_each(${metrics}) m cross join daily_metrics r where r.metric = m.value and r.source_id = s.id)`;
  const edge = (order: "min" | "max", more: boolean) => (byRow || (more && family !== "spend") ? sql`null` : sql`(select ${sql.raw(order)}((select day from daily_metrics r where r.metric = m.value and r.source_id = s.id ${more ? sql`and r.source <> ${GOOGLE}` : sql``} order by day ${sql.raw(order === "min" ? "asc" : "desc")} limit 1)) from json_each(${metrics}) m)`);
  const google = family === "spend" ? sql`exists(select 1 from daily_metrics r where r.metric = 'ad_spend' and r.source_id = s.id and r.source = ${GOOGLE})` : sql`0`;
  return db.all<Row>(sql`
    select s.id, s.kind, s.route, s.label, s.status, s.last_ok_at as lastOkAt, s.created_at as createdAt, s.sync_hours as syncHours, ${family === "deals" ? LEFT_OUT : family === "leads" ? LEFT_OUT_LEADS : sql`null as counts, null as leftPipelines`}, ${has} as has,
      ${edge("min", false)} as first, ${edge("max", false)} as last, ${edge("min", true)} as firstMore, ${edge("max", true)} as lastMore, ${google} as google
    from sources s where s.route = 'sample' or s.kind in (select value from json_each(${JSON.stringify(KINDS[family])}))`);
}

const GOOGLE = "google_ads";
type Share = { used: { row: Row; skips?: string }[]; others: Row[] };
/**
 * A connection to Google Ads brings one platform, and a file any of them. So both count, each for its own
 * platforms, and Google Ads is read from one of them only. `rows` has the best first.
 */
function shareAds(rows: readonly Row[]): Share {
  const best = rows[0]!;
  const direct = rows.find((row) => row.kind === GOOGLE), file = rows.find((row) => row.kind === "ad_spend");
  if (isSample(best) || !direct || !file) return { used: [{ row: best }], others: rows.slice(1) };
  const others = rows.filter(isSample);
  if (!file.google) return { used: [{ row: direct }, { row: file }], others };
  // A connection that was ended has no new days, so a file with the same platform goes on where it stopped.
  if (best === file) return { used: [{ row: file }], others: [direct, ...others] };
  return file.firstMore !== null ? { used: [{ row: direct }, { row: file, skips: GOOGLE }], others } : { used: [{ row: direct }], others: [file, ...others] };
}

/** A real tool for one half of a number and the sample for the other. Such a number would mean nothing. */
export const halfSample = (sources: Sources, families: readonly Family[]): boolean => new Set(families.flatMap((family) => sources[family] ? [isSample(sources[family])] : [])).size > 1;

/** Says so when a real tool holds too little to tell an unusual week from an ordinary one. */
export function tooFew(sources: Sources, families: readonly Family[]): string | null {
  for (const family of families) {
    const source = sources[family];
    if (!source || isSample(source) || source.rows === null || source.rows >= ENOUGH_ROWS) continue;
    const { rows } = WORDS[family];
    return `${source.label} has ${source.rows} ${source.rows === 1 ? rows.slice(0, -1) : rows} so far. We compare weeks once there are ${ENOUGH_ROWS}.`;
  }
  return null;
}

export const isLate = (source: Picked, now: Date): boolean => allOf(source).some((one) => isSyncLate(one, now) || one.stopped);

export type Coverage = { /** Is there anything to count at all? */ known: boolean; complete: boolean; notes: string[] };

/** How much of a period a source has brought in so far. */
export const NOT_OVER = "This period isn't over yet.";
export function coverage(ctx: MetricsContext, family: Family, source: Picked | undefined, period: Period, span: Span, without?: Without[Family]): Coverage {
  const { rows, tool } = WORDS[family];
  if (source?.also) {
    // Two sources for different platforms: what one of them doesn't know leaves the sum open, and doesn't take the other away.
    const { also, ...first } = source;
    const both = [first, also].map((one) => coverage(ctx, family, one, period, span));
    return { known: both.some((one) => one.known), complete: both.every((one) => one.complete), notes: [...(also.skips ? [`${also.label} has Google Ads too. That part comes from ${source.label} only, so that nothing counts twice.`] : []), ...both.flatMap((one) => one.notes)] };
  }
  if (!source) return { known: false, complete: false, notes: [without?.off ? without.off : without ? `${without.label} is connected and has brought no ${rows} yet.` : `No connected tool has brought ${rows} yet. Connect ${tool} under Connections.`] };
  const zone = ctx.workspace.timeZone;
  const notes: string[] = [];
  let known = true, complete = true;

  if (source.leftOut) notes.push(source.leftOut.note);
  if (source.others.length > 0) notes.push(`${new Intl.ListFormat("en-US").format([source.label, ...source.others])} ${source.others.length === 1 ? "both" : "all"} have ${rows}. This uses ${source.label} only, so that nothing counts twice.`);
  if (source.status === "disconnected") notes.push(`${source.label} is disconnected, so nothing newer comes in.`);
  if (span.to > ctx.now.getTime()) { complete = false; notes.push(NOT_OVER); }

  const sheet = readsSheet(source);
  if (source.route === "csv" && family === "emails" && source.lastDay !== null) {
    // Weeks without an email are ordinary, so the file is good up to the day it was uploaded. But if its newest email is older
    // than these days, an old file looks the same as a quiet month.
    if (source.lastDay < period.from) { known = false; notes.push(`The newest email in the uploaded file was sent on ${formatDay(source.lastDay)}.`); }
    if (source.lastOkAt === null || source.lastOkAt < span.to) { complete = false; notes.push("Emails sent after the last upload are missing. Upload a newer file under Connections."); }
  } else if ((source.route === "csv" || sheet) && source.lastDay !== null) {
    // A sheet or an upload can hold older days only, whenever it was uploaded.
    if (source.lastDay < period.from) known = false;
    if (source.lastDay < period.to) { complete = false; notes.push(`The newest day in the ${sheet ? "Google Sheet" : "uploaded file"} is ${formatDay(source.lastDay)}.`); }
  } else if (source.lastOkAt === null) {
    complete = false;
    notes.push(`${source.label} is still loading for the first time.`);
  } else {
    if (source.lastOkAt < span.from) known = false;
    if (source.lastOkAt < Math.min(span.to, ctx.now.getTime() - LATE_AFTER_MS)) notes.push(`${source.label} last sent data on ${formatDateTime(new Date(source.lastOkAt), zone)}, so later days are missing.`);
    if (source.lastOkAt < span.to) complete = false;
    else if (family === "search" && addDays(period.to, SEARCH_DELAY_DAYS) > localDay(new Date(source.lastOkAt), zone)) {
      complete = false;
      notes.push("Google sends search numbers two to three days late, so the newest days can still change.");
    }
  }
  // Zero visits would be a claim. What the tool sent looks the same if its tracking broke.
  if (source.stopped && source.lastDay !== null && source.lastDay < period.to) {
    if (source.lastDay < period.from) known = false;
    complete = false;
    notes.push(`${source.label} syncs, but the newest day it has is ${formatDay(source.lastDay)}. Later days are missing, or nothing was measured on them.`);
  }
  if (source.firstDay !== null && period.from < source.firstDay) {
    complete = false;
    if (period.to < source.firstDay) known = false;
    notes.push(`The first day ${source.label} has is ${formatDay(source.firstDay)}.`);
  }
  return { known, complete, notes };
}

/** A tool can't tell us about deals that were deleted before we first read them. */
export function deletedBefore(ctx: MetricsContext, source: Picked, period: Period): string[] {
  const since = localDay(new Date(source.createdAt), ctx.workspace.timeZone);
  if (source.route === "sample" || instantOf(period.from, "00:00", ctx.workspace.timeZone).getTime() >= source.createdAt) return [];
  return [`Days before ${formatDay(since)}, when ${source.label} was connected, can be slightly off: deals that had already been deleted are missing.`];
}
