// Calls, meetings and tasks: that they took place. Attio sends the words of a
// task and the description of a meeting along, and they go no further than
// call.ts, which doesn't name them. Emails are left out: Attio gives their list
// only to programs that it lets in one by one. So are notes, whose list is their
// text.
import { instantOf } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { collect, instantText, shortText } from "../records.ts";
import { activityRecord, MissingRight, type ActivityKind, type ActivityRecord, type Page, type Reads } from "../types.ts";
import { NotThere, type AttioApi, type AttioRecord, type Meeting, type Member, type Task, type Value } from "./call.ts";
import { isRecordId } from "./ids.ts";
import { first, memberIn } from "./map.ts";
import { pageFrom } from "./page.ts";

const PAGE = 200, TASKS = 500, DAY = 86_400_000;
/** A meeting that was added late, or whose people Attio matched later, still comes in by day. At night on Monday, all are read. */
const LATE_DAYS = 7;
/** A series of meetings can go on for years. */
const AHEAD_DAYS = 14;
type Params = Reads["activity_call.page"]["params"];
type Made = Omit<ActivityRecord, "externalId" | "kind" | "happenedAt"> & { happenedAt: string | null };

/** Attio leaves out a right that is missing, and a part that this account doesn't have, in two ways. Both mean that nothing comes in. */
const optional = async <T>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => { throw error instanceof NotThere ? new MissingRight() : error; });

type Linked = { object: string | undefined; id: string | undefined };
const about = (links: readonly Linked[]) => {
  const of = (object: string) => links.flatMap((one) => (one.object === object && isRecordId(one.id) ? [one.id] : []));
  return { companyExternalId: of("companies")[0] ?? null, dealExternalId: of("deals")[0] ?? null, contactExternalIds: [...new Set(of("people"))] };
};
const isLinked = (one: ReturnType<typeof about>) => one.companyExternalId !== null || one.dealExternalId !== null || one.contactExternalIds.length > 0;

export function activityReads(api: AttioApi, zoneOf: () => Promise<string>) {
  function finish<T>(kind: ActivityKind, rows: readonly T[], idOf: (row: T) => string, make: (row: T) => Made, from: string, next: string | null): Page<ActivityRecord> {
    const ref = (item: unknown) => (isRecordId(idOf(item as T)) ? idOf(item as T) : null);
    const { records, skipped } = collect(rows, activityRecord, (item) => ({ externalId: ref(item) && `${kind}:${ref(item)}`, kind, ...make(item as T) }), ref);
    return { records: records.filter((one) => one.happenedAt >= new Date(from).toISOString()), skipped, next };
  }

  return {
    "activity_call.page": async ({ position, from, since }: Params): Promise<Page<ActivityRecord>> => {
      // A call is written down when it has ended, or later.
      const { rows, next } = await optional(pageFrom(api, "phone_calls", position, PAGE, new Date(since ?? from).toISOString()));
      const all = (row: AttioRecord, slug: string): Value[] => row.values[slug] ?? [];
      const links = (values: readonly Value[]) => values.map((one): Linked => ({ object: shortText(one.target_object) ?? undefined, id: shortText(one.target_record_id) ?? undefined }));
      return finish("call", rows, (row) => row.id.record_id, (row) => {
        const direction = shortText((first(row, "direction")?.option as { title?: unknown } | undefined)?.title), people = links([...all(row, "caller"), ...all(row, "participants")]);
        const colleague = people.find((one) => /^workspace[-_]members?$/.test(one.object ?? ""))?.id;
        return {
          direction: direction === "Inbound" ? "in" : direction === "Outbound" ? "out" : null, outcome: shortText((first(row, "outcome")?.option as { title?: unknown } | undefined)?.title), subject: shortText(first(row, "title")?.value),
          happenedAt: instantText(first(row, "timestamp")?.value), ownerExternalId: colleague ?? memberIn(first(row, "created_by")), ...about([...links(all(row, "linked_records")), ...people]),
        };
      }, from, next);
    },

    "activity_meeting.page": async ({ position, from, since }: Params): Promise<Page<ActivityRecord>> => {
      const timezone = await zoneOf();
      const start = since ? Math.max(Date.parse(from), Date.parse(since) - LATE_DAYS * DAY) : Date.parse(from);
      const { data, next } = await optional(api.meetings({ from: new Date(start).toISOString(), to: new Date(Date.now() + AHEAD_DAYS * DAY).toISOString(), timezone, cursor: position }));
      // Who of the team it was is good to have, and no reason to leave the meeting out.
      const members = data.length === 0 ? [] : await api.members().catch((error: unknown): Member[] => { if (error instanceof MissingRight) return []; throw error; });
      const memberOf = new Map(members.flatMap((one) => (one.email_address ? [[one.email_address.toLowerCase(), one.id.workspace_member_id] as const] : [])));
      const linksOf = (row: Meeting) => about(row.linked_records.map((one) => ({ object: one.object_slug, id: one.record_id })));
      // One that belongs to no customer is the team's own business.
      return finish("meeting", data.filter((row) => isLinked(linksOf(row))), (row) => row.id.meeting_id, ({ start: at, ...row }) => ({
        direction: null, outcome: null, subject: shortText(row.title), happenedAt: at.date ? instantOf(at.date, "00:00", timezone).toISOString() : instantText(at.datetime),
        ownerExternalId: row.participants.toSorted((a, b) => Number(b.is_organizer) - Number(a.is_organizer)).flatMap((one) => memberOf.get(one.email_address?.toLowerCase() ?? "") ?? [])[0] ?? null, ...linksOf({ start: at, ...row }),
      }), from, next);
    },

    "activity_task.page": async ({ position, from }: Params): Promise<Page<ActivityRecord>> => {
      const offset = position === null ? 0 : Number(position);
      if (!Number.isSafeInteger(offset) || offset < 0) throw new AppError("tool_bad_answer");
      const rows = await optional(api.tasks(TASKS, offset));
      return finish("task", rows, (row) => row.id.task_id, (row: Task) => ({
        direction: null, outcome: row.is_completed ? "Completed" : "Open",
        // A task in Attio has no title, only what someone wrote.
        subject: null, happenedAt: instantText(row.completed_at) ?? instantText(row.deadline_at) ?? instantText(row.created_at),
        ownerExternalId: row.assignees.map((one) => memberIn(one)).find((id) => id !== null) ?? null, ...about(row.linked_records.map((one) => ({ object: one.target_object_id, id: one.target_record_id }))),
      }), from, rows.length < TASKS ? null : String(offset + TASKS));
    },
  };
}
