// Reads a file of people, such as a list for a campaign or what a sending tool
// reports back. It uses the CSV reader of Connections, and nothing it reads
// goes into the contacts.
import "../connectors/csv/errors.ts";
import { guessMatch, knownHeadings, readTable, type Row } from "../connectors/csv/table.ts";
import { readText } from "../connectors/csv/text.ts";
import type { Column, Upload } from "../connectors/tools.ts";
import { AppError, defineErrors } from "../core/errors.ts";

defineErrors({
  list_too_large: { status: 413, what: "That file is too large to check: it has more than 5,000 rows or is over 5 MB.", next: "Split it into smaller files, or export only the columns you need." },
  list_no_email: { status: 400, what: "We couldn't find a column with email addresses in that file.", next: "Name that column Email in the first row, and upload the file again." },
});

export const MOST_ROWS = 5_000;
const MOST_BYTES = 5_000_000;
/** Enough rows to see which column holds the emails when its heading doesn't say so. */
const LOOK_AT = 50;
/** One @, no spaces, and a dot in the domain. A first character that a spreadsheet takes for a formula is no start of an address that people have. */
const EMAIL = /^[^\s@,;<>()"'=+-][^\s@,;<>()"]{0,63}@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
export const isEmail = (text: string): boolean => text.length <= 254 && EMAIL.test(text) && !text.includes("..");

export const field = (name: string, ...also: string[]): Column => ({ name, label: name, help: "", required: false, also });
export const WHO = [
  field("email", "email", "email address", "work email", "e-mail", "contact email", "lead email", "recipient", "to"),
  field("firstName", "first name", "firstname", "first_name", "given name"),
  field("lastName", "last name", "lastname", "last_name", "surname", "family name"),
  field("fullName", "full name", "name", "contact name", "attendee name", "fullname"),
  field("company", "company", "company name", "companyname", "company_name", "account name", "organization", "organisation", "employer"),
] as const;

async function* once(text: string): AsyncGenerator<string> { yield text; }

export type People = { columns: string[]; rows: Row[]; /** Our name for a column, to its place. */ at: Record<string, number> };

export async function readPeople(body: ReadableStream<Uint8Array> | null, columns: readonly Column[]): Promise<People> {
  if (!body) throw new AppError("upload_empty");
  const upload: Upload = { object: "contacts", title: "", columns };
  const found: People = { columns: [], rows: [], at: {} };
  try {
    let text = "";
    for await (const piece of readText(body, MOST_BYTES)) text += piece;
    // A file with nothing but emails is a list too, but the reader wants two columns to know a table. So it gets an empty one.
    const lone = !/[,;\t]/.test(text);
    if (lone) text = text.trim().split("\n").map((line, i) => `${line},${i === 0 ? "Empty" : ""}`).join("\n");
    for await (const part of readTable(once(text), knownHeadings(upload))) {
      if ("columns" in part) found.columns = lone ? part.columns.slice(0, 1) : part.columns;
      else if (found.rows.push(...part.rows) > MOST_ROWS) throw new AppError("list_too_large");
    }
  } catch (error) {
    throw error instanceof AppError && error.code === "upload_too_large" ? new AppError("list_too_large") : error;
  }
  const match = guessMatch(upload, found.columns);
  found.at = Object.fromEntries(Object.entries(match).map(([name, column]) => [name, found.columns.indexOf(column)]));
  if (found.at.email === undefined) {
    const look = found.rows.filter((row) => !row.fault).slice(0, LOOK_AT);
    const place = found.columns.findIndex((_, i) => look.some((row) => isEmail(row.cells[i]!)) && look.filter((row) => isEmail(row.cells[i]!)).length * 2 >= look.filter((row) => row.cells[i]).length);
    if (place < 0) throw new AppError("list_no_email");
    found.at.email = place;
  }
  return found;
}

export type Who = { email: string; first: string; last: string; company: string };
/** Who a row is about. A full name is split at its first space. */
export function whoIn({ at }: Pick<People, "at">, cells: readonly string[]): Who {
  const get = (name: string) => (at[name] === undefined ? "" : cells[at[name]] ?? "");
  const [first = "", ...rest] = get("fullName").split(/\s+/);
  return { email: get("email").toLowerCase(), first: get("firstName") || (get("lastName") ? "" : first), last: get("lastName") || (get("firstName") ? "" : rest.join(" ")), company: get("company") };
}
