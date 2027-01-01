// Questions in Salesforce's own language, and how a long answer is read page by
// page. allowed.ts checks each question once more before it leaves.
import { AppError } from "../../core/errors.ts";
import type { Found, Row, SalesforceApi } from "./call.ts";
import { RECORD_ID } from "./ids.ts";

/** IDs and our own words only. Nothing that a person typed is ever part of a question. */
export const quoted = (values: readonly string[]): string => `(${values.map((value) => `'${value}'`).join(", ")})`;
/** A moment, without the fractions of a second that not every field takes. */
export const moment = (at: string | number): string => `${new Date(at).toISOString().slice(0, 19)}Z`;
/** SELECT, from one kind of record. */
export type Question = { fields: readonly string[]; from: string; where?: readonly string[]; deleted?: boolean };

export const idOf = (row: Row): string => {
  if (typeof row.Id !== "string" || !RECORD_ID.test(row.Id)) throw new AppError("tool_bad_answer");
  return row.Id;
};
export type Part = { rows: Row[]; /** The last ID, if there may be more behind it. */ next: string | null };

/**
 * The next ones by their ID. Salesforce can also give an address for the rest
 * of an answer, but that one ends after a while, and a place in the middle has
 * to work again days later.
 */
export async function part(api: SalesforceApi, { fields, from, where = [], deleted = false }: Question, after: string | null, size: number): Promise<Part> {
  if (after !== null && !RECORD_ID.test(after)) throw new AppError("tool_bad_answer");
  const all = [...where, ...(after ? [`Id > '${after}'`] : [])];
  const { records: rows, done } = await api.ask(`SELECT ${["Id", ...fields].join(", ")} FROM ${from}${all.length > 0 ? ` WHERE ${all.join(" AND ")}` : ""} ORDER BY Id LIMIT ${size}`, deleted);
  const ids = rows.map(idOf);
  // The same one again, or an empty part of a longer answer, would never end.
  if (new Set(ids).size < ids.length || (after !== null && ids.includes(after)) || (!done && ids.length === 0)) throw new AppError("tool_bad_answer");
  // It may give fewer than asked for when the rows are wide, and then it isn't done.
  return { rows, next: ids.length === size || !done ? ids.at(-1)! : null };
}

/** The most rows in one answer. */
const MOST = 2_000;
/** More than this for one page of records, and something is wrong. */
const PARTS = 50;
/** All of them, for a question about a few records. */
export async function every(api: SalesforceApi, question: Question): Promise<Row[]> {
  const rows: Row[] = [];
  let after: string | null = null;
  for (let n = 0; n < PARTS; n++) {
    const one: Part = await part(api, question, after, MOST);
    rows.push(...one.rows);
    if (one.next === null) return rows;
    after = one.next;
  }
  throw new AppError("tool_bad_answer");
}

export const howMany = async (api: SalesforceApi, from: string, where?: string): Promise<number> => ((await api.ask(`SELECT COUNT() FROM ${from}${where ? ` WHERE ${where}` : ""}`)) satisfies Found).totalSize;
