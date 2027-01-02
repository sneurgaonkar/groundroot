// Takes a file in as a stream and cuts it into parts of up to 500 rows. This
// is the only time the whole file is read as text.
import { AppError } from "../../core/errors.ts";
import type { Upload } from "../tools.ts";
import { save, saver } from "./store.ts";
import { knownHeadings, readTable, type Period, type Row } from "./table.ts";
import { MAX_ROW, readText } from "./text.ts";
import { countForgotten } from "../../your-data/forgotten.ts";
import { hide } from "./forget.ts";
import { withoutText } from "./no-text.ts";

export const PART_ROWS = 500;
const PART_LETTERS = MAX_ROW;
const EXAMPLES = 3;

export type Taken = { columns: string[]; rows: number; examples: string[][] };

export async function takeUpload(env: Env, sourceId: string, fileId: string, upload: Upload, body: ReadableStream<Uint8Array> | null): Promise<Taken> {
  if (!body) throw new AppError("upload_empty");
  const saving = saver();
  const forgotten = await countForgotten(env);
  const examples: string[][] = [];
  let columns: string[] = [];
  let period: Period | undefined;
  let rows = 0;
  let parts = 0;
  let part: Row[] = [];
  let letters = 0;
  /** Of support tickets, what customers wrote is dropped right here. */
  let keep: ((cells: readonly string[]) => string[]) | null = null;
  const flush = async () => {
    const full = part;
    [part, letters] = [[], 0];
    await hide(env, upload.object, full);
    for (const row of full) if (!row.fault && examples.length < EXAMPLES) examples.push(row.cells.map((cell) => cell.slice(0, 200)));
    await saving.add(save(env, sourceId, fileId, `part-${parts++}`, full));
  };
  try {
    for await (const piece of readTable(readText(body), knownHeadings(upload))) {
      if ("columns" in piece) {
        ({ columns, period } = piece);
        if (upload.object === "tickets") keep = withoutText(upload, columns);
        continue;
      }
      for (const read of piece.rows) {
        const row = keep ? { ...read, cells: keep(read.cells) } : read;
        const size = row.cells.reduce((sum, cell) => sum + cell.length + 3, 0);
        if (part.length === PART_ROWS || (part.length > 0 && letters + size > PART_LETTERS)) await flush();
        part.push(row);
        letters += size;
        rows++;
      }
    }
    if (part.length > 0) await flush();
  } finally {
    await saving.settle();
  }
  if ((await countForgotten(env)) !== forgotten) throw new AppError("upload_again");
  await save(env, sourceId, fileId, "waiting", { object: upload.object, columns, rows, parts, ...(period && { period }) });
  return { columns, rows, examples };
}
