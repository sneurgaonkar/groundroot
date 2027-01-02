// What the sample company's customers pay, and when their contracts renew.
// Everything follows from a deal's place in the list or is written down here,
// so no other number of the sample moves. Planted are: two won deals that
// nobody billed, one that was billed in another currency, one customer who
// bought more than the deal says, and contracts without a renewal date.
import type { companies, deals, revenueMonths, subscriptions } from "../src/db/schema.ts";
import { addDays, localDay } from "./dates.ts";

type Company = typeof companies.$inferInsert;
type Parts = { deals: (typeof deals.$inferInsert)[]; companies: Company[]; today: string; timeZone: string; sourceId: string };
export type RevenueRows = { subscriptions: (typeof subscriptions.$inferInsert)[]; revenueMonths: (typeof revenueMonths.$inferInsert)[] };

const companyId = (n: number) => `smp_company_${String(n).padStart(4, "0")}`;
/** Won more than a month ago, and no invoice was ever sent. */
export const NOT_BILLED = [21, 68].map(companyId);
/** The deal is in dollars, and the invoices are in Canadian dollars. */
export const OTHER_CURRENCY = companyId(74);
/** Added a second site after the yearly invoice. */
export const BOUGHT_MORE = companyId(44);
/** They signed for six months first. So their renewals are the next to come. */
export const SIX_MONTHS = [17, 33, 35, 36, 44, 56].map(companyId);
/** Nobody has written down when these renew. */
export const NO_RENEWAL_DATE = [28, 65, 184, 190].map(companyId);
/** They left, and pay nothing any more. */
export const LEFT = [43, 183, 187].map(companyId);

/** What someone pays from a number of months ago on, in whole dollars. 0 is the month of today. */
type Steps = readonly (readonly [monthsAgo: number, dollars: number])[];
type Old = { company: number; /** Days until the contract renews. It began whole years before. */ renewsIn: number; years: number; steps: Steps; currency?: string; yearly?: true; late?: true };
/** They came long before the CRM did, so there is no deal for them. Steps go far enough back for a year of history. */
const OLD: readonly Old[] = [
  { company: 181, renewsIn: 18, years: 1, steps: [[30, 1_150]] },
  { company: 182, renewsIn: 41, years: 2, steps: [[30, 2_200], [9, 2_600], [3, 3_100]] },
  { company: 183, renewsIn: 120, years: 1, steps: [[30, 980], [2, 0]] },
  { company: 184, renewsIn: 75, years: 2, steps: [[30, 1_500]], yearly: true },
  { company: 185, renewsIn: 26, years: 1, steps: [[30, 420]], late: true },
  { company: 186, renewsIn: 150, years: 2, steps: [[30, 1_900], [4, 1_400]] },
  { company: 187, renewsIn: 200, years: 2, steps: [[30, 1_650], [6, 0]] },
  { company: 188, renewsIn: 84, years: 1, steps: [[30, 390], [7, 460]], currency: "CAD" },
  { company: 189, renewsIn: 230, years: 1, steps: [[30, 510]], currency: "CAD", yearly: true },
  { company: 190, renewsIn: 96, years: 1, steps: [[30, 360], [5, 480]] },
];

