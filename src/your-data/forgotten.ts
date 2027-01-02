// The list of people who asked to be forgotten, and the one check that every
// way in uses. It holds one-way fingerprints, so it can say "this is one of
// them" and never who they are.
//
// A new way in, such as calls, asks isForgotten() or leaveOutForgotten() before it saves.
import { earlierIds } from "../connectors/types.ts";
import { fingerprint } from "../core/crypto.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";

type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
/** Tables where a record stays when a person in its name is forgotten, and comes in without that name from then on. */
export type Nameless = "companies" | "deals" | "meetings" | "owners" | "activities";
/** The column that holds the name. */
export const NAME_OF: Record<Nameless, string> = { companies: "name", deals: "name", meetings: "title", owners: "name", activities: "subject" };
/** Other words from the tool that can name someone. Once one of them did, they stay empty for that record. */
export const WORDS_OF = { companies: ["region", "extra_json"], deals: ["close_reason", "extra_json"], people: ["job_title"] } as const;
export type Wordy = keyof typeof WORDS_OF;
export const NAME_REMOVED = "Name removed";

/** Apart from the fingerprint in `people`, so the two lists can't be laid side by side. */
export const emailPrint = (secret: string, email: string): Promise<string> => fingerprint(secret, "forgotten.email", email.trim().toLowerCase());
/** A deleted call is on the list too, so that the next sync doesn't bring it back. By tool and not by source, because both ways to connect a tool, and a new connection to it, know a record by the same ID. */
export const recordPrint = (secret: string, tool: string, table: "contacts" | "calls" | "messages" | "signups" | "searches" | "activity_text" | Nameless | `${Wordy}_words`, externalId: string): Promise<string> => fingerprint(secret, "forgotten.record", JSON.stringify([tool, table, externalId]));

/** The same record under this tool, and under "Another CRM" if its file was uploaded there before the tool itself was connected. This tool comes first. */
const everyPrint = (secret: string, tool: string, table: "contacts" | Nameless | `${Wordy}_words`, externalId: string): Promise<string[]> =>
  Promise.all([recordPrint(secret, tool, table, externalId), ...earlierIds(tool, externalId).map((id) => recordPrint(secret, "other_crm", table, id))]);

/** mergedFrom: a merge gives a contact a new ID, which must not bring back someone who was forgotten under an old one. */
type Contact = { externalId: string; email: string | null; mergedFrom?: readonly string[] };
const contactPrints = async (secret: string, tool: string, { externalId, email, mergedFrom = [] }: Contact): Promise<string[]> =>
  [...(await Promise.all([externalId, ...mergedFrom].map((id) => everyPrint(secret, tool, "contacts", id)))).flat(), ...(email ? [await emailPrint(secret, email)] : [])];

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

/**
 * The same contacts without the ones on the list. One that is known only by email goes on it by the tool's ID too,
 * because that ID is all that the activity in a CRM says about them.
 */
export async function leaveOutForgotten<T extends Contact>({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, contacts: readonly T[]): Promise<T[]> {
  const prints = await Promise.all(contacts.map((one) => contactPrints(secret, tool, one)));
  const listed = await onTheList(DB, prints.flat());
  if (listed.size === 0) return [...contacts];
  const isListed = contacts.map((_, i) => prints[i]!.some((print) => listed.has(print)));
  const added = addPrints(DB, prints.filter((_, i) => isListed[i]).map(([byId]) => byId!).filter((print) => !listed.has(print)));
  if (added.length > 0) await DB.batch(added);
  return contacts.filter((_, i) => !isListed[i]);
}

type Activity = { externalId: string; contactExternalIds: readonly string[]; subject: string | null };
/** Activity with only someone on the list is left out. If others took part it stays, without them and without its subject, which may name them. */
export async function leaveOutTheirActivity<T extends Activity>({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, all: readonly T[]): Promise<T[]> {
  const ids = [...new Set(all.flatMap((one) => one.contactExternalIds))];
  const prints = await Promise.all(ids.map((id) => everyPrint(secret, tool, "contacts", id)));
  const listed = await onTheList(DB, prints.flat());
  const theirs = new Set(ids.filter((_, i) => prints[i]!.some((print) => listed.has(print))));
  return all.flatMap((one) => {
    const others = one.contactExternalIds.filter((id) => !theirs.has(id));
    if (others.length === one.contactExternalIds.length) return [one];
    return others.length === 0 ? [] : [{ ...one, contactExternalIds: others, subject: one.subject && NAME_REMOVED }];
  });
}

/** For the end of the batch that saves activity: someone may be forgotten between the check above and this batch. */
export async function guardActivity({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, sourceId: string, all: readonly Activity[]): Promise<D1PreparedStatement[]> {
  const rows = (await Promise.all(all.map(({ externalId, contactExternalIds }) => Promise.all(contactExternalIds.map(async (id) => (await everyPrint(secret, tool, "contacts", id)).map((print) => [externalId, print])))))).flat(2);
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare("DELETE FROM activities WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)").bind(chunk, sourceId));
}

/** For the end of the batch that saves owners. A colleague can ask to be forgotten too. Their deals stay, with an owner without a name. */
export async function guardOwners({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, sourceId: string, all: readonly { externalId: string; email: string | null }[]): Promise<D1PreparedStatement[]> {
  const rows = (await Promise.all(all.map(async ({ externalId, email }) => [[externalId, await recordPrint(secret, tool, "owners", externalId)], ...(email ? [[externalId, await emailPrint(secret, email)]] : [])]))).flat();
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare("UPDATE owners SET name = ?3, email_hash = NULL WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)").bind(chunk, sourceId, NAME_REMOVED));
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
  const rows = (await Promise.all(externalIds.map(async (externalId) => (await everyPrint(secret, tool, table, externalId)).map((print) => [externalId, print])))).flat();
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare(`UPDATE ${table} SET ${NAME_OF[table]} = ?3 WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)`).bind(chunk, sourceId, NAME_REMOVED));
}

/** The same for the other words of a company, a deal or a person. */
export async function guardWords({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, table: Wordy, sourceId: string, externalIds: readonly string[]): Promise<D1PreparedStatement[]> {
  const rows = (await Promise.all(externalIds.map(async (externalId) => (await everyPrint(secret, tool, `${table}_words`, externalId)).map((print) => [externalId, print])))).flat();
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare(`UPDATE ${table} SET ${WORDS_OF[table].map((column) => `${column} = NULL`).join(", ")} WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)`).bind(chunk, sourceId));
}

/** For the end of the batch that saves searches: one that was deleted because it named someone doesn't come back. */
export async function guardSearches({ DB, ENCRYPTION_SECRET: secret }: Keys, tool: string, sourceId: string, searches: readonly string[]): Promise<D1PreparedStatement[]> {
  const rows = await Promise.all(searches.map(async (one) => [one, await recordPrint(secret, tool, "searches", one)]));
  return [...jsonChunks(rows)].map((chunk) =>
    DB.prepare("DELETE FROM search_rows WHERE source_id = ?2 AND query IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)").bind(chunk, sourceId));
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
