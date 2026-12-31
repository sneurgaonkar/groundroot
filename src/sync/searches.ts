// Saves what search brought, week by week, and how many websites link to a page.
import type { LinkRecord, SearchRecord } from "../connectors/types.ts";
import { idFrom } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";
import { pageKey } from "../site/address.ts";
import { guardSearches } from "../your-data/forgotten.ts";

type Context = { env: Pick<Env, "DB" | "ENCRYPTION_SECRET">; sourceId: string; tool: string; now: Date };

/** `updated_at` always moves, because it tells which rows of a week the last read still had. */
export async function saveSearches({ env, sourceId, tool, now }: Context, records: readonly SearchRecord[]): Promise<D1PreparedStatement[]> {
  const rows = await Promise.all(records.map(async (one) => [await idFrom(env.ENCRYPTION_SECRET, "search_row", JSON.stringify([sourceId, one.weekStart, one.page, one.query])), one.weekStart, one.page, one.query, Number(one.isBrand), one.clicks, one.impressions, one.position, Number(one.isFinal)]));
  return [
    ...[...jsonChunks(rows)].map((chunk) => env.DB.prepare(`INSERT INTO search_rows (id, source_id, created_at, updated_at, week_start, page, query, is_brand, clicks, impressions, position, is_final)
      SELECT value ->> 0, ?2, ?3, ?3, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8 FROM json_each(?1) WHERE true
      ON CONFLICT (source_id, week_start, page, query) DO UPDATE SET updated_at = excluded.updated_at, is_brand = excluded.is_brand, clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position, is_final = excluded.is_final`).bind(chunk, sourceId, now.getTime())),
    ...(await guardSearches(env, tool, sourceId, [...new Set(records.map((one) => one.query).filter(Boolean))])),
  ];
}

/** Only for pages that the website itself lists. Their `updated_at` says when we last read the page, so it stays. */
export async function saveLinks({ env }: Context, records: readonly LinkRecord[]): Promise<D1PreparedStatement[]> {
  const { results } = await env.DB.prepare("SELECT id, url FROM site_pages").all<{ id: string; url: string }>();
  const found = new Map<string, LinkRecord>();
  // The same page can come with and without "www". The higher count is the one that has seen more.
  for (const one of records) { const key = pageKey(one.page), known = key && found.get(key); if (key && (!known || known.sites < one.sites)) found.set(key, one); }
  const rows = results.flatMap(({ id, url }) => { const one = found.get(pageKey(url) ?? ""); return one ? [[id, one.sites, one.on]] : []; });
  return [...jsonChunks(rows)].map((chunk) => env.DB.prepare("UPDATE site_pages SET links_in = j.value ->> 1, links_on = j.value ->> 2 FROM json_each(?1) j WHERE site_pages.id = j.value ->> 0").bind(chunk));
}
