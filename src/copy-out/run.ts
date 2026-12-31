// Copies our tables to the company's own BigQuery, in the background and step
// by step. Each table is uploaded whole and replaces the old one in one go, so
// a run that stops leaves every table as it was: old or new, never half.
//
// A request to copy is a word in `jobs.last_due_key`. Each new request writes
// another word, and a run that began before it goes round once more. So whoever
// is forgotten while a copy runs is gone from the next one, right after it. The
// word stays until a run got through, and until then the scheduler starts one
// again and again.
import { and, eq, isNull, sql } from "drizzle-orm";
import { TryAgain } from "../connectors/types.ts";
import { decryptText, encryptText } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { openDb, type Db } from "../db/index.ts";
import { auditEvents, jobs, moduleRuns, sources } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, keepLock, takeLock } from "../ops/locks.ts";
import { quote } from "../ops/tables.ts";
import { openBigQuery, type CopyLake, type CopyPlaceOf, type Reached } from "./bigquery.ts";
import { findCopy, hasWork, openCopy, placeOf, type Copy } from "./store.ts";
import { nextPiece, PIECE_BYTES } from "./rows.ts";
import { wantedTables } from "./tables.ts";

/** The lock, and the name of its runs on the Runs page. */
export const COPY = "copy_out";
const LOCK_MINUTES = 60;
/** Twice as long as it may take: a copy may be late by a night. */
export const LATE_HOURS = 48;
/** How often one run goes round because something changed. After that the scheduler starts a new one. */
const ROUNDS = 6;
/** How often a table's upload may start over in one run. */
const UPLOADS = 4;
const POLL_SECONDS = [2, 5, 10, 20, 30, ...Array<number>(30).fill(60)];
/** Uploads and deletions that were under way when a copy ended have settled by then. */
const SETTLE_SECONDS = 60;
const MOST_WAIT_MS = 6 * 60 * 60_000;

/** Tests pass their own, and a smaller size, so that a table takes several parts. */
export type CopyHelpers = { open: (place: CopyPlaceOf) => CopyLake; pieceBytes: number };
const REAL: CopyHelpers = { open: openBigQuery, pieceBytes: PIECE_BYTES };

// --- Asking for a copy ---

/** Notes that a copy, or the end of one, is due, whatever runs right now. */
export const noteCopyDue = (db: Db, now = new Date()) => {
  const lastDueKey = `${now.toISOString()} ${newId()}`;
  return db.insert(jobs).values({ id: newId(), name: COPY, lastDueKey }).onConflictDoUpdate({ target: jobs.name, set: { lastDueKey, updatedAt: now } });
};

/** Starts a run, unless one is going on: that one sees the new request itself. False if Cloudflare can't start it, and then the scheduler does. */
export async function startCopy(env: Pick<Env, "BACKUP">, db: Db, now = new Date()): Promise<boolean> {
  const id = `copy-${newId()}`;
  if (!(await takeLock(db, COPY, id, now, LOCK_MINUTES))) return true;
  try {
    await env.BACKUP.create({ id, params: { work: "copy" } });
    return true;
  } catch (error) {
    await recordError(db, codeOf(error), "job:copy_out");
    await db.update(jobs).set({ lockedUntil: null, lockToken: null }).where(and(eq(jobs.name, COPY), eq(jobs.lockToken, id)));
    return false;
  }
}

/** Every night, and after someone was forgotten. Does nothing while the copy is off. */
export async function copyAgain(env: Pick<Env, "BACKUP">, db: Db, now = new Date()): Promise<void> {
  if (!hasWork(await findCopy(db))) return;
  await noteCopyDue(db, now);
  await startCopy(env, db, now);
}

/** For the scheduler, every quarter of an hour: goes on with what stopped, couldn't start or failed. After each failure it waits twice as long. */
export async function resumeCopy(env: Pick<Env, "BACKUP">, db: Db, now: Date): Promise<void> {
  const [job] = await db.select().from(jobs).where(eq(jobs.name, COPY));
  if (!job?.lastDueKey || (job.lockedUntil && job.lockedUntil > now) || !hasWork(await findCopy(db))) return;
  const wait = job.failuresInARow === 0 ? 0 : Math.min(15 * 60_000 * 2 ** (job.failuresInARow - 1), MOST_WAIT_MS);
  // A minute less, because the scheduler itself takes a moment.
  if (now.getTime() - job.updatedAt.getTime() < wait - 60_000) return;
  await startCopy(env, db, now);
}

