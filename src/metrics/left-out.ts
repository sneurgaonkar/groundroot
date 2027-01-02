// What an owner left out of the numbers: deals, leads, single pipelines of a CRM,
// or everything from before a day. The records stay and keep syncing, so that
// taking a choice back brings the same numbers again.
//
// A deal that doesn't count is marked with deleted_at = 0, a moment no CRM knows.
// Everything that counts deals leaves it out then, as it does with a deleted one.
// Whether it was really deleted stands in its history, and comes back from there.
// A lead has no such mark. Reads of leads ask for the first moment that counts.
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { formatDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { deals } from "../db/schema.ts";

export const counting = z.object({
  /** false: none of them count. Left out: they do. */
  leads: z.literal(false).optional(), deals: z.literal(false).optional(),
  /** Pipelines that don't count, by the CRM's own ID. A new one counts until someone says otherwise. */
  leaveOut: z.array(z.string().min(1).max(100)).max(200).optional(),
  /** Only what was created from this day on. `at` is its first moment where the company is. */
  from: z.object({ day: z.iso.date(), at: z.number().int() }).optional(),
});
export type Counting = z.output<typeof counting>;

/** One form for one choice, so that two saves of the same can be told to be the same. undefined: everything counts. */
export function tidyCounting({ leads, deals, leaveOut = [], from }: Counting): Counting | undefined {
  const tidy: Counting = { ...(leads === false && { leads }), ...(deals === false && { deals }), ...(leaveOut.length > 0 && { leaveOut: [...new Set(leaveOut)].sort() }), ...(from && { from }) };
  return Object.keys(tidy).length > 0 ? tidy : undefined;
}

// --- SQL that decides ---

const NEVER = String(Number.MAX_SAFE_INTEGER);
/** The first moment from which leads of a source count. `id` is SQL for the source's ID. */
const firstLeadAt = (id: string) => `coalesce((SELECT CASE WHEN s.sync_rules_json ->> '$.counts.leads' = 0 THEN ${NEVER} ELSE s.sync_rules_json ->> '$.counts.from.at' END FROM sources s WHERE s.id = ${id}), 0)`;
/** The same for one source. SQLite works it out once for the whole question. */
export const leadsFrom = (sourceId: string | null): SQL => sql`coalesce((select case when s.sync_rules_json ->> '$.counts.leads' = 0 then ${sql.raw(NEVER)} else s.sync_rules_json ->> '$.counts.from.at' end from sources s where s.id = ${sourceId}), 0)`;
/** For a question about all sources, on the columns of `table`. */
export const leadCounts = (table = "leads"): string => `${table}.created_on >= ${firstLeadAt(`${table}.source_id`)}`;
/** A deal that is still there at the tool, whether it counts or not. */
export const dealIsThere = (table: string): string => `(${table}.deleted_at IS NULL OR (${table}.deleted_at = 0 AND NOT EXISTS (SELECT 1 FROM deal_events gone WHERE gone.deal_id = ${table}.id AND gone.field = 'deleted')))`;

/** `rules` is SQL for one Counting, and empty or null means that all of them count. */
const leftOut = (rules: SQL): SQL => sql`(coalesce(${rules} ->> '$.deals', 1) = 0 or deals.created_on < coalesce(${rules} ->> '$.from.at', 0)
  or coalesce(deals.pipeline_id in (select p.id from pipelines p where p.source_id = deals.source_id and p.external_id in (select value from json_each(coalesce(${rules}, '{}'), '$.leaveOut'))), 0))`;
const saved = sql`(select s.sync_rules_json -> '$.counts' from sources s where s.id = deals.source_id)`;
const mark = sql`case when ${leftOut(saved)} then 0 else (select max(e.happened_at) from deal_events e where e.deal_id = deals.id and e.field = 'deleted') end`;
/** Marks deals by the rules as they are saved at that moment. It is safe to repeat, and only writes what differs. `chunk` is a JSON list of the CRM's IDs, or null for all. `updated_at` stays, because a sync goes by it to find what is gone. Returns a statement that hasn't run. */
export const markDeals = (db: Db, sourceId: string, chunk: string | null = null) => db.update(deals).set({ deletedAt: mark, updatedAt: sql`updated_at` }).where(sql`deals.source_id = ${sourceId}
  ${chunk === null ? sql`` : sql`and deals.external_id in (select value from json_each(${chunk}))`} and deals.deleted_at is not ${mark}`);

// --- What a source leaves out, for the pages ---

/** SQL for what `leftOutOf` reads, on a table of sources called s. */
export const LEFT_OUT = sql.raw(`s.sync_rules_json -> '$.counts' as counts, (select json_group_array(p.name) from pipelines p where p.source_id = s.id and p.external_id in (select value from json_each(coalesce(s.sync_rules_json -> '$.counts', '{}'), '$.leaveOut'))) as leftPipelines`);
/** Leads have no pipeline. */
export const LEFT_OUT_LEADS = sql.raw("s.sync_rules_json -> '$.counts' as counts, null as leftPipelines");
export type LeftOutRow = { counts: string | null; leftPipelines: string | null };
export type LeftOut = { /** None of this kind count. */ all: boolean; /** Differs whenever something else counts. Numbers that were saved under one never stand for another. */ key: string; /** A plain sentence. */ note: string };
const list = new Intl.ListFormat("en-US");

/** null if everything of this kind counts. */
export function leftOutOf(family: "leads" | "deals", label: string, { counts, leftPipelines }: LeftOutRow): LeftOut | null {
  const read = counting.safeParse(JSON.parse(counts ?? "{}"));
  // The sync stops on rules like these and says so. Here they can't be put in words.
  if (!read.success) return { all: false, key: "unreadable", note: `What counts of ${label} can't be read. An owner can set it again under Connections.` };
  const { leads, deals: counted, leaveOut = [], from } = read.data;
  const pipelines = family === "deals" ? leaveOut : [];
  if ((family === "leads" ? leads : counted) === false) return { all: true, key: "none", note: `An owner chose that ${family} from ${label} don't count. That is under Connections.` };
  if (pipelines.length === 0 && !from) return null;
  const names = JSON.parse(leftPipelines ?? "[]") as string[];
  const parts = [...(from ? [`${family} created before ${formatDay(from.day)}`] : []), ...(pipelines.length === 0 ? [] : names.length === 0 ? ["some pipelines"] : [`the ${names.length === 1 ? "pipeline" : "pipelines"} ${list.format(names.sort())}`])];
  return { all: false, key: JSON.stringify([from?.at ?? 0, pipelines]), note: `Left out of ${label}: ${parts.join(", and ")}. An owner chose that under Connections.` };
}

/** For the page where an owner chooses it. */
export async function leftOutShown(db: Db, { id, label }: { id: string; label: string }): Promise<string[]> {
  const [row] = await db.all<LeftOutRow>(sql`select ${LEFT_OUT} from sources s where s.id = ${id}`);
  return row ? (["deals", "leads"] as const).flatMap((family) => leftOutOf(family, label, row)?.note ?? []) : [];
}

// --- Before it is saved ---

export type Pipeline = { id: string; name: string; deals: number };
/** The pipelines of a source with how many deals each holds, left out or not. One that is gone at the CRM is listed while it has deals. */
export const pipelinesOf = (db: Db, sourceId: string): Promise<Pipeline[]> => db.all<Pipeline>(sql`
  select p.external_id as id, p.name, count(deals.id) as deals from pipelines p left join deals on deals.pipeline_id = p.id and ${sql.raw(dealIsThere("deals"))}
  where p.source_id = ${sourceId} group by p.id having p.is_active = 1 or count(deals.id) > 0 order by p.position is null, p.position, p.name`);

export type Change = { what: "deals" | "leads"; /** null for leads, and for deals without a pipeline. */ pipeline: string | null; stop: number; start: number };
/** How many records stop or start to count if these rules take the place of the saved ones. */
export async function whatChanges(db: Db, sourceId: string, next: Counting | undefined): Promise<Change[]> {
  const after = JSON.stringify(next ?? {});
  const first = next?.leads === false ? Number.MAX_SAFE_INTEGER : next?.from?.at ?? 0;
  const [byPipeline, people] = await Promise.all([
    db.all<Change>(sql`select 'deals' as what, name as pipeline, sum(was and not will) as stop, sum(will and not was) as start
      from (select (select name from pipelines p where p.id = deals.pipeline_id) as name, deals.pipeline_id, not ${leftOut(saved)} as was, not ${leftOut(sql`${after}`)} as will
        from deals where deals.source_id = ${sourceId} and ${sql.raw(dealIsThere("deals"))}) group by pipeline_id having stop + start > 0 order by stop + start desc, name`),
    db.all<Change>(sql`select 'leads' as what, null as pipeline, coalesce(sum(was and not will), 0) as stop, coalesce(sum(will and not was), 0) as start
      from (select created_on >= ${leadsFrom(sourceId)} as was, created_on >= ${first} as will from leads where source_id = ${sourceId})`),
  ]);
  return [...byPipeline, ...people.filter((one) => one.stop + one.start > 0)];
}

const number = new Intl.NumberFormat("en-US");
/** "412 deals from the pipeline Partners will no longer count." */
export const changeWords = (all: readonly Change[], done = false): string[] => all.flatMap(({ what, pipeline, stop, start }) => ([[stop, "no longer count"], [start, "count again"]] as const).flatMap(([n, how]) => {
  if (n === 0) return [];
  const named = `${number.format(n)} ${n === 1 ? what.slice(0, -1) : what}${what === "leads" ? "" : pipeline === null ? " without a pipeline" : ` from the pipeline ${pipeline}`}`;
  return [`${named} ${done ? (n === 1 ? how.replace("count", "counts") : how) : `will ${how}`}.`];
}));
