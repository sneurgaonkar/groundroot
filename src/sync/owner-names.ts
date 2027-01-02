// A file knows an owner only by name. Here the name becomes an owner of the same
// source: the one who is known under it, or a new one.
import { fingerprint } from "../core/crypto.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, saveRows } from "../db/bulk.ts";
import { owners } from "../db/schema.ts";
import { guardOwners } from "../your-data/forgotten.ts";
import type { SaveContext } from "./save.ts";

type Owned = { ownerExternalId?: string | null | undefined; ownerName?: string | null | undefined };
const plain = (name: string) => name.trim().toLowerCase();

/** `refOf` gives an owner's ID, null for none, and undefined if the record doesn't say. `save` goes before the rows that point to the owners. */
export async function ownersByName({ env, sourceId, tool, now }: SaveContext, records: readonly Owned[]): Promise<{ refOf: (one: Owned) => string | null | undefined; save: D1PreparedStatement[] }> {
  const names = new Map(records.flatMap(({ ownerName }) => (ownerName ? [[plain(ownerName), ownerName.trim()]] : [])));
  if (names.size === 0) return { refOf: (one) => (one.ownerExternalId === undefined ? one.ownerName as null | undefined : one.ownerExternalId), save: [] };
  // The tool's own owner comes first, if the tool was connected before.
  const known = new Map<string, string>();
  for (const chunk of jsonChunks([...names.keys()])) {
    const { results } = await env.DB.prepare("SELECT external_id AS id, lower(trim(name)) AS name FROM owners WHERE source_id = ?1 AND external_id NOT GLOB 'name:*' AND lower(trim(name)) IN (SELECT value FROM json_each(?2)) ORDER BY is_active, external_id DESC").bind(sourceId, chunk).all<{ id: string; name: string }>();
    for (const { id, name } of results) known.set(name, id);
  }
  // A one-way fingerprint, so that an ID never holds a name, and the same name always gets the same one.
  const added = await Promise.all([...names].filter(([key]) => !known.has(key)).map(async ([key, name]) => ({ id: newId(), sourceId, externalId: `name:${await fingerprint(env.ENCRYPTION_SECRET, "owner.name", key)}`, name, isActive: true, updatedAt: now, key })));
  for (const { key, externalId } of added) known.set(key, externalId);
  return {
    refOf: (one) => (one.ownerName ? known.get(plain(one.ownerName))! : one.ownerExternalId === undefined ? one.ownerName as null | undefined : one.ownerExternalId),
    save: added.length === 0 ? [] : [...saveRows(env.DB, owners, added.map(({ key: _key, ...row }) => row)), ...(await guardOwners(env, tool, sourceId, added.map(({ externalId }) => ({ externalId, email: null }))))],
  };
}
