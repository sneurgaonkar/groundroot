// One person's list, or everyone's for an owner. What someone may see is
// decided here, and what counts in src/metrics/followups.ts.
import { eq, inArray, sql } from "drizzle-orm";
import { LONGEST_SNOOZE_DAYS, MOST_FOLLOWUPS, MOST_LEADS } from "../core/api/followups.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import type { Returns } from "../core/contract.ts";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import { listed } from "../brain/facts.ts";
import { mayEdit } from "../brain/person.ts";
import type { Db } from "../db/index.ts";
import { followupMarks } from "../db/schema.ts";
import { lastContacts, onlySample, readFollowups, type Followup, type Followups } from "../metrics/index.ts";
import { nameOfOwner, ownNumbers, readOwners, type CrmOwner } from "./people.ts";
import { findReopen, REOPEN } from "./reopen.ts";

defineErrors({
  // The same words for something that is gone and for something on another person's list.
  followup_gone: { status: 409, what: "This isn't on your list any more.", next: "Reload the page to see what is." },
  followup_until: { status: 400, what: "It can't wait until that day.", next: `Pick a day after today, at most ${LONGEST_SNOOZE_DAYS} days from now.` },
});

export type ListContext = { env: Env; db: Db; workspace: Workspace; now: Date; person: { id: string; role: Role; ipHash: string } };
type Mark = (typeof followupMarks.$inferSelect)["action"];
type Seen = Followups & { crm: CrmOwner[]; own: string[]; who: string; people: { id: string; name: string }[] | null; items: Followup[] };

const isOn = (one: Followup, ids: readonly string[]) => one.ownerIds.some((id) => ids.includes(id));
/** Two records of one colleague in the CRM are one person. */
const recordsOf = (all: readonly CrmOwner[], id: string): string[] => {
  const one = all.find((other) => other.id === id);
  return all.filter((other) => other.id === id || (one?.personId && other.personId === one.personId)).map((other) => other.id);
};

/** Whose records someone sees, and whose an owner can pick. `ids` are their records in the CRM, and mean nothing with "all". */
export async function whoseList(ctx: ListContext, asked: string | undefined): Promise<Pick<Seen, "crm" | "own" | "who"> & { sample: boolean; ids: string[]; people: { id: string; name: string }[] | null }> {
  const sample = await onlySample(ctx.db), { owners: crm } = await readOwners(ctx, sample);
  const own = ownNumbers(crm, ctx.person.id), isOwner = ctx.person.role === "owner";
  // Only an owner can ask for more than their own. Anyone else gets their own, whatever stands in the address.
  const who = !isOwner ? "mine" : asked === "all" || asked === "mine" || crm.some((one) => one.id === asked) ? asked! : own.length > 0 ? "mine" : "all";
  return {
    sample, crm, own, who, ids: who === "mine" ? own : recordsOf(crm, who),
    people: isOwner ? crm.filter((one, i) => crm.findIndex((other) => (one.personId ? other.personId === one.personId : other.id === one.id)) === i).map((one) => ({ id: one.id, name: nameOfOwner(one) })) : null,
  };
}

async function look(ctx: ListContext, asked: string | undefined, marked = true): Promise<Seen> {
  const [found, { crm, own, who, ids, people }] = await Promise.all([readFollowups(ctx, { marked }), whoseList(ctx, asked)]);
  return { ...found, crm, own, who, people, items: who === "all" ? found.items : found.items.filter((one) => isOn(one, ids)) };
}

export async function listFollowups(ctx: ListContext, asked?: string): Promise<Returns<"followups">> {
  const { person: { role }, now, workspace } = ctx;
  const { knowledge, rules, rulesFrom, crm, own, who, people, items } = await look(ctx, asked);
  const extra = new Set(items.filter((one) => one.kind === "lead").slice(MOST_LEADS));
  const shown = items.filter((one) => !extra.has(one)).slice(0, MOST_FOLLOWUPS);
  const contacts = await lastContacts(ctx, knowledge, shown.filter((one) => one.kind === "deal" && one.since === null).map((one) => one.deal!.id));
  const names = new Map(crm.map((one) => [one.id, nameOfOwner(one)]));
  const canRead = role !== "reader";
  return {
    state: knowledge.state, missing: knowledge.missing, through: knowledge.through?.toISOString() ?? null, late: knowledge.late, sample: knowledge.sample, rules, rulesFrom, noShows: knowledge.told.includes("meeting") && knowledge.silent.length === 0, silent: knowledge.silent, crms: knowledge.tools,
    linked: own.length > 0, who, canMark: canRead, total: items.length, today: localDay(now, workspace.timeZone),
    people,
    items: shown.map(({ item, kind, company, deal, person, title, lead, since, ownerIds }) => ({
      item, kind, company, deal, person: canRead ? person : null, title: canRead ? title : null, since: since ?? (deal && contacts.get(deal.id)) ?? null,
      lead: lead && { channel: lead.channel, hours: lead.hours },
      owners: who === "all" ? ownerIds.flatMap((id) => names.get(id) ?? []) : null,
    })),
  };
}

