// Saves many synced rows at once. A statement gets all its rows as one JSON
// value, because D1 allows about 100 bound values and 2 MB in one string.
import { getTableColumns, getTableName } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

export const ROWS_AT_ONCE = 500;
export const BYTES_AT_ONCE = 1_000_000;

type Options = {
  /** Columns that point to another synced table. The row holds the other record's external id, and the link stays empty if we don't have it. */
  links?: Record<string, SQLiteTable>;
  /** Columns that are different every time, so they alone don't make a row "changed". */
  noisy?: string[];
  /** Columns where an empty new value leaves the saved one. */
  keepIfEmpty?: string[];
};

/** Splits rows into JSON texts that each fit in one statement. */
export function* jsonChunks(rows: readonly unknown[]): Generator<string> {
  const encoder = new TextEncoder();
  let parts: string[] = [];
  let bytes = 2;
  for (const row of rows) {
    const text = JSON.stringify(row);
    const size = encoder.encode(text).length + 1;
    if (parts.length > 0 && (parts.length === ROWS_AT_ONCE || bytes + size > BYTES_AT_ONCE)) {
      yield `[${parts.join(",")}]`;
      parts = [];
      bytes = 2;
    }
    parts.push(text);
    bytes += size;
  }
  if (parts.length > 0) yield `[${parts.join(",")}]`;
}

/**
 * Adds rows, or updates the ones with the same source and external id. A row
 * that is already the same isn't written again. Every row needs the same keys,
 * with `sourceId` and `externalId` among them.
 */
export function saveRows(db: D1Database, table: SQLiteTable, rows: readonly Record<string, unknown>[], { links = {}, noisy = [], keepIfEmpty = [] }: Options = {}): D1PreparedStatement[] {
  if (rows.length === 0) return [];
  const name = `"${getTableName(table)}"`;
  const all = getTableColumns(table) as Record<string, SQLiteColumn>;
  const columns = Object.keys(rows[0]!).map((key) => ({ key, column: all[key]! }));
  const at = (key: string) => `j.value ->> ${columns.findIndex((one) => one.key === key)}`;
  const values = columns.map(({ key }) => (links[key] ? `(SELECT p.id FROM "${getTableName(links[key])}" p WHERE p.source_id = ${at("sourceId")} AND p.external_id = ${at(key)})` : at(key)));

  const next = (key: string, column: SQLiteColumn) => (keepIfEmpty.includes(key) ? `coalesce(excluded."${column.name}", ${name}."${column.name}")` : `excluded."${column.name}"`);
  const updated = columns.filter(({ key }) => !["id", "sourceId", "externalId"].includes(key));
  const compared = updated.filter(({ key }) => key !== "updatedAt" && !noisy.includes(key));
  const sql = `INSERT INTO ${name} (${columns.map(({ column }) => `"${column.name}"`).join(", ")}) SELECT ${values.join(", ")} FROM json_each(?1) j WHERE true
    ON CONFLICT (source_id, external_id) DO UPDATE SET ${updated.map(({ key, column }) => `"${column.name}" = ${next(key, column)}`).join(", ")}
    WHERE (${compared.map(({ column }) => `${name}."${column.name}"`).join(", ")}) IS NOT (${compared.map(({ key, column }) => next(key, column)).join(", ")})`;

  const plain = rows.map((row) => columns.map(({ key, column }) => {
    const value = row[key] ?? null;
    return value === null || links[key] ? value : column.mapToDriverValue(value);
  }));
  return [...jsonChunks(plain)].map((chunk) => db.prepare(sql).bind(chunk));
}

/** The same for rows where some columns may be left out. What is undefined in a row isn't touched, and null empties it. */
export function saveKnown(db: D1Database, table: SQLiteTable, rows: readonly Record<string, unknown>[], options: Options = {}): D1PreparedStatement[] {
  const alike = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const known = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)), keys = Object.keys(known).join();
    alike.set(keys, [...(alike.get(keys) ?? []), known]);
  }
  return [...alike.values()].flatMap((some) => saveRows(db, table, some, options));
}

/** Notes that these rows are still there. After a full read, rows with an older `updated_at` are gone at the source. */
export function markSeen(db: D1Database, table: SQLiteTable, sourceId: string, externalIds: readonly string[], seen: Date): D1PreparedStatement[] {
  const sql = `UPDATE "${getTableName(table)}" SET updated_at = ?3 WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))`;
  return [...jsonChunks(externalIds)].map((chunk) => db.prepare(sql).bind(sourceId, chunk, seen.getTime()));
}
