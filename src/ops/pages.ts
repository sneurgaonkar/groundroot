// Copying a whole table, or clearing a folder in R2, in pieces that fit in a small memory.
import type { Row } from "./backup-format.ts";
import { quote } from "./tables.ts";

const PAGE_ROWS = 500;
const PAGE_BYTES = 1_000_000;

/** `values` are what to read for each of the columns, as SQL on the row `t`. */
export type Reading = { name: string; columns: readonly string[]; values?: readonly string[]; lastRow: number; where?: string };

/** The next rows, in the order they were added: up to 500, or about 1 MB, since one row alone can be 2 MB. */
export async function readRows(db: D1Database, { name, columns, values = columns.map((column) => `t.${quote(column)}`), lastRow, where = "1" }: Reading, after: number): Promise<{ rows: Row[]; last: number; bytes: number } | null> {
  const table = quote(name);
  const size = columns.map((column) => `coalesce(length(CAST(${quote(column)} AS BLOB)), 0)`).join(" + ");
  const result = await db.prepare(`
    WITH page AS (SELECT rowid AS r, ${size} AS size FROM ${table} WHERE rowid > ? AND rowid <= ? AND ${where} ORDER BY rowid LIMIT ${PAGE_ROWS}),
         sized AS (SELECT r, sum(size) OVER (ORDER BY r) AS total, size FROM page)
    SELECT t.rowid, s.total, ${values.join(", ")} FROM sized s JOIN ${table} t ON t.rowid = s.r WHERE s.total - s.size < ${PAGE_BYTES} ORDER BY s.r`)
    .bind(after, lastRow).raw<[number, number, ...Row]>();
  const end = result.at(-1);
  return end ? { rows: result.map((row) => row.slice(2)), last: end[0], bytes: end[1] } : null;
}

export async function deleteAll(env: Pick<Env, "FILES">, prefix: string): Promise<void> {
  for (;;) {
    const { objects } = await env.FILES.list({ prefix });
    if (objects.length === 0) return;
    await env.FILES.delete(objects.map(({ key }) => key));
  }
}
