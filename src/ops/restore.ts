// Puts a backup into a new, empty install. The workspace row goes in last, and
// only after the whole file has been checked. Until then the install isn't set
// up, nobody can sign in, and the restore can be started again.
//
// Cloudflare refuses an upload over 100 MB on its Free and Pro plans, 200 MB on
// Business. Backups are compressed, so that is roughly 500 MB to 1 GB of
// database. A larger one can be downloaded but not restored through this page.
import { sql } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { isSetUp, requireSetupCode } from "../core/auth/setup-code.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { VERSION } from "../core/version.ts";
import { openDb, type Db } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { readBackup, type Row, type Start } from "./backup-format.ts";
import { openAlert } from "./alerts.ts";
import { codeOf, recordError } from "./errors.ts";
import { takeLock } from "./locks.ts";
import { MORNING } from "./morning.ts";
import { asStatement, quote, readTables, SIGNED_IN, type Table } from "./tables.ts";

const LOCK = "restore";
const LOCK_MINUTES = 5;
const RESTORE = { lock: LOCK, minutes: LOCK_MINUTES, taken: "restore_running" };
const MAX_VALUES = 100; // D1's limit for one statement
const STATEMENTS = 100;
const DELETE_ROWS = 5000;
/** This install writes to these by itself during a restore, so they may hold more than the file does. */
const ALSO_WRITTEN_HERE = ["audit_events", "app_errors"];

export async function restoreBackup(env: Env, file: ReadableStream<Uint8Array>, ipHash: string | null): Promise<Record<string, number>> {
  const db = openDb(env);
  const token = newId();
  if (!(await takeLock(db, LOCK, token, new Date(), LOCK_MINUTES))) throw new AppError("restore_running");
  const run = guarded(env, db, RESTORE, token);
  try {
    const tables = await readTables(env.DB);
    await clear(env, tables, run);
    const counts = await insertAll(env, tables, file, run);
    await run([
      ...counts.workspace,
      // The install that the backup came from may still be running. Two of them must never change the same tool.
      env.DB.prepare("UPDATE sources SET writes_on = 0, write_secret_encrypted = NULL"),
      asStatement(env, auditInsert(db, { actorId: null, action: "backup.restore", targetKind: "backup", result: "ok", ipHash })),
      // A key that was ended after the backup was made would work again. Everyone makes a new one.
      env.DB.prepare("DELETE FROM personal_keys"),
      // The same goes for a private link, for the consent to calls, and for an automation that was turned off. An owner decides again.
      env.DB.prepare("DELETE FROM shared_links"),
      env.DB.prepare("UPDATE automations SET enabled = 0"),
      // What still waited for its day or its hour is old news by now.
      env.DB.prepare("UPDATE automation_waits SET status = 'dropped' WHERE status = 'waiting'"),
      env.DB.prepare("UPDATE notes_waiting SET status = 'dropped', text = '' WHERE status = 'waiting'"),
      env.DB.prepare("UPDATE workspace SET calls_consent_at = NULL, calls_consent_by = NULL"),
      // Its links would lead to the install that the backup came from.
      env.DB.prepare("UPDATE workspace SET morning_note = 0"),
      env.DB.prepare("DELETE FROM module_settings WHERE id = ?").bind(MORNING),
      // Whoever was forgotten after the backup was made is back, and only the owner can know who that was.
      asStatement(env, openAlert(db, "backup_restored", counts.madeAt)),
      env.DB.prepare("DELETE FROM jobs WHERE name = ?").bind(LOCK),
    ]);
    return counts.rows;
  } catch (error) {
    const code = codeOf(error);
    // Someone else's restore or setup now owns this database, so leave it alone.
    if (code !== "restore_running" && code !== "setup_done") await cleanUp(env, db, run, ipHash);
    throw code === "internal" ? new AppError("restore_failed") : error;
  }
}

/**
 * Removes what an unfinished restore left behind. Setup calls this before it
 * creates a new workspace, or the old accounts could sign in to it.
 */
