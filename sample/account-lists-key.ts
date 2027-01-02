// What Groundroot should say about the made-up company's lists, worked out
// from the rows in plain steps, without the code that it checks.
import { addDays, localDay, mondayOf } from "./dates.ts";
import type { SampleRows } from "./generate.ts";

const onList = (rows: SampleRows, listId: string) => rows.accountListCompanies.filter((one) => one.listId === listId).map((one) => one.companyId);
const OFF = ["canceled", "cancelled", "rescheduled", "no show"];
const NOTICE = /^\s*(accepted|declined|tentative|tentatively accepted|invitation|updated invitation|canceled|cancelled|canceled event|cancelled event|new time proposed|proposed new time|notification|automatic reply|auto-reply|autoreply|out of office):/i;

export type ListRow = { id: string; people: number; lastContact: string | null; meetings: number; openDeals: number; openValue: number };
/** One line for each company of a list, over the twelve weeks that end with this one. */
export function listRows(rows: SampleRows, listId: string, now: Date, zone: string): ListRow[] {
  const from = addDays(mondayOf(localDay(now, zone)), -77), dayOf = (at: Date) => localDay(at, zone);
  return onList(rows, listId).map((id) => {
    const acts = rows.activities.filter((one) => one.companyId === id && one.happenedAt <= now && !OFF.includes((one.outcome ?? "").toLowerCase()));
    const met = new Set([...rows.meetings.filter((one) => one.companyId === id && one.startsAt <= now).map((one) => one.startsAt.getTime()), ...acts.filter((one) => one.kind === "meeting").map((one) => one.happenedAt.getTime())]);
    const touched = [...met, ...acts.filter((one) => one.kind === "call" || (one.kind === "email" && !NOTICE.test(one.subject ?? ""))).map((one) => one.happenedAt.getTime()), ...rows.calls.filter((one) => one.companyId === id && one.startedAt <= now).map((one) => one.startedAt.getTime())];
    const open = rows.deals.filter((one) => one.companyId === id && one.isOpen && !one.deletedAt);
    return {
      id, people: rows.people.filter((one) => one.companyId === id && !one.isInternal).length, lastContact: touched.length > 0 ? dayOf(new Date(Math.max(...touched))) : null,
      meetings: [...met].filter((at) => dayOf(new Date(at)) >= from).length, openDeals: open.length, openValue: open.reduce((sum, one) => sum + (one.amount ?? 0), 0),
    };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

const sizeOf = (staff: number) => (staff < 50 ? "Under 50 people" : staff < 100 ? "50 to 99 people" : staff < 250 ? "100 to 249 people" : staff < 1000 ? "250 to 999 people" : "1,000 people or more");
export type Traits = { industry: string | null; size: string | null; source: string | null };
/** What the rows say about one company. */
export function traitsOf(rows: SampleRows, id: string): Traits {
  const company = rows.companies.find((one) => one.id === id)!;
  const first = rows.leads.filter((one) => one.companyId === id && !one.createdByImport && one.source).sort((a, b) => a.createdOn.getTime() - b.createdOn.getTime() || (a.id < b.id ? -1 : 1))[0];
  const deal = rows.deals.filter((one) => one.companyId === id && one.source).sort((a, b) => a.createdOn.getTime() - b.createdOn.getTime())[0];
  return { industry: company.segment ?? null, size: company.employees ? sizeOf(company.employees) : null, source: first?.source ?? deal?.source ?? null };
}
export const wonCompanies = (rows: SampleRows): string[] => [...new Set(rows.deals.filter((one) => one.isWon && one.companyId).map((one) => one.companyId!))];
export const hadDeal = (rows: SampleRows, id: string): boolean => rows.deals.some((one) => one.companyId === id);
