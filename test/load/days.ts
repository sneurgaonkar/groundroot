// Two years of daily numbers, with the same rows, names and ids as the
// connectors leave: src/connectors/google/analytics.ts, ads.ts and search.ts,
// the ad spend file, and src/sync/save.ts, which makes the id from the parts.
import { AI_CHANNEL, OTHER_ASSISTANT } from "../../src/connectors/assistants.ts";
import { CHANNELS } from "../../src/connectors/channel-names.ts";
import { REST } from "../../src/connectors/tools.ts";
import { DAY, dayOf, idOf, pick, rare, spread, THINGS, word, type Insert } from "./made-up.ts";

export const SITE = "https://harborlane.example";
export const pathOf = (n: number): string => (n === 0 ? "/" : `/${pick(["guides", "blog", "guides", "features"], n)}/${pick(THINGS, n).replaceAll(" ", "-")}-${word(n).toLowerCase()}-${n}`);
/** What people type into Google. */
export const searchFor = (n: number): string => (n % 25 === 0 ? `harbor lane ${pick(THINGS, n)} ${word(n).toLowerCase()}` : `${pick(THINGS, n)} ${rare(n, 3).toLowerCase()}`);

const ASSISTANTS = ["ChatGPT", "Perplexity", "Gemini", "Copilot", "Claude"];
const DEVICES = ["Computer", "Phone", "Tablet"];
/** The connectors name this many parts of a day. The rest is one row. */
const KEPT = 25;
const EVENTS = 40;
/** How many ad campaigns ever ran in each tool. */
export const CAMPAIGNS = { google_ads: 30, linkedin_ads: 20 };
export const campaignName = (platform: keyof typeof CAMPAIGNS, n: number): string => (platform === "linkedin_ads" ? `campaign-${n}` : `campaign-${n + CAMPAIGNS.linkedin_ads}`);

/** Whole numbers that get smaller, and that add up to less than the total. */
const parts = (total: number, many: number, day: number): number[] => Array.from({ length: many }, (_, i) => Math.floor((total * (1 + ((day * 7 + i * 13) % 10) / 20)) / (3 * (i + 2))));

