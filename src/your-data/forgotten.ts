// The list of people who asked to be forgotten, and the one check that every
// way in uses. It holds one-way fingerprints, so it can say "this is one of
// them" and never who they are.
//
// A new way in, such as calls, asks isForgotten() or leaveOutForgotten() before it saves.
import { fingerprint } from "../core/crypto.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";

type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
/** Tables where a record stays when a person in its name is forgotten, and comes in without that name from then on. */
export type Nameless = "companies" | "deals" | "meetings";
/** The column that holds the name. */
export const NAME_OF: Record<Nameless, string> = { companies: "name", deals: "name", meetings: "title" };
export const NAME_REMOVED = "Name removed";

/** Apart from the fingerprint in `people`, so the two lists can't be laid side by side. */
export const emailPrint = (secret: string, email: string): Promise<string> => fingerprint(secret, "forgotten.email", email.trim().toLowerCase());
/** A deleted call is on the list too, so that the next sync doesn't bring it back. By tool and not by source, because both ways to connect a tool, and a new connection to it, know a record by the same ID. */
export const recordPrint = (secret: string, tool: string, table: "contacts" | "calls" | Nameless, externalId: string): Promise<string> => fingerprint(secret, "forgotten.record", JSON.stringify([tool, table, externalId]));

/** mergedFrom: a merge gives a contact a new ID, which must not bring back someone who was forgotten under an old one. */
type Contact = { externalId: string; email: string | null; mergedFrom?: readonly string[] };
const contactPrints = (secret: string, tool: string, { externalId, email, mergedFrom = [] }: Contact): Promise<string[]> =>
  Promise.all([...[externalId, ...mergedFrom].map((id) => recordPrint(secret, tool, "contacts", id)), ...(email ? [emailPrint(secret, email)] : [])]);

/** Which of these fingerprints are on the list. */
export async function onTheList(db: D1Database, prints: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const chunk of jsonChunks(prints)) {
    const { results } = await db.prepare("SELECT fingerprint FROM forgotten WHERE fingerprint IN (SELECT value FROM json_each(?1))").bind(chunk).all<{ fingerprint: string }>();
    for (const row of results) found.add(row.fingerprint);
  }
  return found;
}

/** For work that takes a while. If this has changed at the end, someone was forgotten meanwhile. */
export const countForgotten = async ({ DB }: Pick<Env, "DB">): Promise<number> => (await DB.prepare("SELECT count(*) AS n FROM forgotten").first<number>("n"))!;

export async function isForgotten({ DB, ENCRYPTION_SECRET }: Keys, email: string): Promise<boolean> {
  return (await onTheList(DB, [await emailPrint(ENCRYPTION_SECRET, email)])).size > 0;
}

/** The same contacts without the ones on the list. */
export async function leaveOutForgotten<T extends Contact>({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, contacts: readonly T[]): Promise<T[]> {
  const prints = await Promise.all(contacts.map((one) => contactPrints(secret, tool, one)));
  const listed = await onTheList(DB, prints.flat());
  return listed.size === 0 ? [...contacts] : contacts.filter((_, i) => !prints[i]!.some((print) => listed.has(print)));
}

/**
 * For the end of the batch that saves contacts. Someone may be forgotten between
 * the check above and this batch, so the rows it has just added are checked once
 * more. Rows that were there before are left to the forgetting itself.
 */
export async function guardContacts({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, added: readonly (Contact & { ids: string[] })[]): Promise<D1PreparedStatement[]> {
  const rows = (await Promise.all(added.map(async ({ ids, ...one }) => (await contactPrints(secret, tool, one)).flatMap((print) => ids.map((id) => [id, print]))))).flat();
  return [...jsonChunks(rows)].flatMap((chunk) => ["people", "leads"].map((table) =>
    DB.prepare(`DELETE FROM ${table} WHERE id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)`).bind(chunk)));
}

/** For the end of the batch that saves companies, deals or meetings: the ones that carried a forgotten person's name lose it again. */
export async function guardNames({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, table: Nameless, sourceId: string, externalIds: readonly string[]): Promise<D1PreparedStatement[]> {
  const rows = await Promise.all(externalIds.map(async (externalId) => [externalId, await recordPrint(secret, tool, table, externalId)]));
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare(`UPDATE ${table} SET ${NAME_OF[table]} = ?3 WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)`).bind(chunk, sourceId, NAME_REMOVED));
}

/** For the end of the batch that saves meetings: a guest on the list is no guest, and the title may name them. */
export async function guardGuests({ DB, ENCRYPTION_SECRET: secret }: Keys, sourceId: string, guests: readonly { externalId: string; email: string; hash: string }[]): Promise<D1PreparedStatement[]> {
  const rows = await Promise.all(guests.map(async ({ externalId, email, hash }) => [externalId, hash, await emailPrint(secret, email)]));
  const listed = (column: number) => `(SELECT j.value ->> ${column} FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 2)`;
  return [...jsonChunks(rows)].map((chunk) => DB.prepare(`UPDATE meetings SET title = ?3, guests_hash_json = (SELECT json_group_array(g.value) FROM json_each(meetings.guests_hash_json) g WHERE g.value NOT IN ${listed(1)})
    WHERE source_id = ?2 AND external_id IN ${listed(0)}`).bind(chunk, sourceId, NAME_REMOVED));
}

/** Adds to the list. Adding someone twice changes nothing. */
export const addPrints = (db: D1Database, prints: readonly string[]): D1PreparedStatement[] =>
  [...jsonChunks([...new Set(prints)].map((print) => [newId(), print]))].map((chunk) =>
    db.prepare("INSERT INTO forgotten (id, fingerprint) SELECT value ->> 0, value ->> 1 FROM json_each(?1) WHERE true ON CONFLICT (fingerprint) DO NOTHING").bind(chunk));
