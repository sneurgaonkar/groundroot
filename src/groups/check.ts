// The nightly round of a group's pages: whether Google has them in its index,
// from one queue for all groups. And once a rule's time is over, its numbers
// are written down, so that what comes later doesn't change what it said.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { openConnector, type OpenConnector } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { outputs, pageGroups, SAMPLE_PREFIX, sitePages, sources } from "../db/schema.ts";
import { membersOf, readRule, resultFor, sitesFor, type Group } from "../metrics/index.ts";
import { recordError } from "../ops/errors.ts";
import type { SitePage } from "../site/index.ts";

export const GROUP_TABLES = ["page_groups", "site_pages", "search_rows", "sources", "outputs", "workspace"];
const DAY = 86_400_000;
/**
 * Google allows 2,000 checks a day for one website, for everyone who asks about it together.
 * A quarter of that leaves room for the owner's own checks and other tools.
 * https://developers.google.com/webmaster-tools/limits
 */
export const NIGHT = { aDay: 500, atOnce: 5, allMs: 240_000 };
/** A page that is in the index usually stays. One that isn't may get there any day. */
const AGAIN_DAYS = { indexed: 14, other: 3 };
const SLOW_AT_MOST = 3;
/** Google's day ends at midnight in California. */
const googleDay = (now: Date) => localDay(now, "America/Los_Angeles");

const ID = "index_checks";
const about = z.object({ day: z.string(), /** Sent on that day, counted before each request leaves. */ asked: z.number(), at: z.iso.datetime(), state: z.enum(["ok", "no_tool", "stopped"]), code: z.string().nullable(), waiting: z.number(), outside: z.number() });
type Round = z.output<typeof about>;
async function lastRound(db: Db): Promise<Round | null> {
  const [row] = await db.select({ body: outputs.bodyJson }).from(outputs).where(and(eq(outputs.id, ID), eq(outputs.module, "groups"))).limit(1);
  return about.safeParse(row?.body).data ?? null;
}
async function note(db: Db, round: Round, now: Date): Promise<void> {
  const row = { module: "groups", kind: "index_checks", subjectRef: null, bodyJson: round, sourcesJson: [], status: "approved" as const, updatedAt: now };
  await db.insert(outputs).values({ id: ID, ...row }).onConflictDoUpdate({ target: outputs.id, set: row });
}

const isDue = ({ indexState, indexCheckedAt }: SitePage, now: Date): boolean =>
  !indexCheckedAt || indexCheckedAt.getTime() < now.getTime() - ((indexState === "indexed" ? AGAIN_DAYS.indexed : AGAIN_DAYS.other) - 0.5) * DAY; // a night can start a little earlier than the last one
/** Pages never checked go first, and each group gets its turn, so that a large one doesn't hold up a small one. */
export function queueOf(groups: readonly (readonly SitePage[])[], now: Date): SitePage[] {
  const byTurn = (never: boolean) => groups.flatMap((pages) => pages.filter((page) => isDue(page, now) && (page.indexCheckedAt === null) === never)
    .sort((a, b) => (a.indexCheckedAt?.getTime() ?? 0) - (b.indexCheckedAt?.getTime() ?? 0)).map((page, turn) => ({ page, turn }))).sort((a, b) => a.turn - b.turn);
  return [...new Map([...byTurn(true), ...byTurn(false)].map(({ page }) => [page.id, page])).values()];
}

type Context = { db: Db; env: Env; now: Date; workspace: Workspace };
export async function checkGroups(ctx: Context, open: OpenConnector = openConnector, night = NIGHT): Promise<void> {
  const { db, now, workspace } = ctx;
  const own = (await db.select().from(pageGroups).where(sql`${pageGroups.id} not glob ${`${SAMPLE_PREFIX}*`}`)).filter((group) => group.launchedOn <= localDay(now, workspace.timeZone));
  if (own.length === 0) return;
  const siteOf = sitesFor(ctx);
  // The sample's pages aren't on the internet.
  const running = await Promise.all(own.filter((group) => group.decision !== "stop").map(async (group) => membersOf(group, await siteOf(group), workspace.timeZone).launched.flatMap(({ page }) => (page.sample ? [] : [page]))));
  await askGoogle(ctx, queueOf(running, now), open, night);
  await fixResults(ctx, own);
}

