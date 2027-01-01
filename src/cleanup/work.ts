// Carries out approved changes and undoes them, in the background. One run at
// a time goes through everything that waits, a few records per step. Where each
// record stands is in its own row, so a run that dies loses nothing: the next
// one looks at HubSpot and goes on from there.
import { and, eq, or, sql } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { TryAgain } from "../connectors/types.ts";
import { openDb, type Db } from "../db/index.ts";
import { auditEvents, jobs, proposals } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, keepLock, takeLock } from "../ops/locks.ts";
import { waitingFor, workOn, type Outcome, type Way } from "./hubspot.ts";

const LOCK = "cleanup";
const LOCK_MINUTES = 20;
/** Tries in a row without an answer. Then the rest of the batch ends, and the page says so. */
const TRIES = 5;
const LONGEST_WAIT = 600;
/** Far more than anyone can approve. It only stops a run that would never end. */
const ROUNDS = 2000;

const anyWaiting = or(waitingFor("change"), waitingFor("undo"));

/** Starts the work unless it is running, because a run also takes what was added meanwhile. */
export async function startWork(env: Env, db: Db, now = new Date()): Promise<void> {
  const id = `cleanup-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) return;
  try {
    await env.BACKUP.create({ id, params: { work: "cleanup" } });
  } catch (error) {
    // The lock ends now, so the scheduler tries again within 15 minutes.
    await recordError(db, codeOf(error), "job:cleanup", id);
    await db.update(jobs).set({ lockedUntil: now }).where(and(eq(jobs.name, LOCK), eq(jobs.lockToken, id)));
    throw new AppError("cleanup_not_started");
  }
}

/** For the scheduler: goes on with work that stopped, or that couldn't be started. */
export async function resumeWork(env: Env, db: Db, now: Date): Promise<void> {
  const [waiting] = await db.select({ id: proposals.id }).from(proposals).where(anyWaiting).limit(1);
  if (waiting) await startWork(env, db, now);
}

export async function runCleanup(env: Env, id: string, step: RunStep, sleep: (name: string, seconds: number) => Promise<void>): Promise<{ done: number }> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, LOCK, id, new Date(), LOCK_MINUTES))) throw new AppError("cleanup_lost_lock");
  };
  let done = 0;
  try {
    for (let n = 1, tries = 0; n <= ROUNDS; n++) {
      const giveUp = tries >= TRIES - 1;
      const round = await step(`changes ${n}`, async () => { await stillMine(); return oneRound(env, db, stillMine, giveUp); });
      done += round.done;
      if (round.wait === null) tries = 0;
      else {
        await sleep(`wait ${n}`, Math.min(Math.max(round.wait, 10 * 2 ** tries), LONGEST_WAIT));
        tries++;
      }
      if (round.left) continue;
      // What was approved while this run was ending belongs to it as long as it holds the lock.
      if (await step(`finish ${n}`, () => finish(db, id))) return { done };
    }
    throw new AppError("cleanup_too_long");
  } catch (error) {
    const code = codeOf(error);
    if (code === "cleanup_lost_lock") return { done };
    await step("record failure", async () => { await recordError(db, code, "job:cleanup", id); await finishFailed(db, LOCK, id, code); return true; });
    throw error;
  }
}

/** Gives the lock back only if nothing is waiting. */
async function finish(db: Db, id: string): Promise<boolean> {
  const none = sql`not exists (select 1 from proposals where ${anyWaiting})`;
  await db.update(jobs).set({ lockedUntil: null, lockToken: null, lastOkAt: new Date(), lastErrorCode: null, failuresInARow: 0 }).where(and(eq(jobs.name, LOCK), eq(jobs.lockToken, id), none));
  return (await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.name, LOCK), eq(jobs.lockToken, id)))).length === 0;
}

type Round = { left: boolean; done: number; /** Seconds to wait, if HubSpot asked for it or didn't answer. */ wait: number | null };
async function oneRound(env: Env, db: Db, stillMine: () => Promise<void>, giveUp: boolean): Promise<Round> {
  const [next] = await db.select({ batchId: proposals.batchId, status: proposals.status }).from(proposals).where(anyWaiting).orderBy(proposals.decidedAt, proposals.id).limit(1);
  if (!next) return { left: false, done: 0, wait: null };
  const batchId = next.batchId!;
  const way: Way = next.status === "approved" ? "change" : "undo";
  try {
    const chunk = await workOn(env, db, batchId, way, stillMine);
    if ("stop" in chunk) await endBatch(db, batchId, way, chunk.stop);
    else await note(db, batchId, way, chunk.outcomes);
    return { left: true, done: "stop" in chunk ? 0 : chunk.outcomes.length, wait: null };
  } catch (error) {
    if (error instanceof TryAgain) {
      if (!giveUp) return { left: true, done: 0, wait: error.waitSeconds ?? 0 };
      await endBatch(db, batchId, way, way === "change" ? "cleanup_no_answer" : "cleanup_undo_unknown");
      return { left: true, done: 0, wait: null };
    }
    // A key that is refused or a limit for the day: waiting a minute doesn't help. Anything else is our own fault, and the step is repeated.
    if (!(error instanceof AppError) || error.code === "cleanup_lost_lock") throw error;
    await endBatch(db, batchId, way, error.code === "tool_daily_limit" ? "cleanup_daily_limit" : error.code);
    return { left: true, done: 0, wait: null };
  }
}

/** Saves what became of each record, with a line in the activity log. A row that someone moved on meanwhile stays as they left it. */
async function note(db: Db, batchId: string, way: Way, outcomes: Outcome[]): Promise<void> {
  if (outcomes.length === 0) return;
  const now = new Date();
  const list = JSON.stringify(outcomes);
  const mine = sql`${proposals.batchId} = ${batchId} and ${waitingFor(way)} and ${proposals.id} in (select value ->> 'id' from json_each(${list}))`;
  const code = sql`(select j.value ->> 'code' from json_each(${list}) j where j.value ->> 'id' = ${proposals.id})`;
  const untouched = sql`(select j.value ->> 'untouched' from json_each(${list}) j where j.value ->> 'id' = ${proposals.id})`;
  const rows = await db.select({ id: proposals.id, by: proposals.decidedBy, asked: proposals.decidedAt }).from(proposals).where(mine);
  const changed = way === "change"
    ? db.update(proposals).set({ status: sql`iif(${code} is null, 'applied', 'failed')`, errorCode: code, appliedAt: sql`iif(${untouched}, null, ${proposals.appliedAt})` }).where(mine)
    // What can't be put back stays as it is now, with the reason next to it.
    : db.update(proposals).set({ status: sql`iif(${code} is null, 'undone', 'applied')`, errorCode: code, undoneAt: sql`iif(${code} is null, ${now.getTime()}, null)` }).where(mine);
  // A repeat of this step makes the same row. Asking a second time makes a new one.
  const said = rows.map(({ id, by, asked }) => ({ id: `${way}-${id}-${asked!.getTime()}`, happenedAt: now, actorId: by, action: way === "change" ? "cleanup.change" : "cleanup.restore", targetKind: "proposal", targetId: id, result: outcomes.find((one) => one.id === id)!.code === null ? "ok" as const : "failed" as const }));
  await db.batch([changed, ...said.map((one) => db.insert(auditEvents).values(one).onConflictDoNothing())]);
}

/** Ends what is left of a batch for one reason. A change that may have left stays open to undo. */
async function endBatch(db: Db, batchId: string, way: Way, code: string): Promise<void> {
  const rows = sql`${proposals.batchId} = ${batchId} and ${waitingFor(way)}`;
  await (way === "change"
    ? db.update(proposals).set({ status: "failed", errorCode: sql`iif(${proposals.appliedAt} is null, ${code}, 'cleanup_unknown')` }).where(rows)
    : db.update(proposals).set({ undoneAt: null, errorCode: code }).where(rows));
}
