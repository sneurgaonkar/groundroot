// Reads Attio page by page, oldest record first. A new record then always comes
// at the end, and one that is deleted meanwhile moves nobody out of sight.
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { knownPast, withNewest, type KnownPast } from "../known.ts";
import { reader } from "../reader.ts";
import { offered, pickedLack, withPicked, type FieldObject, type SyncRules } from "../sync-rules.ts";
import { collect } from "../records.ts";
import { stateOf } from "../status.ts";
import { companyRecord, contactRecord, dealRecord, MissingRight, ownerRecord, pipelineRecord, type Connector, type ConnectionSettings, type DealChange, type DealRecord, type Page } from "../types.ts";
import { activityReads } from "./activity.ts";
import { attioApi, checkScopes, NotThere, type AttioRecord } from "./call.ts";
import { findFields, ownFields, type Attribute } from "./fields.ts";
import { AT_ONCE_MS, endings, first, memberIn, rawOf, refOf, startedAt, toChanges, toCompany, toContact, toDeal, toOwner, toPipeline } from "./map.ts";
import { pageFrom } from "./page.ts";

/** Attio sends everything it knows of a record, so more would be a very large answer. */
const PAGE = 200;
/** For each of these, the past of up to four attributes is asked for one by one. */
const DEALS = 50;
/** So many questions at the same time. Attio allows 100 in a second. */
const AT_ONCE = 5;
type Position = { position: string | null };

