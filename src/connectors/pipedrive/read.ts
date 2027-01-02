// Reads Pipedrive page by page, in the order its records were made.
import { and, eq, inArray } from "drizzle-orm";
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { owners } from "../../db/schema.ts";
import { knownLinks, knownPast, withNewest, type KnownPast } from "../known.ts";
import { reader } from "../reader.ts";
import { offered, pickedFields, pickedLack, withPicked, type FieldObject, type SyncRules } from "../sync-rules.ts";
import { collect } from "../records.ts";
import { stateOf } from "../status.ts";
import { companyRecord, contactRecord, dealRecord, MissingRight, ownerRecord, pipelineRecord, type Connector, type ConnectionSettings, type DealChange, type DealRecord, type Page } from "../types.ts";
import { activityReads } from "./activity.ts";
import { NotThere, pipedriveApi, type PageOf, type Row, type Stage } from "./call.ts";
import { findFields, ownFields, standard, type Field } from "./fields.ts";
import { idText } from "./ids.ts";
import { rawOf, refOf, stageNow, toCompany, toContact, toDeal, toHistory, toOwner, toPipeline, utc, type People } from "./map.ts";

const PAGE = 500;
/** Few are new in a day. */
const NEW = 100;
/** For each of these that changed, its past is one more question. */
const DEALS = 50;
/** A deal that changed while we read it last time is asked for again. */
const MARGIN_MS = 10 * 60_000;
/** Pipedrive notes the making of a deal and its first save a moment apart. */
const AT_ONCE_MS = 2_000;
const changedAt = (row: Row): number => Date.parse(utc(row.update_time) ?? utc(row.add_time) ?? "");
/** Since we last read it. */
const hasChanged = (row: Row, { readAt }: KnownPast): boolean => !(changedAt(row) < readAt.getTime() - MARGIN_MS);
type Position = { position: string | null };

