// Backups: every table, encrypted, as one file in R2 that the owner can
// download. backup-format.ts describes the file, and tables.ts what is in it.
//
// It is copied in steps, so a big database fits in a small memory and a hiccup
// repeats one step instead of everything. Cloudflare stores what each step
// returns, so steps return only positions and counts, never a customer's words.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, gt } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { VERSION } from "../core/version.ts";
import { openDb, type Db } from "../db/index.ts";
import { auditEvents, jobs } from "../db/schema.ts";
import { closeAlert, openAlert } from "./alerts.ts";
import { fileHeader, readBackup, sealFrame, type Frame, type Row } from "./backup-format.ts";
import { codeOf, recordError } from "./errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "./locks.ts";
import { quote, readTables } from "./tables.ts";

const DONE = "backups/";
const UNFINISHED = "backups-unfinished/";
const KEEP = 8;
const LOCK = "backup";
const LOCK_MINUTES = 60;
const PAGE_ROWS = 500;
const PAGE_BYTES = 1_000_000;
/** One step stops after this much plain data, well under the 30 seconds of computing it may use. */
const STEP_BYTES = 16_000_000;
const STEP_PAGES = 200;
/** R2 wants every part of an upload except the last to be the same size, and at least 5 MiB. */
const PART_BYTES = 8 * 1024 * 1024;

const ID = /^groundroot-\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{8}$/;
const keyOf = (id: string) => `${id}.backup`;

type PlanTable = { name: string; columns: string[]; lastRow: number; optional: { column: string; table: string }[] };
type Plan = { tables: PlanTable[]; piece: string };
type Position = { table: number; after: number };
type Piece = { next: Position | null; piece: string; frames: number; rows: Record<string, number> };
/** Runs a step. The Workflow repeats a failed one. */
type RunStep = <T extends Rpc.Serializable<T>>(name: string, work: () => Promise<T>) => Promise<T>;

