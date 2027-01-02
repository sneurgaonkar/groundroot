// Starting a sync, or the removal of everything a source brought. The work
// itself is in run.ts and remove.ts, and runs as a Workflow.
import { and, eq, exists, gt, inArray, isNotNull, isNull, like, lte, max, notExists, notLike, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { NO_WRITES, routeOf, type SourceRow } from "../connectors/index.ts";
import { readsSheet, syncs, TOOLS } from "../connectors/tools.ts";
import { isCalendar, type ObjectName, type ToolKind } from "../connectors/types.ts";
import type { syncView } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { jobs, sources, syncCursors, syncRuns } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, takeLock } from "../ops/locks.ts";
import { DELETE, deleteLock, LOCK_MINUTES, SYNC, syncLock, type SyncParams } from "./locks.ts";
import { isDue } from "./often.ts";
import { LABELS, STOPPED_PARTWAY } from "./words.ts";

export { deleteLock, syncLock, type SyncParams } from "./locks.ts";
export type SyncView = z.output<typeof syncView>;

/** True while everything a source brought is being removed. For a WHERE in the same batch as a change. */
export const isDeleting = (db: Db, sourceId: string): SQL => exists(db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, deleteLock(sourceId))));
/** True while a sync or a removal runs. */
export const isBusy = (db: Db, sourceId: string, now = new Date()): SQL =>
  or(isDeleting(db, sourceId), exists(db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.name, syncLock(sourceId)), gt(jobs.lockedUntil, now)))))!;

/** The next sync starts over, with the first load. For a new website, new search words or another route. Returns a statement that hasn't run. */
export const forgetPosition = (db: Db, sourceId: string) => db.update(syncCursors).set({ position: null, updatedThrough: null }).where(and(eq(syncCursors.sourceId, sourceId), notLike(syncCursors.object, "%:route")));

/**
 * Starts a sync unless one is running for this source. Returns false if it was. A sync of `only` the activity
 * leaves no row in sync_runs: the page and the alerts there are about the records that the numbers come from.
 */
export async function startSync(env: Env, db: Db, sourceId: string, now = new Date(), only?: SyncParams["only"]): Promise<boolean> {
  const [[source], removal] = await db.batch([
    db.select().from(sources).where(eq(sources.id, sourceId)),
    db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, deleteLock(sourceId))),
  ]);
  if (removal.length > 0) return false;
  if (!source || !syncs(source.kind) || source.route === "sample" || source.status === "disconnected") throw new AppError("not_found");
  const runId = newId();
  if (!(await takeLock(db, syncLock(sourceId), runId, now, LOCK_MINUTES))) return false;
  try {
    await db.batch([
      // This run holds the lock, so an earlier one that still says "running" died.
      db.update(syncRuns).set({ status: "failed", finished: now, errorPlain: STOPPED_PARTWAY }).where(and(eq(syncRuns.sourceId, sourceId), eq(syncRuns.status, "running"))),
      ...(only ? [] : [db.insert(syncRuns).values({ id: runId, sourceId, workflowId: runId, started: now, status: "running" })]),
    ]);
    await env.SYNC.create({ id: runId, params: { sourceId, runId, work: "sync", ...(only && { only }) } satisfies SyncParams });
  } catch (error) {
    await recordError(db, codeOf(error), "job:sync_start", runId);
    await db.batch([
      db.update(syncRuns).set({ status: "failed", finished: now, errorPlain: new AppError("sync_not_started").what }).where(eq(syncRuns.id, runId)),
      finishFailed(db, syncLock(sourceId), runId, "sync_not_started"),
    ]);
    throw new AppError("sync_not_started");
  }
  return true;
}

/** Removes every row that came from a source, then the source itself. It runs in the background. Asking again while it runs changes nothing. */
export async function startDelete(env: Env, db: Db, sourceId: string, now = new Date()): Promise<void> {
  const [source] = await db.select({ id: sources.id }).from(sources).where(eq(sources.id, sourceId));
  if (!source) return;
  const runId = newId();
  if (!(await takeLock(db, deleteLock(sourceId), runId, now, LOCK_MINUTES))) return;
  await db.batch([
    db.update(sources).set({ status: "disconnected", secretEncrypted: null, ...NO_WRITES }).where(eq(sources.id, sourceId)),
    // A running sync loses its lock, so it stops at its next step and can't save the page it holds.
    db.update(jobs).set({ lockToken: null, lockedUntil: null }).where(eq(jobs.name, syncLock(sourceId))),
  ]);
  try {
    await env.SYNC.create({ id: runId, params: { sourceId, runId, work: "delete" } satisfies SyncParams });
  } catch (error) {
    // The lock ends now, so the scheduler starts it again within 15 minutes.
    await recordError(db, codeOf(error), "job:source_delete", runId);
    await db.update(jobs).set({ lockedUntil: now }).where(and(eq(jobs.name, deleteLock(sourceId)), eq(jobs.lockToken, runId)));
  }
}

/** Starts those that an owner set to every hour or every few hours, once their time has come. One of these reads activity too. */
export async function syncOften(env: Env, db: Db, now: Date): Promise<void> {
  const last = new Map((await db.select({ id: syncRuns.sourceId, at: max(syncRuns.started) }).from(syncRuns).innerJoin(sources, eq(sources.id, syncRuns.sourceId)).where(gt(sources.syncHours, 0)).groupBy(syncRuns.sourceId)).map(({ id, at }) => [id, at?.getTime() ?? null]));
  await startEach(env, db, now, (source) => isDue(source.syncHours, last.get(source.id) ?? null, now));
}

