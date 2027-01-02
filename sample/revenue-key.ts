// What the Revenue report should show for the sample. For tests only. Worked
// out from the finished rows, one customer at a time, and not with the app's
// own queries.
import type { SampleRows } from "./generate.ts";
import { localDay } from "./dates.ts";

type Month = { start: number; new: number; grown: number; shrunk: number; lost: number; end: number; billed: number; paid: number };
const before = (month: string) => { const at = new Date(`${month}-15T00:00:00Z`); at.setUTCMonth(at.getUTCMonth() - 1); return at.toISOString().slice(0, 7); };
/** The whole months before the one that today is in, the last one first. */
export function lastMonths(today: string, count: number): string[] { const found = [before(today.slice(0, 7))]; while (found.length < count) found.push(before(found.at(-1)!)); return found; }

/** One month in one currency. The company stands for the customer. */
export function revenueKey(rows: SampleRows, month: string, currency: string): Month {
  const paid = (when: string) => { const found = new Map<string, number>(); for (const row of rows.revenueMonths) if (row.month === when && row.currency === currency && row.recurring > 0) found.set(row.companyId!, (found.get(row.companyId!) ?? 0) + row.recurring); return found; };
  const now = paid(month), then = paid(before(month)), key: Month = { start: 0, new: 0, grown: 0, shrunk: 0, lost: 0, end: 0, billed: 0, paid: 0 };
  for (const company of new Set([...now.keys(), ...then.keys()])) {
    const a = then.get(company) ?? 0, b = now.get(company) ?? 0;
    key.start += a; key.end += b;
    if (a === 0) key.new += b; else if (b === 0) key.lost += a; else if (b > a) key.grown += b - a; else key.shrunk += a - b;
  }
  for (const row of rows.revenueMonths) if (row.month === month && row.currency === currency) { key.billed += row.billed; key.paid += row.paid; }
  return key;
}

/** Which companies were won by the end of a month and never billed in any currency until then, although 30 days went by. */
export function notBilledKey(rows: SampleRows, until: string, timeZone: string): string[] {
  const billed = new Set(rows.revenueMonths.filter((row) => row.billed > 0 && row.month <= until).map((row) => row.companyId));
  const end = new Date(`${until}-28T00:00:00Z`); while (localDay(end, timeZone).slice(0, 7) <= until) end.setTime(end.getTime() + 60_000);
  return rows.deals.filter((deal) => deal.isWon && deal.currency === "USD" && deal.closedAt!.getTime() < end.getTime() - 30 * 86_400_000 && !billed.has(deal.companyId!)).map((deal) => deal.companyId!).sort();
}
