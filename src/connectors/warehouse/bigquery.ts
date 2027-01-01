// Google BigQuery, with the key of a service account that may only read.
// A question is put together here from names that were checked, and never
// from text that a person wrote.
//
// Questions: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/jobs/query
// More rows: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/jobs/getQueryResults (kept for about a day)
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { askGoogle, tokenFor, type AskGoogle } from "../google/call.ts";
import { accountEmail } from "../google/key.ts";
import { COLUMN } from "./names.ts";
import { expectShape } from "../records.ts";
import { TryAgain } from "../types.ts";
import { MOST_BYTES } from "./limits.ts";
import type { Cells, Column, Rows, Warehouse } from "./tables.ts";

const HOME = "https://bigquery.googleapis.com/bigquery/v2/projects";
const PAGE_ROWS = 500;
/** More than this is no longer "a few tables", and would fill the database. */
export const MOST_ROWS = 200_000;
const WAIT_MS = 20_000;

/** What can be read as one value. Lists, nested records and raw bytes can't. */
const TYPES = ["STRING", "INTEGER", "INT64", "FLOAT", "FLOAT64", "NUMERIC", "BIGNUMERIC", "BOOLEAN", "BOOL", "DATE", "DATETIME", "TIMESTAMP"];
const field = z.object({ name: z.string(), type: z.string(), mode: z.string().optional() });
const about = z.object({ schema: z.object({ fields: z.array(field).default([]) }).optional() });
const answer = z.object({
  jobComplete: z.boolean(), jobReference: z.object({ jobId: z.string(), location: z.string().optional() }).optional(),
  schema: z.object({ fields: z.array(field) }).optional(), totalRows: z.coerce.number().optional(), pageToken: z.string().optional(),
  rows: z.array(z.object({ f: z.array(z.object({ v: z.unknown() })) })).optional(),
});

/** Where a read stands: a finished question, and the next page of its answer. */
const place = z.object({ table: z.string(), job: z.string().regex(/^[\w-]{1,1024}$/), location: z.string().regex(/^[\w-]{1,64}$/).nullable(), page: z.string().max(2_000).nullable() });

/** The project that the service account belongs to pays for the questions. Its name is in the account's address. */
export function projectOf(key: string | undefined): string {
  const project = /@([a-z][a-z0-9-]{4,28}[a-z0-9])\.iam\.gserviceaccount\.com$/.exec(accountEmail(key) ?? "")?.[1];
  if (!project) throw new AppError("warehouse_key_form");
  return project;
}

/** Moments come as millionths of a second. Everything else is text already. */
const text = (value: unknown, type: string): string | null =>
  (typeof value !== "string" ? null : type === "TIMESTAMP" ? (/^-?\d{1,17}$/.test(value) ? new Date(Number(value) / 1000).toISOString() : value) : value);

export const questionFor = (table: string, columns: readonly string[]): string => `SELECT ${columns.map((name) => `\`${name}\``).join(", ")} FROM \`${table}\``;

export function bigquery(key: string | undefined, ask: AskGoogle = askGoogle("bigquery", { key })): Warehouse {
  const start = async (table: string, columns: readonly string[]) => expectShape(answer, await ask(`${HOME}/${projectOf(key)}/queries`, {
    query: questionFor(table, columns), useLegacySql: false, maximumBytesBilled: String(MOST_BYTES), maxResults: PAGE_ROWS, timeoutMs: WAIT_MS, formatOptions: { useInt64Timestamp: true },
  }));
  /** null when the answer isn't kept any more. */
  const goOn = async ({ job, location, page }: z.output<typeof place>) => {
    const params = new URLSearchParams({ maxResults: String(PAGE_ROWS), timeoutMs: String(WAIT_MS), "formatOptions.useInt64Timestamp": "true", ...(location && { location }), ...(page && { pageToken: page }) });
    try {
      return expectShape(answer, await ask(`${HOME}/${projectOf(key)}/queries/${job}?${params}`));
    } catch (error) {
      if (error instanceof AppError && error.code === "warehouse_no_table") return null;
      throw error;
    }
  };

  return {
    check: async () => { projectOf(key); await tokenFor("bigquery", { key }); },
    columns: async (table) => {
      const [project, dataset, name] = table.split(".");
      const { schema } = expectShape(about, await ask(`${HOME}/${project}/datasets/${dataset}/tables/${name}`));
      return (schema?.fields ?? []).flatMap(({ name: column, type, mode }): Column[] => (mode !== "REPEATED" && TYPES.includes(type) && COLUMN.test(column) ? [{ name: column, type }] : []));
    },
    rows: async (table, columns, position): Promise<Rows> => {
      const at = position === null ? null : place.safeParse(parse(position)).data;
      // The answer to another table's question is of no use, and one that is gone is asked for again from the start.
      const found = (at && at.table === table ? await goOn(at) : null) ?? await start(table, columns);
      const { jobComplete, jobReference, schema, totalRows, pageToken, rows = [] } = found;
      const next = (page: string | null): string => {
        const made = place.safeParse({ table, job: jobReference?.jobId, location: jobReference?.location ?? null, page });
        if (!made.success) throw new AppError("tool_bad_answer");
        return JSON.stringify(made.data);
      };
      if (!jobComplete) {
        // Still at work. The next page asks the same job, so that nothing is paid for twice.
        const same = next(null);
        if (same === position) throw new TryAgain("tool_unavailable");
        return { rows: [], next: same };
      }
      if ((totalRows ?? 0) > MOST_ROWS) throw new AppError("warehouse_too_many_rows");
      const fields = schema?.fields ?? [];
      if (rows.some(({ f }) => f.length !== columns.length) || (rows.length > 0 && fields.length !== columns.length)) throw new AppError("tool_bad_answer");
      return { rows: rows.map(({ f }): Cells => f.map(({ v }, i) => text(v, fields[i]!.type))), next: pageToken ? next(pageToken) : null };
    },
  };
}

function parse(position: string): unknown {
  try {
    return JSON.parse(position);
  } catch {
    return null; // From before, or not ours. The read starts over.
  }
}
