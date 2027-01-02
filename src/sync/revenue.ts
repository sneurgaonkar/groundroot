// What customers pay. Two kinds of rows share the table of months, and every
// reader adds them up by customer, month and currency: what one subscription
// brought in a month, and what one invoice came to. So each can be saved again
// without knowing the others.
//
// A billing tool says what a subscription brings today, and not what it brought
// back then. So a month that is over keeps what we saw while it ran, and only
// the months before the first sync are filled with today's amount.
import { matchCompanies } from "../connectors/company-match.ts";
import { REVENUE_MONTHS, type InvoiceRecord, type SubscriptionRecord } from "../connectors/types.ts";
import { fingerprint } from "../core/crypto.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, markSeen, saveRows } from "../db/bulk.ts";
import { revenueMonths, SAMPLE_PREFIX, subscriptions } from "../db/schema.ts";
import type { SaveContext } from "./save.ts";

export const monthOf = (day: string): string => day.slice(0, 7);
/** `count` may be less than zero. */
export function addMonths(month: string, count: number): string {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
}
/** The months from one to another, both included. Empty if the last one is before the first. */
export function monthsFrom(first: string, last: string): string[] {
  const months: string[] = [];
  for (let month = first; month <= last; month = addMonths(month, 1)) months.push(month);
  return months;
}
export const invoiceRow = (id: string): string => `inv:${id}`;
export const subscriptionRow = (id: string, month: string): string => `mrr:${id}:${month}`;

/** A file may use someone's address as the customer's ID. Then only a fingerprint is kept, which still tells one customer from another. */
const refOf = async ({ env, tool }: SaveContext, ref: string): Promise<string> => (ref.includes("@") ? fingerprint(env.ENCRYPTION_SECRET, "billing.customer", JSON.stringify([tool, ref.trim().toLowerCase()])) : ref);
const once = <T extends { externalId: string }>(records: readonly T[]): T[] => [...new Map(records.map((one) => [one.externalId, one])).values()];

/** By the customer's email. The address is used here and then gone. A real customer never belongs to the sample company. */
async function companiesOf({ env: { DB }, ownDomains }: SaveContext, all: readonly { email: string | null }[]): Promise<(string | null)[]> {
  return (await matchCompanies(DB, all.map(({ email }) => (email ? [email] : [])), ownDomains)).map((id) => (id?.startsWith(SAMPLE_PREFIX) ? null : id));
}

type Saved = { external_id: string; status: SubscriptionRecord["status"]; started_on: string; updated_at: number };