/** Starts a sync for every tool that syncs by itself. An owner can set one to only by hand. One that can't start doesn't stop the others. `only` picks one kind of tool. */
export const syncAll = (env: Env, db: Db, now: Date, only?: ToolKind): Promise<void> => startEach(env, db, now, (source) => source.syncHours !== 0 && (!only || source.kind === only));
/** In the early evening too, so that the briefs for tomorrow know what moved today. */
export const syncCalendars = (env: Env, db: Db, now: Date): Promise<void> => startEach(env, db, now, (source) => source.syncHours === null && isCalendar(source.kind));
/** Signups come in every few hours too. PostHog is asked for all of them again, which is two questions for a small product. */
export const syncSignups = (env: Env, db: Db, now: Date): Promise<void> => startEach(env, db, now, (source) => source.syncHours === null && source.kind === "posthog");
/** The same during the day, for the activity that an owner picked. */
export const syncActivity = (env: Env, db: Db, now: Date): Promise<void> =>
  startEach(env, db, now, (source) => source.syncHours === null && TOOLS[source.kind as ToolKind].activity !== undefined && (source.activityKinds ?? []).length > 0, "activity");

async function startEach(env: Env, db: Db, now: Date, wanted: (source: SourceRow) => boolean, only?: SyncParams["only"]): Promise<void> {
  const connected = await db.select().from(sources).where(eq(sources.status, "connected"));
  let failed: unknown = null;
  for (const source of connected.filter((one) => syncs(one.kind) && routeOf(one) === "direct" && wanted(one))) {
    try {
      await startSync(env, db, source.id, now, only);
    } catch (error) {
      failed = error;
    }
  }
  if (failed) throw failed;
}

/** Looks after work that died: a sync is marked as failed, and a removal goes on. */
export async function handleDeadRuns(env: Env, db: Db, now: Date): Promise<void> {
  const alive = db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.name, sql`${SYNC} || ${syncRuns.sourceId}`), eq(jobs.lockToken, syncRuns.id), gt(jobs.lockedUntil, now)));
  await db.update(syncRuns).set({ status: "failed", finished: now, errorPlain: STOPPED_PARTWAY }).where(and(eq(syncRuns.status, "running"), notExists(alive)));
  const stopped = await db.select({ name: jobs.name }).from(jobs).where(and(like(jobs.name, `${DELETE}%`), or(isNull(jobs.lockedUntil), lte(jobs.lockedUntil, now))));
  for (const { name } of stopped) await startDelete(env, db, name.slice(DELETE.length), now);
}

/** The newest run of each source, for the Connections page. A source that never synced isn't in it. */
export async function latestSyncs(db: Db, sourceIds: string[]): Promise<Map<string, SyncView>> {
  if (sourceIds.length === 0) return new Map();
  const [runs, cursors] = await db.batch([
    db.select({ run: syncRuns, kind: sources.kind, route: sources.route, chosen: sources.activityKinds, missingRights: sources.missingRights }).from(syncRuns).innerJoin(sources, eq(sources.id, syncRuns.sourceId))
      .where(and(inArray(syncRuns.sourceId, sourceIds), sql`${syncRuns.started} = (select max(newer.started) from sync_runs newer where newer.source_id = ${syncRuns.sourceId})`)),
    db.select().from(syncCursors).where(and(inArray(syncCursors.sourceId, sourceIds), notLike(syncCursors.object, "%:route"))),
  ]);
  return new Map(runs.map(({ run, kind, route, chosen, missingRights }) => {
    const touched = cursors.filter((one) => one.sourceId === run.sourceId && one.updatedAt >= run.started);
    // An upload or a sheet holds one kind of record. The others never start.
    const objects: readonly ObjectName[] = route === "csv" || readsSheet({ kind, route }) ? touched.map((one) => one.object as ObjectName)
      : syncs(kind) ? [...TOOLS[kind as ToolKind].objects, ...(TOOLS[kind as ToolKind].activity ?? []).filter((one) => chosen?.includes(one)).map((one) => `activity_${one}` as const)].filter((object) => !missingRights?.includes(object)) : [];
    return [run.sourceId, {
      id: run.id, status: run.status, started: run.started.toISOString(), finished: run.finished?.toISOString() ?? null, rowsIn: run.rowsIn, rowsSkipped: run.rowsSkipped, missing: run.errorPlain,
      progress: objects.map((object) => ({ object, label: LABELS[object], done: touched.some((one) => one.object === object && one.position === null && one.updatedThrough !== null) })),
    }];
  }));
}

/** Why each source's last sync failed, as a code. */
export async function lastSyncErrors(db: Db, sourceIds: string[]): Promise<Map<string, string>> {
  if (sourceIds.length === 0) return new Map();
  const rows = await db.select({ name: jobs.name, code: jobs.lastErrorCode }).from(jobs).where(and(inArray(jobs.name, sourceIds.map(syncLock)), isNotNull(jobs.lastErrorCode)));
  return new Map(rows.map(({ name, code }) => [name.slice(SYNC.length), code!]));
}
