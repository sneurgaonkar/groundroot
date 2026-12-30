// Reads HubSpot page by page, the same way on both routes. It always lists and
// never searches: a search stops at 10,000 records, while a list has no end.
// The nightly sync reads the full list, so that limit never matters.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { companyRecord, contactRecord, dealRecord, type Connector, type ObjectName, type Page } from "../types.ts";
import { COMPANY_FIELDS, CONTACT_FIELDS, DEAL_FIELDS, DEAL_HISTORY, refOf, toCompany, toContact, toDeal, type DealContext } from "./map.ts";

export type HubspotObject = Exclude<ObjectName, "days">;
export type ListQuery = { limit: number; after?: string; properties: string[]; propertiesWithHistory?: string[]; associations?: string[] };
/** What a route has to be able to do. */
export type HubspotApi = {
  list(object: HubspotObject, query: ListQuery): Promise<unknown>;
  /** The answer to a search for one record, which says how many there are. */
  search(object: HubspotObject): Promise<unknown>;
  /** Stage names by ID, or null if this route can't ask. */
  stages(): Promise<ReadonlyMap<string, string> | null>;
};

const PAGE = 100;
// HubSpot refuses more than 50 at a time when it has to add their history.
const PAGE_WITH_HISTORY = 50;
const list = z.object({ results: z.array(z.unknown()), paging: z.object({ next: z.object({ after: z.union([z.string(), z.number()]).transform(String) }).optional() }).nullish() });
const total = z.object({ total: z.number().int().nonnegative() });

export function hubspotReads(db: Db, api: HubspotApi): Connector["read"] {
  // One sync reads many pages, and these don't change in between.
  let context: Promise<DealContext> | undefined;
  const dealContext = () => (context ??= (async () => {
    const [{ currency, timeZone }, stages] = await Promise.all([getWorkspace(db), api.stages()]);
    return { currency, timeZone, stages };
  })().catch((error: unknown) => {
    context = undefined;
    throw error;
  }));

  async function page<T>(object: HubspotObject, position: string | null, query: Omit<ListQuery, "after">, schema: z.ZodType<T>, make: (item: unknown) => object | null): Promise<Page<T>> {
    const answer = expectShape(list, await api.list(object, position ? { ...query, after: position } : query));
    const next = answer.paging?.next?.after ?? null;
    // The same place again would never end.
    if (next !== null && next === position) throw new AppError("tool_bad_answer");
    return { ...collect(answer.results, schema, make, refOf), next };
  }

  const reads = {
    "companies.page": ({ position }: { position: string | null }) => page("companies", position, { limit: PAGE, properties: COMPANY_FIELDS }, companyRecord, toCompany),
    "contacts.page": ({ position }: { position: string | null }) => page("contacts", position, { limit: PAGE, properties: CONTACT_FIELDS }, contactRecord, toContact),
    "deals.page": async ({ position }: { position: string | null }) => {
      const about = await dealContext();
      return page("deals", position, { limit: PAGE_WITH_HISTORY, properties: DEAL_FIELDS, propertiesWithHistory: DEAL_HISTORY, associations: ["companies"] }, dealRecord, (item) => toDeal(item, about));
    },
    count: async ({ object }: { object: ObjectName }) => (object === "days" ? null : expectShape(total, await api.search(object)).total),
  };
  return reader(reads);
}
