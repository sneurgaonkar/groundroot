// The monthly spending limit. It is counted from ai_runs, the same way as "AI
// spending this month" on the Health page. An owner sets it in Cloudflare as
// AI_MONTHLY_LIMIT_USD. 0 turns the AI off.
import { gte, sum } from "drizzle-orm";
import { instantOf, localDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { aiRuns, workspace } from "../db/schema.ts";

export const DEFAULT_LIMIT_USD = 20;

/** Text that isn't an amount counts as the default, never as "no limit". */
export function limitUsd(env: Env): number {
  const text = env.AI_MONTHLY_LIMIT_USD?.trim().replace(/^\$/, "") ?? "";
  return /^\d{1,6}(\.\d{1,2})?$/.test(text) ? Number(text) : DEFAULT_LIMIT_USD;
}

/** Since the first of this month, in the workspace's time zone. */
export async function spentUsd(db: Db, now: Date): Promise<number> {
  const [settings] = await db.select({ zone: workspace.timeZone }).from(workspace).limit(1);
  const zone = settings?.zone ?? "UTC";
  const monthStart = instantOf(`${localDay(now, zone).slice(0, 7)}-01`, "00:00", zone);
  const [row] = await db.select({ usd: sum(aiRuns.costEstimate).mapWith(Number) }).from(aiRuns).where(gte(aiRuns.createdAt, monthStart));
  return row?.usd ?? 0;
}

/** The Workers AI connection. An install can leave it out of wrangler.jsonc. */
export const connection = (env: Env): Ai | null => (env as { AI?: Ai }).AI ?? null;

/** For a page that says what it can do before anyone asks. */
export async function aiState(env: Env, db: Db, now = new Date()): Promise<"on" | "off" | "limit"> {
  const limit = limitUsd(env);
  if (!connection(env) || limit === 0) return "off";
  return (await spentUsd(db, now)) >= limit ? "limit" : "on";
}
