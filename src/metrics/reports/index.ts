// The reports: put together from the same counting as every other number.
import { AppError } from "../../core/errors.ts";
import { localDay } from "../../core/dates.ts";
import { dayRows } from "../days.ts";
import { stageRows } from "../deals.ts";
import { CATALOG, loadDefinitions, type Family } from "../definitions.ts";
import { checkPeriod, spanOf } from "../periods.ts";
import { prepare, NO_CHANNEL } from "../read.ts";
import { deals, numbered, page, readCursor, ROWS_AT_ONCE, rowsBehind } from "../rows.ts";
import { allOf, pickSources } from "../sources.ts";
import { METRICS, type BridgePart, type MetricId, type MetricsContext, type Period, type RowPage, type Unit } from "../types.ts";
import { companyRows, funnel, funnelSources, STEPS, type Step } from "./funnel.ts";
import { isPaid, paid, paidRows } from "./paid.ts";
import { pipeline } from "./pipeline.ts";
import type { Report, ReportId } from "./shape.ts";
import { signups, SIGNUP_SHOWS, signupRows, type SignupShow } from "./signups.ts";
import { website } from "./website.ts";
import { isOwn, wordsOf, type OwnId } from "./words.ts";

export { REPORTS, windows, type Report, type ReportId } from "./shape.ts";

/** Raise it when a report starts to look or count differently, so that no old copy is shown as a new one. */
export const REPORT_VERSION = 2;
const BUILD: Record<ReportId, (ctx: MetricsContext) => Promise<Report>> = { website, paid, pipeline, funnel, signups };
export const FAMILIES: Record<ReportId, readonly Family[]> = { website: ["visits"], paid: ["leads", "spend"], pipeline: ["deals"], funnel: ["leads", "deals"], signups: ["signups", "leads"] };

export const buildReport = (ctx: MetricsContext, id: ReportId): Promise<Report> => BUILD[id](ctx);

/** Which sources fill it now, and when each last brought something. A copy made from others is no good any more. */
export async function feeding(ctx: MetricsContext, id: ReportId): Promise<{ ids: string[]; lastOkAt: number | null }> {
  const { sources } = await pickSources(ctx, FAMILIES[id]);
  const found = Object.values(sources).flatMap(allOf);
  return { ids: [...new Set(found.map((one) => `${one.id}:${one.status === "disconnected"}`))].sort(), lastOkAt: found.length === 0 ? null : Math.max(...found.map((one) => one.lastOkAt ?? 0)) };
}

export type Shown = { id: string; title: string; unit: Unit; text: string; version: number; factKey: string | null };
const isMetric = (id: string): id is MetricId => (METRICS as readonly string[]).includes(id);
const isStep = (id: string): id is Step => (STEPS as readonly string[]).includes(id);

const isSignups = (id: string): id is SignupShow => (SIGNUP_SHOWS as readonly string[]).includes(id);

/** The reports that a number is in. Empty for one that is in none. */
export function reportsWith(show: string): ReportId[] {
  if (isStep(show)) return ["funnel"];
  if (isPaid(show) || show.startsWith("ad_keyword_") || show.startsWith("ad_term_") || show.startsWith("ad_page_")) return ["paid"];
  if (isSignups(show)) return ["signups"];
  if (isOwn(show)) return show === "stage_open" || show.startsWith("bridge_") ? ["pipeline"] : ["website"];
  return isMetric(show) ? (Object.keys(FAMILIES) as ReportId[]).filter((id) => id !== "funnel" && id !== "paid" && id !== "signups" && FAMILIES[id].some((family) => CATALOG[show].families.includes(family))) : [];
}

/** What a number in a report means, and the rows behind it. */
export async function reportRows(ctx: MetricsContext, show: string, period: Period, more: { part?: string; after?: string }): Promise<RowPage & { number: Shown }> {
  checkPeriod(ctx, period);
  if (isMetric(show)) {
    const [rows, { all }] = await Promise.all([rowsBehind(ctx, show, period, more), loadDefinitions(ctx)]);
    const { title, unit, text, version, factKey } = all[show].definition;
    return { ...rows, number: { id: show, title, unit, text, version, factKey } };
  }
  if (!isOwn(show)) throw new AppError("not_found");
  const [[words], rows] = await Promise.all([wordsOf(ctx, [show]), ownRows(ctx, show, period, more)]);
  const { id, title, unit, text, version, factKey } = words!;
  return { ...rows, number: { id, title, unit, text, version, factKey } };
}

async function ownRows(ctx: MetricsContext, show: OwnId, period: Period, { part, after }: { part?: string; after?: string }): Promise<RowPage> {
  if (reportsWith(show).includes("paid")) return paidRows(ctx, show, period, { part, after });
  const zone = ctx.workspace.timeZone;
  const nothing: RowPage = { rows: [], total: 0, next: null };
  const size = ROWS_AT_ONCE + 1;
  if (isStep(show)) {
    const { from } = await funnelSources(ctx);
    return page(await companyRows(ctx, from, show, spanOf(period, zone), { after: numbered(after), size }), (row) => row.at, (row) => ({ id: row.id, kind: "company", title: row.title, detail: null, on: localDay(new Date(row.at), zone), value: 1 }));
  }
  if (isSignups(show)) {
    const { rows, name } = await signupRows(ctx, show, period, { part, after: numbered(after), size });
    return page(rows, (row) => row.at, (row) => ({ id: row.id, kind: "signup", title: row.company ?? "Someone whose company we don't know", detail: `So far: ${name(row.step)}`, on: localDay(new Date(row.at), zone), value: 1 }));
  }
  if (show === "stage_open" || show.startsWith("bridge_")) {
    const { deals: source } = (await prepare(ctx, ["open_pipeline"])).sources;
    if (!source) return nothing;
    if (show !== "stage_open") return deals(ctx, source.id, show.slice("bridge_".length) as BridgePart, period, { channel: part === NO_CHANNEL ? "" : part, after });
    if (part === undefined) throw new AppError("bad_input");
    return page(await stageRows(ctx, source.id, spanOf(period, zone).to, part, { after: numbered(after), size }), (row) => row.value, (row) => ({ id: row.id, kind: "deal", title: row.title, detail: [row.company, `${row.days} ${row.days === 1 ? "day" : "days"} in this stage`].filter(Boolean).join(" · "), on: localDay(new Date(row.at), zone), value: row.value }));
  }
  const { visits } = (await prepare(ctx, ["sessions"])).sources;
  if (!visits) return nothing;
  const cursor = readCursor(after);
  if (cursor && !/^\d{4}-\d{2}-\d{2}$/.test(cursor.value)) throw new AppError("bad_input");
  // Google gives one count for the 28 days that end on the last one, and nothing smaller that adds up to it.
  const [metric, days] = show === "visitors" ? ["visitors_28_days", { from: period.to, to: period.to }] : [show, period];
  return page(await dayRows(ctx, metric, visits, days, { label: part, terms: null, after: cursor, size }), (row) => row.at, (row) => ({ id: row.id, kind: "day", title: row.title || "Google's count for the 28 days that end on this day", detail: null, on: String(row.at), value: row.value }));
}
