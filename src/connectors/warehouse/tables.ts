// The list of tables an owner allows, and the names that may be on it. Nothing
// outside that list is ever asked for: the check is here, in our own code, and
// not left to the rights of the key.
import { AppError } from "../../core/errors.ts";
import type { Choice } from "../types.ts";
import { COLUMN, TABLE, TABLE_KINDS, type ApprovedTables } from "./names.ts";

export type Column = { name: string; type: string };
/** One value as text, or null for an empty one. */
export type Cells = (string | null)[];
export type Rows = { rows: Cells[]; next: string | null };

/**
 * All that a warehouse has to offer. Another one, such as Snowflake, needs only
 * these three, and a key of its own.
 */
export type Warehouse = {
  /** Does the key work at all? */
  check(): Promise<void>;
  /** The columns that can be read. Costs nothing and shows no row. */
  columns(table: string): Promise<Column[]>;
  /** These columns of all rows, a page at a time. `position` works again days later. */
  rows(table: string, columns: readonly string[], position: string | null): Promise<Rows>;
};

/** The same three, for the tables on the list and nothing else. Every use of a warehouse goes through it. */
export function onlyTables(warehouse: Warehouse, tables: readonly string[]): Warehouse {
  const must = (table: string) => {
    if (!TABLE.test(table) || !tables.includes(table)) throw new AppError("warehouse_not_on_list");
  };
  return {
    check: warehouse.check,
    columns: async (table) => { must(table); return warehouse.columns(table); },
    rows: async (table, columns, position) => {
      must(table);
      if (columns.length === 0 || !columns.every((name) => COLUMN.test(name))) throw new AppError("warehouse_not_on_list");
      return warehouse.rows(table, columns, position);
    },
  };
}

export const tablesOf = (tables: ApprovedTables): string[] => TABLE_KINDS.flatMap((kind) => tables[kind]?.table ?? []);
/** Changes when a table does, not when only its columns are matched anew. */
export const tablesChoice = (tables: ApprovedTables): Choice => {
  const n = tablesOf(tables).length;
  return { id: TABLE_KINDS.flatMap((kind) => (tables[kind] ? [`${kind}=${tables[kind].table}`] : [])).join(" "), label: `${n} ${n === 1 ? "table" : "tables"}` };
};
