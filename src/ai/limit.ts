// The monthly spending limit. It is counted from ai_runs, the same way as "AI
// spending this month" on the Health page. An owner sets it in Cloudflare as
// AI_MONTHLY_LIMIT_USD, and a daily one beside it as AI_DAILY_LIMIT_USD if they
// want that. 0 in either turns the AI off.
import { and, gte, notLike, sum } from "drizzle-orm";
import { instantOf, localDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { aiRuns, workspace } from "../db/schema.ts";

/** Questions to other companies are paid to them, and have a fixed number a month instead. See src/answers/ask.ts. */
export const ELSEWHERE = "answers:";
export const ownAi = notLike(aiRuns.module, `${ELSEWHERE}%`);
export const DEFAULT_LIMIT_USD = 20;

/** Text that isn't an amount counts as the default, never as "no limit". */
export function limitUsd(env: Env): number {
  return amount(env.AI_MONTHLY_LIMIT_USD) ?? DEFAULT_LIMIT_USD;
}

function amount(text: string | undefined): number | null {
  const plain = text?.trim().replace(/^\$/, "") ?? "";
  return /^(\d{1,6}(\.\d{1,2})?|\.\d{1,2})$/.test(plain) ? Number(plain) : null;
}

/** Null without one. Text that isn't an amount counts as 0, so that a typo is noticed and never costs money. */
export function dailyLimitUsd(env: Env): number | null {
  return env.AI_DAILY_LIMIT_USD?.trim() ? (amount(env.AI_DAILY_LIMIT_USD) ?? 0) : null;
}

export const isOff = (env: Env): boolean => !connection(env) || limitUsd(env) === 0 || dailyLimitUsd(env) === 0;

/** What may still be spent now: what is left of the month or of the day, whichever is less. */
export async function leftUsd(env: Env, db: Db, now: Date): Promise<number> {
  const daily = dailyLimitUsd(env);
  // Cloudflare's free amount starts again at midnight UTC, so this day does too.
  const today = new Date(now.toISOString().slice(0, 10));
  const [month, day] = await Promise.all([spentUsd(db, now), daily === null ? 0 : spentSince(db, today)]);
  return Math.min(limitUsd(env) - month, daily === null ? Infinity : daily - day);
}

async function spentSince(db: Db, start: Date): Promise<number> {
  const [row] = await db.select({ usd: sum(aiRuns.costEstimate).mapWith(Number) }).from(aiRuns).where(and(gte(aiRuns.createdAt, start), ownAi));
  return row?.usd ?? 0;
}

/** Since the first of this month, in the workspace's time zone. */
export async function spentUsd(db: Db, now: Date): Promise<number> {
  const [settings] = await db.select({ zone: workspace.timeZone }).from(workspace).limit(1);
  const zone = settings?.zone ?? "UTC";
  return spentSince(db, instantOf(`${localDay(now, zone).slice(0, 7)}-01`, "00:00", zone));
}

/** The Workers AI connection. An install can leave it out of wrangler.jsonc. */
export const connection = (env: Env): Ai | null => (env as { AI?: Ai }).AI ?? null;

/** For a page that says what it can do before anyone asks. */
export async function aiState(env: Env, db: Db, now = new Date()): Promise<"on" | "off" | "limit"> {
  if (isOff(env)) return "off";
  return (await leftUsd(env, db, now)) <= 0 ? "limit" : "on";
}