export async function saveSubscriptions(context: SaveContext, records: readonly SubscriptionRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB }, sourceId, now } = context, all = once(records), ids = all.map((one) => one.externalId);
  const zone = (await DB.prepare("SELECT time_zone FROM workspace LIMIT 1").first<string>("time_zone")) ?? "UTC", today = localDay(now, zone), thisMonth = monthOf(today), oldest = addMonths(thisMonth, 1 - REVENUE_MONTHS);
  const [companyIds, refs, saved] = await Promise.all([companiesOf(context, all), Promise.all(all.map((one) => refOf(context, one.customerRef))), readSaved(DB, sourceId, ids)]);
  const rows = all.map(({ email: _email, paysFrom: _from, customerRef: _ref, externalId, ...one }, i) => ({ id: newId(), sourceId, externalId, updatedAt: now, customerRef: refs[i]!, companyId: companyIds[i]!, ...one }));
  const closes = new Map<string, number>();
  const closeOf = (month: string) => { let at = closes.get(month); if (at === undefined) closes.set(month, (at = instantOf(`${addMonths(month, 1)}-01`, "00:00", zone).getTime())); return at; };
  const months: unknown[] = [], kept: unknown[] = [];
  all.forEach((one, i) => {
    const before = saved.get(one.externalId), first = one.paysFrom && monthOf(one.paysFrom);
    // At the end of the month in which it ends it brings nothing any more.
    const last = first === null ? null : one.status === "paused" ? addMonths(thisMonth, -1) : one.endedOn && one.endedOn <= today ? addMonths(monthOf(one.endedOn), -1) : thisMonth;
    kept.push([subscriptionRow(one.externalId, first ?? "0000-00"), first === null || last === null ? "" : subscriptionRow(one.externalId, last), `mrr:${one.externalId}:`, companyIds[i]!, refs[i]!]);
    if (first === null || last === null) return;
    // New to us, or with another start than before: from the start on. Else only what came since the last look, and nothing of the time it was paused.
    const since = !before || before.started_on !== one.startedOn ? oldest : before.status === "paused" ? thisMonth : monthOf(localDay(new Date(before.updated_at), zone));
    for (const month of monthsFrom([first, since, oldest].sort().at(-1)!, last)) months.push([newId(), subscriptionRow(one.externalId, month), refs[i]!, companyIds[i]!, month, one.currency, one.monthlyAmount, closeOf(month)]);
  });
  return [
    ...markSeen(DB, subscriptions, sourceId, ids, now), ...saveRows(DB, subscriptions, rows),
    // Months before it started or after it ended: the tool knows better now.
    ...[...jsonChunks(kept)].map((chunk) => DB.prepare(`DELETE FROM revenue_months WHERE id IN (SELECT r.id FROM json_each(?2) j JOIN revenue_months r ON r.source_id = ?1 AND r.external_id >= j.value ->> 2 AND r.external_id < (j.value ->> 2) || ':' AND length(r.external_id) = length(j.value ->> 2) + 7
      WHERE (j.value ->> 1 = '' OR r.external_id < j.value ->> 0 OR r.external_id > j.value ->> 1))`).bind(sourceId, chunk)),
    // A month that we looked at after it was over stays as it is. updated_at is set each time, because it says when we last looked.
    ...[...jsonChunks(months)].map((chunk) => DB.prepare(`INSERT INTO revenue_months (id, source_id, external_id, updated_at, customer_ref, company_id, month, currency, recurring, billed, paid)
      SELECT j.value ->> 0, ?1, j.value ->> 1, ?3, j.value ->> 2, j.value ->> 3, j.value ->> 4, j.value ->> 5, j.value ->> 6, 0, 0 FROM json_each(?2) j
      WHERE NOT EXISTS (SELECT 1 FROM revenue_months r WHERE r.source_id = ?1 AND r.external_id = j.value ->> 1 AND r.updated_at >= j.value ->> 7)
      ON CONFLICT (source_id, external_id) DO UPDATE SET recurring = excluded.recurring, currency = excluded.currency, updated_at = excluded.updated_at`).bind(sourceId, chunk, now.getTime())),
    // Whose it is can become clear later, and then it is true for the past too.
    ...[...jsonChunks(kept)].map((chunk) => DB.prepare(`UPDATE revenue_months SET company_id = k.company, customer_ref = k.ref FROM (SELECT r.id, j.value ->> 3 AS company, j.value ->> 4 AS ref FROM json_each(?2) j
      JOIN revenue_months r ON r.source_id = ?1 AND r.external_id >= j.value ->> 2 AND r.external_id < (j.value ->> 2) || ':' AND length(r.external_id) = length(j.value ->> 2) + 7 WHERE (r.company_id, r.customer_ref) IS NOT (j.value ->> 3, j.value ->> 4)) k WHERE revenue_months.id = k.id`).bind(sourceId, chunk)),
  ];
}

export async function saveInvoices(context: SaveContext, records: readonly InvoiceRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB }, sourceId, now } = context, all = once(records);
  const [companyIds, refs] = await Promise.all([companiesOf(context, all), Promise.all(all.map((one) => refOf(context, one.customerRef)))]);
  // An invoice may have no address where the customer's subscription has one.
  const known = new Map<string, string>();
  for (const chunk of jsonChunks([...new Set(refs.filter((_, i) => companyIds[i] === null))])) {
    const { results } = await DB.prepare("SELECT customer_ref AS ref, max(company_id) AS company FROM subscriptions WHERE source_id = ?1 AND company_id IS NOT NULL AND customer_ref IN (SELECT value FROM json_each(?2)) GROUP BY customer_ref HAVING count(DISTINCT company_id) = 1").bind(sourceId, chunk).all<{ ref: string; company: string }>();
    for (const { ref, company } of results) known.set(ref, company);
  }
  const rows = all.map(({ externalId, month, currency, billed, paid }, i) => ({
    id: newId(), sourceId, externalId: invoiceRow(externalId), updatedAt: now, customerRef: refs[i]!, companyId: companyIds[i] ?? known.get(refs[i]!) ?? null, month, currency, recurring: 0, billed, paid,
  }));
  return [...markSeen(DB, revenueMonths, sourceId, rows.map((row) => row.externalId), now), ...saveRows(DB, revenueMonths, rows)];
}

/** What a subscription that is gone at the tool brought goes with it. A statement that hasn't run. */
export const dropLostMonths = (DB: D1Database, sourceId: string): D1PreparedStatement =>
  DB.prepare("DELETE FROM revenue_months WHERE source_id = ?1 AND external_id GLOB 'mrr:*' AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.source_id = ?1 AND s.external_id = substr(revenue_months.external_id, 5, length(revenue_months.external_id) - 12))").bind(sourceId);

async function readSaved(db: D1Database, sourceId: string, ids: readonly string[]): Promise<Map<string, Saved>> {
  const found = new Map<string, Saved>();
  for (const chunk of jsonChunks(ids)) {
    const { results } = await db.prepare("SELECT external_id, status, started_on, updated_at FROM subscriptions WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))").bind(sourceId, chunk).all<Saved>();
    for (const row of results) found.set(row.external_id, row);
  }
  return found;
}
