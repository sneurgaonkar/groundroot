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
