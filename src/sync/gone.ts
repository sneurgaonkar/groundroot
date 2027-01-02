// What to do with records that a complete read no longer found in the tool.
import { isActivity, REVENUE_MONTHS, type ActivityKind, type ObjectName } from "../connectors/types.ts";
import { SEARCH_WEEKS } from "../connectors/searches.ts";
import { addDays, utcRange } from "../core/dates.ts";
import { ROWS_AT_ONCE } from "../db/bulk.ts";
import { dealIsThere } from "../metrics/left-out.ts";
import { dropLostMonths } from "./revenue.ts";

type Read = { started: string; from: string; to: string; rowsIn: number };
type Table = { table: string; present: string; removable: string };

/** A company that something still points to stays. */
const UNUSED_COMPANY = ["people", "leads", "deals", "calls", "meetings", "quotes", "subscriptions", "revenue_months", "tickets"].map((table) => `NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.company_id = t.id)`).join(" AND ");
/** Which table shows that a record is there. A lead stays when its contact goes, so `people` stands for contacts. */
const activity = (kind: ActivityKind): Table => ({ table: "activities", present: `t.kind = '${kind}'`, removable: "1" });
/** These stay when they are gone at the tool, marked as no longer in use, because old deals still show their names. */
const NAMES = ["pipelines", "owners", "forms"];
const EVENT_ROWS = "t.metric IN ('event_count', 'event_people')";
const TABLES: Record<ObjectName, Table> = {
  companies: { table: "companies", present: "1", removable: UNUSED_COMPANY },
  contacts: { table: "people", present: "1", removable: "1" },
  // One that an owner left out of the numbers is still there.
  deals: { table: "deals", present: dealIsThere("t"), removable: "1" },
  days: { table: "daily_metrics", present: "1", removable: "1" },
  searches: { table: "search_rows", present: "1", removable: "1" },
  // These are kept with the page they are about, so none of them can be missing. See dropGone.
  links: { table: "search_rows", present: "0", removable: "0" },
  meetings: { table: "meetings", present: "1", removable: "1" },
  // A sync reads only the newest calls, so an older one that it didn't see isn't gone.
  calls: { table: "calls", present: "1", removable: "0" },
  tickets: { table: "tickets", present: "1", removable: "1" },
  pipelines: { table: "pipelines", present: "t.is_active = 1", removable: "1" },
  owners: { table: "owners", present: "t.is_active = 1", removable: "1" },
  forms: { table: "forms", present: "t.is_active = 1", removable: "1" },
  // The words of a deleted or changed message go too, once its days are read again.
  messages: { table: "team_messages", present: "1", removable: "1" },
  signups: { table: "signups", present: "1", removable: "1" },
  // The same table also holds what the tool itself counts as signups.
  events: { table: "daily_metrics", present: EVENT_ROWS, removable: "1" },
  subscriptions: { table: "subscriptions", present: "1", removable: "1" },
  // The same table also holds what each subscription brought, which goes with the subscription: see revenue.ts.
  invoices: { table: "revenue_months", present: "t.external_id GLOB 'inv:*'", removable: "1" },
  activity_email: activity("email"), activity_call: activity("call"), activity_meeting: activity("meeting"), activity_note: activity("note"), activity_task: activity("task"),
};

/** Only a part of these is read, so only that part can be missing. */
const RANGE: Partial<Record<ObjectName, string>> = {
  days: " AND t.day BETWEEN ?3 AND ?4", events: " AND t.day BETWEEN ?3 AND ?4",
  // Of a week that was read, only the rows that count most now. Weeks too old to be of use, and weeks that started on another day, go too.
  searches: ` AND (t.week_start < date(?4, '-${7 * SEARCH_WEEKS - 1} days') OR strftime('%w', t.week_start) <> strftime('%w', ?3) OR t.week_start IN (SELECT n.week_start FROM search_rows n WHERE n.source_id = ?1 AND n.updated_at >= ?2))`,
  meetings: " AND t.starts_at >= ?3 AND t.starts_at < ?4", messages: " AND t.said_at >= ?3 AND t.said_at < ?4", signups: " AND t.signed_up_at >= ?3 AND t.signed_up_at < ?4",
};
// Only the last three years are read. The first month of them is left alone, because it isn't read whole.
RANGE.invoices = ` AND t.month > strftime('%Y-%m', ?2 / 1000, 'unixepoch', '-${REVENUE_MONTHS - 1} months')`;
const rangeOf = (object: ObjectName): string => (isActivity(object) ? " AND t.happened_at >= ?3" : RANGE[object] ?? "");
/** ?1 is the source and ?2 the start of the read. */
const goneRows = (object: ObjectName): string => {
  const { table, present, removable } = TABLES[object];
  return `FROM ${table} t WHERE t.source_id = ?1 AND ${present} AND t.updated_at < ?2 AND ${removable}${rangeOf(object)}`;
};
const values = (sourceId: string, object: ObjectName, read: Read) => [sourceId, Date.parse(read.started), ...(object === "days" || object === "events" || object === "searches" ? [read.from, read.to] : []), ...(object === "meetings" || object === "messages" ? Object.values(utcRange(read)).map((one) => one.getTime()) : []), ...(object === "signups" ? Object.values(utcRange({ ...read, from: addDays(read.from, 1) /* the first day begins later in the west */ })).map((one) => one.getTime()) : []), ...(isActivity(object) ? [Date.parse(read.from)] : [])];