export async function clearUnfinishedRestore(env: Env): Promise<void> {
  const db = openDb(env);
  const token = newId();
  if (!(await takeLock(db, LOCK, token, new Date(), LOCK_MINUTES))) throw new AppError("restore_running");
  const run = guarded(env, db, RESTORE, token);
  await clear(env, await readTables(env.DB), run);
  await run([env.DB.prepare("DELETE FROM jobs WHERE name = ?").bind(LOCK)]);
}

async function cleanUp(env: Env, db: Db, run: Run, ipHash: string | null): Promise<void> {
  try {
    await clear(env, await readTables(env.DB), run);
    await run([
      asStatement(env, auditInsert(db, { actorId: null, action: "backup.restore", targetKind: "backup", result: "failed", ipHash })),
      env.DB.prepare("DELETE FROM jobs WHERE name = ?").bind(LOCK),
    ]);
  } catch (error) {
    // The next try clears it, once the lock has run out.
    await recordError(db, codeOf(error) === "internal" ? "restore_not_cleared" : codeOf(error), "/api/restore");
  }
}

export type Run = (statements: D1PreparedStatement[]) => Promise<D1Result[]>;

/**
 * Every write goes through here. The first statement breaks the whole batch if
 * the install has been set up meanwhile or another run has taken over, so
 * nothing can be added to, or deleted from, an install that is in use.
 */
