// Where an upload lives until it is replaced: uploads/{source}/{file}/ in R2,
// encrypted, because it holds customer records.
import { decryptBytes, encryptBytes } from "../../core/crypto.ts";
import { AppError } from "../../core/errors.ts";
import type { ObjectName, SettingRecord, Skipped } from "../types.ts";
import "./errors.ts";
import type { Period, Row } from "./table.ts";

/** Everything as uploaded, waiting for the match. Gone once the import is done. */
export type Waiting = { object: ObjectName; columns: string[]; rows: number; parts: number; period?: Period };
/** The finished records, a page per sync step. */
export type Ready = { object: ObjectName; match: Record<string, string>; fixed: Record<string, string>; pages: number };
export type ReadyPage = { records: unknown[]; skipped: Skipped[]; settings?: SettingRecord[] };
export type Rejected = { rows: Skipped[]; more: number };
type Kinds = { waiting: Waiting; ready: Ready; rejected: Rejected; [part: `part-${number}`]: Row[]; [page: `page-${number}`]: ReadyPage };

/** In place of a file's ID: what was last read from a Google Sheet. Only a sync writes it, and there is never more than one. */
export const SHEET_COPY = "sheet";

const folder = (sourceId: string, fileId = "") => `uploads/${sourceId}/${fileId && `${fileId}/`}`;
const keyOf = (sourceId: string, fileId: string, name: string) => folder(sourceId, fileId) + name;

export async function save<K extends keyof Kinds & string>(env: Env, sourceId: string, fileId: string, name: K, value: Kinds[K]): Promise<void> {
  const key = keyOf(sourceId, fileId, name);
  await env.FILES.put(key, await encryptBytes(env.ENCRYPTION_SECRET, key, new TextEncoder().encode(JSON.stringify(value))));
}

/** null if it isn't there. */
export async function find<K extends keyof Kinds & string>(env: Env, sourceId: string, fileId: string, name: K): Promise<Kinds[K] | null> {
  const key = keyOf(sourceId, fileId, name);
  const file = await env.FILES.get(key);
  if (!file) return null;
  return JSON.parse(new TextDecoder().decode(await decryptBytes(env.ENCRYPTION_SECRET, key, new Uint8Array(await file.arrayBuffer())))) as Kinds[K];
}

export async function load<K extends keyof Kinds & string>(env: Env, sourceId: string, fileId: string, name: K): Promise<Kinds[K]> {
  const found = await find(env, sourceId, fileId, name);
  if (!found) throw new AppError("upload_gone");
  return found;
}

/** Everything stored for a source: which upload it belongs to, and its own name, such as "part-0". */
export async function listStored(env: Env, sourceId: string): Promise<{ fileId: string; name: string }[]> {
  const found: { fileId: string; name: string }[] = [];
  let cursor: string | undefined;
  do {
    const list = await env.FILES.list({ prefix: folder(sourceId), cursor });
    for (const { key } of list.objects) {
      const [fileId = "", name = ""] = key.slice(folder(sourceId).length).split("/");
      found.push({ fileId, name });
    }
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
  return found;
}

/** Deletes a source's stored files, apart from the ones in `keep`. Safe to repeat. */
export async function clear(env: Env, sourceId: string, keep: readonly (string | undefined)[] = []): Promise<void> {
  await remove(env, folder(sourceId), (key) => !keep.some((fileId) => fileId && key.startsWith(folder(sourceId, fileId))));
}
/** Deletes one file and everything made from it. */
export const discard = (env: Env, sourceId: string, fileId: string): Promise<void> => remove(env, folder(sourceId, fileId), () => true);
/** Deletes what was uploaded and leaves the finished records. */
export async function clearWaiting(env: Env, sourceId: string, fileId: string): Promise<void> {
  // The list goes first, so a stop halfway can't leave one that points to missing parts.
  await env.FILES.delete(keyOf(sourceId, fileId, "waiting"));
  await remove(env, keyOf(sourceId, fileId, "part-"), () => true);
}
/** Deletes the finished records and leaves what was uploaded. */
export const clearPages = (env: Env, sourceId: string, fileId: string): Promise<void> => remove(env, keyOf(sourceId, fileId, "page-"), () => true);
async function remove(env: Env, prefix: string, which: (key: string) => boolean): Promise<void> {
  let cursor: string | undefined;
  do {
    const list = await env.FILES.list({ prefix, cursor });
    const keys = list.objects.map(({ key }) => key).filter(which);
    if (keys.length > 0) await env.FILES.delete(keys);
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}

/** Saves up to four at a time, so that memory stays small and a slow store holds the reader back. */
export function saver() {
  let going: Promise<void>[] = [];
  const settle = async () => {
    const done = going;
    going = [];
    await Promise.all(done);
  };
  return {
    async add(work: Promise<void>): Promise<void> {
      work.catch(() => {}); // settle() reports it. Without this the runtime calls it unhandled meanwhile.
      going.push(work);
      if (going.length >= 4) await settle();
    },
    settle,
  };
}
