// Deleting everything. The first batch takes away the workspace, everyone's
// account and every sign-in, so from that moment nobody can use what is left.
// The rest goes in steps. If they stop, the scheduler starts them again, and
// until the last one is done nobody can set this install up.
//
// The activity log stays: the database refuses to change or delete its rows,
// so that nobody can hide what they did. It holds only IDs, codes and times.
import { eq } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { ERASE_LOCK as LOCK } from "../core/auth/setup-code.ts";
import { openBigQuery } from "../copy-out/bigquery.ts";
import { removeTables } from "../copy-out/run.ts";
import { findCopy, hasWork, openCopy, placeOf } from "../copy-out/store.ts";
import { newId } from "../core/ids.ts";
import { crmText } from "../crm-text/store.ts";
import { openDb, type Db } from "../db/index.ts";
import { account, auditEvents, invites, jobs, session, twoFactor, user, workspace } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { takeLock } from "../ops/locks.ts";
import { guarded, type Run } from "../ops/restore.ts";
import { asStatement, quote, readTables } from "../ops/tables.ts";
import { forgetAllVectors } from "../voices/vectors.ts";

const LOCK_MINUTES = 20;
const ERASE = { lock: LOCK, minutes: LOCK_MINUTES, taken: "erase_running" };
const ROWS = 5_000;
const ROUNDS_PER_STEP = 40;
/** Work that was going on when everything was deleted has stopped by then, and what it still wrote goes in the second round. */
const PAUSE_SECONDS = 120;
const COPY_PAUSE_SECONDS = 60;

export async function startErase(env: Env, db: Db, by: { actorId: string; ipHash: string }, now = new Date()): Promise<void> {
  const id = `erase-${newId()}`;
  await changeIf(db, { no_access: isOwner(db, by.actorId) }, [
    // Their locks go too, so a sync, backup or export that is running stops at its next step.
    db.delete(jobs),
    db.insert(jobs).values({ id: newId(), name: LOCK, lockToken: id, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) }),
    db.delete(session),
    db.delete(account),
    db.delete(twoFactor),
    db.delete(invites),
    db.delete(user),
    db.delete(workspace),
    auditInsert(db, { ...by, action: "workspace.delete", targetKind: "workspace", targetId: id, result: "ok" }),
  ]);
  await begin(env, db, id);
}

/** If Cloudflare can't start it now, the scheduler tries again within a quarter of an hour. */
async function begin(env: Env, db: Db, id: string): Promise<void> {
  try {
    await env.BACKUP.create({ id, params: { work: "erase" } });
  } catch (error) {
    await recordError(db, codeOf(error), "job:erase");
    await release(db, id);
  }
}
const release = (db: Db, id: string) => db.update(jobs).set({ lockedUntil: new Date(0) }).where(eq(jobs.lockToken, id));

/** For an install without a workspace: goes on with a deletion that stopped. */
export async function resumeErase(env: Env, db: Db, now: Date): Promise<void> {
  if ((await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, LOCK))).length === 0) return;
  const id = `erase-${newId()}`;
  if (await takeLock(db, LOCK, id, now, LOCK_MINUTES)) await begin(env, db, id);
}

