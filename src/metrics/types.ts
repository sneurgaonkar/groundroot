// What a number is. Each metric is defined once, in this folder, and every
// screen, answer and review reads it from here.
import type { Db } from "../db/index.ts";
import type { Workspace } from "../core/module.ts";

export const METRICS = ["leads", "qualified_leads", "deals_created", "deals_created_value", "open_pipeline", "pushed_deals", "pushed_value", "won_revenue", "win_rate", "sessions", "key_events", "brand_clicks", "non_brand_clicks", "ad_spend", "cost_per_qualified_lead"] as const;
export type MetricId = (typeof METRICS)[number];
/** Money is in whole minor units (cents). A rate is a share from 0 to 1. */
export type Unit = "count" | "money" | "rate";

export type MetricsContext = { db: Db; workspace: Workspace; now: Date };
/** Days in the workspace's time zone, both included. */
export type Period = { from: string; to: string };

export type Definition = {
  id: MetricId; title: string; unit: Unit;
  /** Goes up by one when the way of counting changes. Old weeks keep the version they were counted with. */
  version: number;
  /** One plain sentence. If an approved fact defines the metric, that fact's statement and key. */
  text: string; factKey: string | null;
  /** What it can be split by, or null. */
  splitBy: "channel" | "campaign" | "query" | null;
  /** Is more of it good? Used for wording and never for a color alone. */
  better: "up" | "down" | null;
};
/** Other ways to split a number that `splitBy` doesn't name. See moves.ts. */
export type SplitKind = "channel" | "campaign" | "segment";
export type Part = { label: string; value: number };
export type MetricValue = {
  definition: Definition; period: Period; currency: string | null;
  /** null when it can't be worked out, for example with no closed deals. `notes` says why. */
  value: number | null;
  /** For counts and money they always add up to `value`. */
  parts: Part[];
  /** The last good sync of the oldest source behind it. */
  asOf: string | null; late: boolean;
  /** It comes from the sample company, while a real tool brings other numbers. */
  sample: boolean;
  /** false while a source is still filling in these days, or the period isn't over. */
  complete: boolean;
  /** Plain sentences a reader needs, such as "300 imported contacts are left out." */
  notes: string[];
};
export type WeekPoint = { weekStart: string; value: number | null; complete: boolean; definitionVersion: number };
/** One row behind a number. `value` is in the metric's own unit. */
export type BehindRow = { id: string; kind: "lead" | "deal" | "day" | "company" | "signup" | "quote"; title: string; detail: string | null; on: string; value: number };
export type RowPage = { rows: BehindRow[]; total: number; next: string | null };

export const BRIDGE_PARTS = ["new", "raised", "lowered", "won", "lost"] as const;
export type BridgePart = (typeof BRIDGE_PARTS)[number];
/** open at start + new + raised - lowered - won - lost = open at end. Every part is zero or more, in minor units. */
export type Bridge = Record<BridgePart, number> & { period: Period; currency: string; openAtStart: number; openAtEnd: number; pushedDeals: number; pushedValue: number; notes: string[] };

/** What a company can be seen doing. */
export const ACTIVITY_KINDS = ["lead", "call", "meeting", "deal"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