/** A brief says when and with whom, so it goes with its meeting. */
export const BRIEFS_OF = "DELETE FROM outputs WHERE module = 'accounts' AND kind = 'brief' AND subject_ref IN";

export async function findGone({ DB }: Pick<Env, "DB">, sourceId: string, object: ObjectName, read: Read): Promise<{ missing: number; total: number; tooMany: boolean }> {
  const { table, present } = TABLES[object];
  const [gone, all] = await DB.batch<{ n: number }>([
    DB.prepare(`SELECT count(*) AS n ${goneRows(object)}`).bind(...values(sourceId, object, read)),
    DB.prepare(`SELECT count(*) AS n FROM ${table} t WHERE t.source_id = ?1 AND ${present}`).bind(sourceId),
  ]);
  const missing = gone!.results[0]!.n;
  const total = all!.results[0]!.n;
  // Daily numbers can be read again at any time, so revised days only need one sign that the tool answers at all.
  if (object === "days" || object === "events") return { missing: read.rowsIn > 0 ? missing : 0, total, tooMany: false };
  if (object === "searches") return { missing, total, tooMany: false };
  // A ticket that was deleted or is over a year old. Each read brings all that count, so none is kept back. No ticket at all would be strange.
  if (object === "tickets") return { missing: read.rowsIn > 0 ? missing : 0, total, tooMany: false };
  // A canceled meeting or a deleted message has to go, however many there are.
  if (object === "meetings" || object === "messages") return { missing, total, tooMany: false };
  return { missing, total, tooMany: missing > 10 && missing > 0.2 * total };
}

/** Removes some of them and returns how many are left. */
export async function removeGone({ DB }: Pick<Env, "DB">, sourceId: string, object: ObjectName, read: Read, now: Date): Promise<number> {
  const bound = values(sourceId, object, read);
  const some = `SELECT t.id ${goneRows(object)} ORDER BY t.id LIMIT ${ROWS_AT_ONCE}`;
  const count = DB.prepare(`SELECT count(*) AS n ${goneRows(object)}`).bind(...bound);
  const change = object === "deals"
    ? [
        DB.prepare(`INSERT INTO deal_events (id, source_id, external_id, deal_id, field, happened_at, origin)
          SELECT lower(hex(randomblob(16))), ?1, d.external_id || '|deleted|' || ?3, d.id, 'deleted', ?3, 'crm' FROM deals d WHERE d.id IN (${some})
          ON CONFLICT (source_id, external_id) DO NOTHING`).bind(...bound, now.getTime()),
        // The ones that were just written down. One that is left out keeps its mark, and its history knows the day.
        DB.prepare("UPDATE deals SET deleted_at = ?3 WHERE source_id = ?1 AND updated_at < ?2 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM deal_events e WHERE e.deal_id = deals.id AND e.field = 'deleted' AND e.happened_at = ?3)").bind(...bound, now.getTime()),
      ]
    : NAMES.includes(object)
    ? [
        ...(object === "pipelines" ? [DB.prepare(`UPDATE stages SET is_active = 0 WHERE pipeline_id IN (${some})`).bind(...bound)] : []),
        DB.prepare(`UPDATE ${TABLES[object].table} SET is_active = 0 WHERE id IN (${some})`).bind(...bound),
      ]
    : [...(object === "meetings" ? [DB.prepare(`${BRIEFS_OF} (${some})`).bind(...bound)] : []), DB.prepare(`DELETE FROM ${TABLES[object].table} WHERE id IN (${some})`).bind(...bound), ...(object === "subscriptions" ? [dropLostMonths(DB, sourceId)] : [])];
  const results = await DB.batch<{ n: number }>([...change, count]);
  return results.at(-1)!.results[0]!.n;
}

