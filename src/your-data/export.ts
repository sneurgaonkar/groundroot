// Everything in one .zip that opens without Groundroot: each table as CSV, the
// brain as Markdown, the uploads that are still stored and the watched pages.
//
// It is made in steps like a backup. A file in a .zip starts with its size and
// checksum, which are known only at its end, so a table that takes several
// steps gets its head last, and the parts are put in order when it is
// downloaded. Every part is encrypted in R2. Cloudflare stores what steps
// return, so they return only positions, sizes and random names. The names of
// the files, which can hold a fact's name, are kept in R2 as well.
import { eq, getTableColumns, getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { exportFiles } from "../brain/transfer.ts";
import { crc32, ZipWriter, type ZipFile } from "../brain/zip-writer.ts";
import { storedCsv, listUploads, type StoredCsv } from "../connectors/csv/copy.ts";
import { auditInsert } from "../core/audit.ts";
import { decryptBytes, decryptText, encryptBytes } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { openDb, type Db } from "../db/index.ts";
import * as schema from "../db/schema.ts";
import { csvCell } from "../ops/audit.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { deleteAll, readRows } from "../ops/pages.ts";
import { quote } from "../ops/tables.ts";
import { watchedFiles } from "../signals/store.ts";
import { COLUMNS } from "./columns.ts";

defineErrors({
  export_not_started: { status: 503, what: "The export couldn't be started.", next: "Try again in a few minutes." },
  export_missing: { status: 404, what: "That export isn't there any more.", next: "Start a new one. Each is kept for a day." },
  export_too_large: { status: 500, what: "Your data is larger than 4 GB, which is more than one .zip file can hold.", next: "Download a backup instead. It holds all of your data, and you can open it with another install of Groundroot." },
  export_lost_lock: { status: 500, what: "The export was stopped, because it took too long or because someone was forgotten meanwhile.", next: "Start a new one." },
  job_crashed: { status: 500, what: "The last export stopped partway.", next: "Start a new one." },
});

const LOCK = "export";
const LOCK_MINUTES = 60;
const FOLDER = "exports/";
/** One small note per finished export, apart from its many parts. */
const READY = "exports-ready/";
export const KEPT_HOURS = 24;
/** One step stops after this much, so that memory holds it twice with room to spare. */
const STEP_BYTES = 8_000_000;

type Table = { name: string; lastRow: number };
type Upload = { sourceId: string; fileId: string; pieces: number; kind: "part" | "page" };
type Plan = { tables: Table[]; uploads: Upload[]; /** Keys of the last text of each watched page. */ watched: string[] };
/** Which of the plan's files, how far in it, and its checksum and size up to there. */
type Position = { file: number; after: number; crc: number; size: number };
type Part = { name: string; bytes: number };
/** `opened` tells that the last part belongs to a file that isn't finished. `head` is the head of the one that was open before this step. */
type Copied = { next: Position | null; rest: Part | null; head: Part | null; whole: Part | null; opened: Part | null; index: string };
type Ready = { parts: Part[]; bytes: number };

const key = (id: string, name: string) => `${FOLDER}${id}/${name}`;
const text = new TextEncoder();

async function put(env: Env, id: string, chunks: Uint8Array[]): Promise<Part> {
  const name = newId(); // so that a slow first try can't overwrite the part of the try that counted
  const plain = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
  await env.FILES.put(key(id, name), await encryptBytes(env.ENCRYPTION_SECRET, key(id, name), plain));
  return { name, bytes: plain.length };
}
async function get(env: Env, id: string, name: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await env.FILES.get(key(id, name));
  if (!file) throw new AppError("export_missing");
  return decryptBytes(env.ENCRYPTION_SECRET, key(id, name), new Uint8Array(await file.arrayBuffer()));
}

/** Starts one unless one is running. Returns false if it was. */
export async function startExport(env: Env, db: Db, by: { actorId: string; ipHash: string }, now = new Date()): Promise<boolean> {
  const id = `export-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) return false;
  try {
    await auditInsert(db, { ...by, action: "export.start", targetKind: "export", targetId: id, result: "ok" });
    await env.BACKUP.create({ id, params: { work: "export" } });
  } catch (error) {
    await failExport(db, id, codeOf(error));
    throw new AppError("export_not_started");
  }
  return true;
}

async function failExport(db: Db, id: string, code: string): Promise<void> {
  await recordError(db, code, "job:export");
  await db.batch([
    db.insert(schema.auditEvents).values({ id: `${id}-finish`, happenedAt: new Date(), actorId: null, action: "export.finish", targetKind: "export", targetId: id, result: "failed" }).onConflictDoNothing(),
    finishFailed(db, LOCK, id, code),
  ]);
}

export async function runExport(env: Env, id: string, step: RunStep): Promise<{ bytes: number }> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, LOCK, id, new Date(), LOCK_MINUTES))) throw new AppError("export_lost_lock");
  };
  try {
    const plan = await step("plan", async () => { await stillMine(); return makePlan(env); });
    const parts: Part[] = [];
    const index: string[] = [];
    let start = 0; // where the open file's head belongs
    let position: Position | null = { file: 0, after: 0, crc: 0, size: 0 };
    for (let n = 1; position; n++) {
      const from: Position = position;
      const copied: Copied = await step(`copy ${n}`, async () => { await stillMine(); return copy(env, db, id, plan, from); });
      if (copied.rest) parts.push(copied.rest);
      if (copied.head) parts.splice(start, 0, copied.head);
      if (copied.whole) parts.push(copied.whole);
      if (copied.opened) { start = parts.length; parts.push(copied.opened); }
      index.push(copied.index);
      position = copied.next;
    }
    return await step("finish", async () => {
      await stillMine();
      const bytes = await finish(env, id, parts, index);
      const now = new Date();
      await db.batch([
        // Its own id makes a repeat of this step add nothing.
        db.insert(schema.auditEvents).values({ id: `${id}-finish`, happenedAt: now, actorId: null, action: "export.finish", targetKind: "export", targetId: id, result: "ok" }).onConflictDoNothing(),
        finishOk(db, LOCK, id, now),
      ]);
      // Someone was forgotten during this very step, so it may hold them.
      const [row] = await db.select({ at: schema.jobs.lastOkAt }).from(schema.jobs).where(eq(schema.jobs.name, LOCK));
      if (row?.at?.getTime() !== now.getTime()) throw new AppError("export_lost_lock");
      return { bytes };
    });
  } catch (error) {
    const code = codeOf(error);
    await step("record failure", async () => {
      await failExport(db, id, code);
      await remove(env, id);
      return true;
    });
    throw error;
  }
}

async function makePlan(env: Env): Promise<Plan> {
  const names = Object.keys(COLUMNS);
  const last = await env.DB.batch<{ last: number }>(names.map((name) => env.DB.prepare(`SELECT coalesce(max(rowid), 0) AS last FROM ${quote(name)}`)));
  const { results: sources } = await env.DB.prepare("SELECT id FROM sources ORDER BY id").all<{ id: string }>();
  const uploads: Upload[] = [];
  for (const { id: sourceId } of sources) for (const one of await listUploads(env, sourceId)) uploads.push({ sourceId, ...one });
  return { tables: names.map((name, i) => ({ name, lastRow: last[i]!.results[0]!.last })), uploads, watched: await watchedFiles(env) };
}

type File = { path: string; /** The next piece of its content, or null at the end. */ read(after: number): Promise<{ content: string; after: number } | null> };

/** The files in order: the note, the tables, the uploads, the watched pages. The brain comes last, as many files in one go. */
function fileOf(env: Env, plan: Plan, index: number): File | null {
  if (index === 0) return { path: "README.txt", read: async (after) => (after === 0 ? { content: README, after: 1 } : null) };
  const table = plan.tables[index - 1];
  if (table) return { path: `tables/${table.name}.csv`, read: (after) => tableCsv(env, table, after) };
  const upload = plan.uploads[index - 1 - plan.tables.length];
  if (upload) return { path: `uploads/${upload.sourceId}-${upload.fileId}.csv`, read: (after) => uploadCsv(env, upload, after) };
  const watched = plan.watched[index - 1 - plan.tables.length - plan.uploads.length];
  // A page that someone stopped watching meanwhile comes out empty.
  if (watched) return { path: watched, read: async (after) => (after === 0 ? { content: (await (await env.FILES.get(watched))?.text()) ?? "", after: 1 } : null) };
  return null;
}

async function copy(env: Env, db: Db, id: string, plan: Plan, from: Position): Promise<Copied> {
  const zip = new ZipWriter();
  const done: ZipFile[] = [];
  const result: Copied = { next: null, rest: null, head: null, whole: null, opened: null, index: "" };
  const whole: Uint8Array[] = [];
  let used = 0;
  let { file, after, crc, size } = from;
  let continued = size > 0;
  for (; ; file++, [after, crc, size, continued] = [0, 0, 0, false]) {
    const current = fileOf(env, plan, file);
    if (!current) break;
    const content: Uint8Array[] = [];
    let ended = false;
    while (used < STEP_BYTES && !ended) {
      const piece = await current.read(after);
      if (!piece) { ended = true; break; }
      const bytes = text.encode(piece.content);
      content.push(bytes);
      after = piece.after;
      crc = crc32(bytes, crc);
      size += bytes.length;
      used += bytes.length;
    }
    if (ended) {
      const about = { path: current.path, crc, size };
      done.push(about);
      if (continued) [result.rest, result.head] = [content.length > 0 ? await put(env, id, content) : null, await put(env, id, [zip.head(about)])];
      else whole.push(zip.head(about), ...content);
      continue;
    }
    if (content.length > 0) result[continued ? "rest" : "opened"] = await put(env, id, content);
    result.next = { file, after, crc, size };
    break;
  }
  if (!result.next) {
    // Facts and documents are short texts someone wrote, so all of them fit in one step.
    for await (const { path, text: content } of exportFiles(db)) {
      const bytes = text.encode(content);
      const about = { path: `brain/${path}`, crc: crc32(bytes), size: bytes.length };
      done.push(about);
      whole.push(zip.head(about), bytes);
    }
  }
  if (whole.length > 0) result.whole = await put(env, id, whole);
  result.index = (await put(env, id, [text.encode(JSON.stringify(done))])).name;
  return result;
}

/** The note goes first, so that a download can't begin on half of it. */
async function remove(env: Env, id: string): Promise<void> {
  await env.FILES.delete(READY + id);
  await deleteAll(env, `${FOLDER}${id}/`);
}

/** The list of files that ends a .zip, and last of all the note that says it is ready. */
async function finish(env: Env, id: string, parts: Part[], index: string[]): Promise<number> {
  const zip = new ZipWriter();
  for (const name of index) for (const file of JSON.parse(new TextDecoder().decode(await get(env, id, name))) as ZipFile[]) zip.head(file);
  if (!zip.fits) throw new AppError("export_too_large");
  const all = [...parts, await put(env, id, [zip.end()])];
  const bytes = all.reduce((sum, part) => sum + part.bytes, 0);
  await env.FILES.put(READY + id, JSON.stringify({ parts: all, bytes } satisfies Ready), { customMetadata: { bytes: String(bytes) } });
  // Only the newest is kept.
  for (const { key: other } of (await env.FILES.list({ prefix: READY })).objects) if (other !== READY + id) await remove(env, other.slice(READY.length));
  return bytes;
}

// --- What the files say ---

type Column = { name: string; kind: "text" | "number" | "time" | "yes" };
const kinds = new Map((Object.values(schema) as unknown[]).filter((value): value is SQLiteTable => is(value, SQLiteTable)).map((table) => [getTableName(table), Object.values(getTableColumns(table)).map((column): Column => ({
  name: column.name, kind: column.dataType === "date" ? "time" : column.dataType === "boolean" ? "yes" : column.dataType === "number" ? "number" : "text",
}))]));

/** Empty is nothing at all, and "" is an empty text. Only text can turn into a formula, so numbers stay as they are. */
function cell(value: string | number | null, kind: Column["kind"]): string {
  if (value === null) return "";
  if (kind === "time" && typeof value === "number") return new Date(value).toISOString();
  if (kind === "yes") return value ? "yes" : "no";
  return typeof value === "number" ? String(value) : csvCell(value);
}
const line = (cells: string[]) => `${cells.join(",")}\r\n`;
/** The mark at the start tells Excel that the letters are UTF-8. */
const heading = (names: readonly string[]) => `\ufeff${line(names.map(csvCell))}`;

/** Columns that are encrypted here and readable in the file: what each is called there, and what its text is tied to. */
const SEALED: Readonly<Record<string, Readonly<Record<string, { as: string; tie: (id: string) => string }>>>> = {
  people: { email_encrypted: { as: "email", tie: (id) => `person:${id}` } },
  event_people: { email_encrypted: { as: "email", tie: (id) => `event-email:${id}` }, name_encrypted: { as: "name", tie: (id) => `event-name:${id}` } },
};

/** `after` is one more than the last row, so that 0 can stand for the line of names. */
async function tableCsv(env: Env, { name, lastRow }: Table, after: number): Promise<{ content: string; after: number } | null> {
  const columns = COLUMNS[name]!.out.map((out) => kinds.get(name)!.find((column) => column.name === out)!);
  if (after === 0) return { content: heading(columns.map((column) => SEALED[name]?.[column.name]?.as ?? column.name)), after: 1 };
  // A saved answer, and what a routine wrote when someone ran it by hand, are seen only by that person. Any owner can open this file.
  const where = name === "outputs" ? "NOT (module = 'ask' AND kind = 'answer') AND NOT (module = 'automations' AND kind = 'routine_by_hand')" : undefined;
  const page = await readRows(env.DB, { name, columns: columns.map((column) => column.name), lastRow, ...(where && { where }) }, after - 1);
  if (!page) return null;
  const sealed = columns.flatMap((column, at) => { const how = SEALED[name]?.[column.name]; return how ? [{ at, ...how }] : []; });
  const rows = await Promise.all(page.rows.map(async (row) => {
    const values = [...row] as (string | number | null)[];
    for (const { at, tie } of sealed) if (values[at] !== null) values[at] = await decryptText(env.ENCRYPTION_SECRET, tie(String(values[0])), String(values[at]));
    return line(values.map((value, i) => cell(value, columns[i]!.kind)));
  }));
  return { content: rows.join(""), after: page.last + 1 };
}

async function uploadCsv(env: Env, { sourceId, ...upload }: Upload, after: number): Promise<{ content: string; after: number } | null> {
  if (after > upload.pieces) return null;
  const { columns, rows }: StoredCsv = await storedCsv(env, sourceId, upload, after);
  return { content: (after === 0 ? heading(columns) : "") + rows.map((row) => line(row.map((value) => (value === null ? "" : csvCell(value))))).join(""), after: after + 1 };
}

const README = [
  "This is everything your company has in Groundroot.",
  "",
  "tables    Each kind of record as a CSV file. Open them with Excel, Google Sheets or Numbers.",
  "brain     Your approved facts and documents, as Markdown text files.",
  "uploads   The CSV files you uploaded that are still stored. A file that was imported",
  "          holds the records we made from it.",
  "watched   The last text of each web page you watch, named by the \"id\" in watched_pages.csv.",
  "",
  "How to read the CSV files",
  "- The first line names the columns. Columns that end in _id point to the \"id\" column of another file.",
  "- Times are in UTC, such as 2027-03-01T14:30:00.000Z. Days are written as 2027-03-01.",
  "- Amounts of money are in cents: 1240000 is 12,400.00.",
  "- A cell with nothing in it was never filled in.",
  "- If you copy notes, meetings, calls or emails from your CRM, what was written is in activity_text, beside activities.",
  "- A text that starts with =, +, - or @ has a ' in front, so that a spreadsheet doesn't run it as a formula.",
  "  Take that one ' away to get the exact text.",
  "",
  "Not in here",
  "- Passwords, sign-ins, second steps, invite codes and the keys to your tools.",
  "- The transcript files you uploaded. Their words are in the table utterances.",
  "- Chats with Ask, and answers people saved for themselves. Each person finds theirs in Groundroot.",
  "- The list of people who asked to be forgotten. It holds no names, so there is nothing to read in it.",
  "",
  "This file holds names and email addresses, and it is not encrypted. Keep it where only the right",
  "people can open it, and delete it when you no longer need it.",
  "",
].join("\r\n");

// --- The finished file ---

type Found = { id: string; readyAt: Date; expiresAt: Date; bytes: number };
/** The newest one that can still be downloaded. */
export async function findExport(env: Env, now = new Date()): Promise<Found | null> {
  const { objects } = await env.FILES.list({ prefix: READY, include: ["customMetadata"] });
  const found = objects.map((file) => ({
    id: file.key.slice(READY.length), readyAt: file.uploaded, expiresAt: new Date(file.uploaded.getTime() + KEPT_HOURS * 3_600_000), bytes: Number(file.customMetadata?.bytes),
  })).filter((file) => file.expiresAt > now);
  return found.sort((a, b) => b.readyAt.getTime() - a.readyAt.getTime())[0] ?? null;
}

export async function exportState(env: Env, db: Db, now = new Date()) {
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.name, LOCK));
  const nothing = { readyAt: null, expiresAt: null, bytes: null, problem: null };
  if (job?.lockedUntil && job.lockedUntil > now) return { ...nothing, state: "running" as const };
  const code = job?.lockToken ? "job_crashed" : job?.lastErrorCode;
  if (code) { const { what, next } = new AppError(code); return { ...nothing, state: "failed" as const, problem: { what, next } }; }
  const found = await findExport(env, now);
  return found ? { state: "ready" as const, readyAt: found.readyAt.toISOString(), expiresAt: found.expiresAt.toISOString(), bytes: found.bytes, problem: null } : { ...nothing, state: "none" as const };
}

export async function openExport(env: Env, { id, bytes }: Found): Promise<ReadableStream<Uint8Array>> {
  const file = await env.FILES.get(READY + id);
  if (!file) throw new AppError("export_missing");
  const { parts } = (await file.json()) as Ready;
  const first = await get(env, id, parts[0]!.name); // so that a missing file is an error and not half a download
  const { readable, writable } = new FixedLengthStream(bytes);
  const writer = writable.getWriter();
  const send = async () => {
    await writer.write(first);
    for (const { name } of parts.slice(1)) await writer.write(await get(env, id, name));
    await writer.close();
  };
  // The answer has begun, so all that is left is to break the download off, visibly.
  send().catch(async (error: unknown) => {
    await recordError(openDb(env), codeOf(error), "/api/your-data/export");
    await writer.abort(new Error("export_stopped"));
  }).catch(() => {}); // the person closed the page
  return readable;
}

/** Someone was forgotten, so what was exported before may still hold them. */
export async function dropExports(env: Env): Promise<void> {
  await env.DB.prepare("UPDATE jobs SET locked_until = NULL, lock_token = NULL, last_error_code = CASE WHEN lock_token IS NULL THEN NULL ELSE 'export_lost_lock' END WHERE name = ?1").bind(LOCK).run();
  await deleteAll(env, READY);
  await deleteAll(env, FOLDER);
}

/** Removes exports that have run out, and what one that died left behind. */
export async function tidyExports(env: Env, db: Db, now: Date): Promise<void> {
  const [running] = await db.select({ id: schema.jobs.lockToken }).from(schema.jobs).where(eq(schema.jobs.name, LOCK));
  const kept = [running?.id, (await findExport(env, now))?.id];
  for (const { key: ready } of (await env.FILES.list({ prefix: READY })).objects) if (!kept.includes(ready.slice(READY.length))) await env.FILES.delete(ready);
  for (;;) {
    const { objects } = await env.FILES.list({ prefix: FOLDER });
    const old = objects.map((file) => file.key).filter((name) => !kept.some((id) => id && name.startsWith(`${FOLDER}${id}/`)));
    if (old.length === 0) return;
    await env.FILES.delete(old);
  }
}
