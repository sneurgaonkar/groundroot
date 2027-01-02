// What counts as being in contact with a customer, and whether the CRM tells
// us enough to say that nobody was. The follow-up list and the activity view
// both read it from here.
import { and, eq, inArray, like, ne, sql, type SQL } from "drizzle-orm";
import { LATE_AFTER_HOURS } from "../connectors/late.ts";
import { TOOLS } from "../connectors/tools.ts";
import type { ToolKind } from "../connectors/types.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX, sources, syncCursors } from "../db/schema.ts";
import type { MetricsContext } from "./types.ts";

/** What a calendar or a mail program writes by itself. "Re: Invitation" is a person who answers, so only the start counts. */
const NOTICES = [
  "accepted:", "declined:", "tentative:", "tentatively accepted:", "invitation:", "updated invitation:", "canceled:", "cancelled:", "canceled event:", "cancelled event:",
  "new time proposed:", "proposed new time:", "notification:", "automatic reply:", "auto-reply:", "autoreply:", "out of office:",
];
export const isNotice = (subject: SQL): SQL => sql`coalesce(exists (select 1 from json_each(${JSON.stringify(NOTICES)}) n where instr(lower(trim(${subject})), n.value) = 1), 0)`;
const NO_SHOW = "no show";
/** The guest didn't come. */
export const isNoShow = (outcome: SQL): SQL => sql`coalesce(lower(${outcome}) = ${NO_SHOW}, 0)`;
/** A meeting that didn't take place. */
export const isOff = (outcome: SQL): SQL => sql`coalesce(lower(${outcome}) in ('canceled', 'cancelled', 'rescheduled', ${NO_SHOW}), 0)`;

/** A call that nobody picked up. It was an attempt, and nobody talked. */
const isMissedCall = (outcome: SQL): SQL => sql`coalesce(lower(${outcome}) in ('no answer', 'left voicemail', 'left live message', 'busy', 'wrong number'), 0)`;
/** They wrote, or a call or a meeting took place. An email that only we sent isn't a talk. `a` is a row of activities. */
export const isTalk: SQL = sql`((a.kind = 'email' and a.direction = 'in' and not ${isNotice(sql`a.subject`)}) or (a.kind = 'call' and not ${isMissedCall(sql`a.outcome`)}) or (a.kind = 'meeting' and not ${isOff(sql`a.outcome`)}))`;

export const CONTACT_KINDS = ["email", "call", "meeting"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
const LATE_MS = LATE_AFTER_HOURS * 60 * 60_000;

export type Knowledge = {
  /** "none": no CRM that can tell, such as Attio or Pipedrive, which give no emails. "off": not all of it is copied. "reading": the first copy isn't finished. */
  state: "ok" | "none" | "off" | "reading";
  sample: boolean;
  /** The connections that bring activity. */
  sourceIds: string[];
  /** Kinds that nobody picked, or that the key may not read. */
  missing: ContactKind[];
  /** Kinds that every one of them brings, and of which the first copy is finished. */
  told: ContactKind[];
  /** The names of those that bring it, and of those among them whose meetings don't say whether the guest came. */
  tools: string[];
  silent: string[];
  /** Up to when all of it is known. Nothing after this moment can be missed, so rules look no further. */
  through: Date | null;
  late: boolean;
};

/** Real and made-up companies never stand in one list. The sample counts until a CRM of your own brings deals or activity. */
export const onlySample = async (db: Db): Promise<boolean> => (await db.get<{ only: number }>(sql.raw(`select not exists (select 1 from deals where id not glob '${SAMPLE_PREFIX}*') and not exists (select 1 from activities where id not glob '${SAMPLE_PREFIX}*')
  and exists (select 1 from deals where id glob '${SAMPLE_PREFIX}*') as only`)))!.only === 1;

/** `asked`: the kinds without which the answer would be a guess. */
export async function readKnowledge({ db, now }: Pick<MetricsContext, "db" | "now">, asked: readonly ContactKind[] | Promise<readonly ContactKind[]>): Promise<Knowledge> {
  // All at once, although most answers need only some of it.
  const able = Object.values(TOOLS).filter((tool) => tool.activity).map((tool) => tool.kind);
  const [wanted, isSample, found, cursors] = await Promise.all([
    asked, onlySample(db),
    db.select({ id: sources.id, kind: sources.kind, kinds: sources.activityKinds, noRight: sources.missingRights }).from(sources)
      .where(and(inArray(sources.kind, able satisfies ToolKind[]), eq(sources.route, "direct"), ne(sources.status, "disconnected"))),
    db.select({ sourceId: syncCursors.sourceId, object: syncCursors.object, through: syncCursors.updatedThrough }).from(syncCursors).where(like(syncCursors.object, "activity_%")),
  ]);
  if (isSample) return { state: "ok", sample: true, sourceIds: [`${SAMPLE_PREFIX}source`], missing: [], told: [...CONTACT_KINDS], tools: [], silent: [], through: now, late: false };
  const isPicked = (kind: ContactKind) => found.length > 0 && found.every((one) => one.kinds?.includes(kind) && !one.noRight?.includes(`activity_${kind}`));
  const timesOf = (kind: ContactKind) => found.map(({ id }) => cursors.find((one) => one.sourceId === id && one.object === `activity_${kind}`)?.through?.getTime() ?? null);
  const told = CONTACT_KINDS.filter((kind) => isPicked(kind) && !timesOf(kind).includes(null));
  const tools = found.map((one) => TOOLS[one.kind as ToolKind]);
  const nothing = { sample: false, sourceIds: found.map((one) => one.id), told, tools: tools.map(({ title }) => title), silent: tools.filter((one) => one.silentMeetings).map(({ title }) => title), through: null, late: false };
  if (found.length === 0) return { ...nothing, state: "none", missing: [...wanted] };
  const missing = wanted.filter((kind) => !isPicked(kind));
  // What a CRM doesn't give, nobody can switch on.
  if (missing.some((kind) => found.some(({ kind: tool }) => !TOOLS[tool as ToolKind].activity!.includes(kind)))) return { ...nothing, state: "none", missing };
  if (missing.length > 0) return { ...nothing, state: "off", missing };
  const times = wanted.flatMap(timesOf);
  if (times.includes(null)) return { ...nothing, state: "reading", missing: [] };
  const through = Math.min(now.getTime(), ...(times as number[]));
  return { ...nothing, state: "ok", missing: [], through: new Date(through), late: now.getTime() - through > LATE_MS };
}
