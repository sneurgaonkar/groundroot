// A file with company names or websites, for a list. It only finds companies
// that are in the CRM already, and tells which ones it doesn't know. The file
// is read and not kept.
import "../connectors/csv/errors.ts";
import { sql } from "drizzle-orm";
import type { Person } from "../brain/person.ts";
import { guessMatch, knownHeadings, readTable, type Row } from "../connectors/csv/table.ts";
import { readText } from "../connectors/csv/text.ts";
import type { Upload } from "../connectors/tools.ts";
import { MOST_ON_LIST } from "../core/api/account-lists.ts";
import type { Returns } from "../core/contract.ts";
import { domainOf, FREE_MAIL } from "../core/domains.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { field } from "../lists/table.ts";
import { addCompanies } from "./lists.ts";

defineErrors({
  account_file_too_large: { status: 413, what: "That file is too large: it has more than 5,000 rows or is over 5 MB.", next: "Split it into smaller files, or keep only the column with the company's name or website." },
  account_file_no_company: { status: 400, what: "We couldn't find a column with companies in that file.", next: "Name that column Company or Website in the first row, and upload the file again." },
});

const MOST_ROWS = 5_000, MOST_BYTES = 5_000_000;
/** So many names of what we didn't find are sent back. */
const MOST_NAMED = 20, LONGEST_NAME = 100;
const COLUMNS = [
  field("domain", "domain", "website", "website url", "company domain", "company domain name", "web site", "url", "site"),
  field("name", "company", "company name", "name", "account name", "account", "organization", "organisation", "companyname", "company_name"),
  field("email", "email", "email address", "work email", "e-mail", "contact email"),
];
const UPLOAD: Upload = { object: "companies", title: "", columns: COLUMNS };
async function* once(text: string): AsyncGenerator<string> { yield text; }

/** "https://www.Quillmere.example/about" and "quillmere.example" are one company. */
export function domainFrom(text: string): string | null {
  const host = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/?#:].*)?$/i.exec(text.trim())?.[1]?.toLowerCase() ?? null;
  return host === null || FREE_MAIL.has(host) ? null : host;
}

type Asked = { domain: string | null; name: string };
async function readCompanies(body: ReadableStream<Uint8Array> | null): Promise<Asked[]> {
  if (!body) throw new AppError("upload_empty");
  let columns: string[] = [];
  const rows: Row[] = [];
  try {
    let text = "";
    for await (const piece of readText(body, MOST_BYTES)) text += piece;
    // A file with nothing but names is a list too, but the reader wants two columns to know a table. So it gets an empty one.
    if (!/[,;\t]/.test(text)) text = text.trim().split("\n").map((line, i) => `${line},${i === 0 ? "Empty" : ""}`).join("\n");
    for await (const part of readTable(once(text), knownHeadings(UPLOAD))) {
      if ("columns" in part) columns = part.columns;
      else if (rows.push(...part.rows) > MOST_ROWS) throw new AppError("account_file_too_large");
    }
  } catch (error) {
    throw error instanceof AppError && error.code === "upload_too_large" ? new AppError("account_file_too_large") : error;
  }
  const match = guessMatch(UPLOAD, columns);
  const place = (name: string) => (match[name] === undefined ? -1 : columns.indexOf(match[name]));
  const at = { domain: place("domain"), name: place("name"), email: place("email") };
  if (Math.max(at.domain, at.name, at.email) < 0) throw new AppError("account_file_no_company");
  const seen = new Map<string, Asked>();
  for (const { cells, fault, total } of rows) {
    if (fault || total) continue;
    const typed = cells[at.domain]?.trim() ?? "", name = (cells[at.name]?.trim() ?? "") || (at.domain >= 0 ? typed : "");
    const email = cells[at.email]?.trim() ?? "";
    const domain = domainFrom(typed) ?? (email.includes("@") ? domainFrom(domainOf(email)) : null);
    if (domain === null && name === "") continue;
    const one = { domain, name: name || domain! };
    seen.set(domain ?? name.toLowerCase(), one);
  }
  return [...seen.values()];
}

export async function addFile(db: Db, by: Person, listId: string, body: ReadableStream<Uint8Array> | null, now: Date): Promise<Returns<"addFileToAccountList">> {
  const asked = await readCompanies(body);
  const sample = listId.startsWith(SAMPLE_PREFIX);
  // By website first. A name counts only if nobody else has it: a guess would put a stranger on the list.
  const found = await db.all<{ place: number; id: string | null; n: number; already: number }>(sql`
    with asked as (select key as place, value ->> 'domain' as domain, lower(value ->> 'name') as name from json_each(${JSON.stringify(asked)})),
      known as (select id, name, domain from companies where id ${sql.raw(sample ? "" : "not")} glob ${`${SAMPLE_PREFIX}*`}),
      -- Two records with one website are one company twice. The one with an open deal is the one people work with.
      site as (select place, id, 1 as n from (select a.place, c.id, row_number() over (partition by a.place order by exists (select 1 from deals d where d.company_id = c.id and d.is_open = 1 and d.deleted_at is null) desc, c.id) as first
        from asked a join known c on a.domain is not null and lower(c.domain) in (a.domain, 'www.' || a.domain)) where first = 1),
      named as (select a.place, max(c.id) as id, count(*) as n from asked a join known c on lower(trim(c.name)) = a.name where a.place not in (select place from site) group by a.place)
    select f.place, f.id, f.n, exists (select 1 from account_list_companies m where m.list_id = ${listId} and m.company_id = f.id) as already from (select * from site union all select * from named) f`);
  const byPlace = new Map(found.map((one) => [one.place, one]));
  const ids = new Set(found.filter((one) => one.n === 1 && !one.already).map((one) => one.id!));
  if (ids.size > MOST_ON_LIST) throw new AppError("account_list_full");
  if (ids.size > 0) await addCompanies(db, by, listId, [...ids], now);
  const named = (rows: Asked[]) => ({ count: rows.length, names: rows.slice(0, MOST_NAMED).map(({ name }) => name.slice(0, LONGEST_NAME)) });
  return {
    added: ids.size, already: new Set(found.filter((one) => one.n === 1 && one.already).map((one) => one.id)).size,
    unknown: named(asked.filter((_, i) => !byPlace.has(i))), unclear: named(asked.filter((_, i) => (byPlace.get(i)?.n ?? 0) > 1)),
  };
}