const months = (month: string, count: number) => { const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + count; return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`; };
/** The same day so many months later, or the last day of a shorter month. */
export const sameDay = (day: string, count: number): string => { const month = months(day.slice(0, 7), count), last = addDays(`${months(month, 1)}-01`, -1); return Number(day.slice(8)) > Number(last.slice(8)) ? last : `${month}-${day.slice(8)}`; };

export function addRevenue({ deals, companies, today, timeZone, sourceId }: Parts): RevenueRows {
  const now = today.slice(0, 7), found: RevenueRows = { subscriptions: [], revenueMonths: [] };
  let invoices = 0;
  for (const company of companies) { company.contractStartsOn = null; company.renewsOn = null; }
  const row = (key: string, customer: string, company: string, month: string, currency: string, amounts: { recurring?: number; billed?: number; paid?: number }) =>
    found.revenueMonths.push({ id: `smp_revenue_${key}`, sourceId, externalId: key, customerRef: customer, companyId: company, month, currency, recurring: 0, billed: 0, paid: 0, ...amounts });
  const invoice = (customer: string, company: string, month: string, currency: string, amount: number, paid: boolean) => row(`inv_${String(++invoices).padStart(4, "0")}`, customer, company, month, currency, { billed: amount, paid: paid ? amount : 0 });

  /** One subscription, the months it brought something in and its invoices. Amounts are in minor units. */
  const add = ({ company, started, renews, steps, currency, every, late }: { company: string; started: string; renews: string; steps: { from: string; amount: number }[]; currency: string; /** How many months an invoice is for. */ every: number; late: boolean }) => {
    const n = found.subscriptions.length + 1, key = String(n).padStart(3, "0"), customer = `cus_sample_${key}`, first = started.slice(0, 7);
    const at = (month: string) => steps.findLast((one) => one.from <= month)?.amount ?? 0, left = steps.find((one) => one.amount === 0)?.from ?? null;
    const last = steps.findLast((one) => one.amount > 0)!.amount;
    found.subscriptions.push({
      id: `smp_subscription_${key}`, sourceId, externalId: `sub_${key}`, customerRef: customer, companyId: company, product: last >= 150_000 ? "Quillmere Plus" : "Quillmere Basic",
      status: left ? "ended" : late ? "late" : "active", monthlyAmount: last, currency, startedOn: started, renewsOn: left ? null : renews, endedOn: left && `${left}-01`,
    });
    for (let month = [first, months(now, -15)].sort()[1]!; month <= now; month = months(month, 1)) {
      const amount = at(month), age = (Number(month.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(first.slice(5));
      if (amount > 0) row(`mrr_${key}_${month}`, customer, company, month, currency, { recurring: amount });
      // A longer contract is paid up front, and what is added in between is billed for the rest of it.
      if (amount > 0 && age % every === 0) invoice(customer, company, month, currency, amount * every, !(late && month >= months(now, -1)));
      else if (every > 1 && amount > at(months(month, -1))) invoice(customer, company, month, currency, (amount - at(months(month, -1))) * (every - (age % every)), true);
    }
  };
  const renewal = (company: string, started: string, renews: string) => {
    const one = companies.find(({ id }) => id === company)!;
    one.contractStartsOn = started;
    one.renewsOn = NO_RENEWAL_DATE.includes(company) ? null : renews;
  };

  for (const { company, renewsIn, years, steps, currency = "USD", yearly, late } of OLD) {
    const id = companyId(company), renews = addDays(today, renewsIn), started = sameDay(renews, -12 * years);
    if (!LEFT.includes(id)) renewal(id, started, renews);
    add({ company: id, started, renews, steps: steps.map(([ago, dollars]) => ({ from: months(now, -ago), amount: dollars * 100 })), currency, every: yearly ? 12 : 1, late: !!late });
  }
  const won = deals.filter((deal) => deal.isWon).sort((a, b) => a.closedAt!.getTime() - b.closedAt!.getTime() || (a.id! < b.id! ? -1 : 1));
  won.forEach((deal, i) => {
    const id = deal.companyId!, started = addDays(localDay(deal.closedAt!, timeZone), 3), long = SIX_MONTHS.includes(id) ? 6 : 12, renews = sameDay(started, long), monthly = Math.round(deal.amount! / long);
    if (!LEFT.includes(id)) renewal(id, started, renews);
    if (NOT_BILLED.includes(id) || started > today) return;
    const from = started.slice(0, 7), steps = [{ from, amount: id === OTHER_CURRENCY ? Math.round(monthly * 1.35) : monthly }];
    if (id === BOUGHT_MORE) steps.push({ from: months(from, 2), amount: Math.round(monthly * 1.5) });
    if (LEFT.includes(id)) steps.push({ from: months(from, 3), amount: 0 });
    // Every third one pays by the month.
    add({ company: id, started, renews, steps, currency: id === OTHER_CURRENCY ? "CAD" : "USD", every: id !== BOUGHT_MORE && (i % 3 === 2 || LEFT.includes(id)) ? 1 : long, late: i % 11 === 7 });
  });
  return found;
}
