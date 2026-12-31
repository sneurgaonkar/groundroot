// How the copy is set up. It has one row of its own among the connections, of a
// kind that no connector knows, so that nothing syncs from it. The key and the
// choices are encrypted together, for this row and this use alone: the code
// that reads from tools can't open them, and this file can't open theirs.
//
// What the row says:
// - writes_on: the copy is on.
// - write_secret_encrypted: the key and the choices. While the copy is off, it
//   is only there until our tables at Google are deleted.
// - allowed_actions: the tables that may be there right now.
// - id: the mark on the dataset. It is random, and stays when the copy is off.
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { accountEmail } from "../connectors/google/key.ts";
import { openSettings } from "../connectors/settings.ts";
import { projectOf } from "../connectors/warehouse/bigquery.ts";
import { decryptText, encryptText } from "../core/crypto.ts";
import type { Db } from "../db/index.ts";
import { sources } from "../db/schema.ts";
import type { CopyPlaceOf } from "./bigquery.ts";
import { COPY_PLACES, DATASET } from "./tables.ts";

export const COPY_KIND = "bigquery_copy";
const setup = z.object({ key: z.string(), dataset: z.string().regex(DATASET), location: z.enum(COPY_PLACES), people: z.boolean(), quotes: z.boolean() });
export type CopySetup = z.output<typeof setup>;
type Row = typeof sources.$inferSelect;
export type Copy = { row: Row; /** null when there is no key any more. */ setup: CopySetup | null };
type Secrets = Pick<Env, "ENCRYPTION_SECRET">;

const context = (id: string) => `source-copy:${id}`;
export const sealCopy = (env: Secrets, id: string, value: CopySetup): Promise<string> => encryptText(env.ENCRYPTION_SECRET, context(id), JSON.stringify(setup.parse(value)));

/** null before anyone has turned it on. */
export async function findCopy(db: Db): Promise<Row | null> {
  return (await db.select().from(sources).where(eq(sources.kind, COPY_KIND)).orderBy(sources.createdAt).limit(1))[0] ?? null;
}
export async function openCopy(env: Secrets, db: Db): Promise<Copy | null> {
  const row = await findCopy(db);
  if (!row) return null;
  return { row, setup: row.writeSecretEncrypted ? setup.parse(JSON.parse(await decryptText(env.ENCRYPTION_SECRET, context(row.id), row.writeSecretEncrypted))) : null };
}
/** Where a copy goes, with its key. */
export const placeOf = (id: string, { key, dataset, location }: CopySetup): CopyPlaceOf => ({ key, location, dataset, project: projectOf(key), mark: id });
/** As people know it from Google. */
export const labelOf = ({ project, dataset }: Pick<CopyPlaceOf, "project" | "dataset">): string => `${project}.${dataset}`;

/** The Google tools that read with a service account. */
const READERS = ["google_analytics", "search_console", "google_calendar", "google_ads", "bigquery"];
/** Whether a connection reads with this service account. It is about the account and not the key: every key of an account may do the same. */
export async function readsWith(env: Secrets, db: Db, email: string): Promise<boolean> {
  for (const row of await db.select().from(sources).where(and(inArray(sources.kind, READERS), ne(sources.route, "sample")))) {
    const { key, waiting } = await openSettings(env, row);
    if ([key, waiting?.key].some((one) => accountEmail(one) === email)) return true;
  }
  return false;
}
/** The other way round: whether the copy writes with this service account. */
export async function copiesWith(env: Secrets, db: Db, email: string | null): Promise<boolean> {
  const copy = email ? await openCopy(env, db) : null;
  return copy?.setup ? accountEmail(copy.setup.key) === email : false;
}

/** The copy is on, or our tables still have to be deleted. */
export const hasWork = (row: Row | null): row is Row => row !== null && row.writeSecretEncrypted !== null;
