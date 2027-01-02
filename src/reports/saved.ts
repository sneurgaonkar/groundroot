// The saved copy of each report. Counting one can take seconds on a large CRM,
// so it is made after each sync and read from here. A copy has totals and the
// names of stages, channels and pages, and never a person, a company or a deal.
// So it is the same for every role, and the rows behind a number are always
// read live.
import { and, eq, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import { reportView } from "../core/api/reports.ts";
import type { Db } from "../db/index.ts";
import { facts, reportCache, workspace as workspaces } from "../db/schema.ts";
import { TOOLS } from "../connectors/tools.ts";
import type { ToolKind } from "../connectors/types.ts";
import { keepHistories } from "../metrics/history.ts";
import { buildReport, feeding, readTargets, REPORT_VERSION, REPORTS, today, type MetricsContext, type ReportId } from "../metrics/index.ts";
import type { Targeted } from "../metrics/target-rules.ts";
import { reasonsFor, withReasons } from "./reasons.ts";
import { codeOf, recordError } from "../ops/errors.ts";

/** The reports that show targets, and for which numbers. */
const TARGETS_OF: Partial<Record<ReportId, readonly Targeted[]>> = { funnel: ["leads", "qualified_leads", "deals_created"], pipeline: ["deals_created", "deals_created_value", "won_revenue"] };

/** A new copy this soon would only show the same. */
export const REST_MS = 2 * 60_000;

export type Shown = { report: z.output<typeof reportView>; builtAt: string; /** Something new came in since, or a new day began. */ old: boolean };

/** Everything that changes what a report says besides new records. A copy made under another one is never shown. */
async function madeFrom(ctx: MetricsContext, id: ReportId): Promise<{ stamp: string; lastOkAt: number | null }> {
  const { timeZone, currency, weekStartsOn, fiscalYearStartMonth, signupRulesJson } = ctx.workspace;
  const [{ ids, lastOkAt }, words] = await Promise.all([
    feeding(ctx, id), ctx.db.get<{ stamp: string }>(sql`select count(*) || ':' || coalesce(max(updated_at), 0) || ':' || coalesce(sum(status = 'approved'), 0) as stamp from ${facts} where key glob 'definition.*'`),
  ]);
  return { stamp: JSON.stringify([REPORT_VERSION, timeZone, currency, weekStartsOn, fiscalYearStartMonth, ids, words?.stamp, ...(id === "signups" || id === "events" ? [signupRulesJson] : [])]), lastOkAt };
}

type Copy = Shown & { at: Date };
async function savedCopy(ctx: MetricsContext, id: ReportId): Promise<Copy | null> {
  const [[row], { stamp, lastOkAt }] = await Promise.all([ctx.db.select().from(reportCache).where(eq(reportCache.id, id)), madeFrom(ctx, id)]);
  if (!row) return null;
  const { stamp: before, day, report } = row.bodyJson as { stamp?: unknown; day?: unknown; report?: unknown };
  const checked = reportView.safeParse(report);
  if (before !== stamp || !checked.success) return null;
  return { report: checked.data, builtAt: row.builtAt.toISOString(), at: row.builtAt, old: day !== today(ctx) || (lastOkAt ?? 0) > row.builtAt.getTime() };
}

/** For a page: the saved copy, even if it is old, or else counted now. It writes nothing. */
export async function readReport(ctx: MetricsContext, id: ReportId): Promise<Shown> {
  const [{ report, ...more }, reasons, targets] = await Promise.all([readPlain(ctx, id), reasonsFor(ctx.db, id), readTargets(ctx, TARGETS_OF[id] ?? [])]);
  return { ...more, report: { ...withReasons(report, reasons), targets } };
}
/** The same with code's own sentences only. For a list that shows no more than each report's main point. */
export async function readPlain(ctx: MetricsContext, id: ReportId): Promise<Shown> {
  const copy = await savedCopy(ctx, id);
  if (copy) return { report: copy.report, builtAt: copy.builtAt, old: copy.old };
  // Not saved yet, so the page asks for that next.
  return { report: reportView.parse(await buildReport(ctx, id)), builtAt: ctx.now.toISOString(), old: true };
}

async function make(ctx: MetricsContext, id: ReportId): Promise<Shown> {
  // The stamp comes first: whatever changes while we count makes this copy one that isn't shown.
  const { stamp } = await madeFrom(ctx, id);
  const report = reportView.parse(await buildReport(ctx, id));
  const values = { id, report: id, builtAt: ctx.now, dataThrough: report.period.to, bodyJson: { stamp, day: today(ctx), report }, updatedAt: ctx.now };
  // Two can be made at once, after a sync and by a button. The later one stays.
  await ctx.db.insert(reportCache).values(values).onConflictDoUpdate({ target: reportCache.id, set: values, setWhere: sql`${reportCache.builtAt} <= ${ctx.now.getTime()}` });
  return { report, builtAt: ctx.now.toISOString(), old: false };
}

/** Makes a new copy, unless there is a fresh one or someone else is making it. Then it answers with the copy there is, and `made` is false. */
export async function refreshReport(ctx: MetricsContext, id: ReportId): Promise<Shown & { made: boolean }> {
  const found = await refresh(ctx, id);
  const [reasons, targets] = await Promise.all([reasonsFor(ctx.db, id), readTargets(ctx, TARGETS_OF[id] ?? [])]);
  return { ...found, report: { ...withReasons(found.report, reasons), targets } };
}
async function refresh(ctx: MetricsContext, id: ReportId): Promise<Shown & { made: boolean }> {
  const copy = await savedCopy(ctx, id);
  if (copy) {
    const { at, ...shown } = copy;
    const since = new Date(ctx.now.getTime() - REST_MS);
    if (!copy.old && at > since) return { ...shown, made: false };
    // Whoever changes the row first makes the copy. If that fails, the next one may try in two minutes.
    const [mine] = await ctx.db.update(reportCache).set({ updatedAt: ctx.now }).where(and(eq(reportCache.id, id), lt(reportCache.updatedAt, copy.old && at > since ? ctx.now : since))).returning({ id: reportCache.id });
    if (!mine) return { ...shown, made: false };
  }
  return { ...await make(ctx, id), made: true };
}

/** Which reports a tool's records are in. */
const fedBy = (kind: string): ReportId[] => {
  const objects = TOOLS[kind as ToolKind]?.objects ?? [];
  const visits = kind === "google_analytics", searches = kind === "search_console" || kind === "seo_files";
  const emails = kind === "email_files", ads = kind === "google_ads" || kind === "ad_spend", crm = objects.includes("deals") || objects.includes("contacts");
  const fed: Record<ReportId, boolean> = { website: visits, assistants: visits, paid: ads || crm, email: emails || crm, search: searches, content: searches || visits, pipeline: crm, funnel: crm, "win-loss": crm, revenue: objects.includes("invoices") || crm, signups: objects.includes("signups") || crm, events: objects.includes("events") };
  return REPORTS.filter((id) => fed[id]);
};

/** After a sync. A report that can't be made is noted, and never makes the sync look failed: its records are all here. */
export async function reportsAfterSync(db: Db, kind: string, now: Date, runId: string): Promise<true> {
  const [found] = await db.select({ workspace: workspaces, ads: sql<number>`exists(select 1 from daily_metrics where metric = 'ad_spend')`, emails: sql<number>`exists(select 1 from daily_metrics where metric = 'email_sent')`, signups: sql<number>`exists(select 1 from signups)`, revenue: sql<number>`exists(select 1 from revenue_months)` }).from(workspaces);
  if (!found) return true;
  const { workspace } = found;
  // First, because the reports count from it. Without it they count from the deals themselves, which takes longer.
  try { await keepHistories({ db, workspace, now }); } catch (error) { await recordError(db, codeOf(error), "job:deal_history", runId); }
  // Without any ad spend, emails, signups or invoices, a CRM's sync has nothing to add to those pages. A visit still makes them.
  const empty: ReportId[] = [...(found.ads ? [] : ["paid" as const]), ...(found.emails ? [] : ["email" as const]), ...(found.signups || TOOLS[kind as ToolKind]?.objects.includes("signups") ? [] : ["signups" as const]), ...(found.revenue ? [] : ["revenue" as const])];
  for (const id of fedBy(kind).filter((one) => !empty.includes(one))) {
    try {
      await make({ db, workspace, now }, id);
    } catch (error) {
      await recordError(db, codeOf(error), "job:reports", runId);
    }
  }
  return true;
}

/** For whatever takes records away. The next visit or sync makes them again. */
export const forgetReports = (db: Db) => db.delete(reportCache);
