// Turns the rows of one table into the lines that are uploaded, a few
// megabytes at a time. Google takes only whole 256 KB pieces, except for the
// last one, so a piece is filled up with spaces inside its last line.
import { unsafe } from "../ask/words.ts";
import { decryptText } from "../core/crypto.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { readRows } from "../ops/pages.ts";
import { quote } from "../ops/tables.ts";
import type { Part } from "./bigquery.ts";
import { COPIED, nameThere, type CopyType } from "./tables.ts";

const UNIT = 256 * 1024;
/** A step holds this much twice, which leaves plenty of a Worker's 128 MB. */
export const PIECE_BYTES = 4_000_000;
/** Years 1 to 9999. Google refuses a whole upload for one moment outside of that. */
const [FIRST, LAST] = [Date.parse("0001-01-01T00:00:00Z"), Date.UTC(9999, 11, 31)];
const encoder = new TextEncoder();

type Cell = string | number | null;
export type Piece = { part: Part; /** The last row it holds. */ after: number; rows: number };

/** Never a row of the made-up company, nor one that belongs to it. */
const rowsOf = (name: string): string => {
  const { columns, where } = COPIED[name]!;
  const own = ["id", "source_id"].filter((column) => column === "id" || Object.hasOwn(columns, column)).map((column) => `${quote(column)} NOT GLOB '${SAMPLE_PREFIX}*'`);
  return [...own, ...(where ? [`(${where})`] : [])].join(" AND ");
};

function value(cell: Cell, type: CopyType): Cell | boolean {
  if (cell === null) return null;
  if (type === "BOOLEAN") return cell !== 0;
  if (type === "TIMESTAMP") return typeof cell === "number" && cell > FIRST && cell < LAST ? new Date(cell).toISOString() : null;
  // Half a sign or an empty one, which a tool cut off, would make Google refuse the upload.
  if (type === "STRING") return String(cell).replaceAll("\0", "").replace(/\p{Surrogate}/gu, "\ufffd");
  return type === "INTEGER" ? Math.round(Number(cell)) : Number(cell);
}

/** The next piece of a table, from the row after `after` up to `lastRow`. null when there is nothing left. */
export async function nextPiece(env: Pick<Env, "DB" | "ENCRYPTION_SECRET">, name: string, lastRow: number, { after, from }: { after: number; from: number }, target = PIECE_BYTES): Promise<Piece | null> {
  const columns = Object.entries(COPIED[name]!.columns);
  const idAt = columns.findIndex(([column]) => column === "id");
  const read = (at: number) => readRows(env.DB, { name, columns: columns.map(([column]) => column), lastRow, where: rowsOf(name) }, at);
  const chunks: Uint8Array[] = [];
  let size = 0, rows = 0, page = await read(after);
  while (page && size < target) {
    const lines = await Promise.all(page.rows.map(async (row) => {
      const cells = [...row] as Cell[];
      const sealed = columns.findIndex(([column]) => column === "email_encrypted");
      if (sealed >= 0 && cells[sealed] !== null) cells[sealed] = await decryptText(env.ENCRYPTION_SECRET, `person:${cells[idAt]}`, String(cells[sealed]));
      const said = columns.findIndex(([column]) => name === "quotes" && column === "text");
      // As everywhere else, a quote with an address or a phone number in it stays inside.
      if (said >= 0 && unsafe(String(cells[said]))) return "";
      return `${JSON.stringify(Object.fromEntries(columns.map(([column, type], i) => [nameThere(column), value(cells[i]!, type)])))}\n`;
    }));
    const bytes = encoder.encode(lines.join(""));
    chunks.push(bytes);
    size += bytes.length;
    rows += lines.filter(Boolean).length;
    after = page.last;
    page = await read(after);
  }
  if (rows === 0 && !page) return from === 0 ? null : { part: { bytes: new Uint8Array(), from, total: from }, after, rows };
  const last = page === null;
  const bytes = new Uint8Array(last ? size : Math.ceil(size / UNIT) * UNIT);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  if (!last && at < bytes.length) {
    // In front of the last "}" and its line end, where JSON allows any number of spaces.
    bytes.fill(0x20, at - 2);
    bytes.set([0x7d, 0x0a], bytes.length - 2);
  }
  return { part: { bytes, from, total: last ? from + size : null }, after, rows };
}
