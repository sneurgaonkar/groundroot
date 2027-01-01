// Stored uploads as tables again, for the export of everything.
import { AppError } from "../../core/errors.ts";
import { find, listStored, load } from "./store.ts";

export type StoredUpload = { fileId: string; /** "part" as uploaded, "page" as imported. */ kind: "part" | "page"; pieces: number };
export type StoredCsv = { columns: string[]; rows: (string | null)[][] };

/** The uploads a source still has here. One that is being replaced right now is left out. */
export async function listUploads(env: Env, sourceId: string): Promise<StoredUpload[]> {
  const files = await listStored(env, sourceId);
  const uploads: StoredUpload[] = [];
  for (const fileId of new Set(files.map((file) => file.fileId))) {
    const waiting = await find(env, sourceId, fileId, "waiting");
    const ready = waiting ? null : await find(env, sourceId, fileId, "ready");
    if (waiting) uploads.push({ fileId, kind: "part", pieces: waiting.parts });
    else if (ready) uploads.push({ fileId, kind: "page", pieces: ready.pages });
  }
  return uploads;
}

/** Piece 0 is the names of the columns. The rest are the stored parts or pages, from 1. */
export async function storedCsv(env: Env, sourceId: string, { fileId, kind }: StoredUpload, piece: number): Promise<StoredCsv> {
  try {
    if (kind === "part") {
      if (piece === 0) return { columns: (await load(env, sourceId, fileId, "waiting")).columns, rows: [] };
      return { columns: [], rows: (await load(env, sourceId, fileId, `part-${piece - 1}`)).filter((row) => row.fault !== "forgotten").map((row) => row.cells) };
    }
    const columns = recordColumns((await load(env, sourceId, fileId, "page-0")).records);
    if (piece === 0) return { columns, rows: [] };
    const { records } = await load(env, sourceId, fileId, `page-${piece - 1}`);
    return { columns, rows: records.map((record) => columns.map((column) => asText((record as Record<string, unknown>)[column]))) };
  } catch (error) {
    // A newer upload took its place while the export ran.
    throw error instanceof AppError && error.code === "upload_gone" ? new AppError("export_upload_replaced") : error;
  }
}
/** Every record of a kind has the same columns. */
const recordColumns = (records: unknown[]): string[] => Object.keys((records[0] as object | undefined) ?? {});
const asText = (value: unknown): string | null => (value === null || value === undefined ? null : typeof value === "string" ? value : JSON.stringify(value));
