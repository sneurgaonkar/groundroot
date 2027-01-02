// The made-up company's two lists of companies to win. Who is on them follows
// from the finished rows and never from chance, so no other answer of the
// sample moves. What the lists should say is in account-lists-key.ts.
import type { accountListCompanies, accountLists, companyNews } from "../src/db/schema.ts";
import { companyNewsFor } from "./company-news.ts";
import type { SampleRows } from "./generate.ts";

export type AccountListRows = { accountLists: (typeof accountLists.$inferInsert)[]; accountListCompanies: (typeof accountListCompanies.$inferInsert)[]; companyNews: (typeof companyNews.$inferInsert)[] };
type Rows = Omit<SampleRows, keyof AccountListRows>;

export const WEST_LIST = "smp_list_1", NETWORK_LIST = "smp_list_2";
/** So many companies with an open deal are on the second list. */
const WORKING = 9;

/** `madeAt`: when somebody here made them. `visitedAt`: the last look for news about the second one. */
export function addAccountLists(rows: Rows, madeAt: Date, visitedAt: Date): SampleRows {
  const west = rows.companies.filter((one) => one.segment === "Clinic group" && one.region === "West" && one.employees! >= 150);
  const working = new Set(rows.deals.filter((deal) => deal.isOpen && !deal.deletedAt).map((deal) => deal.companyId));
  const networks = rows.companies.filter((one) => one.segment === "Regional network" || working.has(one.id)).slice(0, WORKING);
  const { companyNews, visits } = companyNewsFor(networks, visitedAt);
  const made = { createdAt: madeAt, updatedAt: madeAt, ownerId: null, createdBy: null, watchNews: false };
  return {
    ...rows, companyNews, outputs: [...rows.outputs, ...visits],
    accountLists: [
      { id: WEST_LIST, name: "Clinic groups in the West", ...made, filterJson: { segments: ["Clinic group"], regions: ["West"], minEmployees: 150, maxEmployees: null, ownerId: null, withoutDeal: false } },
      { id: NETWORK_LIST, name: "Worth a push this quarter", ...made, watchNews: true, filterJson: null },
    ],
    accountListCompanies: [[WEST_LIST, west], [NETWORK_LIST, networks]].flatMap(([listId, some]) => (some as typeof west).map((one) => ({ id: `${listId as string}_${one.id}`, createdAt: madeAt, updatedAt: madeAt, listId: listId as string, companyId: one.id, addedBy: null }))),
  };
}
