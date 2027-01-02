// Saves support tickets. Each one is matched with a company of the CRM by its
// website, or by its name if that is written the same way. What the company was
// found by isn't kept with the ticket.
import { matchCompanies } from "../connectors/company-match.ts";
import type { TicketRecord } from "../connectors/types.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, markSeen, saveRows } from "../db/bulk.ts";
import { tickets } from "../db/schema.ts";
import type { SaveContext } from "./save.ts";

/** As SQLite's lower() does it: only the letters A to Z. */
const small = (name: string): string => name.trim().replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());

/** The one company with each name. Two with the same name are none, because nothing says which is meant. */
async function byName(db: D1Database, names: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const chunk of jsonChunks([...new Set(names)])) {
    const { results } = await db.prepare("SELECT lower(trim(name)) AS name, min(id) AS id FROM companies WHERE lower(trim(name)) IN (SELECT value FROM json_each(?1)) GROUP BY lower(trim(name)) HAVING count(*) = 1").bind(chunk).all<{ name: string; id: string }>();
    for (const { name, id } of results) found.set(name, id);
  }
  return found;
}

export async function saveTickets({ env: { DB }, sourceId, ownDomains, now }: SaveContext, records: readonly TicketRecord[]): Promise<D1PreparedStatement[]> {
  const all = [...new Map(records.map((one) => [one.externalId, one])).values()];
  const byDomain = await matchCompanies(DB, all.map(({ domain }) => (domain ? [`@${domain}`] : [])), ownDomains);
  const named = await byName(DB, all.flatMap(({ companyName }, i) => (byDomain[i] || !companyName ? [] : [small(companyName)])));
  const rows = all.map(({ externalId, openedAt, closedAt, state, isUrgent, topic, companyName }, i) => ({
    id: newId(), sourceId, externalId, updatedAt: now, companyId: byDomain[i] ?? (companyName ? named.get(small(companyName)) ?? null : null),
    openedAt: new Date(openedAt), closedAt: closedAt === null ? null : new Date(closedAt), state, isUrgent, topic,
  }));
  return [...markSeen(DB, tickets, sourceId, rows.map((row) => row.externalId), now), ...saveRows(DB, tickets, rows)];
}
