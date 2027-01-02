// Reads Salesforce page by page. A person is counted once: as a lead until
// sales takes them over, and from then on as the contact that the lead became.
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { reader } from "../reader.ts";
import { offered, pickedFields, pickedLack, withPicked, type FieldObject, type PickedField, type SyncRules } from "../sync-rules.ts";
import { collect } from "../records.ts";
import { stateOf } from "../status.ts";
import { companyRecord, contactRecord, dealRecord, MissingRight, ownerRecord, pipelineRecord, type Connector, type ConnectionSettings, type ContactRecord, type ObjectName, type Page } from "../types.ts";
import { activityReads } from "./activity.ts";
import { every, howMany, idOf, moment, part, quoted } from "./ask.ts";
import { checkAll, checkObject, NotVisible, salesforceApi, type Row, type SalesforceApi } from "./call.ts";
import { NEEDED, noObject, OPTIONAL, ownFields, type MainObject } from "./fields.ts";
import { shortId } from "./ids.ts";
import { link, refOf, toCompany, toContact, toDeal, toOwner, toPipeline } from "./map.ts";

/** Every ID of a page is named in the next question, and an address has a longest length. */
const PAGE = 200;
const fieldsOf = (object: MainObject): string[] => Object.keys(NEEDED[object].fields);
const OPEN_LEADS = "IsConverted = false";
type Position = { position: string | null };

