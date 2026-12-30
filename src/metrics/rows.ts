// The rows behind a number, a page at a time. Together they add up to it.
import { addDays, formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { dayRows, leadRows, type Row } from "./days.ts";
import { DEAL_STATE, dealRows, type Cursor, type DealPart, type DealRow } from "./deals.ts";
import { CATALOG } from "./definitions.ts";
import { spanOf } from "./periods.ts";
import { NO_CAMPAIGN, NO_CHANNEL, NOT_SPLIT, prepare } from "./read.ts";
import { coverage } from "./sources.ts";
import type { BehindRow, BridgePart, MetricId, MetricsContext, Period, RowPage } from "./types.ts";

export const ROWS_AT_ONCE = 50;
const NOTHING: RowPage = { rows: [], total: 0, next: null };

/** Where the last page stopped: the sorted value and the id of its last row. */
const cursorOf = (value: number | string, id: string) => `${value}~${id}`;
export function readCursor(after: string | undefined): { value: string; id: string } | null {
  if (after === undefined) return null;
  const at = after.indexOf("~");
  if (at < 1) throw new AppError("bad_input");
  return { value: after.slice(0, at), id: after.slice(at + 1) };
}
export function numbered(after: string | undefined): Cursor | null {
  const cursor = readCursor(after);
  if (cursor && !/^-?\d+$/.test(cursor.value)) throw new AppError("bad_input");
  return cursor && { value: Number(cursor.value), id: cursor.id };
}

export function page<T extends { id: string; total: number }>(found: T[], sortedBy: (row: T) => number | string, show: (row: T) => BehindRow): RowPage {
  const rows = found.slice(0, ROWS_AT_ONCE);
  const last = rows.at(-1);
  return { rows: rows.map(show), total: found[0]?.total ?? 0, next: found.length > ROWS_AT_ONCE && last ? cursorOf(sortedBy(last), last.id) : null };
}

const DEALS: Partial<Record<MetricId, DealPart>> = {
  deals_created: "created", deals_created_value: "new", open_pipeline: "open", pushed_deals: "pushed_count", pushed_value: "pushed", won_revenue: "won", win_rate: "closed",
};
const month = (day: string | null) => (day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatDay(day) : "no date");

export async function deals(ctx: MetricsContext, sourceId: string, part: DealPart, period: Period, more: { channel?: string; after?: string }): Promise<RowPage> {
  const zone = ctx.workspace.timeZone;
  const found = await dealRows(ctx, sourceId, part, spanOf(period, zone), { channel: more.channel, after: numbered(more.after), size: ROWS_AT_ONCE + 1 });
  const extra = (row: DealRow): string | null => {
    if (part === "pushed" || part === "pushed_count") return `Close date moved from ${month(row.closeFrom)} to ${month(row.closeTo)}`;
    if (part === "closed") return row.state === DEAL_STATE.WON ? "Won" : "Lost";
    if (part === "raised" && row.reopened) return "Opened again";
    if (part === "lowered" && row.deleted) return "Deleted or merged in the CRM";
    return null;
  };
  return page(found, (row) => row.value, (row) => ({ id: row.id, kind: "deal", title: row.title, detail: [row.company, extra(row)].filter((one) => one !== null).join(" · ") || null, on: localDay(new Date(row.at), zone), value: row.value }));
}

export async function rowsBehind(ctx: MetricsContext, id: MetricId, period: Period, { part, after }: { part?: string; after?: string } = {}): Promise<RowPage> {
  const { sources, definitions } = await prepare(ctx, [id]);
  const family = CATALOG[id].families[0]!;
  const byDay = family !== "leads" && family !== "deals";
  const cursor = byDay ? readCursor(after) : numbered(after);
  if (byDay && cursor && !/^\d{4}-\d{2}-\d{2}$/.test(String(cursor.value))) throw new AppError("bad_input");
  const source = sources[family];
  const zone = ctx.workspace.timeZone;
  const span = spanOf(period, zone);
  if (!source || !coverage(ctx, family, source, period, span).known) return NOTHING;
  const label = part === NO_CHANNEL || part === NO_CAMPAIGN || part === NOT_SPLIT ? "" : part;

  const dealPart = DEALS[id];
  if (dealPart) {
    // The win rate has rows for all 90 days it looks at.
    return deals(ctx, source.id, dealPart, id === "win_rate" ? { from: addDays(period.to, -89), to: period.to } : period, { channel: label, after });
  }
  if (family === "leads") {
    const created = id === "leads";
    const found = await leadRows(ctx, source.id, created ? "created" : "qualified", span, { label, imports: created ? definitions.settings.countImports : true, after: numbered(after), size: ROWS_AT_ONCE + 1 });
    return page<Row>(found, (row) => row.at, (row) => ({ id: row.id, kind: "lead", title: row.title, detail: row.detail, on: localDay(new Date(row.at), zone), value: row.value }));
  }
  const metric = family === "spend" ? "ad_spend" : family === "search" ? "search_clicks" : id;
  const found = await dayRows(ctx, metric, source.id, period, {
    label, terms: definitions.settings.brandTerms, brand: id === "brand_clicks" ? "yes" : id === "non_brand_clicks" ? "no" : undefined,
    currency: family === "spend" ? ctx.workspace.currency : undefined, after: readCursor(after), size: ROWS_AT_ONCE + 1,
  });
  const empty = family === "spend" ? NO_CAMPAIGN : family === "search" ? NOT_SPLIT : NO_CHANNEL;
  return page<Row>(found, (row) => row.at, (row) => ({ id: row.id, kind: "day", title: row.title || empty, detail: null, on: String(row.at), value: row.value }));
}

export async function rowsBehindBridge(ctx: MetricsContext, part: BridgePart | "pushed", period: Period, after?: string): Promise<RowPage> {
  const { deals: source } = (await prepare(ctx, ["open_pipeline"])).sources;
  return source ? deals(ctx, source.id, part, period, { after }) : NOTHING;
}