export function fillDays(insert: Insert, days: number, now: number): void {
  const addRow = insert("daily_metrics", "id source_id external_id day source metric dimensions_json value is_final");
  let n = 0;
  const add = (sourceId: string, day: string, source: string, metric: string, dimensions: Record<string, string>, value: number, isFinal: boolean) => {
    const sorted = Object.entries(dimensions).sort(([a], [b]) => (a < b ? -1 : 1));
    addRow(idOf("day", n++), sourceId, JSON.stringify([day, source, metric, ...sorted.flat()]), day, source, metric, JSON.stringify(Object.fromEntries(sorted)), value, isFinal ? 1 : 0);
  };
  const addSetting = insert("settings_snapshots", "id source_id external_id day campaign_ref name status budget currency");

  for (let back = days - 1; back >= 0; back--) {
    const day = dayOf(now - back * DAY), d = days - back, week = Math.floor(d / 7);
    // Tools send each day once it is over.
    if (back === 0) continue;
    const analytics = (metric: string, dimensions: Record<string, string>, value: number) => add("google_analytics", day, "google_analytics", metric, dimensions, value, back > 2);
    /** The parts with a name, and one row for all others. */
    const split = (metric: string, name: string, total: number, labels: string[], values: number[], always = false) => {
      let left = total;
      labels.forEach((label, i) => { const value = Math.min(left, values[i]!); if (value > 0) { analytics(metric, { [name]: label }, value); left -= value; } });
      if (left > 0 || always) analytics(metric, { [name]: REST }, left);
    };
    let visits = 0, actions = 0, aiVisits = 0;
    for (const [i, channel] of CHANNELS.entries()) {
      if (channel === "Import") continue;
      const sessions = 80 + ((d * 13 + i * 7) % 200), keyEvents = 3 + ((d * 5 + i) % 17);
      analytics("sessions", { channel }, sessions);
      analytics("key_events", { channel }, keyEvents);
      visits += sessions;
      actions += keyEvents;
      if (channel === AI_CHANNEL) aiVisits = sessions;
    }
    split("ai_sessions", "assistant", aiVisits, ASSISTANTS, parts(aiVisits, ASSISTANTS.length, d), OTHER_ASSISTANT === REST);
    split("ai_key_events", "assistant", 6, ASSISTANTS, [2, 1, 1, 1, 1]);
    split("device_sessions", "device", visits, DEVICES, [Math.floor(visits * 0.6), Math.floor(visits * 0.35), visits]);
    // The best pages are picked for a few weeks, so over two years many more than 25 had their turn.
    const pages = Array.from({ length: KEPT }, (_, i) => pathOf(i < 15 ? i : i + Math.floor(week / 4) * 5));
    split("page_sessions", "page", visits, pages, parts(visits, KEPT, d));
    split("page_key_events", "page", actions, pages, parts(actions, KEPT, d).map((value) => value + 1));
    split("ai_page_sessions", "page", aiVisits, pages, parts(aiVisits, KEPT, d).map((value) => value + 1));
    split("ai_page_key_events", "page", 6, pages, pages.map(() => 1));
    analytics("visitors_7_days", {}, visits * 5);
    analytics("visitors_28_days", {}, visits * 16);

    for (const [i, brand] of ["yes", "no"].entries()) for (const [metric, times] of [["search_clicks", 1], ["search_impressions", 40]] as const) add("search_console", day, "search_console", metric, { brand }, (30 + ((d * 11 + i) % 90)) * times, back > 3);

    const sum = { spend: 0, clicks: 0, leads: 0 };
    for (const platform of ["google_ads", "linkedin_ads"] as const) for (let i = 0; i < CAMPAIGNS[platform]; i++) {
      const sourceId = platform === "google_ads" ? "google_ads" : "ad_spend", campaign = campaignName(platform, i);
      const spend = 1_000 + ((d * 17 + i * 31) % 9_000), clicks = 5 + ((d * 3 + i) % 60), leads = (d + i) % 4;
      const ad = (metric: string, dimensions: Record<string, string>, value: number) => { if (value > 0) add(sourceId, day, platform, metric, dimensions, value, back > 3); };
      ad("ad_spend", { campaign, currency: "USD" }, spend);
      ad("ad_clicks", { campaign }, clicks);
      ad("ad_leads", { campaign }, leads);
      if (platform === "google_ads") { sum.spend += spend; sum.clicks += clicks; sum.leads += leads; }
      const ref = `${platform}|${platform === "google_ads" ? 90_000 + i : campaign}`;
      addSetting(idOf(`setting-${platform}${i}-`, d), sourceId, JSON.stringify([day, ref]), day, ref, campaign, (d + i * 40) % 400 < 40 ? "paused" : "running", 30_000 + Math.floor((d + i * 9) / 90) * 5_000, "USD");
    }
    const kinds = { ad_keyword: ["keyword", (i: number) => `${pick(THINGS, i)} ${word(i).toLowerCase()}`], ad_term: ["search", (i: number) => searchFor(i + Math.floor(week / 4) * 8)], ad_page: ["page", (i: number) => `harborlane.example${pathOf(i)}`] } as const;
    for (const [metric, [name, labelOf]] of Object.entries(kinds)) for (const what of ["spend", "clicks", "leads"] as const) {
      const money: Record<string, string> = what === "spend" ? { currency: "USD" } : {};
      let left = sum[what];
      const save = (label: string, value: number) => { if (value > 0) add("google_ads", day, "google_ads", `${metric}_${what}`, { [name]: label, ...money }, value, back > 3); };
      parts(sum[what], KEPT, d).forEach((value, i) => { const part = Math.min(left, value); left -= part; save(labelOf(i), part); });
      save(REST, left);
    }
    add("posthog", day, "posthog", "signups_28_days", {}, 900 + spread(d, 200), true);
    // Daily totals of what people do in the product, for a team that names its events.
    parts(6_000, EVENTS, d).forEach((times, i) => {
      if (times === 0) return;
      const event = { event: i === 0 ? "$pageview" : `${word(i).toLowerCase()}_done` };
      add("posthog", day, "posthog", "event_count", event, times, back > 3);
      add("posthog", day, "posthog", "event_people", event, Math.ceil(times / 4), back > 3);
    });
  }
}
