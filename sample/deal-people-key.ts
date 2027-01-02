// What Groundroot should find about the people in the made-up company's deals.
// Worked out from the rows in plain steps, without the code that it checks.
import type { DealRole } from "../src/core/api/accounts.ts";
import type { SampleRows } from "./generate.ts";

/** What each title in the sample means. Brain says that the operations lead signs the contract. */
export const ROLE_OF_TITLE: Record<string, DealRole> = {
  "Office manager": "uses", Owner: "decides", "Finance manager": "pays", "Operations lead": "decides", "Practice administrator": "uses",
  "Chief financial officer": "pays", "IT manager": "checks", "Head nurse": "uses",
};
/** The IDs of the customer's people in a deal. */
export function peopleInDeal(rows: SampleRows, dealId: string, now: Date): string[] {
  const deal = rows.deals.find((one) => one.id === dealId)!;
  const ids = new Set<string>();
  for (const one of rows.dealPeople) if (one.dealId === dealId) ids.add(one.personId);
  for (const one of rows.activities) if (one.dealId === dealId && one.personId && ["email", "call", "meeting"].includes(one.kind) && one.happenedAt <= now) ids.add(one.personId);
  return [...ids].filter((id) => rows.people.some((one) => one.id === id && !one.isInternal && one.companyId === deal.companyId)).sort();
}

const DAY = 86_400_000;
export type Risk = { deal: string; kinds: string[]; stay?: [longerThan: number, won: number] };
/** Every open deal with a reason to look at it, and its reasons in the order of the alphabet. `today` is the day in the workspace. */
export function dealsAtRisk(rows: SampleRows, today: string, now: Date): Risk[] {
  const eventsOf = (dealId: string) => rows.dealEvents.filter((one) => one.dealId === dealId).sort((a, b) => a.happenedAt.getTime() - b.happenedAt.getTime());
  const stagesOf = (dealId: string) => eventsOf(dealId).filter((one) => one.field === "stage");
  /** In whole days, for each stage of each pipeline that a won deal left again. */
  const stays = new Map<string, number[]>();
  for (const deal of rows.deals.filter((one) => one.isWon)) {
    const steps = stagesOf(deal.id), seen = new Map<string, number>();
    const note = (stage: string | null | undefined, from: Date, to: Date) => { if (stage) seen.set(stage, Math.max(seen.get(stage) ?? 0, Math.floor((to.getTime() - from.getTime()) / DAY))); };
    if (steps[0]) note(steps[0].oldValue, deal.createdOn, steps[0].happenedAt);
    steps.slice(1).forEach((step, i) => note(steps[i]!.newValue, steps[i]!.happenedAt, step.happenedAt));
    for (const [stage, days] of seen) stays.set(`${deal.pipelineId} ${stage}`, [...stays.get(`${deal.pipelineId} ${stage}`) ?? [], days]);
  }
  const competitors = rows.facts.filter((one) => one.type === "competitor").map((one) => (one.valueJson as { name: string }).name);
  return rows.deals.filter((deal) => deal.isOpen).flatMap((deal): Risk[] => {
    const events = eventsOf(deal.id), kinds: string[] = [];
    const calls = rows.calls.filter((one) => (one.dealId ? one.dealId === deal.id : one.companyId === deal.companyId) && one.consentConfirmed && one.startedAt >= deal.createdOn && one.startedAt <= now).map(({ id }) => id);
    const lines = new Set(rows.utterances.filter((one) => calls.includes(one.callId) && one.isCustomer).map(({ id }) => id));
    if (rows.quotes.some((one) => one.utteranceId && lines.has(one.utteranceId) && competitors.some((name) => one.text.includes(name)))) kinds.push("competitor");
    if (deal.closeDate! < today) kinds.push("late");
    if (events.filter((one) => one.field === "close_date" && one.oldValue && one.newValue! > one.oldValue).length >= 2) kinds.push("moved");
    const booked = rows.meetings.some((one) => one.companyId === deal.companyId && one.startsAt > now) || rows.activities.some((one) => one.kind === "meeting" && one.dealId === deal.id && one.happenedAt > now);
    if (!booked) kinds.push("no_meeting");
    if (peopleInDeal(rows, deal.id, now).length === 1) kinds.push("one_contact");
    const won = stays.get(`${deal.pipelineId} ${deal.stage}`) ?? [], days = Math.floor((now.getTime() - (stagesOf(deal.id).at(-1)?.happenedAt ?? deal.createdOn).getTime()) / DAY), shorter = won.filter((stay) => stay < days).length;
    const isSlow = won.length >= 5 && shorter / won.length >= 0.75;
    if (isSlow) kinds.push("slow");
    if (now.getTime() - (events.at(-1)?.happenedAt ?? deal.createdOn).getTime() >= 60 * DAY) kinds.push("stale");
    return kinds.length > 0 ? [{ deal: deal.id, kinds, ...(isSlow && { stay: [shorter, won.length] }) }] : [];
  });
}

/** Every lead of the last 30 days that nobody owns, newest first: what should be suggested, and who it may be. */
export function suggestionsFor(rows: SampleRows, now: Date): { lead: string; by: string; owners: string[] }[] {
  const nameOf = (id: string) => rows.owners.find((one) => one.id === id)!.name!;
  const [networks, west, everyone] = [rows.routingRules[0]!, rows.routingRules[1]!, rows.routingRules[2]!];
  return rows.leads.filter((one) => !one.ownerId && !one.createdByImport && one.createdOn <= now && now.getTime() - one.createdOn.getTime() <= 30 * DAY).sort((a, b) => b.createdOn.getTime() - a.createdOn.getTime() || (a.id < b.id ? -1 : 1)).map((lead) => {
    const company = rows.companies.find((one) => one.id === lead.companyId);
    if (company?.ownerId) return { lead: lead.id, by: "company", owners: [nameOf(company.ownerId)] };
    const rule = company?.segment === "Regional network" ? networks : company?.region === "West" ? west : everyone;
    return { lead: lead.id, by: rule.name, owners: rule.ownerIdsJson.map(nameOf) };
  });
}