export async function countFollowups(ctx: ListContext): Promise<Returns<"followupCount">> {
  const { knowledge, items, own } = await look(ctx, "all");
  if (knowledge.state !== "ok") return { mine: null, all: null };
  if (own.length > 0) return { mine: items.filter((one) => isOn(one, own)).length, all: null };
  return { mine: null, all: ctx.person.role === "owner" ? items.length : null };
}

/** Finds it among all there is, also what is marked already, so that asking twice works. */
async function findItem(ctx: ListContext, item: string, marked: boolean): Promise<{ item: string; covers: string[] } | undefined> {
  if (item.startsWith(REOPEN)) return findReopen(ctx, item, marked);
  const seen = await look(ctx, "all", marked);
  return seen.items.find((one) => (one.item === item || one.covers.includes(item)) && (ctx.person.role === "owner" || isOn(one, seen.own)));
}
const audit = ({ db, person }: ListContext, action: string, item: string) => { const [kind, id] = item.split(":") as [string, string]; return auditInsert(db, { actorId: person.id, action, targetKind: kind, targetId: id, result: "ok", ipHash: person.ipHash }); };

export async function markFollowup(ctx: ListContext, item: string, action: Mark, untilDay: string | null): Promise<void> {
  const { db, now, person, workspace: { timeZone } } = ctx;
  const today = localDay(now, timeZone);
  if (action === "snooze" && (!untilDay || untilDay <= today || untilDay > addDays(today, LONGEST_SNOOZE_DAYS))) throw new AppError("followup_until");
  const until = action === "snooze" ? instantOf(untilDay!, "00:00", timeZone) : null;
  const found = await findItem(ctx, item, false);
  if (!found) throw new AppError("followup_gone");
  const [before] = await db.select().from(followupMarks).where(eq(followupMarks.item, found.item));
  // The same again changes nothing, unless it came back since.
  if (before?.action === action && before.until?.getTime() === until?.getTime() && !(await findItem(ctx, item, true))) return;
  await changeIf(db, { no_access: mayEdit(db, person) }, [
    // One value, however many records it stands for.
    db.insert(followupMarks).select(sql`select value ->> 0, ${now.getTime()}, ${now.getTime()}, value ->> 1, ${action}, ${until?.getTime() ?? null}, ${person.id} from json_each(${JSON.stringify(found.covers.map((one) => [newId(), one]))}) where true`)
      .onConflictDoUpdate({ target: followupMarks.item, set: { action, until, userId: person.id, updatedAt: now } }),
    audit(ctx, action === "done" ? "followup.done" : "followup.snooze", found.item),
  ]);
}

export async function unmarkFollowup(ctx: ListContext, item: string): Promise<void> {
  const { db, person } = ctx;
  const found = await findItem(ctx, item, false);
  if (!found) throw new AppError("followup_gone");
  const [marked] = await db.select({ id: followupMarks.id }).from(followupMarks).where(inArray(followupMarks.item, listed(found.covers))).limit(1);
  if (!marked) return;
  await changeIf(db, { no_access: mayEdit(db, person) }, [db.delete(followupMarks).where(inArray(followupMarks.item, listed(found.covers))), audit(ctx, "followup.undo", found.item)]);
}

/** Longer than any rule looks back, and than anyone can put something off. */
const KEEP_DAYS = 120;
const RECORD = sql.raw("substr(followup_marks.item, instr(followup_marks.item, ':') + 1)");
const ofPromise = sql.raw("followup_marks.item glob 'promise:*'");
/**
 * Marks that ran out, or whose record is gone: deleted in the CRM, with its tool, or because someone asked to be forgotten.
 * A lost deal that was dealt with stays so for as long as it is here. A promise that was ticked off does for as long as its call is here. Its quote can be missing for a night, while the call is read again.
 */
export const oldMarks = (db: Db, now: Date) => db.delete(followupMarks).where(sql`case when ${ofPromise} then coalesce((select id from utterances where id = ${RECORD}), (select id from quotes where id = ${RECORD})) is null
  when followup_marks.item glob ${`${REOPEN}*`} then (select id from deals where id = ${RECORD}) is null
  else ${followupMarks.updatedAt} < ${now.getTime() - KEEP_DAYS * 24 * 60 * 60_000} or coalesce((select id from deals where id = ${RECORD}), (select id from leads where id = ${RECORD}), (select id from activities where id = ${RECORD}), (select id from meetings where id = ${RECORD})) is null end`);
