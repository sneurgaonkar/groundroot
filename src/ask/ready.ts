// Ready-made questions. They need no AI, so they always work.
import type { z } from "zod";
import type { readyQuestion } from "../core/contract.ts";
import type { DataKind } from "../core/module.ts";
import type { Lookup } from "./lookups.ts";

export type ReadyId = z.output<typeof readyQuestion>;
/** In the order they are offered: the first ones are what most people want to know. `needs` keeps a question off the page until its data is there. */
export const READY: Record<ReadyId, { label: string; needs: DataKind; lookups: Lookup[] }> = {
  leads_week: { label: "How many new leads did we get last week?", needs: "leads", lookups: [{ kind: "metric", metric: "leads", when: { named: "last_week" }, compare: "before", part: null }] },
  pipeline_change: { label: "How did the pipeline change last week?", needs: "deals", lookups: [{ kind: "bridge", when: { named: "last_week" } }] },
  spend_channels: { label: "Where did our ad money go last week?", needs: "daily_metrics", lookups: [{ kind: "metric", metric: "ad_spend", when: { named: "last_week" }, compare: null, part: "all" }] },
  customers_price: { label: "What do customers say about price?", needs: "calls", lookups: [{ kind: "words", phrases: [], topic: "price", when: null }] },
  won_quarter: { label: "How much have we won this quarter?", needs: "deals", lookups: [{ kind: "metric", metric: "won_revenue", when: { named: "this_quarter" }, compare: null, part: null }] },
  qualified_month: { label: "How many qualified leads did we get last month?", needs: "leads", lookups: [{ kind: "metric", metric: "qualified_leads", when: { named: "last_month" }, compare: "before", part: null }] },
  campaigns_now: { label: "Which campaigns are running?", needs: "campaigns", lookups: [{ kind: "campaign", text: null }] },
  facts_price: { label: "What are our approved prices?", needs: "facts", lookups: [{ kind: "fact", text: null, type: "price" }] },
};

/** Shown under the question box, to give people an idea of what works. */
export const EXAMPLES: { text: string; needs: DataKind }[] = [
  { text: "How did new leads change last week, and from which channel?", needs: "leads" },
  { text: "What did we win this quarter compared with last quarter?", needs: "deals" },
  { text: "Which campaign did we spend the most on last month?", needs: "daily_metrics" },
  { text: "What do customers say when they mention a competitor?", needs: "calls" },
  { text: "Who is our ideal customer?", needs: "facts" },
];