export async function runErase(env: Env, id: string, step: RunStep, sleep: (name: string, seconds: number) => Promise<void>, open = openBigQuery): Promise<{ bytes: number }> {
  const db = openDb(env);
  const run = guarded(env, db, ERASE, id);
  try {
    await leaveBigQuery(env, db, run, step, sleep, open);
    for (const round of [1, 2]) {
      if (round === 2) await sleep("wait for work that was going on", PAUSE_SECONDS);
      const names = await step(`tables ${round}`, () => tableNames(env));
      for (const name of names) await repeat(step, `${name} ${round}`, () => clearTable(env, run, name));
      await repeat(step, `search ${round}`, () => clearSearch(env, run));
      await repeat(step, `meaning ${round}`, async () => { await run([]); return forgetAllVectors(env); });
      await repeat(step, `files ${round}`, () => clearFiles(env, run));
    }
    await step("finish", async () => {
      // A repeat of this step finds the lock gone, which is what it wanted.
      if ((await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, LOCK))).length === 0) return true;
      await run([
        env.DB.prepare("DELETE FROM jobs"),
        asStatement(env, db.insert(auditEvents).values({ id: `${id}-finish`, happenedAt: new Date(), actorId: null, action: "workspace.delete_finish", targetKind: "workspace", targetId: id, result: "ok" }).onConflictDoNothing()),
      ]);
      return true;
    });
  } catch (error) {
    const code = codeOf(error);
    if (code !== "erase_running") {
      await step("record failure", async () => { await recordError(db, code, "job:erase"); await release(db, id); return true; });
    }
    throw error;
  }
  return { bytes: 0 };
}

/**
 * Deletes our tables in the company's own BigQuery, before the key to them goes.
 * The page has tried already. This is for what a copy was still loading then.
 * If Google refuses, the rest goes on: the owner was told to look there.
 */
async function leaveBigQuery(env: Env, db: Db, run: Run, step: RunStep, sleep: (name: string, seconds: number) => Promise<void>, open: typeof openBigQuery): Promise<void> {
  if (!(await step("look for a copy", async () => { await run([]); return hasWork(await findCopy(db)); }))) return;
  await sleep("wait for a copy that was going on", COPY_PAUSE_SECONDS);
  try {
    await step("delete the copy", async () => {
      await run([]);
      const copy = await openCopy(env, db);
      if (copy?.setup) await removeTables(open(placeOf(copy.row.id, copy.setup)));
      return true;
    });
  } catch (error) {
    if (codeOf(error) === "erase_running") throw error;
    await step("note that the copy stayed", async () => { await recordError(db, codeOf(error), "job:erase_copy"); return true; });
  }
}

/** Repeats a step until it says that nothing is left. */
async function repeat(step: RunStep, name: string, work: () => Promise<boolean>): Promise<void> {
  for (let n = 1, more = true; more; n++) more = await step(`${name}, part ${n}`, work);
}

/** Children first, so that no row still points to one that goes. */
async function tableNames(env: Env): Promise<string[]> {
  return ["session", "verification", "attempts", ...(await readTables(env.DB)).map(({ name }) => name).reverse()].filter((name) => name !== "audit_events" && name !== "jobs");
}

async function clearTable(env: Env, run: Run, name: string): Promise<boolean> {
  for (let round = 0; round < ROUNDS_PER_STEP; round++) {
    const [result] = await run([env.DB.prepare(`DELETE FROM ${quote(name)} WHERE rowid IN (SELECT rowid FROM ${quote(name)} LIMIT ${ROWS})`)]);
    if (result!.meta.changes === 0) return false;
  }
  return true;
}

/** The other places can't join a batch, so each round first makes sure that this install is still being deleted. */
async function clearSearch(env: Env, run: Run): Promise<boolean> {
  for (let round = 0; round < ROUNDS_PER_STEP; round++) {
    await run([]);
    if (await crmText.clear(env)) continue;
    const { results } = await env.SEARCH.prepare(`SELECT rowid AS r FROM search_text LIMIT ${ROWS}`).all<{ r: number }>();
    if (results.length === 0) return false;
    await env.SEARCH.prepare("DELETE FROM search_text WHERE rowid IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(results.map(({ r }) => r))).run();
  }
  return true;
}

/** All of them: uploads, transcripts, exports and every backup. */
async function clearFiles(env: Env, run: Run): Promise<boolean> {
  for (let round = 0; round < ROUNDS_PER_STEP; round++) {
    await run([]);
    const { objects } = await env.FILES.list();
    if (objects.length === 0) return false;
    await env.FILES.delete(objects.map(({ key }) => key));
  }
  return true;
}
