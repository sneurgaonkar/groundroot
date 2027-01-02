// Reads HubSpot page by page. Records are always listed and never searched: a
// search stops at 10,000 records, while a list has no end. The exceptions are
// activity, in activity.ts, and the few contacts who are new since last night.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { companyRecord, contactRecord, dealRecord, type Connector, type ContactRecord, type ObjectName, type Page } from "../types.ts";
import { activityReads, type ActivityPath } from "./activity.ts";
import { ownFields, rawOf, wordsBehind } from "./own.ts";
import { offered, pickedFields, pickedLack, withPicked, type FieldObject, type SyncRules } from "../sync-rules.ts";
import { formsPage, ownersPage, pipelinesOf, pipelinesPage } from "./lists.ts";
import { COMPANY_FIELDS, CONTACT_FIELDS, DEAL_FIELDS, DEAL_HISTORY, peopleIn, refOf, roleOf, toCompany, toContact, toDeal, type DealContext } from "./map.ts";

export type HubspotObject = "companies" | "contacts" | "deals";
export type ListQuery = { limit: number; after?: string; properties: string[]; propertiesWithHistory?: string[]; associations?: string[] };
/** What it needs from HubSpot. */
export type HubspotApi = {
  list(object: HubspotObject, query: ListQuery): Promise<unknown>;
  /** The answer to a search for one record, which says how many there are. */
  search(object: HubspotObject): Promise<unknown>;
  /** A search for contacts who are new. The question names the fields it wants. */
  newContacts(question: object): Promise<unknown>;
  /** What fields these records have. No record is in the answer. */
  fields(object: FieldObject): Promise<unknown>;
  /** All pipelines for deals with their stages. */
  pipelines(): Promise<unknown>;
  /** The buying role of these contacts, and nothing else of them. */
  roles(ids: readonly string[]): Promise<unknown>;
  owners(query: Record<string, string>): Promise<unknown>;
  forms(query: Record<string, string>): Promise<unknown>;
  /** A search in one kind of activity. The question names the fields it wants. */
  activity(kind: ActivityPath, question: object): Promise<unknown>;
  /** What was written, of these records only. */
  texts(kind: Exclude<ActivityPath, "tasks">, properties: readonly string[], ids: readonly string[]): Promise<unknown>;
  /** The records of one kind that these belong to. */
  links(kind: ActivityPath, to: HubspotObject, ids: readonly string[]): Promise<unknown>;
};

const PAGE = 100;
// HubSpot refuses more than 50 at a time when it has to add their history.
const PAGE_WITH_HISTORY = 50;
const list = z.object({ results: z.array(z.unknown()), paging: z.object({ next: z.object({ after: z.union([z.string(), z.number()]).transform(String) }).optional() }).nullish() });
const found = z.object({ results: z.array(z.looseObject({ id: z.string().regex(/^\d{1,30}$/) })) });
const total = z.object({ total: z.number().int().nonnegative() });

