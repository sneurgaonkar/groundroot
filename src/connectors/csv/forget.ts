// Stored uploads and the people who asked to be forgotten: what comes in is
// checked against the list, and what is already stored is gone through once.
import { emailPrint, onTheList } from "../../your-data/forgotten.ts";
import type { Cleaner } from "../../your-data/clean.ts";
import { find, listStored, save } from "./store.ts";
import type { ObjectName } from "../types.ts";
import type { Row } from "./table.ts";

/** One row is one person. */
const ABOUT_ONE: readonly ObjectName[] = ["contacts", "signups"];
const EMAIL = /^\S+@\S+\.\S+$/;

/** Goes through rows before they are stored. A contact on the list loses the whole row, and any other row loses only that address. */
export async function hide({ DB, ENCRYPTION_SECRET: secret }: Env, object: ObjectName, rows: Row[]): Promise<void> {
  const emails = [...new Set(rows.flatMap(({ cells }) => cells.filter((cell) => EMAIL.test(cell))))];
  const prints = await Promise.all(emails.map((email) => emailPrint(secret, email)));
  const listed = await onTheList(DB, prints);
  const hidden = new Set(emails.filter((_, i) => listed.has(prints[i]!)));
  if (hidden.size === 0) return;
  for (const row of rows) {
    if (!row.cells.some((cell) => hidden.has(cell))) continue;
    if (ABOUT_ONE.includes(object)) Object.assign(row, { cells: [], fault: "forgotten" } satisfies Partial<Row>);
    else row.cells = row.cells.map((cell) => (hidden.has(cell) ? "" : cell));
  }
}

export type StoredPerson = { emails: ReadonlySet<string>; /** The tool's own IDs of their record. */ externalIds: ReadonlySet<string>; clean: Cleaner };
type Contact = { externalId?: unknown; email?: unknown; name?: unknown };

/** Takes a person out of everything a source has stored here. Returns how many rows changed. Without `apply` it only counts. */
export async function cleanUploads(env: Env, sourceId: string, { emails, externalIds, clean }: StoredPerson, apply: boolean): Promise<number> {
  const isContact = (record: Contact) => (typeof record.email === "string" && emails.has(record.email.toLowerCase())) || (typeof record.externalId === "string" && externalIds.has(record.externalId));
  /** Before the import nobody has said which column holds what, so a row counts as theirs by an address, a long enough ID or the full name. */
  const isRow = (cells: string[]) => cells.some((cell) => emails.has(cell.toLowerCase()) || (cell.length >= 4 && externalIds.has(cell))) || clean.text(cells.join(" ")).named;

  let changed = 0;
  const each = <T>(list: T[], work: (one: T) => T | null): T[] => list.flatMap((one) => {
    const next = work(one);
    if (next === one) return [one];
    changed++;
    return next === null ? [] : [next];
  });
  const cleaned = <T>(value: T): T => { const { value: next, named } = clean.json(value); return named ? next as T : value; };
  const files = await listStored(env, sourceId);
  // Which kind of record an upload holds stands in its note, "waiting" before the import and "ready" after it.
  const objects = new Map<string, ObjectName>();
  for (const { fileId, name } of files) {
    if (name === "waiting" || name === "ready") objects.set(fileId, (await find(env, sourceId, fileId, name))?.object ?? "days");
  }
  for (const { fileId, name } of files) {
    const contacts = ABOUT_ONE.includes(objects.get(fileId) ?? "days");
    const before = changed;
    // A file that is gone by now was replaced by a newer upload, which has been checked on its way in.
    if (/^part-\d+$/.test(name)) {
      const part = name as "part-0";
      const rows = each((await find(env, sourceId, fileId, part)) ?? [], (row) => (
        contacts && isRow(row.cells) ? { n: row.n, cells: [], fault: "forgotten" as const } : cleaned(row)));
      if (apply && changed > before) await save(env, sourceId, fileId, part, rows);
    } else if (/^page-\d+$/.test(name)) {
      const page = (await find(env, sourceId, fileId, name as "page-0")) ?? { records: [], skipped: [] };
      const records = each(page.records, (record) => (contacts && isContact(record as Contact) ? null : cleaned(record)));
      if (apply && changed > before) await save(env, sourceId, fileId, name as "page-0", { ...page, records });
    }
  }
  return changed;
}