export function pipedriveConnector(db: Db, settings: ConnectionSettings, sourceId = "", rules: SyncRules = {}): Omit<Connector, "describeAccess"> {
  const api = pipedriveApi(settings);
  let workspace: ReturnType<typeof getWorkspace> | undefined;
  const space = () => (workspace ??= getWorkspace(db));
  const check = () => needed(() => api.check());

  /** Groundroot can't do without this. */
  async function needed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MissingRight) throw new AppError("pipedrive_no_api");
      // An address that Pipedrive doesn't know, such as one with a typing mistake.
      if (error instanceof NotThere) throw new AppError("pipedrive_other_address");
      throw error;
    }
  }
  const alive = (rows: readonly Row[]) => rows.filter((one) => one.is_deleted !== true);
  const missing = (prefix: string, fields: Record<string, Field | null>, names: readonly string[]) => names.filter((name) => !fields[name]).map((name) => `${prefix}_${name}`);

  const withOwn = (object: FieldObject, all: readonly Field[], make: (item: unknown) => object, zone: string) => (item: unknown) => withPicked(object, rules, make(item), (one) => rawOf(item, one, all), zone);
  const goneOf = (object: FieldObject, all: readonly Field[]) => pickedLack(object, rules, (name) => all.some(({ slug, custom }) => custom && slug === name));
  /** The fields that an owner picked, as far as they are there. */
  const pickedOf = (object: FieldObject, all: readonly Field[]) => pickedFields(object, rules).flatMap(({ name }) => all.find((one) => one.custom && one.slug === name) ?? []);

  /** First the deals that are in use, and then the ones that were put in the archive. */
  async function deals({ position }: Position): Promise<Page<DealRecord>> {
    const archived = position?.startsWith("archived:") ?? false;
    if (position !== null && !/^(?:open|archived):/.test(position)) throw new AppError("tool_bad_answer");
    const cursor = position?.slice(position.indexOf(":") + 1) || null;
    const about = await space();
    const [all, stageList] = await needed(() => Promise.all([api.fields("deals"), api.stages()]));
    const fields = findFields("deals", all), channel = standard(all, "channel"), stages = new Map(stageList.map((one) => [String(one.id), one]));
    const own = [fields.source, fields.wonReason, ...pickedOf("deals", all)];
    const lacks = [...(fields.source || (channel && channel.options.size > 0) ? [] : ["deals_source"]), ...goneOf("deals", all)];
    const page = await (archived ? ofArchive(() => api.records("deals/archived", DEALS, cursor, own)) : needed(() => api.records("deals", DEALS, cursor, own)));
    if (!page) return { records: [], skipped: [], next: null, lacks: [...lacks, "deals_archived"] };
    const rows = alive(page.rows), ids = rows.flatMap((one) => refOf(one) ?? []), [known, links] = await Promise.all([knownPast(db, sourceId, ids), knownLinks(db, sourceId, ids)]);
    let asked = 0;
    const pasts = new Map<Row, DealChange[]>();
    for (const row of rows) pasts.set(row, await pastOf(row, known.get(String(row.id)), stages));
    const people = new Map<Row, People | undefined>();
    let hidden = false;
    for (const row of rows) people.set(row, await peopleOf(row, known.get(String(row.id)), links.get(String(row.id)) ?? 0));
    return {
      ...collect(rows, dealRecord, withOwn("deals", all, (item) => toDeal(item, fields, channel, stages, about, pasts.get(item as Row)!, people.get(item as Row)), about.timeZone), refOf), asked,
      next: page.next ? `${archived ? "archived" : "open"}:${page.next}` : archived ? null : "archived:", lacks: [...lacks, ...(await ownersAreKnown(rows) ? [] : ["owners"]), ...(hidden ? ["deals_people"] : [])],
    };

    /** A deal names one person. Only for one with several is there a question more, and only if something about them can be new. */
    async function peopleOf(row: Row, saved: KnownPast | undefined, linked: number): Promise<People | undefined> {
      const main = idText(row.person_id), count = row.participants_count;
      if (typeof count !== "number") return { ids: main ? [main] : [], more: true };
      if (count <= (main ? 1 : 0)) return { ids: main ? [main] : [], more: false };
      if (hidden || (saved && linked === count && !hasChanged(row, saved))) return undefined;
      asked++;
      try {
        const found = await api.participants(String(row.id));
        return found ? { ids: [...new Set([...(main ? [main] : []), ...found.ids.map(String)])], more: found.more } : undefined;
      } catch (error) {
        if (!(error instanceof MissingRight)) throw error;
        hidden = true;
        return undefined;
      }
    }
    /** Asks only if the deal changed since we last read it. Each answer counts against the company's limit for the day. */
    async function pastOf(row: Row, saved: KnownPast | undefined, stagesById: ReadonlyMap<string, Stage>): Promise<DealChange[]> {
      const changed = changedAt(row);
      if (saved && !hasChanged(row, saved)) return withNewest(saved.changes, { stage: stageNow(row, stagesById).ref, owner: idText(row.owner_id) });
      const isNew = changed - Date.parse(utc(row.add_time) ?? "") <= AT_ONCE_MS;
      if (isNew && row.status === "open") return toHistory(row, [], stagesById, about);
      asked++;
      return toHistory(row, await needed(() => api.past(String(row.id))), stagesById, about);
    }
  }
  /** null if this company has no archive, or the user may not see it. */
  const ofArchive = (work: () => Promise<PageOf<Row>>): Promise<PageOf<Row> | null> => work().catch((error: unknown) => { if (error instanceof MissingRight || error instanceof NotThere) return null; throw error; });
  /** Pipedrive may show a deal and not say who its owner is. Users are read before deals, so by now their names are here. */
  async function ownersAreKnown(rows: readonly Row[]): Promise<boolean> {
    const ids = [...new Set(rows.flatMap((one) => idText(one.owner_id) ?? []))];
    if (ids.length === 0 || !sourceId) return true;
    return (await db.select({ id: owners.id }).from(owners).where(and(eq(owners.sourceId, sourceId), inArray(owners.externalId, ids)))).length === ids.length;
  }

  return {
    connect: async () => {
      await check();
      // The right to use the API doesn't say yet that records can be read.
      await needed(() => api.records("organizations", 1, null));
    },
    status: () => stateOf(check),
    read: reader({
      "companies.page": async ({ position }) => {
        const all = await needed(() => api.fields("organizations")), fields = findFields("organizations", all), industry = standard(all, "industry");
        const { rows, next } = await needed(() => api.records("organizations", PAGE, position, [fields.segment, fields.website, fields.region, fields.contractStart, fields.renewal, ...pickedOf("companies", all)]));
        const { timeZone } = await space(), lacks = goneOf("companies", all);
        return { ...collect(alive(rows), companyRecord, withOwn("companies", all, (item) => toCompany(item, fields, industry), timeZone), refOf), next, ...(lacks.length > 0 && { lacks }) };
      },
      "contacts.page": async ({ position, createdSince }: Position & { createdSince?: string }) => {
        const { timeZone } = await space();
        const fields = findFields("persons", await needed(() => api.fields("persons")));
        const own = [fields.source, fields.qualified, fields.campaign];
        const all = await needed(() => (createdSince ? api.newPeople(NEW, position, own) : api.records("persons", PAGE, position, own)));
        const rows = createdSince ? all.rows.filter((one) => Date.parse(utc(one.add_time) ?? "") >= Date.parse(createdSince)) : all.rows;
        // The first who was here before ends it.
        const next = rows.length === all.rows.length ? all.next : null;
        return { ...collect(alive(rows), contactRecord, (item) => toContact(item, fields, timeZone), refOf), next, lacks: missing("people", fields, ["source", "qualified", "campaign"]) };
      },
      "deals.page": deals,
      "pipelines.page": async () => {
        const [pipelines, stages] = await needed(() => Promise.all([api.pipelines(), api.stages()]));
        return { ...collect(pipelines, pipelineRecord, (item) => toPipeline(item, stages), refOf), next: null };
      },
      "owners.page": async () => ({ ...collect(await api.users(), ownerRecord, toOwner, refOf), next: null }),
      ...activityReads(api, async () => (await space()).timeZone),
      fields: async () => {
        const [companies, deals] = await needed(() => Promise.all([api.fields("organizations"), api.fields("deals")]));
        return { companies: offered("pipedrive", ownFields(companies)), deals: offered("pipedrive", ownFields(deals)) };
      },
      // Pipedrive doesn't say how many there are.
      count: async () => null,
    }),
    // Only the user can end a token, and that would stop every other tool that uses it. The access note says so.
    disconnect: async () => {},
  };
}
