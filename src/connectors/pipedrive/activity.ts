// Calls, meetings and tasks: that they took place. In Pipedrive all of them are
// activities of one list, and a word says which kind each one is. What was
// written and who was invited goes no further than call.ts, which doesn't name
// it. Emails are left out: Pipedrive tells them only mailbox by mailbox or deal
// by deal. So are notes, whose list is their text.
import { instantOf } from "../../core/dates.ts";
import { collect, shortText } from "../records.ts";
import { activityRecord, MissingRight, type ActivityRecord, type Page, type Reads } from "../types.ts";
import { NotThere, type Activity, type PipedriveApi } from "./call.ts";
import { standard } from "./fields.ts";
import { idText } from "./ids.ts";
import { refOf, startOf, utc } from "./map.ts";

const PAGE = 500;
type Params = Reads["activity_call.page"]["params"];
type Kind = "call" | "meeting" | "task";
/** Every type a company makes itself is a task. Its name alone doesn't tell whether someone talked to a customer. */
const kindOf = (type: string | null | undefined): Kind => (type === "call" ? "call" : type === "meeting" || type === "lunch" ? "meeting" : "task");

/** How it ended, such as "Connected" or "Completed". A guest who didn't come is written as in the other CRMs. */
const ending = (word: string | undefined): string | null => (word && /^no[\s-]?show$/i.test(word.trim()) ? "No show" : shortText(word));

/** When it is due. Pipedrive writes the time in UTC, and a day without one is a day where the company is. */
function dueAt({ due_date: day, due_time: time }: Activity, zone: string): string | null {
  if (!day) return null;
  const clock = /^(\d{2}:\d{2})(?::\d{2})?$/.exec(time ?? "")?.[1];
  return clock ? instantOf(day, clock, "UTC").toISOString() : startOf(day, zone);
}

export function activityReads(api: PipedriveApi, zoneOf: () => Promise<string>) {
  const read = (kind: Kind) => async ({ position, from, since }: Params): Promise<Page<ActivityRecord>> => {
    const zone = await zoneOf();
    // A call that is only planned hasn't taken place.
    const { rows, next } = await api.activities(PAGE, position, { since, doneOnly: kind === "call" }).catch((error: unknown) => { throw error instanceof NotThere ? new MissingRight() : error; });
    const isOurs = (row: Activity) => kindOf(row.type) === kind && row.is_deleted !== true;
    // An outcome is a number, and the list of fields has its words. Most pages need no second question.
    const words = kind !== "task" && rows.some((row) => isOurs(row) && row.outcome != null) ? standard(await api.fields("activities"), "outcome")?.options : undefined;
    const about = (row: Activity) => ({
      companyExternalId: idText(row.org_id), dealExternalId: idText(row.deal_id),
      contactExternalIds: [...new Set([row.person_id, ...(row.participants ?? []).map((one) => one.person_id)].flatMap((id) => idText(id) ?? []))],
    });
    const isLinked = (row: Activity) => { const { companyExternalId, dealExternalId, contactExternalIds } = about(row); return companyExternalId !== null || dealExternalId !== null || contactExternalIds.length > 0; };
    // A meeting that belongs to no customer is the team's own business.
    const own = rows.filter((row) => isOurs(row) && (kind !== "meeting" || isLinked(row)));
    const { records, skipped } = collect(own, activityRecord, (item) => {
      const row = item as Activity, done = utc(row.marked_as_done_time), due = dueAt(row, zone);
      return {
        externalId: `${kind}:${idText(row.id)}`, kind, direction: null, outcome: kind === "task" ? (row.done ? "Completed" : "Open") : ending(words?.get(String(row.outcome))), subject: shortText(row.subject),
        // People tick off a call or a meeting later. A task counts when it was ticked off.
        happenedAt: (kind === "task" ? done ?? due : due ?? done) ?? utc(row.add_time), ownerExternalId: idText(row.owner_id), ...about(row),
      };
    }, refOf);
    return { records: records.filter((one) => one.happenedAt >= new Date(from).toISOString()), skipped, next };
  };
  return { "activity_call.page": read("call"), "activity_meeting.page": read("meeting"), "activity_task.page": read("task") };
}
