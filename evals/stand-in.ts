// Stand-ins for the numbers and the approved facts, made from the sample's rows
// and its answer key. Tests use them so that they check Ask and nothing else.
// The evals use them only for a function that isn't built yet, and say so.
import { and, eq } from "drizzle-orm";
import { totalsBetween, type Totals } from "../sample/answer-key.ts";
import type { SampleRows } from "../sample/generate.ts";
import type { Doors } from "../src/ask/lookups.ts";
import { addDays, localDay, weekStart } from "../src/core/dates.ts";
import { facts } from "../src/db/schema.ts";
import type { MetricId, Unit } from "../src/metrics/types.ts";

type Of = { title: string; unit: Unit; splitBy: "channel" | "campaign" | "query" | null; value: (totals: Totals) => number; parts?: (totals: Totals) => Record<string, number> };
const count = (title: string, value: Of["value"], splitBy: Of["splitBy"] = "channel", parts?: Of["parts"]): Of => ({ title, unit: "count", splitBy, value, parts });
const money = (title: string, value: Of["value"], splitBy: Of["splitBy"] = "channel", parts?: Of["parts"]): Of => ({ title, unit: "money", splitBy, value, parts });
export const NUMBERS: Record<MetricId, Of> = {
  leads: count("New leads", (t) => t.metrics.leads, "channel", (t) => t.leadsByChannel),
  qualified_leads: count("Qualified leads", (t) => t.metrics.qualified_leads, "channel", (t) => t.qualifiedByChannel),
  deals_created: count("Deals created", (t) => t.metrics.deals_created),
  deals_created_value: money("Value of new deals", (t) => t.metrics.deals_created_value),
  open_pipeline: money("Open pipeline", (t) => t.metrics.open_pipeline),
  pushed_deals: count("Pushed deals", (t) => t.pushedDeals),
  pushed_value: money("Value of pushed deals", (t) => t.metrics.pushed_value),
  won_revenue: money("Won revenue", (t) => t.metrics.won_revenue),
  win_rate: { title: "Win rate", unit: "rate", splitBy: null, value: (t) => t.metrics.win_rate },
  sessions: count("Visits", (t) => t.metrics.sessions, "channel", (t) => t.sessionsByChannel),
  key_events: count("Key actions", (t) => t.metrics.key_events),
  brand_clicks: count("Search clicks with your name", (t) => t.metrics.brand_clicks, "query"),
  non_brand_clicks: count("Other search clicks", (t) => t.metrics.non_brand_clicks, "query"),
  ad_spend: money("Ad spend", (t) => t.metrics.ad_spend, "campaign", (t) => t.spendByCampaign),
  cost_per_qualified_lead: money("Cost per qualified lead", (t) => t.metrics.cost_per_qualified_lead, null),
};

export function formatLike(value: number, unit: Unit, currency: string | null): string {
  if (unit === "count") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
  if (unit === "rate") return new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: Math.abs(value) < 0.1 ? 1 : 0 }).format(value);
  const whole = value / 100;
  const cents = Math.abs(whole) < 100 && !Number.isInteger(whole) ? 2 : 0;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency ?? "USD", minimumFractionDigits: cents, maximumFractionDigits: cents }).format(whole);
}

export function standIns(rows: SampleRows, timeZone: string): Doors {
  const totals = totalsBetween(rows, timeZone);
  const readMetric: Doors["readMetric"] = async ({ now, workspace }, id, period) => {
    const { title, unit, splitBy, value, parts } = NUMBERS[id];
    const found = totals(period.from, period.to);
    const over = period.to < localDay(now, workspace.timeZone);
    const result = value(found);
    return {
      definition: { id, title, unit, version: 1, text: `${title}, as the sample counts it.`, factKey: null, splitBy, better: null },
      period, currency: unit === "money" ? "USD" : null, value: Number.isFinite(result) ? result : null,
      parts: Object.entries(parts?.(found) ?? {}).map(([label, amount]) => ({ label, value: amount })).filter((part) => part.value !== 0),
      asOf: now.toISOString(), late: false, complete: over, notes: over ? [] : ["This period isn't over yet."],
    };
  };
  return {
    readMetric, formatValue: formatLike,
    readWeeks: async (ctx, id, weeks) => {
      const thisWeek = weekStart(localDay(ctx.now, timeZone), ctx.workspace.weekStartsOn);
      return Promise.all(Array.from({ length: weeks }, async (_, i) => {
        const start = addDays(thisWeek, -7 * (weeks - i));
        const { value, complete, definition } = await readMetric(ctx, id, { from: start, to: addDays(start, 6) });
        return { weekStart: start, value, complete, definitionVersion: definition.version };
      }));
    },
    readBridge: async (_ctx, period) => {
      const { bridge, pushedDeals, metrics } = totals(period.from, period.to);
      return { ...bridge, period, currency: "USD", pushedDeals, pushedValue: metrics.pushed_value, notes: [] };
    },
    readFacts: async (db, { types }) => (await db.select().from(facts).where(and(eq(facts.status, "approved")))).filter((fact) => !types || types.includes(fact.type)).map((fact) => ({ ...fact, questioned: false })),
  };
}
