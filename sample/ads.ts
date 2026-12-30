// What Google Ads and LinkedIn say about the sample company's ads beyond spend
// and clicks: the leads they count themselves, and Google's split by keyword,
// search term and landing page. Each split adds up to its campaigns, day by day.
import { REST } from "../src/connectors/tools.ts";

type Split = (total: number, weights: readonly number[]) => number[];
type Measure = (day: number, source: string, metric: string, dimensions: Record<string, string>, value: number) => void;
/** One day's number of one campaign. */
export type AdDay = { day: number; source: string; campaign: string; what: "spend" | "clicks" | "leads"; value: number };

/** Out of 100, by campaign. What is left is too small to name. */
const PARTS: Record<"ad_keyword" | "ad_term" | "ad_page", { name: string; of: Record<string, Record<string, number>> }> = {
  ad_keyword: { name: "keyword", of: { "google-brand": { quillmere: 64, "quillmere shifts": 36 }, "google-scheduling": { "staff scheduling software": 41, "clinic staff scheduling": 33, "nurse shift planner": 17 } } },
  ad_term: { name: "search", of: { "google-brand": { quillmere: 52, "quillmere login": 21 }, "google-scheduling": { "clinic scheduling software": 27, "staff scheduling software free": 22, "how to schedule nurses": 12 } } },
  ad_page: { name: "page", of: { "google-brand": { "quillmere.example/": 88, "quillmere.example/pricing": 12 }, "google-scheduling": { "quillmere.example/scheduling": 81, "quillmere.example/pricing": 19 } } },
};

/** The platforms count every fifth lead twice, because that person sent the form again. */
export const platformLeads = (leads: readonly { day: number; campaign?: string | null }[], ads: readonly { campaign: string; source: string }[]): AdDay[] =>
  leads.flatMap(({ day, campaign }, i) => { const ad = ads.find((one) => one.campaign === campaign); return ad ? [{ day, source: ad.source, campaign: ad.campaign, what: "leads" as const, value: i % 5 === 0 ? 2 : 1 }] : []; });

/** The split is only shown for the last four weeks, so the sample has it for six and stays small. */
const SPLIT_DAYS = 42;

export function addAds(days: readonly AdDay[], lastDay: number, measure: Measure, split: Split): void {
  const leads = new Map<string, number>(), parts = new Map<string, number>();
  const add = (map: Map<string, number>, key: unknown[], value: number) => map.set(JSON.stringify(key), (map.get(JSON.stringify(key)) ?? 0) + value);
  for (const one of days) {
    if (one.what === "leads") add(leads, [one.day, one.source, one.campaign], one.value);
    if (one.source !== "google_ads" || one.day <= lastDay - SPLIT_DAYS) continue;
    for (const [metric, { of }] of Object.entries(PARTS)) {
      const named = Object.entries(of[one.campaign]!), rest = 100 - named.reduce((sum, [, weight]) => sum + weight, 0);
      // One lead a day would always go to the same keyword, so where the split starts moves on with the days.
      const turn = one.what === "leads" ? one.day % (named.length + 1) : 0, weights = [...named.map(([, weight]) => weight), rest], order = weights.map((_, i) => (i + turn) % weights.length);
      split(one.value, order.map((i) => weights[i]!)).forEach((value, n) => add(parts, [one.day, metric, one.what, named[order[n]!]?.[0] ?? REST], value));
    }
  }
  for (const [key, value] of leads) { const [day, source, campaign] = JSON.parse(key) as [number, string, string]; measure(day, source, "ad_leads", { campaign }, value); }
  for (const [key, value] of parts) {
    const [day, metric, what, label] = JSON.parse(key) as [number, keyof typeof PARTS, string, string];
    measure(day, "google_ads", `${metric}_${what}`, { [PARTS[metric].name]: label, ...(what === "spend" && { currency: "USD" }) }, value);
  }
}
