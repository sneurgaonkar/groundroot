import { ownAi } from "../ai/limit.ts";
import { and, asc, count, desc, gte, isNull, notLike, sql, sum } from "drizzle-orm";
import journal from "../../migrations/meta/_journal.json";
import { isLate, newestDays } from "../connectors/late.ts";
import { syncs } from "../connectors/tools.ts";
import { API } from "../core/contract.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { route } from "../core/http.ts";
import { log } from "../core/log.ts";
import { isFarFrom, regionOf } from "../core/regions.ts";
import { VERSION } from "../core/version.ts";
import type { Db } from "../db/index.ts";
import { aiRuns, alerts, appErrors, calls, campaigns, companies, deals, jobs, leads, meetings, sources, workspace } from "../db/schema.ts";
import { askDatabase, DATABASE_LIMIT_BYTES } from "./alerts.ts";

const LAST_MIGRATION = `${journal.entries.at(-1)!.tag}.sql`;

/** The database answers, and has the shape this version needs. A newer shape is fine: that is how a rollback works. */
async function isHealthy(db: Db): Promise<boolean> {
  try {
    const found = await db.all(sql`select 1 from d1_migrations where name = ${LAST_MIGRATION}`);
    if (found.length === 0) log("error", "migrations_missing", { route: "/healthz" });
    return found.length > 0;
  } catch {
    // Can't go in the error table: that is in the database that just failed.
    log("error", "database_unavailable", { route: "/healthz" });
    return false;
  }
}

async function storedRows(db: Db) {
  const rows = await db.batch([
    db.select({ kind: sql<"companies">`'companies'`, rows: count() }).from(companies),
    db.select({ kind: sql<"leads">`'leads'`, rows: count() }).from(leads),
    // A deal deleted in the source isn't counted.
    db.select({ kind: sql<"deals">`'deals'`, rows: count() }).from(deals).where(isNull(deals.deletedAt)),
    db.select({ kind: sql<"calls">`'calls'`, rows: count() }).from(calls),
    db.select({ kind: sql<"meetings">`'meetings'`, rows: count() }).from(meetings),
    db.select({ kind: sql<"campaigns">`'campaigns'`, rows: count() }).from(campaigns),
  ]);
  return rows.flat().filter((item) => item.rows > 0);
}

/** For uptime checkers, so it says yes or no and nothing more. */
const healthz = route({
  ...API.healthz,
  handler: async ({ db }) => {
    const ok = await isHealthy(db);
    return Response.json({ ok, version: VERSION }, { status: ok ? 200 : 503 });
  },
});

const health = route({
  ...API.health,
  handler: async ({ db, request }) => {
    const now = new Date();
    // Two small questions in one trip, so the time is that of the way there and back.
    const [[current], meta] = await Promise.all([db.select().from(workspace).limit(1), askDatabase(db)]);
    const answerMs = Date.now() - now.getTime();
    const region = regionOf(meta);
    const zone = current?.timeZone ?? "UTC";
    const monthStart = instantOf(`${localDay(now, zone).slice(0, 7)}-01`, "00:00", zone);
    const [healthy, [open, jobRows, sourceRows, errorRows, [spend]], stored, days] = await Promise.all([
      isHealthy(db),
      db.batch([
        db.select({ id: alerts.id }).from(alerts).where(isNull(alerts.closedAt)).limit(1),
        // Each source has a line of its own further down, so its locks are left out here.
        db.select().from(jobs).where(and(notLike(jobs.name, "sync:%"), notLike(jobs.name, "delete:%"))).orderBy(asc(jobs.name)),
        db.select().from(sources).orderBy(asc(sources.label)),
        db.select().from(appErrors).orderBy(desc(appErrors.lastSeen)).limit(20),
        db.select({ usd: sum(aiRuns.costEstimate).mapWith(Number) }).from(aiRuns).where(and(gte(aiRuns.createdAt, monthStart), ownAi)),
      ]),
      storedRows(db),
      newestDays(db),
    ]);
    return {
      ok: healthy && open.length === 0,
      version: VERSION,
      databaseBytes: meta.size_after,
      databaseLimitBytes: DATABASE_LIMIT_BYTES,
      stored,
      jobs: jobRows.map((job) => ({ name: job.name, lastOkAt: job.lastOkAt?.toISOString() ?? null, lastErrorCode: job.lastErrorCode, failuresInARow: job.failuresInARow })),
      sources: sourceRows.filter((source) => source.route === "sample" || syncs(source.kind)).map((source) => ({ id: source.id, label: source.label, kind: source.kind, status: source.status, lastOkAt: source.lastOkAt?.toISOString() ?? null, newestDay: days.get(source.id)?.day ?? null, late: isLate(source, now, days) })),
      errors: errorRows.map((error) => ({ code: error.code, route: error.route, version: error.version, times: error.times, lastSeen: error.lastSeen.toISOString() })),
      aiSpendUsd: spend?.usd ?? 0, // since the first of this month, in the workspace's time zone
      place: { region, answerMs, isFarFromYou: isFarFrom(region, request.cf as IncomingRequestCfProperties | undefined) },
    };
  },
});
export const healthRoutes = [healthz, health];