async function askGoogle(ctx: Context, queue: SitePage[], open: OpenConnector, { aDay, atOnce, allMs }: typeof NIGHT): Promise<void> {
  const { db, now } = ctx, last = await lastRound(db), day = googleDay(now);
  const round: Round = { day, asked: last?.day === day ? last.asked : 0, at: now.toISOString(), state: "ok", code: null, waiting: queue.length, outside: 0 };
  const [source] = await db.select().from(sources).where(and(eq(sources.kind, "search_console"), eq(sources.route, "direct"), eq(sources.status, "connected"))).limit(1);
  if (!source) return note(db, { ...round, state: "no_tool" }, now);
  const deadline = Date.now() + allMs;
  let slow = 0;
  const stop = (code: string) => { round.state = "stopped"; round.code = code; };
  try {
    const tool = await open(ctx, source);
    while (queue.length > 0 && round.asked < aDay && round.state === "ok" && Date.now() < deadline) {
      const some = queue.splice(0, Math.min(atOnce, aDay - round.asked));
      // Counted first: a run that dies here must not let the next one go over the limit.
      round.asked += some.length;
      await note(db, round, now);
      await Promise.all(some.map(async (page) => {
        try {
          const found = await tool.read("index.page", { page: page.url });
          // Not asked: the connection is for another website.
          if (!found) { round.asked--; round.outside++; round.waiting--; return; }
          await db.update(sitePages).set({ indexState: found.state, indexCheckedAt: now, updatedAt: sql`${sitePages.updatedAt}` }).where(eq(sitePages.id, page.id));
          round.waiting--;
        } catch (error) {
          if (error instanceof TryAgain) { if (error.code === "tool_slow_down" || ++slow >= SLOW_AT_MOST) stop(error.code); return; }
          // Google refuses this one address. It gets its turn again in a few days, and the others go on.
          if (!(error instanceof AppError)) throw error;
          if (error.code !== "tool_refused") return stop(error.code);
          await db.update(sitePages).set({ indexState: "unclear", indexCheckedAt: now, updatedAt: sql`${sitePages.updatedAt}` }).where(eq(sitePages.id, page.id));
          round.waiting--;
        }
      }));
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    stop(error.code);
  }
  if (round.code && !["tool_slow_down", "tool_daily_limit", "tool_timeout", "tool_unavailable"].includes(round.code)) await recordError(db, round.code, "job:check_page_groups");
  await note(db, round, now);
}

async function fixResults(ctx: Context, groups: readonly Group[]): Promise<void> {
  const siteOf = sitesFor(ctx), on = localDay(ctx.now, ctx.workspace.timeZone);
  for (const group of groups) {
    const rule = readRule(group.ruleJson);
    if (!rule || rule.result) continue;
    const facts = await resultFor(ctx, group, await siteOf(group));
    if (facts) await ctx.db.update(pageGroups).set({ ruleJson: { ...rule, result: { ...facts, on } } }).where(and(eq(pageGroups.id, group.id), sql`${pageGroups.ruleJson} ->> '$.result' is null`));
  }
}

const count = (value: number, one: string) => `${value.toLocaleString("en-US")} ${value === 1 ? one : `${one}s`}`;
/** For the page: how far the checks got, and what stands in the way. */
export async function queueInWords(db: Db): Promise<string> {
  const round = await lastRound(db);
  const limit = `Google allows 2,000 checks a day for a website. Groundroot sends at most ${NIGHT.aDay}, for all groups together.`;
  if (!round) return `No page has been checked yet. That happens at night, once a group is launched. ${limit}`;
  if (round.state === "no_tool") return "Nothing was checked last night. Only a connection to Search Console with a key can tell what is in Google's index, and there is none that works.";
  const outside = round.outside > 0 ? ` ${count(round.outside, "page")} ${round.outside === 1 ? "isn't" : "aren't"} part of the website you picked for Search Console, so Google doesn't say.` : "";
  if (round.state === "stopped") return `Last night's checks stopped early, after ${count(round.asked, "page")}: ${round.code ? new AppError(round.code).what : "Google didn't answer."} ${count(round.waiting, "page")} still ${round.waiting === 1 ? "waits" : "wait"}.${outside} ${limit}`;
  if (round.waiting === 0) return `Every page was checked in time. ${limit}${outside}`;
  return `Last night, ${count(round.asked, "page")} ${round.asked === 1 ? "was" : "were"} checked and ${count(round.waiting, "page")} still ${round.waiting === 1 ? "waits" : "wait"}. ${limit} At that pace it takes about ${count(Math.ceil(round.waiting / NIGHT.aDay), "more night")}.${outside}`;
}
/** What Google said goes with the connection it came from. */
export const forgetIndex = (db: Db) => [
  db.update(sitePages).set({ indexState: null, indexCheckedAt: null, updatedAt: sql`${sitePages.updatedAt}` }).where(sql`${sitePages.indexCheckedAt} is not null and ${sitePages.id} not glob ${`${SAMPLE_PREFIX}*`}`),
  db.delete(outputs).where(and(eq(outputs.id, ID), eq(outputs.module, "groups"))),
] as const;