/** Is there activity of a kind that the owner doesn't want any more? */
export const hasUnchosen = async ({ DB }: Pick<Env, "DB">, sourceId: string, chosen: readonly string[]): Promise<boolean> =>
  (await DB.prepare("SELECT EXISTS (SELECT 1 FROM activities WHERE source_id = ?1 AND kind NOT IN (SELECT value FROM json_each(?2))) AS yes").bind(sourceId, JSON.stringify(chosen)).first<number>("yes")) === 1;

/** Removes some of it. Returns whether there is more. */
export async function removeUnchosen({ DB }: Pick<Env, "DB">, sourceId: string, chosen: readonly string[]): Promise<boolean> {
  const kinds = JSON.stringify(chosen);
  const { meta } = await DB.prepare(`DELETE FROM activities WHERE id IN (SELECT id FROM activities WHERE source_id = ?1 AND kind NOT IN (SELECT value FROM json_each(?2)) LIMIT ${ROWS_AT_ONCE})`).bind(sourceId, kinds).run();
  return meta.changes > 0;
}

/** Are there daily totals of events? For an owner who doesn't want them any more. */
export const hasEvents = async ({ DB }: Pick<Env, "DB">, sourceId: string): Promise<boolean> =>
  (await DB.prepare(`SELECT EXISTS (SELECT 1 FROM daily_metrics t WHERE t.source_id = ?1 AND ${EVENT_ROWS}) AS yes`).bind(sourceId).first<number>("yes")) === 1;

/** Removes some of them. Returns whether there may be more. */
export async function removeEvents({ DB }: Pick<Env, "DB">, sourceId: string): Promise<boolean> {
  const { meta } = await DB.prepare(`DELETE FROM daily_metrics WHERE id IN (SELECT t.id FROM daily_metrics t WHERE t.source_id = ?1 AND ${EVENT_ROWS} LIMIT ${ROWS_AT_ONCE})`).bind(sourceId).run();
  return meta.changes > 0;
}

/** Whoever picks a kind again later gets all of it, and not only what is new since. Returns a statement that hasn't run. */
export const forgetUnchosen = ({ DB }: Pick<Env, "DB">, sourceId: string, chosen: readonly ActivityKind[]): D1PreparedStatement =>
  DB.prepare("DELETE FROM sync_cursors WHERE source_id = ?1 AND object GLOB 'activity_*' AND replace(replace(object, ':route', ''), ':text', '') NOT IN (SELECT value FROM json_each(?2))").bind(sourceId, JSON.stringify(chosen.map((kind) => `activity_${kind}`)));

/** The same for the text of a kind. Returns a statement that hasn't run. */
export const forgetTexts = ({ DB }: Pick<Env, "DB">, sourceId: string, chosen: readonly string[]): D1PreparedStatement =>
  DB.prepare("DELETE FROM sync_cursors WHERE source_id = ?1 AND object GLOB 'activity_*:text' AND object NOT IN (SELECT value FROM json_each(?2))").bind(sourceId, JSON.stringify(chosen.map((kind) => `activity_${kind}:text`)));

/** Is there any text of this CRM, or a note that there was? */
export const hasTexts = async ({ DB }: Pick<Env, "DB">, sourceId: string): Promise<boolean> =>
  (await DB.prepare("SELECT EXISTS (SELECT 1 FROM activity_text t JOIN activities a ON a.id = t.activity_id WHERE a.source_id = ?1) AS yes").bind(sourceId).first<number>("yes")) === 1;

/**
 * Which route last read this kind of record, kept as a row of its own beside
 * the cursor. Routes word the same deal differently, so a sync has to know when
 * it is the first one after a change of route.
 */
export const routeRow = (object: ObjectName): string => `${object}:route`;

export async function closeCursor({ DB }: Pick<Env, "DB">, sourceId: string, object: ObjectName, read: { started: string; route: string }, now: Date): Promise<void> {
  await DB.batch([
    DB.prepare("UPDATE sync_cursors SET position = NULL, updated_through = ?3, updated_at = ?4 WHERE source_id = ?1 AND object = ?2").bind(sourceId, object, Date.parse(read.started), now.getTime()),
    DB.prepare("UPDATE sync_cursors SET position = ?3 WHERE source_id = ?1 AND object = ?2").bind(sourceId, routeRow(object), read.route),
  ]);
}

/** Records the last complete read found. Kept companies and deleted deals are left out, as they are at the tool. */
export async function countSaved({ DB }: Pick<Env, "DB">, sourceId: string, object: ObjectName): Promise<number> {
  const { table, present } = TABLES[object];
  return (await DB.prepare(`SELECT count(*) AS n FROM ${table} t WHERE t.source_id = ?1 AND ${present} AND t.updated_at >= coalesce((SELECT updated_through FROM sync_cursors WHERE source_id = ?1 AND object = ?2), 0)`)
    .bind(sourceId, object).first<number>("n"))!;
}