/** Starts a backup unless one is running. Returns false if it was. */
export async function startBackup(env: Env, db: Db, by: { actorId: string | null; ipHash: string | null }, now = new Date()): Promise<boolean> {
  const id = `groundroot-${now.toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "")}-${newId().slice(0, 8)}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) return false;
  try {
    await auditInsert(db, { ...by, action: "backup.start", targetKind: "backup", targetId: keyOf(id), result: "ok" });
    await env.BACKUP.create({ id });
  } catch (error) {
    await failBackup(db, id, codeOf(error));
    throw new AppError("backup_not_started");
  }
  return true;
}

/** The whole backup. `step` decides how each part is run and repeated. */
export async function runBackup(env: Env, id: string, step: RunStep): Promise<{ bytes: number }> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, LOCK, id, new Date(), LOCK_MINUTES))) throw new AppError("backup_lost_lock");
  };
  let bytes: number;
  try {
    const plan = await step("plan", async () => { await stillMine(); return makePlan(env, id); });
    const pieces = [plan.piece];
    const rows: Record<string, number> = Object.fromEntries(plan.tables.map((table) => [table.name, 0]));
    let frames = 1;
    let position: Position | null = { table: 0, after: 0 };
    for (let n = 1; position; n++) {
      const from: Position = position;
      const copied: Piece = await step(`copy ${n}`, async () => { await stillMine(); return copyRows(env, id, plan, from, frames); });
      pieces.push(copied.piece);
      frames += copied.frames;
      for (const [table, count] of Object.entries(copied.rows)) rows[table]! += count;
      position = copied.next;
    }
    bytes = await step("join", async () => { await stillMine(); return joinPieces(env, id, pieces, frames, rows); });
    await step("check", async () => { await stillMine(); return checkFile(env, id); });
    await step("record", async () => {
      const now = new Date();
      await db.batch([
        // Its own id makes a repeat of this step add nothing.
        db.insert(auditEvents).values({ id: `${id}-finish`, happenedAt: now, actorId: null, action: "backup.finish", targetKind: "backup", targetId: keyOf(id), result: "ok" }).onConflictDoNothing(),
        closeAlert(db, "backup_failed", "", now),
        finishOk(db, LOCK, id, now),
      ]);
      return true;
    });
  } catch (error) {
    const code = codeOf(error);
    await step("record failure", async () => {
      await failBackup(db, id, code);
      await deleteAll(env, `${UNFINISHED}${id}/`);
      await env.FILES.delete(DONE + keyOf(id));
      return true;
    });
    throw error;
  }
  // Older backups go only now that a newer one is known to be good. If this
  // fails, the new backup still counts, and the next one removes them.
  try {
    await step("remove old", () => removeOld(env, id));
  } catch (error) {
    await step("record leftovers", async () => { await recordError(db, codeOf(error), "job:backup_remove_old"); return true; });
  }
  return { bytes };
}

async function failBackup(db: Db, id: string, code: string): Promise<void> {
  const now = new Date();
  await recordError(db, code, "job:backup");
  await db.batch([
    db.insert(auditEvents).values({ id: `${id}-finish`, happenedAt: now, actorId: null, action: "backup.finish", targetKind: "backup", targetId: keyOf(id), result: "failed" }).onConflictDoNothing(),
    openAlert(db, "backup_failed", "", now),
    finishFailed(db, LOCK, id, code),
  ]);
}

/**
 * People keep working during a backup, so it can't be one frozen moment. It is
 * made safe to restore instead: `lastRow`, read for all tables in one go, leaves
 * out rows added later, so no row is saved without the row it points to.
 */
async function makePlan(env: Env, id: string): Promise<Plan> {
  await deleteAll(env, UNFINISHED); // left behind by a backup that died
  // The mark of a restore that never finished has no place in an install that is in use.
  await env.DB.prepare("DELETE FROM jobs WHERE name = 'restore'").run();
  const tables = await readTables(env.DB);
  const last = await env.DB.batch<{ last: number }>(tables.map(({ name }) => env.DB.prepare(`SELECT coalesce(max(rowid), 0) AS last FROM ${quote(name)}`)));
  const start: Frame = { head: { kind: "start", appVersion: VERSION, createdAt: new Date().toISOString(), tables: tables.map(({ name, columns }) => ({ name, columns })) } };
  return {
    tables: tables.map(({ name, columns, parents }, i) => ({ name, columns, lastRow: last[i]!.results[0]!.last, optional: parents.filter((parent) => !parent.required) })),
    piece: await putPiece(env, id, [fileHeader(id), await sealFrame(env.ENCRYPTION_SECRET, id, 0, start)]),
  };
}

async function copyRows(env: Env, id: string, plan: Plan, from: Position, firstFrame: number): Promise<Piece> {
  const sealed: Uint8Array<ArrayBuffer>[] = [];
  const rows: Record<string, number> = {};
  let { table, after } = from;
  let bytes = 0;
  for (let pages = 0; table < plan.tables.length && pages < STEP_PAGES && bytes < STEP_BYTES; pages++) {
    const { name } = plan.tables[table]!;
    const page = await readPage(env.DB, plan, table, after);
    if (!page) {
      table++;
      after = 0;
      continue;
    }
    sealed.push(await sealFrame(env.ENCRYPTION_SECRET, id, firstFrame + sealed.length, { head: { kind: "rows", table: name }, rows: page.rows }));
    rows[name] = (rows[name] ?? 0) + page.rows.length;
    after = page.last;
    bytes += page.bytes;
  }
  return { next: table < plan.tables.length ? { table, after } : null, piece: await putPiece(env, id, sealed), frames: sealed.length, rows };
}

/** The next rows, in the order they were added: up to 500, or about 1 MB, since one row alone can be 2 MB. */
async function readPage(db: D1Database, plan: Plan, index: number, after: number): Promise<{ rows: Row[]; last: number; bytes: number } | null> {
  const { name, columns, lastRow, optional } = plan.tables[index]!;
  const table = quote(name);
  const size = columns.map((column) => `coalesce(length(CAST(${quote(column)} AS BLOB)), 0)`).join(" + ");
  // An optional link may have been set, since the backup began, to a row that is too new to be in it.
  const values = columns.map((column) => {
    const link = optional.find((parent) => parent.column === column);
    if (!link) return `t.${quote(column)}`;
    const parentLast = plan.tables.find((parent) => parent.name === link.table)?.lastRow ?? 0;
    return `CASE WHEN EXISTS (SELECT 1 FROM ${quote(link.table)} p WHERE p.id = t.${quote(column)} AND p.rowid <= ${parentLast}) THEN t.${quote(column)} END`;
  });
  const result = await db.prepare(`
    WITH page AS (SELECT rowid AS r, ${size} AS size FROM ${table} WHERE rowid > ? AND rowid <= ? ORDER BY rowid LIMIT ${PAGE_ROWS}),
         sized AS (SELECT r, sum(size) OVER (ORDER BY r) AS total, size FROM page)
    SELECT t.rowid, s.total, ${values.join(", ")} FROM sized s JOIN ${table} t ON t.rowid = s.r WHERE s.total - s.size < ${PAGE_BYTES} ORDER BY s.r`)
    .bind(after, lastRow).raw<[number, number, ...Row]>();
  const end = result.at(-1);
  return end ? { rows: result.map((row) => row.slice(2)), last: end[0], bytes: end[1] } : null;
}

/** The random name means that a slow first try can't overwrite the piece of the try that counted. */
async function putPiece(env: Env, id: string, parts: Uint8Array<ArrayBuffer>[]): Promise<string> {
  const name = `${UNFINISHED}${id}/${newId()}`;
  await env.FILES.put(name, await new Blob(parts).arrayBuffer());
  return name;
}

/** Writes the last frame and joins the pieces. R2 shows the file only once all of it is there. */
async function joinPieces(env: Env, id: string, pieces: string[], frames: number, rows: Record<string, number>): Promise<number> {
  const last = await sealFrame(env.ENCRYPTION_SECRET, id, frames, { head: { kind: "end", rows } });
  const upload = await env.FILES.createMultipartUpload(DONE + keyOf(id), { httpMetadata: { contentType: "application/octet-stream" } });
  try {
    const parts: R2UploadedPart[] = [];
    const buffer = new Uint8Array(PART_BYTES);
    let filled = 0;
    const add = async (chunk: Uint8Array) => {
      for (let at = 0; at < chunk.length; ) {
        const part = chunk.subarray(at, at + PART_BYTES - filled);
        buffer.set(part, filled);
        filled += part.length;
        at += part.length;
        if (filled === PART_BYTES) {
          parts.push(await upload.uploadPart(parts.length + 1, buffer));
          filled = 0;
        }
      }
    };
    for (const name of pieces) {
      const piece = await env.FILES.get(name);
      if (!piece) throw new AppError("backup_lost_lock"); // a newer backup cleared it away
      for await (const chunk of piece.body as unknown as AsyncIterable<Uint8Array>) await add(chunk);
    }
    await add(last);
    if (filled > 0) parts.push(await upload.uploadPart(parts.length + 1, buffer.slice(0, filled)));
    return (await upload.complete(parts)).size;
  } catch (error) {
    await upload.abort();
    throw error;
  }
}

/** Reads the finished file the way a restore would. One that can't be read is worse than none. */
async function checkFile(env: Env, id: string): Promise<true> {
  const file = await env.FILES.get(DONE + keyOf(id));
  if (!file) throw new AppError("backup_not_verified");
  try {
    for await (const _ of readBackup(env.ENCRYPTION_SECRET, file.body)) continue;
  } catch (error) {
    throw codeOf(error) === "internal" ? error : new AppError("backup_not_verified");
  }
  return true;
}

async function removeOld(env: Env, id: string): Promise<number> {
  await deleteAll(env, `${UNFINISHED}${id}/`);
  const old = (await listFinished(env)).slice(KEEP).map((file) => file.key);
  if (old.length > 0) await env.FILES.delete(old);
  return old.length;
}

/** Newest first: a key starts with the time it was made. */
async function listFinished(env: Env): Promise<R2Object[]> {
  const { objects } = await env.FILES.list({ prefix: DONE });
  return objects.filter(({ key }) => ID.test(key.slice(DONE.length, -".backup".length))).sort((a, b) => (a.key < b.key ? 1 : -1));
}

async function deleteAll(env: Env, prefix: string): Promise<void> {
  for (;;) {
    const { objects } = await env.FILES.list({ prefix });
    if (objects.length === 0) return;
    await env.FILES.delete(objects.map(({ key }) => key));
  }
}

/** A thin wrapper: Cloudflare runs the steps one by one and repeats one that fails. */
export class BackupWorkflow extends WorkflowEntrypoint<Env> {
  override async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<{ bytes: number }> {
    return runBackup(this.env, event.instanceId, async (name, work) => {
      try {
        return await (step.do(name, { retries: { limit: 4, delay: "10 seconds", backoff: "exponential" }, timeout: "15 minutes" }, async () => {
          try {
            return await work();
          } catch (error) {
            // Cloudflare stores a failed step's message, so it gets a code and nothing else.
            throw new Error(codeOf(error));
          }
        }) as ReturnType<typeof work>);
      } catch (error) {
        // Only the message survives the trip through Cloudflare, so the code is read back from it.
        const code = /([a-z_]{1,60})$/.exec(error instanceof Error ? error.message : "")?.[1];
        throw new AppError(code ?? "internal");
      }
    });
  }
}

/** The id of the backup that is running, if any. */
async function running(db: Db, now = new Date()): Promise<string | null> {
  const [row] = await db.select({ id: jobs.lockToken }).from(jobs).where(and(eq(jobs.name, LOCK), gt(jobs.lockedUntil, now)));
  return row?.id ?? null;
}

const listBackups = route({
  ...API.backups,
  handler: async ({ env, db }) => {
    const current = await running(db);
    // A file that is still being checked isn't a backup yet.
    const files = (await listFinished(env)).filter(({ key }) => key !== DONE + keyOf(current ?? ""));
    return { backups: files.map((file) => ({ key: file.key.slice(DONE.length), createdAt: file.uploaded.toISOString(), bytes: file.size })), running: current !== null };
  },
});

const start = route({
  ...API.startBackup,
  handler: async ({ env, db, actor, ipHash }) => {
    await takeTry(db, `backup:${actor.id}`, 5);
    // If one is running already, the person gets what they asked for: a fresh backup.
    await startBackup(env, db, { actorId: actor.id, ipHash });
    return { ok: true };
  },
});

const download = route({
  ...API.downloadBackup,
  handler: async ({ env, db, actor, params, ipHash }) => {
    const id = params.key!.endsWith(".backup") ? params.key!.slice(0, -".backup".length) : "";
    if (!ID.test(id) || id === (await running(db))) throw new AppError("backup_missing");
    await takeTry(db, `backup-download:${actor.id}`, 20);
    const file = await env.FILES.get(DONE + keyOf(id));
    if (!file) throw new AppError("backup_missing");
    await auditInsert(db, { actorId: actor.id, action: "backup.download", targetKind: "backup", targetId: keyOf(id), result: "ok", ipHash });
    return new Response(file.body, {
      headers: { "content-type": "application/octet-stream", "content-length": String(file.size), "content-disposition": `attachment; filename="${keyOf(id)}"` },
    });
  },
});

export const backupRoutes = [listBackups, start, download];