/** Whether an owner should hear about it: the last try failed, or none has got through for longer than one missed night. */
export function copyIsBehind(row: typeof sources.$inferSelect | null, job: typeof jobs.$inferSelect | undefined, now: Date): boolean {
  if (!hasWork(row)) return false;
  const since = (at: number) => now.getTime() - at > LATE_HOURS * 60 * 60_000;
  return (job?.failuresInARow ?? 0) > 0 || (job?.lastDueKey ? since(Date.parse(job.lastDueKey.split(" ")[0]!)) : false) || (row.writesOn && row.lastOkAt !== null && since(row.lastOkAt.getTime()));
}

// --- The run ---

type Plan = { due: string | null; sealed: string; work: "copy"; tables: { name: string; lastRow: number }[]; drop: string[] } | { due: string | null; sealed: string; work: "remove" } | { due: string | null; work: "nothing" };
type Upload = { /** Encrypted: whoever has this address could finish the upload. */ address: string; job: string; at: number; after: number; whole: boolean };

export async function runCopy(env: Env, id: string, step: RunStep, sleep: (name: string, seconds: number) => Promise<void>, { open, pieceBytes }: CopyHelpers = REAL): Promise<{ done: number }> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, COPY, id, new Date(), LOCK_MINUTES))) throw new AppError("copy_lost_lock");
  };
  /** A step whose own answer is final fails at once. Only what waiting can fix is tried again by Cloudflare. */
  const sure = async <T extends Rpc.Serializable<T>>(name: string, work: () => Promise<T>): Promise<T> => {
    const once = async (): Promise<{ value: T } | { stop: string }> => {
      await stillMine();
      try {
        return { value: await work() };
      } catch (error) {
        if (error instanceof TryAgain) throw new AppError("copy_no_answer");
        if (error instanceof AppError) return { stop: error.code };
        throw error;
      }
    };
    const made = await step(name, once as () => Promise<never>) as { value: T } | { stop: string };
    if ("stop" in made) throw new AppError(made.stop);
    return made.value;
  };
  /** The copy as it was set up when this round began. Anything else, and the round is over. */
  const same = async (sealed: string, on: boolean): Promise<{ lake: CopyLake; copy: Copy }> => {
    const copy = await openCopy(env, db);
    if (!copy?.setup || copy.row.writeSecretEncrypted !== sealed || copy.row.writesOn !== on) throw new AppError("copy_changed");
    return { lake: open(placeOf(copy.row.id, copy.setup)), copy };
  };

  let done = 0;
  try {
    for (let round = 1; round <= ROUNDS; round++) {
      const named = (name: string) => `round ${round}, ${name}`;
      const plan = await sure(named("look"), () => makePlan(env, db, id, same));
      const replaced: string[] = [];
      try {
        if (plan.work === "copy") {
          // What an owner no longer wants there goes before anything new arrives.
          for (const name of plan.drop) await sure(named(`delete ${name}`), async () => { const { lake, copy } = await same(plan.sealed, true); await dropOurs(lake, name); await forgetTable(db, copy, name); return true; });
          for (const table of plan.tables) if (await copyTable(table, plan.sealed, named)) replaced.push(table.name);
        } else if (plan.work === "remove") {
          for (const pass of [1, 2]) {
            // What an earlier run was still loading when it was stopped can land after the first pass.
            if (pass === 2) await sleep(named("wait"), SETTLE_SECONDS);
            await sure(named(`delete, pass ${pass}`), async () => { await removeTables((await same(plan.sealed, false)).lake); return true; });
          }
        }
        if (await step(named("finish"), async () => { await stillMine(); return finish(db, id, plan, replaced); })) return { done: done + replaced.length };
        done += replaced.length;
      } catch (error) {
        if (codeOf(error) !== "copy_changed") throw error;
      }

      /** False for a table without rows. */
      async function copyTable({ name, lastRow }: { name: string; lastRow: number }, sealed: string, call: (name: string) => string): Promise<boolean> {
        for (let n = 1; n <= UPLOADS; n++) {
          let upload: Upload | null = await sure(call(`${name}, upload ${n}`), async (): Promise<Upload | null> => {
            const { lake, copy } = await same(sealed, true);
            const first = await nextPiece(env, name, lastRow, { after: 0, from: 0 }, pieceBytes);
            // A table without rows isn't there at all. That is also how the last person leaves it.
            if (!first) { await dropOurs(lake, name); await forgetTable(db, copy, name); return null; }
            await rememberTable(db, copy, name);
            const job = `groundroot_${newId()}`;
            const address = await lake.begin(name, job);
            const reached = await lake.send(address, first.part);
            return { ...onFrom(reached, first), address: await encryptText(env.ENCRYPTION_SECRET, `copy-upload:${id}`, address), job };
          });
          if (!upload) return false;
          for (let piece = 2; !upload.whole && upload.at >= 0; piece++) {
            const before: Upload = upload;
            upload = await sure(call(`${name}, upload ${n}, part ${piece}`), async (): Promise<Upload> => {
              const { lake } = await same(sealed, true);
              const address = await decryptText(env.ENCRYPTION_SECRET, `copy-upload:${id}`, before.address);
              // A try of this very step may have sent its part already. The rows may have changed since, so then it starts over.
              const now = await lake.send(address, null);
              if (now.whole || now.at !== before.at) return { ...before, at: -1 };
              const next = (await nextPiece(env, name, lastRow, { after: before.after, from: before.at }, pieceBytes))!;
              return { ...before, ...onFrom(await lake.send(address, next.part), next) };
            });
          }
          if (!upload.whole) continue;
          const { job } = upload;
          // From here on Google has it all. So this waits for the end even if the copy was turned off meanwhile.
          for (const [i, seconds] of POLL_SECONDS.entries()) {
            await sleep(call(`${name}, wait ${n}.${i + 1}`), seconds);
            const ended = await sure(call(`${name}, look ${n}.${i + 1}`), async () => {
              const copy = await openCopy(env, db);
              // Without a key nobody can look. Then the round is over.
              if (!copy?.setup) throw new AppError("copy_changed");
              return open(placeOf(copy.row.id, copy.setup)).finished(job);
            });
            if (ended) return true;
          }
          throw new AppError("copy_too_slow");
        }
        throw new AppError("copy_unsteady");
      }
    }
    throw new AppError("copy_changed");
  } catch (error) {
    const code = codeOf(error);
    if (code === "copy_lost_lock") return { done };
    await step("record failure", async () => {
      await recordError(db, code, "job:copy_out", id);
      const now = new Date();
      await db.batch([
        db.update(moduleRuns).set({ status: "failed", finished: now, errorPlain: new AppError(code).what }).where(and(eq(moduleRuns.id, id), eq(moduleRuns.status, "running"))),
        db.insert(auditEvents).values({ id: `${id}-finish`, happenedAt: now, actorId: null, action: "copy_out.finish", targetKind: "source", targetId: (await findCopy(db))?.id ?? null, result: "failed" }).onConflictDoNothing(),
        finishFailed(db, COPY, id, code),
      ]);
      return true;
    });
    throw error;
  }
}