export function salesforceConnector(db: Db, settings: ConnectionSettings, now: () => Date = () => new Date(), rules: SyncRules = {}): Omit<Connector, "describeAccess"> {
  const api = salesforceApi(settings);
  const check = () => checkAll(api);
  let workspace: ReturnType<typeof getWorkspace> | undefined;
  const space = () => (workspace ??= getWorkspace(db));

  /** If the answer is that something can't be seen, this finds out what, so that the person can be told. */
  async function naming<T>(object: MainObject, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof NotVisible)) throw error;
      await checkObject(api, object);
      throw new AppError("tool_refused");
    }
  }
  const pageOf = (object: MainObject, fields: readonly string[], position: string | null, where: readonly string[] = []) => naming(object, () => part(api, { fields, from: object, where }, position, PAGE));

  const visible = new Map<MainObject, ReadonlySet<string>>();
  /** With the fields that aren't needed, as far as the user sees them. Salesforce refuses a whole question over one of them, so only then is each looked up. */
  async function withOptional(object: MainObject, position: string | null, where: readonly string[] = [], more: readonly string[] = []) {
    const picks = object === "Account" ? pickedFields("companies", rules).map(({ name }) => [name, "picked_companies"]) : [];
    const wanted = [...Object.entries(OPTIONAL[object]), ...picks] as [string, string][];
    const ask = (own: readonly string[]) => part(api, { fields: [...fieldsOf(object), ...more, ...own], from: object, where }, position, PAGE);
    try {
      if (!visible.has(object)) return { ...(await ask(wanted.map(([field]) => field))), lacks: [] };
    } catch (error) {
      if (!(error instanceof NotVisible)) throw error;
      visible.set(object, await checkObject(api, object));
    }
    const seen = visible.get(object)!;
    const page = await naming(object, () => ask(wanted.flatMap(([field]) => (seen.has(field) ? [field] : []))));
    return { ...page, lacks: [...new Set(wanted.flatMap(([field, lack]) => (seen.has(field) ? [] : [lack])))] };
  }
  /** undefined if the user may not see it. A field that takes several answers has them with a semicolon between them. */
  const rawOf = (item: unknown, { name, type }: PickedField) => { const value = (item as Row)[name]; return type === "choice" && typeof value === "string" ? value.split(";").filter(Boolean).join(", ") : value; };
  const withOwn = async (object: FieldObject, make: (item: unknown) => object | null) => { const { timeZone } = await space(); return (item: unknown) => withPicked(object, rules, make(item), (one) => rawOf(item, one), timeZone); };

  /** `createdSince` leaves everyone else out. The places are IDs, which only grow, so someone new can't move the pages. */
  async function contacts({ position, createdSince }: Position & { createdSince?: string }): Promise<Page<ContactRecord>> {
    const { timeZone } = await space();
    const isNew = createdSince ? [`CreatedDate >= ${moment(createdSince)}`] : [];
    const [kind, at] = position === null ? ["lead", null] : [position.slice(0, position.indexOf(":")), position.slice(position.indexOf(":") + 1) || null];
    if (kind === "lead") {
      const { rows, next, lacks } = await withOptional("Lead", at, [OPEN_LEADS, ...isNew]);
      const merged = await mergedInto(api, "Lead", rows.map(idOf));
      const make = (item: unknown) => toContact({ ...(item as Row), AccountId: null }, timeZone, [], merged.get(shortId(idOf(item as Row))));
      return { ...collect(rows, contactRecord, make, refOf), next: next ? `lead:${next}` : "contact:", lacks };
    }
    if (kind !== "contact") throw new AppError("tool_bad_answer");
    const { rows, next, lacks } = await withOptional("Contact", at, isNew);
    const merged = await mergedInto(api, "Contact", rows.map(idOf));
    // A lead that became a contact which was merged later may still name the old one.
    const nowIn = new Map([...rows.map((one) => [shortId(idOf(one)), shortId(idOf(one))] as const), ...[...merged].flatMap(([id, old]) => old.map((one) => [one, id] as const))]);
    const leads = new Map<string, Row[]>();
    for (const some of chunks([...nowIn.keys()], PAGE)) {
      for (const lead of await naming("Lead", () => every(api, { fields: ["CreatedDate", "ConvertedDate", "LeadSource", "ConvertedContactId"], from: "Lead", where: [`ConvertedContactId IN ${quoted(some)}`] }))) {
        const id = nowIn.get(link(lead.ConvertedContactId) ?? "");
        if (id) leads.set(id, [...(leads.get(id) ?? []), lead]);
      }
    }
    const make = (item: unknown) => {
      const id = shortId(idOf(item as Row)), mine = leads.get(id) ?? [];
      return toContact(item, timeZone, mine, [...(merged.get(id) ?? []), ...mine.map(idOf)]);
    };
    return { ...collect(rows, contactRecord, make, refOf), next: next && `contact:${next}`, lacks };
  }

  async function deals({ position }: Position) {
    const about = await space();
    // Only an account with several currencies has this field.
    const seen = await checkObject(api, "Opportunity");
    const { rows, next } = await pageOf("Opportunity", [...fieldsOf("Opportunity"), ...(seen.has("CurrencyIsoCode") ? ["CurrencyIsoCode"] : []), ...pickedFields("deals", rules).flatMap(({ name }) => (seen.has(name) ? [name] : []))], position);
    const where = [`OpportunityId IN ${quoted(rows.map(idOf))}`];
    const [history, owners, people] = rows.length === 0 ? [[], [], []] : await Promise.all([
      naming("Opportunity", () => every(api, { fields: ["OpportunityId", "StageName", "Amount", "CloseDate", "CreatedDate"], from: "OpportunityHistory", where })),
      orNothing(every(api, { fields: ["OpportunityId", "OldValue", "NewValue", "CreatedDate"], from: "OpportunityFieldHistory", where: [...where, "Field = 'Owner'"] })),
      every(api, { fields: ["OpportunityId", "ContactId", "Role"], from: "OpportunityContactRole", where }).catch((error: unknown) => { if (error instanceof NotVisible) return null; throw error; }),
    ]);
    const peopleOf = people && byLink(people, "OpportunityId");
    const historyOf = byLink(history, "OpportunityId");
    // Each change stands there twice, once with the names and once with the IDs.
    const ownersOf = byLink(owners.filter((row) => link(row.NewValue)?.startsWith("005")), "OpportunityId");
    const make = (item: unknown) => { const id = shortId(idOf(item as Row)); return toDeal(item, about, historyOf.get(id) ?? [], ownersOf.get(id) ?? [], peopleOf && (peopleOf.get(id) ?? []), now()); };
    return { ...collect(rows, dealRecord, await withOwn("deals", make), refOf), next, lacks: [...(people ? [] : ["deals_people"]), ...pickedLack("deals", rules, (name) => seen.has(name))] };
  }

  const optional = async <T>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => { throw error instanceof NotVisible ? new MissingRight() : error; });

  const COUNTED: Partial<Record<ObjectName, () => Promise<number>>> = {
    companies: () => naming("Account", () => howMany(api, "Account")),
    deals: () => naming("Opportunity", () => howMany(api, "Opportunity")),
    contacts: async () => (await naming("Lead", () => howMany(api, "Lead", OPEN_LEADS))) + (await naming("Contact", () => howMany(api, "Contact"))),
  };

  return {
    connect: check,
    status: () => stateOf(check),
    read: reader({
      "companies.page": async ({ position }) => {
        const { rows, next, lacks } = await withOptional("Account", position);
        return { ...collect(rows, companyRecord, await withOwn("companies", toCompany), refOf), next, lacks };
      },
      "contacts.page": contacts,
      "deals.page": deals,
      "pipelines.page": async () => {
        const rows = await naming("Opportunity", () => every(api, { fields: ["ApiName", "MasterLabel", "SortOrder", "IsActive", "IsClosed", "IsWon"], from: "OpportunityStage" }));
        return { ...collect([rows], pipelineRecord, () => toPipeline(rows), () => null), next: null };
      },
      // Leaves out the accounts of customers and of Salesforce's own programs. Partners can own deals.
      "owners.page": async ({ position }) => {
        const { rows, next } = await optional(part(api, { fields: ["Name", "Email", "IsActive"], from: "User", where: ["UserType IN ('Standard', 'PowerPartner')"] }, position, PAGE));
        return { ...collect(rows, ownerRecord, toOwner, refOf), next };
      },
      ...activityReads(api, async () => (await space()).timeZone),
      fields: async () => {
        const [companies, deals] = await Promise.all((["Account", "Opportunity"] as const).map(async (object) => { const all = await api.about(object); if (!all) throw new AppError(noObject(object)); return offered("salesforce", ownFields(object, all)); }));
        return { companies: companies!, deals: deals! };
      },
      count: async ({ object }) => (await COUNTED[object]?.()) ?? null,
    }),
    // Only Salesforce can end the app. The access note tells the owner where.
    disconnect: async () => {},
  };
}

const chunks = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
function byLink(rows: readonly Row[], field: string): Map<string, Row[]> {
  const found = new Map<string, Row[]>();
  for (const row of rows) { const id = link(row[field]); if (id) found.set(id, [...(found.get(id) ?? []), row]); }
  return found;
}
/** Something that this Salesforce doesn't have or doesn't show, and that isn't needed. */
const orNothing = (work: Promise<Row[]>): Promise<Row[]> => work.catch((error: unknown) => { if (error instanceof NotVisible) return []; throw error; });

/** The records that were merged into these. Salesforce keeps them in its recycle bin for a while. */
async function mergedInto(api: SalesforceApi, object: "Lead" | "Contact", ids: readonly string[]): Promise<Map<string, string[]>> {
  const rows = ids.length === 0 ? [] : await every(api, { fields: ["MasterRecordId"], from: object, where: ["IsDeleted = true", `MasterRecordId IN ${quoted(ids)}`], deleted: true });
  return new Map([...byLink(rows, "MasterRecordId")].map(([id, old]) => [id, old.map((one) => shortId(idOf(one)))]));
}
