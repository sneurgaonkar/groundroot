// Who is involved in the made-up company's deals, whose leads and companies
// they are, and the rules for a lead that nobody owns. It works on the finished
// rows, by their place in the list and never by chance, so no other answer of
// the sample moves. What Groundroot should find is in deal-people-key.ts.
import type { dealPeople, routingRules } from "../src/db/schema.ts";
import type { AccountListRows } from "./account-lists.ts";
import { addDays, daysBetween } from "./dates.ts";
import type { PersonRow, SampleRows } from "./generate.ts";

export type DealPeopleRows = { dealPeople: (typeof dealPeople.$inferInsert)[]; routingRules: (typeof routingRules.$inferInsert)[] };
type Made = Omit<SampleRows, keyof AccountListRows>;
type Rows = Omit<Made, keyof DealPeopleRows>;

const DAY = 86_400_000;
/** The first three are what these people say of themselves on calls. */
const TITLES = ["Office manager", "Owner", "Finance manager", "Operations lead", "Practice administrator"];
const SECOND = [{ title: "Chief financial officer", crmRole: "Budget holder" }, { title: "IT manager", crmRole: null }, { title: "Head nurse", crmRole: "End user" }];
const REGIONS = ["Midwest", "Northeast", "South", "West"];
/** So many contacts are added to open deals that would have only one. */
export const MORE_PEOPLE = 20;
/** So many open deals got a later close date twice, within one month. Numbers counts only moves to a later month, so none of its weeks change. */
const SLIPPED = 3;

/** `name`: a name that nobody else in the sample has. */
export function addDealPeople(rows: Rows, name: (n: number) => readonly [string, string]): Made {
  const place = (id: string) => Number(id.slice(id.lastIndexOf("_") + 1)) - 1;
  const contacts = rows.people.filter((one) => one.id.startsWith("smp_person_"));
  const contactsOf = (company: string) => contacts.filter((one) => one.companyId === company);
  const working = rows.deals.filter((deal) => deal.isOpen && place(deal.id) > 12);
  const added = working.filter((_, i) => i % 2 === 0).slice(0, MORE_PEOPLE).map((deal, i): PersonRow => {
    const company = rows.companies.find((one) => one.id === deal.companyId)!, [first, last] = name(500 + i), id = `smp_person_${String(301 + i).padStart(4, "0")}`;
    return { id, sourceId: company.sourceId, externalId: id.slice(4), companyId: company.id, name: `${first} ${last}`, email: `${first}.${last}@${company.domain}`.toLowerCase().replace(/[^a-z.@]/g, ""), isInternal: false };
  });
  const secondTitle = (i: number) => SECOND[i % SECOND.length]!;
  const people = [
    ...rows.people.map((one) => ({ ...one, jobTitle: !one.id.startsWith("smp_person_") ? null : place(one.id) < 220 ? TITLES[place(one.id) % TITLES.length]! : place(one.id) < 250 ? secondTitle(place(one.id)).title : null })),
    ...added.map((one, i) => ({ ...one, jobTitle: secondTitle(i).title })),
  ];
  const links = rows.deals.flatMap((deal) => {
    const own = [...contactsOf(deal.companyId!), ...added.filter((one) => one.companyId === deal.companyId)].filter((one) => place(one.id) < 250 || place(one.id) >= 300);
    return own.map((one, n) => ({ id: `${deal.id}_who_${n + 1}`, dealId: deal.id, personId: one.id, inCrm: true, crmRole: n === 0 ? null : secondTitle(place(one.id) < 250 ? place(one.id) : place(one.id) - 300).crmRole, role: null, setBy: null }));
  });

  const slipped = new Set(working.filter((deal) => Number(deal.closeDate!.slice(8)) >= 10 && !rows.dealEvents.some((one) => one.dealId === deal.id && one.field === "close_date" && one.oldValue)).slice(0, SLIPPED).map(({ id }) => id));
  const dealEvents = rows.dealEvents.flatMap((event) => {
    const deal = slipped.has(event.dealId) && event.field === "close_date" ? rows.deals.find((one) => one.id === event.dealId)! : null;
    return deal ? [{ ...event, newValue: addDays(deal.closeDate!, -8) }, ...[2, 4].map((weeks, n) => ({
      ...event, id: `${deal.id}_later_${n + 1}`, externalId: `${deal.externalId}_later_${n + 1}`, oldValue: addDays(deal.closeDate!, n === 0 ? -8 : -4), newValue: addDays(deal.closeDate!, n === 0 ? -4 : 0), happenedAt: new Date(event.happenedAt.getTime() + weeks * 7 * DAY),
    }))] : [event];
  }).sort((a, b) => (a.dealId === b.dealId && slipped.has(a.dealId) ? a.happenedAt.getTime() - b.happenedAt.getTime() : 0));

  const owners = rows.owners.map(({ id }) => id);
  const last = Math.max(...rows.leads.map((lead) => lead.createdOn.getTime()));
  const isNew = (lead: (typeof rows.leads)[number]) => !lead.createdByImport && daysBetween(lead.createdOn.toISOString().slice(0, 10), new Date(last).toISOString().slice(0, 10)) < 7;
  return {
    ...rows, people, dealEvents, dealPeople: links,
    companies: rows.companies.map((one, i) => ({ ...one, region: REGIONS[i % REGIONS.length]!, ownerId: rows.deals[i]?.ownerId ?? (i % 2 === 0 ? owners[i % owners.length]! : null) })),
    // Of last week's leads, every fourth is still without an owner.
    leads: rows.leads.map((lead, i) => ({ ...lead, ownerId: isNew(lead) && i % 4 === 0 ? null : owners[i % owners.length]! })),
    routingRules: ([
      { name: "Regional networks", conditionsJson: { segments: ["Regional network"] }, ownerIdsJson: [owners[0]!] },
      { name: "The West", conditionsJson: { regions: ["West"] }, ownerIdsJson: [owners[2]!] },
      { name: "Everyone else", conditionsJson: {}, ownerIdsJson: owners.slice(3, 6) },
    ] as Pick<(typeof routingRules.$inferInsert), "name" | "conditionsJson" | "ownerIdsJson">[]).map((rule, i) => ({ id: `smp_rule_${i + 1}`, position: i + 1, enabled: true, createdBy: null, ...rule })),
  };
}
