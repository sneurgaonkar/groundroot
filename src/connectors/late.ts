// When a tool's data counts as late. One rule for alerts, numbers, Health and
// every page, so that two of them can't disagree. There are two ways to be late:
// no good sync for 26 hours, or good syncs that bring no new days.
import { sql } from "drizzle-orm";
import { addDays, daysBetween, localDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { readsSheet, syncs, TOOLS } from "./tools.ts";
import type { ToolKind } from "./types.ts";

export const LATE_AFTER_HOURS = 26;

/** How many of the last days each sync reads again. A tool's own standard, unless an owner chose more. */
export const RELOAD_DAYS = { standard: 5, most: 90 };
/** Google Ads goes on adding leads to the day of the click, by its own standard for 30 days: https://support.google.com/google-ads/answer/3123169 */
export const standardReload = (kind: string): number => (kind === "google_ads" ? 30 : RELOAD_DAYS.standard);
/** Can an owner choose it? Only daily numbers are added to later. Files and sheets are read whole. */
export const reloads = ({ kind, route }: Pick<Source, "kind" | "route">): boolean => route === "direct" && !readsSheet({ kind, route }) && Object.hasOwn(TOOLS, kind) && TOOLS[kind as ToolKind].objects.includes("days");

type Source = { id: string; kind: string; route: string; status: string; lastOkAt: Date | number | null; createdAt: Date | number; /** As in sources.sync_hours. 0 is only by hand. */ syncHours: number | null };

/** Sample data and uploaded files don't sync by themselves, so they are never late, and neither is a tool that an owner syncs by hand. Slack is only written to. A new tool gets a day for its first load. */
export const isSyncLate = (source: Omit<Source, "id">, now: Date): boolean =>
  syncs(source.kind) && source.route !== "sample" && source.route !== "csv" && source.status !== "disconnected" && source.syncHours !== 0 &&
  now.getTime() - Number(source.lastOkAt ?? source.createdAt) > LATE_AFTER_HOURS * 60 * 60_000;

export const isLate = (source: Source, now: Date, days: NewestDays): boolean => isSyncLate(source, now) || days.get(source.id)?.stopped === true;

/** `stopped`: syncs work, and yet the newest day has stayed where it was for longer than this tool's normal delay and this website's quiet days explain. */
export type NewestDay = { day: string; stopped: boolean };
/** By source. One that has no daily numbers isn't in it. */
export type NewestDays = ReadonlyMap<string, NewestDay>;

/** Which numbers show that a day is there. */
const SHOWN_BY: Partial<Record<ToolKind, readonly string[]>> = { google_analytics: ["sessions", "key_events"], search_console: ["search_clicks", "search_impressions"], google_ads: ["ad_spend", "ad_clicks"], ad_spend: ["ad_spend", "ad_clicks"], posthog: ["event_count"] };
const PAIRS = JSON.stringify(Object.entries(SHOWN_BY).flatMap(([kind, metrics]) => metrics.map((metric) => [kind, metric])));

const HISTORY_WEEKS = 8;
/** A weekday counts as one with data if it had some in this many of those weeks. */
const USUAL_WEEKS = 6;
/** Two quiet days are a weekend. */
const MISSING_DAYS = 3;

export async function newestDays(db: Db): Promise<NewestDays> {
  const rows = await db.all<{ id: string; kind: ToolKind; route: string; status: string; lastOkAt: number | null; zone: string | null; day: string | null }>(sql`
    select s.id, s.kind, s.route, s.status, s.last_ok_at as lastOkAt, (select time_zone from workspace limit 1) as zone,
      max((select d.day from daily_metrics d where d.metric = p.value ->> 1 and d.source_id = s.id order by d.day desc limit 1)) as day
    from sources s join json_each(${PAIRS}) p on p.value ->> 0 = s.kind where s.route <> 'sample' group by s.id`);
  const found = new Map<string, NewestDay>();
  const doubtful: { id: string; day: string; expected: string }[] = [];
  for (const { id, kind, route, status, lastOkAt, zone, day } of rows) {
    if (day === null) continue; // Nothing ever came, so nothing stopped. The Numbers page says that there are no visits yet.
    found.set(id, { day, stopped: false });
    const { daysBehind } = TOOLS[kind];
    if (route !== "direct" || status === "disconnected" || lastOkAt === null || daysBehind === undefined) continue;
    // Counted from the last good sync. If there has been none since, the other rule says so.
    const expected = addDays(localDay(new Date(lastOkAt), zone ?? "UTC"), -daysBehind);
    if (daysBetween(day, expected) >= MISSING_DAYS) doubtful.push({ id, day, expected });
  }
  if (doubtful.length === 0) return found;
  const history = await db.all<{ id: string; day: string }>(sql`
    select distinct q.value ->> 'id' as id, d.day from json_each(${JSON.stringify(doubtful)}) q join sources s on s.id = q.value ->> 'id'
      join json_each(${PAIRS}) p on p.value ->> 0 = s.kind join daily_metrics d on d.metric = p.value ->> 1 and d.source_id = s.id
    where d.day <= q.value ->> 'day' and d.day > date(q.value ->> 'day', ${`-${7 * HISTORY_WEEKS} days`})`);
  for (const { id, day, expected } of doubtful) found.set(id, { day, stopped: hasStopped(new Set(history.filter((row) => row.id === id).map((row) => row.day)), day, expected) });
  return found;
}

/**
 * "No rows because nothing happened" or "broken"? The tool sends the same answer
 * for both, so the website's own last eight weeks decide. Only days that
 * normally have data count as missing, and it takes three of them, in a gap
 * longer than any before. So a weekend, a holiday, a new website and one with
 * few visits stay quiet, and a site that is never empty is noticed in days.
 */
export function hasStopped(history: ReadonlySet<string>, newest: string, expected: string): boolean {
  const gap = daysBetween(newest, expected);
  const isUsual = (day: string) => {
    let weeks = 0;
    // The same weekday, in each of the eight weeks that end with the newest day.
    const last = addDays(day, -7 * Math.ceil(daysBetween(newest, day) / 7));
    for (let n = 0; n < HISTORY_WEEKS; n++) if (history.has(addDays(last, -7 * n))) weeks++;
    return weeks >= USUAL_WEEKS;
  };
  let missing = 0;
  for (let n = 1; n <= gap && missing < MISSING_DAYS; n++) if (isUsual(addDays(newest, n))) missing++;
  if (missing < MISSING_DAYS) return false;
  const days = [...history].sort();
  return days.every((day, i) => i === 0 || daysBetween(days[i - 1]!, day) - 1 < gap);
}
