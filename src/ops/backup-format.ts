// The backup file, version 1.
//
//   GROUNDROOT BACKUP 1 <backup id>\n      plain text, so the file says what it is
//   [4 bytes: length][sealed frame]        repeated until the end
//
// A frame is gzipped lines of JSON, sealed with AES-256-GCM. Its first line says
// what it is, and any others are rows, each an array of values:
//
//   {"kind":"start","appVersion","createdAt","tables":[{"name","columns"}]}   first
//   {"kind":"rows","table"}  [..]  [..]    in the order of `tables`
//   {"kind":"end","rows":{"<table>": count}}                                   last
//
// Each frame is sealed for one place in one backup: its number and the backup's
// id are part of the seal. So a frame that was changed, moved, dropped or taken
// from another backup doesn't open, and a file cut short has no "end".
// It opens only with the ENCRYPTION_SECRET that was in use when it was made.
import { z } from "zod";
import { decryptBytes, encryptBytes } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { codeOf } from "./errors.ts";

export type Value = string | number | null;
export type Row = Value[];
type Bytes = Uint8Array<ArrayBuffer>;

const VERSION = 1;
/** Far above what the writer makes. It stops a damaged length from filling the memory. */
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const text = new TextEncoder();

const start = z.object({
  kind: z.literal("start"),
  appVersion: z.string().max(50),
  createdAt: z.iso.datetime(),
  tables: z.array(z.object({ name: z.string().max(100), columns: z.array(z.string().max(100)).min(1).max(100) })).max(500),
});
const rows = z.object({ kind: z.literal("rows"), table: z.string() });
const end = z.object({ kind: z.literal("end"), rows: z.record(z.string(), z.number().int().min(0)) });
const row = z.array(z.union([z.string(), z.number(), z.null()]));

export type Start = z.output<typeof start>;
export type End = z.output<typeof end>;
export type Frame = { head: Start | End; rows?: undefined } | { head: z.output<typeof rows>; rows: Row[] };

const context = (backupId: string, index: number) => `backup/${VERSION}/${backupId}/${index}`;
export const fileHeader = (backupId: string): Bytes => text.encode(`GROUNDROOT BACKUP ${VERSION} ${backupId}\n`);

export async function sealFrame(secret: string, backupId: string, index: number, frame: Frame): Promise<Bytes> {
  const lines = [frame.head, ...(frame.rows ?? [])].map((line) => JSON.stringify(line)).join("\n");
  const sealed = await encryptBytes(secret, context(backupId, index), await pipe(text.encode(lines), new CompressionStream("gzip")));
  const out = new Uint8Array(4 + sealed.length);
  new DataView(out.buffer).setUint32(0, sealed.length);
  out.set(sealed, 4);
  return out;
}

async function pipe(bytes: Bytes, through: CompressionStream | DecompressionStream): Promise<Bytes> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());
}

/**
 * Reads a backup one frame at a time and checks everything it can. The caller
 * may trust the rows only once this has ended without an error.
 */
export async function* readBackup(secret: string, file: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const input = new ByteReader(file);
  const header = /^GROUNDROOT BACKUP (\d{1,9}) ([\w-]{1,64})$/.exec(await input.line(200));
  if (!header) throw new AppError("backup_not_a_backup");
  if (Number(header[1]) > VERSION) throw new AppError("backup_newer");
  if (Number(header[1]) < VERSION) throw new AppError("backup_not_a_backup");
  const backupId = header[2]!;

  let started: Start | undefined;
  let tableAt = 0;
  const counts: Record<string, number> = {};
  for (let index = 0; ; index++) {
    const length = new DataView((await input.take(4)).buffer).getUint32(0);
    if (length === 0 || length > MAX_FRAME_BYTES) throw new AppError("backup_damaged");
    const lines = await openFrame(secret, backupId, index, await input.take(length));
    const head = lines[0];

    if (!started) {
      started = valid(start, head);
      for (const { name } of started.tables) counts[name] = 0;
      yield { head: started };
    } else if (rows.safeParse(head).success) {
      const { table } = valid(rows, head);
      while (started.tables[tableAt] && started.tables[tableAt]!.name !== table) tableAt++;
      const width = started.tables[tableAt]?.columns.length;
      const values = lines.slice(1).map((line) => valid(row, line));
      if (width === undefined || values.some((value) => value.length !== width)) throw new AppError("backup_damaged");
      counts[table]! += values.length;
      yield { head: { kind: "rows", table }, rows: values };
    } else {
      const last = valid(end, head);
      const same = Object.keys(last.rows).length === started.tables.length && started.tables.every(({ name }) => last.rows[name] === counts[name]);
      if (!same || !(await input.isDone())) throw new AppError("backup_damaged");
      yield { head: last };
      return;
    }
  }
}

async function openFrame(secret: string, backupId: string, index: number, sealed: Bytes): Promise<unknown[]> {
  let packed: Bytes;
  try {
    packed = await decryptBytes(secret, context(backupId, index), sealed);
  } catch (error) {
    if (codeOf(error) !== "decrypt_failed") throw error;
    // If even the first frame stays shut, a different password is the likely reason.
    throw new AppError(index === 0 ? "backup_wrong_secret" : "backup_damaged");
  }
  try {
    return new TextDecoder().decode(await pipe(packed, new DecompressionStream("gzip"))).split("\n").map((line) => JSON.parse(line));
  } catch {
    throw new AppError("backup_damaged");
  }
}

function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError("backup_damaged");
  return result.data;
}

/** Cuts a stream into pieces of the wanted size. A stream that ends too early is a damaged file. */
class ByteReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private chunks: Uint8Array[] = [];
  private size = 0;
  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader();
  }

  private async more(): Promise<boolean> {
    const { done, value } = await this.reader.read();
    if (done) return false;
    this.chunks.push(value);
    this.size += value.length;
    return true;
  }

  async take(length: number): Promise<Bytes> {
    while (this.size < length) if (!(await this.more())) throw new AppError("backup_damaged");
    const out = new Uint8Array(length);
    let at = 0;
    while (at < length) {
      const chunk = this.chunks[0]!;
      const part = chunk.subarray(0, length - at);
      out.set(part, at);
      at += part.length;
      if (part.length === chunk.length) this.chunks.shift();
      else this.chunks[0] = chunk.subarray(part.length);
    }
    this.size -= length;
    return out;
  }

  /** Up to the next line break. Returns "" if there isn't one within `max` bytes. */
  async line(max: number): Promise<string> {
    let found = "";
    while (found.length < max) {
      if (this.size === 0 && !(await this.more())) return "";
      if (this.size === 0) continue; // an empty chunk
      const [byte] = await this.take(1);
      if (byte === 10) return found;
      found += String.fromCharCode(byte!);
    }
    return "";
  }

  async isDone(): Promise<boolean> {
    while (this.size === 0) if (!(await this.more())) return true;
    return false;
  }
}