export function hubspotReads(db: Db, api: HubspotApi, rules: SyncRules = {}): Connector["read"] {
  // One sync reads many pages, and these don't change in between.
  let context: Promise<DealContext> | undefined;
  const dealContext = () => (context ??= (async () => {
    const [{ currency, timeZone }, answer] = await Promise.all([getWorkspace(db), api.pipelines()]);
    return { currency, timeZone, stages: new Map(pipelinesOf(answer).flatMap(({ stages }) => stages.map(({ externalId, name }) => [externalId, name] as const))) };
  })().catch((error: unknown) => {
    context = undefined;
    throw error;
  }));

  async function page<T>(object: HubspotObject, position: string | null, query: Omit<ListQuery, "after">, schema: z.ZodType<T>, prepare: (items: readonly unknown[]) => Promise<(item: unknown) => object | null>): Promise<Page<T>> {
    const own = object === "contacts" ? [] : pickedFields(object, rules).map(({ name }) => name);
    const asked = { ...query, properties: [...new Set([...query.properties, ...own])] };
    const answer = expectShape(list, await api.list(object, position ? { ...asked, after: position } : asked));
    const next = answer.paging?.next?.after ?? null;
    // The same place again would never end.
    if (next !== null && next === position) throw new AppError("tool_bad_answer");
    const made = await prepare(answer.results);
    const { make, lacks } = object === "contacts" ? { make: made, lacks: [] } : await picking(object, answer.results, made);
    return { ...collect(answer.results, schema, make, refOf), next, ...(lacks.length > 0 && { lacks }) };
  }

  /** With what an owner picked. A list field holds short names, and the words that people see are looked up. */
  async function picking(object: FieldObject, items: readonly unknown[], make: (item: unknown) => object | null) {
    const wanted = pickedFields(object, rules);
    if (wanted.length === 0) return { make: (item: unknown) => withPicked(object, rules, make(item), () => undefined, "UTC"), lacks: [] };
    const [words, { timeZone }] = await Promise.all([wanted.some(({ type }) => type === "choice") ? api.fields(object).then(wordsBehind) : null, getWorkspace(db)]);
    return {
      make: (item: unknown) => withPicked(object, rules, make(item), (one) => rawOf(item, one, words?.get(one.name)), timeZone),
      // HubSpot leaves a field that isn't there out of every record.
      lacks: items.length === 0 ? [] : pickedLack(object, rules, (name) => items.some((item) => rawOf(item, { name, label: name, type: "text" }) !== undefined)),
    };
  }

  async function rolesOf(ids: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (let at = 0; at < ids.length; at += PAGE) {
      const { results } = expectShape(list, await api.roles(ids.slice(at, at + PAGE)));
      for (const one of results) { const role = roleOf(one); if (role) found.set(...role); }
    }
    return found;
  }

  /** As with activity, the next ones are asked for by their ID, which only grows. So a new contact can't move the pages. */
  async function newContacts(position: string | null, createdSince: string): Promise<Page<ContactRecord>> {
    const above = (propertyName: string, operator: "GT" | "GTE", value: string) => ({ propertyName, operator, value });
    const { results } = expectShape(found, await api.newContacts({
      filterGroups: [{ filters: [above("createdate", "GTE", String(Date.parse(createdSince))), ...(position ? [above("hs_object_id", "GT", position)] : [])] }],
      sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }], properties: CONTACT_FIELDS, limit: PAGE,
    }));
    const ids = results.map((one) => one.id);
    // In any other order, some would be left out, or it would never end.
    if (ids.some((one, i) => BigInt(one) <= BigInt(i > 0 ? ids[i - 1]! : position ?? "0"))) throw new AppError("tool_bad_answer");
    return { ...collect(results, contactRecord, toContact, refOf), next: ids.length === PAGE ? ids.at(-1)! : null };
  }

  const reads = {
    "companies.page": ({ position }: { position: string | null }) => page("companies", position, { limit: PAGE, properties: COMPANY_FIELDS }, companyRecord, async () => toCompany),
    "contacts.page": ({ position, createdSince }: { position: string | null; createdSince?: string }) => createdSince ? newContacts(position, createdSince) : page("contacts", position, { limit: PAGE, properties: CONTACT_FIELDS }, contactRecord, async () => toContact),
    "deals.page": async ({ position }: { position: string | null }) => {
      const about = await dealContext();
      return page("deals", position, { limit: PAGE_WITH_HISTORY, properties: DEAL_FIELDS, propertiesWithHistory: DEAL_HISTORY, associations: ["companies", "contacts"] }, dealRecord, async (items) => { const roles = await rolesOf(peopleIn(items)); return (item) => toDeal(item, about, roles); });
    },
    "pipelines.page": async () => pipelinesPage(await api.pipelines()),
    "owners.page": ({ position }: { position: string | null }) => ownersPage(api, position),
    "forms.page": ({ position }: { position: string | null }) => formsPage(api, position),
    ...activityReads(api),
    fields: async () => {
      const [companies, deals] = await Promise.all([api.fields("companies"), api.fields("deals")]);
      return { companies: offered("hubspot", ownFields(companies, COMPANY_FIELDS)), deals: offered("hubspot", ownFields(deals, DEAL_FIELDS)) };
    },
    count: async ({ object }: { object: ObjectName }) => (object === "companies" || object === "contacts" || object === "deals" ? expectShape(total, await api.search(object)).total : null),
  };
  return reader(reads);
}
