// Landing pages, devices and visitors of the sample company's website. They are
// other ways to look at the visits and key actions that generate.ts made, so
// each split adds up to them, day by day.
import { AI_CHANNEL } from "../src/connectors/assistants.ts";
import { REST } from "../src/connectors/tools.ts";

type Split = (total: number, weights: readonly number[]) => number[];
type Measure = (day: number, source: string, metric: string, dimensions: Record<string, string>, value: number) => void;
/** One day's number of one channel. */
export type WebDay = { day: number; metric: "sessions" | "key_events"; channel: string; value: number };

const DEVICES = ["Computer", "Phone", "Tablet"];
const DEVICE_WEIGHTS = [61, 34, 5];
/** Out of 100 visits that come through a channel, how many start on each page. The rest starts on a page too small to name. */
const PAGES: Record<string, Record<string, number>> = {
  LinkedIn: { "/clinics": 78, "/": 9, "/pricing": 6 },
  "Google Ads": { "/scheduling": 57, "/": 33, "/pricing": 7 },
  "Organic search": { "/": 24, "/guides/covering-sick-days": 27, "/guides/shift-planner-template": 21, "/scheduling": 9, "/pricing": 7 },
  Referral: { "/": 52, "/customers": 24, "/pricing": 9 },
  "AI assistants": { "/pricing": 31, "/scheduling": 24, "/guides/covering-sick-days": 18, "/": 15 },
  Email: { "/whats-new": 64, "/pricing": 14, "/": 8 },
  Direct: { "/": 71, "/pricing": 13, "/customers": 5 },
};
const ASSISTANTS = ["ChatGPT", "Perplexity", "Gemini", "Copilot", REST];
const ASSISTANT_WEIGHTS = [61, 18, 11, 6, 4];
/** The same person comes back, so a week and four weeks have fewer visitors than visits. */
const WEEK_SHARE = 0.79, MONTH_SHARE = 0.66;

export function addWeb(days: readonly WebDay[], lastDay: number, measure: Measure, split: Split): void {
  const visits = new Array<number>(lastDay).fill(0);
  const pages = new Map<string, number>();
  for (const { day, metric, channel, value } of days) {
    const named = Object.entries(PAGES[channel]!);
    const weights = [...named.map(([, weight]) => weight), 100 - named.reduce((sum, [, weight]) => sum + weight, 0)];
    // A few key actions a day would all round to the same page, so where the split starts moves on with the days.
    const turn = metric === "key_events" ? day % weights.length : 0;
    const order = weights.map((_, i) => (i + turn) % weights.length);
    split(value, order.map((i) => weights[i]!)).forEach((part, n) => {
      const key = JSON.stringify([day, metric === "sessions" ? "page_sessions" : "page_key_events", named[order[n]!]?.[0] ?? REST]);
      pages.set(key, (pages.get(key) ?? 0) + part);
      if (channel === AI_CHANNEL) measure(day, "google_analytics", metric === "sessions" ? "ai_page_sessions" : "ai_page_key_events", { page: named[order[n]!]?.[0] ?? REST }, part);
    });
    if (channel === AI_CHANNEL) split(value, ASSISTANT_WEIGHTS).forEach((part, i) => measure(day, "google_analytics", metric === "sessions" ? "ai_sessions" : "ai_key_events", { assistant: ASSISTANTS[i]! }, part));
    if (metric === "sessions") visits[day]! += value;
  }
  for (const [key, value] of pages) {
    const [day, metric, page] = JSON.parse(key) as [number, string, string];
    measure(day, "google_analytics", metric, { page }, value);
  }
  visits.forEach((total, day) => {
    split(total, DEVICE_WEIGHTS).forEach((value, i) => measure(day, "google_analytics", "device_sessions", { device: DEVICES[i]! }, value));
    const last = (count: number) => visits.slice(day - count + 1, day + 1).reduce((sum, one) => sum + one, 0);
    // Before there are enough days, the count would only show that the sample starts here.
    if (day >= 6) measure(day, "google_analytics", "visitors_7_days", {}, Math.round(last(7) * WEEK_SHARE));
    if (day >= 27) measure(day, "google_analytics", "visitors_28_days", {}, Math.round(last(28) * MONTH_SHARE));
  });
}
