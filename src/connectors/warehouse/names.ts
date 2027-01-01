// The names that a list of tables may hold. Only this and Zod, because the
// browser uses it too.
import { z } from "zod";

/** What a table can hold, in the order they are read: contacts and deals point to companies. */
export const TABLE_KINDS = ["companies", "contacts", "deals"] as const;
export type TableKind = (typeof TABLE_KINDS)[number];

/** project.dataset.table. No star, so one name is one table, and none of the warehouse's own lists of what else is there. */
export const TABLE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]\.(?!__|(?:information_schema|INFORMATION_SCHEMA)\.)\w{1,300}\.(?!__|(?:information_schema|INFORMATION_SCHEMA)$)[\w-]{1,300}$/;
/** Goes into the question between backticks, so it can't hold one. */
export const COLUMN = /^[a-z_][a-z0-9_]{0,299}$/i;

export const tableName = z.string().trim().transform((name) => name.replaceAll("`", "").replace(":", ".")).pipe(z.string().regex(TABLE, "Write it as project.dataset.table, such as harborlane-data.sales.deals."));
export const columnName = z.string().regex(COLUMN);
/** One approved table: our columns, and the one each is read from. */
export const approvedTable = z.object({ table: tableName, match: z.record(z.string(), columnName) });
export type ApprovedTable = z.output<typeof approvedTable>;
export type ApprovedTables = Partial<Record<TableKind, ApprovedTable>>;
