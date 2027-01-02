// How often a tool syncs: what an owner can pick, what can't be picked and why,
// and when the next sync is due.
import { addDays, instantOf, localDay, weekdayOf } from "../core/dates.ts";
import { readsSheet, TOOLS } from "../connectors/tools.ts";
import { isCalendar, type RouteName, type ToolKind } from "../connectors/types.ts";

/** Hours between two syncs, as in sources.sync_hours. 0 is only by hand. null is the usual: each night, and for some tools at other times too. */
export const OFTEN = [null, 4, 1, 0] as const;
export type Often = (typeof OFTEN)[number];
export type Choice = { hours: Often; /** Why it can't be picked. */ reason: string | null };

/** How much a CRM holds here. That is what each sync reads again. */
export type Held = { companies: number; contacts: number; deals: number };
type Limit = { /** How many requests one full read takes, or what they cost where a tool counts that. */ cost(held: Held): number; /** What the smallest plan that has the API allows in 24 hours. */ day: number; what: string };
const pages = (rows: number, size: number) => Math.ceil(rows / size) + 1;
/**
 * The makers' own numbers, for the smallest plan that can connect:
 * HubSpot https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines,
 * Salesforce https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html,
 * Pipedrive https://pipedrive.readme.io/docs/core-api-concepts-rate-limiting. Attio has no limit for a day.
 */
const LIMITS: Partial<Record<ToolKind, Limit>> = {
  hubspot: { cost: ({ companies, contacts, deals }) => pages(companies, 100) + pages(contacts, 100) + 3 * pages(deals, 50), day: 250_000, what: "requests" },
  salesforce: { cost: ({ companies, contacts, deals }) => pages(companies, 200) + 2 * pages(contacts, 200) + 4 * pages(deals, 200), day: 15_000, what: "requests" },
  pipedrive: { cost: ({ companies, contacts, deals }) => 10 * (pages(companies, 500) + pages(contacts, 500) + 2 * pages(deals, 500)), day: 30_000, what: "tokens" },
};
/** The rest of the day's requests is for the company's other tools, and for the history of what changed. */
const SHARE = 0.25;
/** D1 on the paid Workers plan includes 50 million written rows a month. Each record is marked as seen in each sync, in the table and in an index. Half of it is left for everything else. */
const WRITES = { month: 25_000_000, each: 2 };

const more = "Each night or by hand works.";
function whyNot(kind: ToolKind, route: RouteName, hours: 1 | 4, held: Held): string | null {
  const { title, objects } = TOOLS[kind];
  const sheet = readsSheet({ kind, route });
  if (!sheet && objects.includes("days") && !objects.includes("signups")) return `${title} has one total for each day, and its newest day comes in late. Reading it more often brings nothing new.`;
  if (kind === "bigquery") return `Google charges your project for each read. ${more}`;
  if (kind === "fireflies" && hours === 1) return "Fireflies allows only 500 requests a day on its free plan. Every few hours works.";
  const limit = LIMITS[kind], runs = 24 / hours, records = held.companies + held.contacts + held.deals;
  const other = hours === 1 && whyNot(kind, route, 4, held) === null ? "Every few hours works." : more;
  if (limit && limit.cost(held) * runs > limit.day * SHARE) return `You have ${records.toLocaleString("en-US")} records there. Reading them this often could use more than a quarter of the ${limit.day.toLocaleString("en-US")} ${limit.what} that ${title}'s smallest plan allows in a day, and your other tools need some too. ${other}`;
  if (records * WRITES.each * runs * 30 > WRITES.month) return `You have ${records.toLocaleString("en-US")} records there. Reading them this often could use more than half of what Cloudflare's paid plan includes for the database in a month. ${other}`;
  return null;
}
export const choicesFor = (kind: ToolKind, route: RouteName, held: Held): Choice[] => OFTEN.map((hours) => ({ hours, reason: hours === 1 || hours === 4 ? whyNot(kind, route, hours, held) : null }));

const MINUTE = 60_000;
/** The scheduler looks every 15 minutes, and a sync that began a little late must not push all later ones back. */
const SLACK = 5 * MINUTE;
export const isDue = (hours: number | null, last: number | null, now: Date): boolean => hours !== null && hours > 0 && (last === null || now.getTime() - last >= hours * 60 * MINUTE - SLACK);

/** At night, an hour later on Mondays. See ops/scheduler.ts. */
const NIGHT = "03:00", MONDAY_NIGHT = "04:00", EVENING = "17:30", SIGNUPS = ["07:10", "11:10", "15:10", "19:10"];
/** About when the next sync starts. null: only by hand. */
export function nextSync(kind: ToolKind, hours: number | null, last: number | null, zone: string, now: Date): Date | null {
  if (hours === 0) return null;
  const today = localDay(now, zone);
  const times = [today, addDays(today, 1)].flatMap((day) => [weekdayOf(day) === 1 ? MONDAY_NIGHT : NIGHT, ...(hours !== null ? [] : isCalendar(kind) ? [EVENING] : kind === "posthog" ? SIGNUPS : [])].map((at) => instantOf(day, at, zone).getTime()));
  const quarter = (at: number) => Math.ceil(at / (15 * MINUTE)) * 15 * MINUTE;
  if (hours !== null) times.push(quarter(Math.max(now.getTime(), (last ?? 0) + hours * 60 * MINUTE - SLACK)));
  return new Date(Math.min(...times.filter((at) => at > now.getTime() || hours !== null && at === quarter(now.getTime()))));
}