export function guarded(env: Env, db: Db, { lock, minutes, taken }: { lock: string; minutes: number; taken: string }, token: string): Run {
  // json() fails on text that isn't JSON. It is the only way to stop a D1 batch from inside.
  const guard = env.DB.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM workspace) OR NOT EXISTS (SELECT 1 FROM jobs WHERE name = ?1 AND lock_token = ?2)
    THEN json('stop' || (SELECT count(*) FROM workspace)) END`).bind(lock, token);
  return async (statements) => {
    const keep = env.DB.prepare("UPDATE jobs SET locked_until = ? WHERE name = ? AND lock_token = ?").bind(Date.now() + minutes * 60_000, lock, token);
    try {
      return (await env.DB.batch([guard, keep, ...statements])).slice(2);
    } catch (error) {
      if (await isSetUp(db)) throw new AppError("setup_done");
      const [mine] = await db.select({ id: jobs.id }).from(jobs).where(sql`${jobs.name} = ${lock} and ${jobs.lockToken} = ${token}`);
      if (!mine) throw new AppError(taken);
      throw error;
    }
  };
}

/** Empties the tables, children first. Audit rows can't be deleted, so they stay, and a repeat skips the ones already there. */
async function clear(env: Env, tables: Table[], run: Run): Promise<void> {
  // Sessions point to people. None can exist before setup, but a row left here would block the delete.
  const names = [...SIGNED_IN, ...tables.map(({ name }) => name).reverse()].filter((name) => name !== "audit_events" && name !== "jobs");
  for (const name of names) {
    for (;;) {
      const [result] = await run([env.DB.prepare(`DELETE FROM ${quote(name)} WHERE rowid IN (SELECT rowid FROM ${quote(name)} LIMIT ${DELETE_ROWS})`)]);
      if (result!.meta.changes === 0) break;
    }
  }
  await run([env.DB.prepare("DELETE FROM jobs WHERE name <> ?").bind(LOCK)]);
}

/** Saves every row except the workspace's, which it returns, once the file has proved to be whole. */
async function insertAll(env: Env, tables: Table[], file: ReadableStream<Uint8Array>, run: Run): Promise<{ rows: Record<string, number>; workspace: D1PreparedStatement[]; madeAt: string }> {
  const here = new Map(tables.map((table) => [table.name, table]));
  const saved = new Map<string, (string | null)[]>();
  let workspace: D1PreparedStatement[] = [];
  let workspaces = 0;
  let owners = 0;
  let madeAt = "";
  let counts: Record<string, number> = {};
  for await (const frame of readBackup(env.ENCRYPTION_SECRET, file)) {
    if (frame.head.kind === "start") {
      madeAt = frame.head.createdAt;
      for (const [name, columns] of matchColumns(frame.head, here)) saved.set(name, columns);
    } else if (frame.head.kind === "rows") {
      const { table } = frame.head;
      const columns = saved.get(table);
      if (!columns) continue; // a table that a later version removed
      const statements = insertRows(env, table, columns, frame.rows!);
      if (table === "workspace") {
        workspace = [...workspace, ...statements];
        workspaces += frame.rows!.length;
        continue;
      }
      if (table === "user") owners += frame.rows!.filter((row) => row[columns.indexOf("role")] === "owner").length;
      for (let i = 0; i < statements.length; i += STATEMENTS) await run(statements.slice(i, i + STATEMENTS));
    } else {
      counts = frame.head.rows;
    }
  }
  // Without these, nobody could sign in and the setup code would no longer work either.
  if (workspaces !== 1 || owners === 0) throw new AppError("backup_damaged");

  const names = [...saved.keys()].filter((name) => name !== "workspace");
  const found = await run(names.map((name) => env.DB.prepare(`SELECT count(*) AS n FROM ${quote(name)}${name === "jobs" ? ` WHERE name <> '${LOCK}'` : ""}`)));
  names.forEach((name, i) => {
    const n = (found[i]!.results[0] as { n: number }).n;
    if (ALSO_WRITTEN_HERE.includes(name) ? n < counts[name]! : n !== counts[name]) throw new AppError("restore_failed");
  });
  return { rows: Object.fromEntries([...saved.keys()].map((name) => [name, counts[name]!])), workspace, madeAt };
}

/**
 * Lines the file up with this install. A column added since the backup keeps
 * its default. One that a later version removed is dropped (null here). A name
 * this version has never heard of means that the backup is newer.
 */
function matchColumns(start: Start, here: Map<string, Table>): [string, (string | null)[]][] {
  const older = isOlder(start.appVersion, VERSION);
  const matched: [string, (string | null)[]][] = [];
  for (const { name, columns } of start.tables) {
    const table = here.get(name);
    const known = columns.map((column) => (table?.columns.includes(column) ? column : null));
    if (known.includes(null) && !older) throw new AppError("backup_newer");
    if (table) matched.push([name, known]);
  }
  return matched;
}

function isOlder(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if (a![i] !== b![i]) return a![i]! < b![i]!;
  return false;
}

function insertRows(env: Env, table: string, columns: (string | null)[], rows: Row[]): D1PreparedStatement[] {
  const used = columns.flatMap((column, i) => (column === null ? [] : [{ column, i }]));
  const perStatement = Math.floor(MAX_VALUES / used.length);
  const statements: D1PreparedStatement[] = [];
  for (let at = 0; at < rows.length; at += perStatement) {
    const group = rows.slice(at, at + perStatement);
    const places = group.map(() => `(${used.map(() => "?").join(",")})`).join(",");
    statements.push(env.DB
      .prepare(`INSERT INTO ${quote(table)} (${used.map(({ column }) => quote(column)).join(",")}) VALUES ${places}${ALSO_WRITTEN_HERE.includes(table) ? " ON CONFLICT DO NOTHING" : ""}`)
      .bind(...group.flatMap((row) => used.map(({ i }) => row[i]!))));
  }
  return statements;
}

const restore = route({
  ...API.restore,
  handler: async ({ env, db, request, ipHash }) => {
    try {
      await requireSetupCode(db, env, ipHash, request.headers.get("x-setup-code") ?? "");
    } catch (error) {
      if (codeOf(error) === "setup_code_wrong") await auditInsert(db, { actorId: null, action: "backup.restore", targetKind: "backup", result: "refused", ipHash });
      throw error;
    }
    if (!request.body) throw new AppError("backup_not_a_backup");
    return { ok: true, counts: await restoreBackup(env, request.body, ipHash) };
  },
});
export const restoreRoutes = [restore];