export function attioConnector(db: Db, settings: ConnectionSettings, sourceId = "", rules: SyncRules = {}): Omit<Connector, "describeAccess"> {
  const api = attioApi(settings);
  let workspace: ReturnType<typeof getWorkspace> | undefined;
  const space = () => (workspace ??= getWorkspace(db));
  const check = async () => {
    checkScopes(await api.scopes());
    await needed(() => api.objects());
  };

  /** Groundroot can't do without this. So it finds out which right is missing. */
  async function needed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof MissingRight) && !(error instanceof NotThere)) throw error;
      checkScopes(await api.scopes());
      throw new AppError(error instanceof MissingRight ? "tool_no_permission" : "tool_refused");
    }
  }
  /** Deals are off in Attio until an admin turns them on. Companies and people come in without them. */
  async function ofDeals<T>(work: () => Promise<T>): Promise<T> {
    if (!(await needed(() => api.objects())).includes("deals")) throw new MissingRight();
    return needed(work);
  }
  const missing = (prefix: string, fields: Record<string, Attribute | null>, names: readonly string[]) => names.filter((name) => !fields[name]).map((name) => `${prefix}_${name}`);

  const withOwn = (object: FieldObject, all: readonly Attribute[], make: (item: unknown) => object, zone: string) => (item: unknown) => withPicked(object, rules, make(item), (one) => rawOf(item, one, all), zone);
  const goneOf = (object: FieldObject, all: readonly Attribute[]) => pickedLack(object, rules, (name) => all.some(({ slug }) => slug === name));

  async function deals({ position }: Position): Promise<Page<DealRecord>> {
    const about = await space();
    const [all, stages, { rows, next }] = await ofDeals(() => Promise.all([api.attributes("deals"), api.stages(), pageFrom(api, "deals", position, DEALS)]));
    const fields = findFields("deals", all), ends = endings(stages);
    let asks = 0;
    const known = await knownPast(db, sourceId, rows.flatMap((one) => refOf(one) ?? []));
    const pasts = await inTurns(rows, AT_ONCE, (one) => needed(() => pastOf(one, fields.closeDate, known.get(one.id.record_id))));
    const pastOfRow = new Map(rows.map((one, i) => [one, pasts[i]!]));
    const make = (item: unknown) => toDeal(item, fields, ends, about, pastOfRow.get(item as AttioRecord)!);
    return { ...collect(rows, dealRecord, withOwn("deals", all, make, about.timeZone), refOf), next, asked: asks, lacks: [...missing("deals", fields, ["closeDate", "source"]), ...goneOf("deals", all)] };

    /** Only what we don't have yet is asked for. Each value says since when it has been so, and that tells. */
    async function pastOf(one: AttioRecord, closeDate: Attribute | null, saved: KnownPast | undefined): Promise<DealChange[]> {
      const id = refOf(one);
      if (!id) return [];
      const found: DealChange[] = [];
      for (const [field, slug, asked] of [["stage", "stage", "stage"], ["amount", "value", "value"], ["owner", "owner", "owner"], ...(closeDate ? [["close_date", closeDate.slug, closeDate.id] as const] : [])] as const) {
        const now = first(one, slug), since = startedAt(now), ours = saved?.changes.filter((change) => change.field === field) ?? [];
        const isFirst = now && since && Date.parse(since) - Date.parse(one.created_at) <= AT_ONCE_MS;
        const isKnown = now ? ours.some((change) => change.happenedAt === since) : saved && (ours.at(-1)?.value ?? null) === null;
        found.push(...(isFirst ? toChanges(field, [now], about) : isKnown ? ours : toChanges(field, (asks++, await api.past(id, asked)), about)));
      }
      return withNewest(found, { stage: toChanges("stage", one.values.stage?.slice(0, 1) ?? [], about)[0]?.ref ?? null, owner: memberIn(first(one, "owner")) });
    }
  }

  return {
    connect: async () => {
      const scopes = await api.scopes();
      checkScopes(scopes);
      // Attio can make a token that only reads. So one that could do more isn't needed here, and would be worth stealing.
      if (scopes.some((one) => !one.endsWith(":read"))) throw new AppError("attio_key_writes");
      await check();
    },
    status: () => stateOf(check),
    read: reader({
      "companies.page": async ({ position }) => {
        const { timeZone } = await space();
        const [all, { rows, next }] = await needed(() => Promise.all([api.attributes("companies"), pageFrom(api, "companies", position, PAGE)]));
        const fields = findFields("companies", all);
        const lacks = goneOf("companies", all);
        return { ...collect(rows, companyRecord, withOwn("companies", all, (item) => toCompany(item, fields, timeZone), timeZone), refOf), next, ...(lacks.length > 0 && { lacks }) };
      },
      "contacts.page": async ({ position, createdSince }: Position & { createdSince?: string }) => {
        const { timeZone } = await space();
        const [all, { rows, next }] = await needed(() => Promise.all([api.attributes("people"), pageFrom(api, "people", position, PAGE, createdSince)]));
        const fields = findFields("people", all);
        return { ...collect(rows, contactRecord, (item) => toContact(item, fields, timeZone), refOf), next, lacks: missing("people", fields, ["source", "qualified", "campaign"]) };
      },
      "deals.page": deals,
      "pipelines.page": async () => {
        const stages = await ofDeals(() => api.stages()), ends = [...endings(stages).values()];
        return { ...collect([stages], pipelineRecord, () => toPipeline(stages), () => null), next: null, lacks: [...(ends.includes("won") ? [] : ["stages_won"]), ...(ends.includes("lost") ? [] : ["stages_lost"]), ...(ends.includes("closed") ? ["stages_closed"] : [])] };
      },
      "owners.page": async () => ({ ...collect(await api.members(), ownerRecord, toOwner, (item) => (item as { id: { workspace_member_id: string } }).id.workspace_member_id), next: null }),
      ...activityReads(api, async () => (await space()).timeZone),
      // Deals are off in Attio until an admin turns them on.
      fields: async () => {
        const hasDeals = (await needed(() => api.objects())).includes("deals");
        const [companies, deals] = await needed(() => Promise.all([api.attributes("companies"), hasDeals ? api.attributes("deals") : []]));
        return { companies: offered("attio", ownFields(companies)), deals: offered("attio", ownFields(deals)) };
      },
      // Attio doesn't say how many there are.
      count: async () => null,
    }),
    // Only Attio can end a token. The access note tells the owner where.
    disconnect: async () => {},
  };
}

/** A few at a time, in order. The first that fails ends it. */
export async function inTurns<T, R>(all: readonly T[], most: number, work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let at = 0; at < all.length; at += most) done.push(...(await Promise.all(all.slice(at, at + most).map(work))));
  return done;
}
