// What someone did with customers, week by week: only for that person. And what
// the team did together, without a name, and only where at least four people did
// it, so that a total never says what one of them did. There is no sum over
// kinds or weeks, because one could be worked back to a person from it.
import { sql } from "drizzle-orm";
import { weekStart } from "../core/dates.ts";
import { CONTACT_KINDS, isNotice, isOff, readKnowledge, type ContactKind, type Knowledge } from "./contact.ts";
import { lastWeekStart, spanOf, today, weeksUpTo } from "./periods.ts";
import type { MetricsContext, Period } from "./types.ts";

export const LEAST_PEOPLE = 4;
const WEEKS = 12;
/** Two notes of a meeting by one person this close to each other are one meeting. */
const SAME_MS = 15 * 60_000;

type Counts = Record<ContactKind, number | null>;
type Seen = { sample: boolean; late: boolean; through: Date | null; kinds: { kind: ContactKind; state: Knowledge["state"] }[] };
export type OwnActivity = Seen & { weeks: ({ weekStart: string; complete: boolean; won: number } & Counts)[] };
export type TeamActivity = Seen & { weeks: ({ weekStart: string } & Counts)[] };

/** Each kind for itself: someone may have allowed calls and not emails. */
async function see(ctx: MetricsContext): Promise<Seen & { sourceIds: string[] }> {
  const all = await Promise.all(CONTACT_KINDS.map(async (kind) => ({ kind, ...await readKnowledge(ctx, [kind]) })));
  const known = all.filter((one) => one.state === "ok");
  const through = known.length > 0 ? new Date(Math.min(...known.map((one) => one.through!.getTime()))) : null;
  return { sample: all[0]!.sample, sourceIds: all[0]!.sourceIds, late: known.some((one) => one.late), through, kinds: all.map(({ kind, state }) => ({ kind, state })) };
}

type Count = { week: number; kind: ContactKind; owner: string; n: number };
/**
 * Emails that went out, calls and meetings that took place. A calendar notice is nobody's work.
 * "cross join" keeps the order: each owner's weeks by the index, and not the years before them.
 */
const count = ({ db, workspace }: MetricsContext, { sourceIds, through }: Pick<Knowledge, "sourceIds" | "through">, weeks: readonly Period[], owners: readonly string[]) => db.all<Count>(sql`
  select w.key as week, a.kind, a.owner_id as owner, count(*) as n
  from json_each(${JSON.stringify(weeks.map((week) => spanOf(week, workspace.timeZone)))}) w cross join json_each(${JSON.stringify([...new Set(owners)])}) o
    cross join activities a on a.owner_id = o.value and a.happened_at >= w.value ->> 'from' and a.happened_at < w.value ->> 'to'
  where a.source_id in (select value from json_each(${JSON.stringify(sourceIds)})) and a.happened_at <= ${through?.getTime() ?? 0}
    and (a.kind = 'call' or (a.kind = 'email' and a.direction is not 'in' and not ${isNotice(sql`a.subject`)})
      or (a.kind = 'meeting' and not ${isOff(sql`a.outcome`)} and not exists (select 1 from activities b where b.owner_id = a.owner_id and b.kind = 'meeting' and not ${isOff(sql`b.outcome`)}
        and b.happened_at between a.happened_at - ${SAME_MS} and a.happened_at and (b.happened_at < a.happened_at or b.id < a.id))))
  group by w.key, a.kind, a.owner_id`);

const fill = (kinds: Seen["kinds"], value: (kind: ContactKind) => number | null): Counts =>
  Object.fromEntries(kinds.map(({ kind, state }) => [kind, state === "ok" ? value(kind) : null])) as Counts;
const isOver = (week: Period, { through }: Seen, ctx: MetricsContext) => through !== null && spanOf(week, ctx.workspace.timeZone).to <= through.getTime();

/** `owners`: the names in the CRM that are this one person, and nobody else's. */
export async function readOwnActivity(ctx: MetricsContext, owners: readonly string[]): Promise<OwnActivity> {
  const { db, workspace } = ctx;
  const { sourceIds, ...seen } = await see(ctx);
  const weeks = weeksUpTo(weekStart(today(ctx), workspace.weekStartsOn), WEEKS + 1);
  const [rows, won] = await Promise.all([
    count(ctx, { sourceIds, through: seen.through }, weeks, owners),
    db.all<{ week: number; n: number }>(sql`select w.key as week, count(*) as n from json_each(${JSON.stringify(weeks.map((week) => spanOf(week, workspace.timeZone)))}) w
      join deals d on d.closed_at >= w.value ->> 'from' and d.closed_at < w.value ->> 'to' where d.is_won and not d.is_open and d.deleted_at is null and d.owner_id in (select value from json_each(${JSON.stringify(owners)})) group by w.key`),
  ]);
  return {
    ...seen,
    weeks: weeks.map((week, i) => ({
      weekStart: week.from, complete: isOver(week, seen, ctx), won: won.find((one) => one.week === i)?.n ?? 0,
      ...fill(seen.kinds, (kind) => rows.filter((one) => one.week === i && one.kind === kind).reduce((sum, one) => sum + one.n, 0)),
    })),
  };
}

/**
 * Finished weeks only: a number that moves while you watch says who is at work.
 * `sameness`: for each way of telling people apart, who each name in the CRM is.
 * The way that finds the fewest people counts, so one person with two names there is one.
 */
export async function readTeamActivity(ctx: MetricsContext, owners: readonly string[], sameness: readonly ReadonlyMap<string, string>[]): Promise<TeamActivity> {
  const { sourceIds, ...seen } = await see(ctx);
  const weeks = weeksUpTo(lastWeekStart(ctx), WEEKS).filter((week) => isOver(week, seen, ctx));
  const rows = await count(ctx, { sourceIds, through: seen.through }, weeks, owners);
  return {
    ...seen,
    weeks: weeks.map((week, i) => ({
      weekStart: week.from,
      ...fill(seen.kinds, (kind) => {
        const own = rows.filter((one) => one.week === i && one.kind === kind);
        const people = Math.min(...[new Map<string, string>(), ...sameness].map((who) => new Set(own.map(({ owner }) => who.get(owner) ?? owner)).size));
        return people < LEAST_PEOPLE ? null : own.reduce((sum, one) => sum + one.n, 0);
      }),
    })),
  };
}