/** Where the next part starts. If only some of this one arrived, the table starts over: -1. */
function onFrom({ at, whole }: Reached, { part, after }: { part: { bytes: Uint8Array; from: number; total: number | null }; after: number }): Pick<Upload, "at" | "after" | "whole"> {
  if (whole) return { at: part.from + part.bytes.length, after, whole: true };
  return { at: part.total === null && at === part.from + part.bytes.length ? at : -1, after, whole: false };
}

async function makePlan(env: Env, db: Db, id: string, same: (sealed: string, on: boolean) => Promise<{ lake: CopyLake; copy: Copy }>): Promise<Plan> {
  const [job] = await db.select({ due: jobs.lastDueKey }).from(jobs).where(eq(jobs.name, COPY));
  const due = job?.due ?? null;
  const row = await findCopy(db);
  if (!hasWork(row)) return { due, work: "nothing" };
  const sealed = row.writeSecretEncrypted!;
  if (!row.writesOn) return { due, sealed, work: "remove" };
  await db.insert(moduleRuns).values({ id, module: COPY, started: new Date(), status: "running", inputIdsJson: [] }).onConflictDoNothing();
  const { lake, copy } = await same(sealed, true);
  await lake.check();
  const there = await lake.tables();
  const wanted = wantedTables(copy.setup!);
  const last = await env.DB.batch<{ last: number }>(wanted.map((name) => env.DB.prepare(`SELECT coalesce(max(rowid), 0) AS last FROM ${quote(name)}`)));
  return { due, sealed, work: "copy", tables: wanted.map((name, i) => ({ name, lastRow: last[i]!.results[0]!.last })), drop: there.filter((name) => !wanted.includes(name)) };
}

