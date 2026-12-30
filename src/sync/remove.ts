// Removes a source and every row and file that came from it, a few hundred rows
// at a time. What belongs to a source is read from the database itself, so a
// new table can't be forgotten. Stopping and starting again is safe.
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import { forgetWeeks } from "../metrics/snapshots.ts";
import { openDb } from "../db/index.ts";
import { ROWS_AT_ONCE } from "../db/bulk.ts";
import { alerts, auditEvents, jobs, outputs, proposals, sources } from "../db/schema.ts";
import { REPLACED } from "../ops/alerts.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { keepLock } from "../ops/locks.ts";
import { quote, readTables } from "../ops/tables.ts";
import { deleteLock, LOCK_MINUTES, syncLock, type SyncParams } from "./locks.ts";
import type { Steps, SyncResult } from "./run.ts";

const ROUNDS_PER_STEP = 20;

export async function runDelete(env: Env, { sourceId, runId }: SyncParams, steps: Steps, now: () => Date): Promise<SyncResult> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, deleteLock(sourceId), runId, now(), LOCK_MINUTES))) throw new AppError("sync_lost_lock");
  };
  try {
    for (let n = 1, more = true; more; n++) more = await steps.run(`files ${n}`, async () => { await stillMine(); return removeFiles(env, sourceId); });
    let from: number | null = 0;
    for (let n = 1; from !== null; n++) {
      const at: number = from;
      from = await steps.run(`rows ${n}`, async () => { await stillMine(); return removeRows(env.DB, sourceId, at); });
    }
    await steps.run("source", async () => {
      const [source] = await db.select({ id: sources.id }).from(sources).where(eq(sources.id, sourceId));
      if (!source) return true; // this step was saved before, and is being repeated
      await stillMine();
      await db.batch([
        db.delete(proposals).where(eq(proposals.connectionId, sourceId)),
        // What an automation asked about a deal has its name, and the deal's ID in "automation:<trigger>:<ID>:...". All its deals are gone by now.
        db.run(sql`delete from decisions where kind = 'automation' and evidence_json ->> '$.about' like 'automation:deal_%' and not exists (select 1 from deals where deals.id = ('["' || replace(evidence_json ->> '$.about', ':', '","') || '"]') ->> '$[2]')`),
        db.delete(sources).where(eq(sources.id, sourceId)),
        forgetWeeks(db, sourceId),
        // A brief holds names, deals and quotes of several sources at once. The ones that are still due are made again.
        db.delete(outputs).where(and(eq(outputs.module, "accounts"), eq(outputs.kind, "brief"))),
        db.update(alerts).set({ closedAt: now(), sentTo: REPLACED }).where(and(eq(alerts.subject, sourceId), isNull(alerts.closedAt))),
        db.delete(jobs).where(inArray(jobs.name, [syncLock(sourceId), deleteLock(sourceId)])),
        db.insert(auditEvents).values({ id: `${runId}-delete`, happenedAt: now(), actorId: null, action: "source.delete", targetKind: "source", targetId: sourceId, result: "ok" }),
      ]);
      return true;
    });
  } catch (error) {
    const code = codeOf(error);
    if (code === "sync_lost_lock") return { status: "stopped" };
    // The lock runs out within the hour, and then the scheduler starts it again.
    await steps.run("record failure", async () => { await recordError(db, code, "job:source_delete", runId); return true; });
    throw error;
  }
  return { status: "deleted" };
}

/** Returns whether there may be more. */
async function removeFiles(env: Env, sourceId: string): Promise<boolean> {
  const { objects, truncated } = await env.FILES.list({ prefix: `uploads/${sourceId}/` });
  if (objects.length > 0) await env.FILES.delete(objects.map(({ key }) => key));
  const { results } = await env.DB.prepare(`SELECT id, file_key FROM calls WHERE source_id = ?1 AND file_key IS NOT NULL LIMIT ${ROWS_AT_ONCE}`).bind(sourceId).all<{ id: string; file_key: string }>();
  if (results.length > 0) {
    await env.FILES.delete(results.map((row) => row.file_key));
    // Only after the file is gone, so a stop in between can't leave a file that nothing points to.
    await env.DB.prepare("UPDATE calls SET file_key = NULL WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(results.map((row) => row.id))).run();
  }
  return truncated || results.length === ROWS_AT_ONCE;
}

/** Goes through the list of statements from number `from`. Returns where to go on, or null at the end. */
async function removeRows(db: D1Database, sourceId: string, from: number): Promise<number | null> {
  const list = await statements(db);
  let at = from;
  for (let round = 0; round < ROUNDS_PER_STEP && at < list.length; round++) {
    const { meta } = await db.prepare(list[at]!).bind(sourceId).run();
    if (meta.changes === 0) at++;
  }
  return at < list.length ? at : null;
}

/** Each is repeated until it changes nothing. Rows that point to others go first. */
async function statements(db: D1Database): Promise<string[]> {
  const tables = (await readTables(db)).filter(({ name }) => name !== "sources");
  const owned = new Set(tables.filter(({ columns }) => columns.includes("source_id")).map(({ name }) => name));
  // A quote holds a customer's words from a call, and would outlive it with an empty link.
  const list = [`DELETE FROM quotes WHERE id IN (SELECT q.id FROM quotes q JOIN utterances u ON u.id = q.utterance_id JOIN calls c ON c.id = u.call_id WHERE c.source_id = ?1 LIMIT ${ROWS_AT_ONCE})`];
  for (const { name, parents } of tables.toReversed()) {
    const table = quote(name);
    for (const parent of parents.filter((one) => owned.has(one.table))) {
      const column = quote(parent.column);
      const others = owned.has(name) && !parent.required ? " AND t.source_id <> ?1" : "";
      const linked = `(SELECT t.id FROM ${table} t JOIN ${quote(parent.table)} p ON p.id = t.${column} WHERE p.source_id = ?1${others} LIMIT ${ROWS_AT_ONCE})`;
      list.push(parent.required ? `DELETE FROM ${table} WHERE id IN ${linked}` : `UPDATE ${table} SET ${column} = NULL WHERE id IN ${linked}`);
    }
    if (owned.has(name)) list.push(`DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE source_id = ?1 LIMIT ${ROWS_AT_ONCE})`);
  }
  return list;
}
