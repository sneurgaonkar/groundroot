// The only door to the numbers.
import { AppError } from "../core/errors.ts";
import type { Bridge, BridgePart, MetricId, MetricsContext, MetricValue, Period, RowPage, WeekPoint } from "./types.ts";

export * from "./types.ts";

export async function readMetric(_ctx: MetricsContext, _id: MetricId, _period: Period): Promise<MetricValue> {
  throw new AppError("not_found");
}
/** The last `weeks` whole weeks, oldest first. */
export async function readWeeks(_ctx: MetricsContext, _id: MetricId, _weeks: number): Promise<WeekPoint[]> {
  throw new AppError("not_found");
}
export async function readRows(_ctx: MetricsContext, _id: MetricId, _period: Period, _page?: { part?: string; after?: string }): Promise<RowPage> {
  throw new AppError("not_found");
}
export async function readBridge(_ctx: MetricsContext, _period: Period): Promise<Bridge> {
  throw new AppError("not_found");
}
export async function readBridgeRows(_ctx: MetricsContext, _part: BridgePart | "pushed", _period: Period, _page?: { after?: string }): Promise<RowPage> {
  throw new AppError("not_found");
}
/** "$12,400", "37" or "24%", the same everywhere. */
export function formatValue(_value: number, _unit: "count" | "money" | "rate", _currency: string | null): string {
  throw new AppError("not_found");
}
