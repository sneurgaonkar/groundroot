// What changed in the ad campaigns themselves: switched on or off, or given
// another budget. Found by comparing the days a tool or a file told us about.
import { sql } from "drizzle-orm";
import { channelOf } from "../connectors/channels.ts";
import { addDays, daysBetween } from "../core/dates.ts";
import type { settingsSnapshots } from "../db/schema.ts";
import { formatValue } from "./format.ts";
import type { Picked } from "./sources.ts";
import type { MetricsContext, Period } from "./types.ts";

type Row = Pick<typeof settingsSnapshots.$inferSelect, "campaignRef" | "day" | "name" | "status" | "budget" | "currency">;
/** `after` is the last day it was still the old way, and `day` the first day it was seen the new way. */
export type SettingChange = { after: string; day: string; title: string; channel: string | null; direction: "up" | "down" };

/** Files a week apart still say in which week something changed. Two that are further apart don't. */
const MOST_DAYS_APART = 8;
const STATUS = { running: "was turned on", paused: "was paused", ended: "ended" } as const;
const isStatus = (text: string | null): text is keyof typeof STATUS => text !== null && Object.hasOwn(STATUS, text);

/** Changes that may have happened in these days, the oldest first. */
export async function settingChanges({ db }: Pick<MetricsContext, "db">, from: Pick<Picked, "id" | "skips">, days: Period): Promise<SettingChange[]> {
  const rows = await db.all<Row>(sql`select campaign_ref as campaignRef, day, name, status, budget, currency from settings_snapshots
    where source_id = ${from.id} ${from.skips ? sql`and campaign_ref not glob ${`${from.skips}|*`}` : sql``} and day between ${addDays(days.from, -MOST_DAYS_APART)} and ${addDays(days.to, MOST_DAYS_APART)} order by campaign_ref, day`);
  const found: SettingChange[] = [];
  let status: Row | null = null, budget: Row | null = null;
  for (const row of rows) {
    if (status?.campaignRef !== row.campaignRef) status = null;
    if (budget?.campaignRef !== row.campaignRef) budget = null;
    const add = (before: Row, what: string, direction: "up" | "down") => {
      if (daysBetween(before.day, row.day) > MOST_DAYS_APART || row.day < days.from || before.day >= days.to) return;
      const channel = channelOf(row.campaignRef.split("|")[0]!);
      found.push({ after: before.day, day: row.day, title: `${channel === null || channel === "Other" ? "The" : channel} campaign "${row.name}" ${what}`, channel, direction });
    };
    if (isStatus(row.status)) {
      const was = status?.status ?? null;
      // From paused to ended, nothing changes for the numbers.
      if (status && was !== row.status && (was === "running" || row.status === "running")) add(status, STATUS[row.status], row.status === "running" ? "up" : "down");
      status = row;
    }
    if (row.budget !== null) {
      if (budget && budget.currency === row.currency && budget.budget !== row.budget) {
        add(budget, `got a ${row.budget > budget.budget! ? "higher" : "lower"} budget: ${formatValue(row.budget, "money", row.currency)} after ${formatValue(budget.budget!, "money", row.currency)}`, row.budget > budget.budget! ? "up" : "down");
      }
      budget = row;
    }
  }
  return found.sort((a, b) => a.day.localeCompare(b.day));
}