/** Deletes our own tables, and only those. A dataset that is gone took them with it. */
export async function removeTables(lake: CopyLake): Promise<void> {
  try {
    await lake.check();
    for (const name of await lake.tables()) await lake.drop(name);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "copy_dataset_gone")) throw error;
  }
}

/** Looks at the mark again first. Minutes may have passed since the plan was made. */
async function dropOurs(lake: CopyLake, name: string): Promise<void> {
  if ((await lake.tables()).includes(name)) await lake.drop(name);
}

const save = (db: Db, { row }: Copy, names: string[]) => db.update(sources).set({ allowedActions: names }).where(eq(sources.id, row.id));
async function rememberTable(db: Db, copy: Copy, name: string): Promise<void> {
  if (!copy.row.allowedActions.includes(name)) await save(db, copy, [...copy.row.allowedActions, name]);
}
async function forgetTable(db: Db, copy: Copy, name: string): Promise<void> {
  if (copy.row.allowedActions.includes(name)) await save(db, copy, copy.row.allowedActions.filter((one) => one !== name));
}

/** Gives the lock back, unless someone asked for another copy meanwhile. Then this run goes round again. */
async function finish(db: Db, id: string, plan: Plan, replaced: string[]): Promise<boolean> {
  const now = new Date();
  const mine = and(eq(jobs.name, COPY), eq(jobs.lockToken, id), plan.due === null ? isNull(jobs.lastDueKey) : eq(jobs.lastDueKey, plan.due));
  const over = sql`exists (select 1 from jobs where ${mine})`;
  const row = await findCopy(db);
  // In the order of the table's own columns.
  const audit = (action: string) => db.insert(auditEvents).select(sql`select ${`${id}-finish`}, ${now.getTime()}, ${now.getTime()}, ${now.getTime()}, null, ${action}, 'source', ${row?.id ?? null}, 'ok', null where ${over}`).onConflictDoNothing();
  const stopped = db.update(moduleRuns).set({ status: "partial" as const, finished: now, errorPlain: "It was turned off while it ran." }).where(and(eq(moduleRuns.id, id), eq(moduleRuns.status, "running"), over));
  const changes = plan.work === "copy" ? [
    db.update(moduleRuns).set({ status: "ok" as const, finished: now, inputIdsJson: replaced }).where(and(eq(moduleRuns.id, id), over)),
    db.update(sources).set({ lastOkAt: now }).where(and(eq(sources.id, row?.id ?? ""), eq(sources.writeSecretEncrypted, plan.sealed), over)),
    audit("copy_out.finish"),
  ] : [stopped, ...(plan.work === "remove" ? [
    // The key has done its last work.
    db.update(sources).set({ writeSecretEncrypted: null, allowedActions: [], lastOkAt: null }).where(and(eq(sources.id, row?.id ?? ""), eq(sources.writesOn, false), eq(sources.writeSecretEncrypted, plan.sealed), over)),
    audit("copy_out.delete_finish"),
  ] : [])];
  // The lock last: the others look at it.
  await db.batch([
    db.select({ id: jobs.id }).from(jobs).where(mine), ...changes,
    db.update(jobs).set({ lockedUntil: null, lockToken: null, lastDueKey: null, lastOkAt: now, lastErrorCode: null, failuresInARow: 0 }).where(mine),
  ] as never);
  return (await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.name, COPY), eq(jobs.lockToken, id)))).length === 0;
}
