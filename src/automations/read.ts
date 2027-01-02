import { and, desc, eq, sql } from "drizzle-orm";
import { connectedChat } from "../connectors/index.ts";
import { chatNames } from "../core/chat.ts";
import { AppError } from "../core/errors.ts";
import type { ReadContext } from "../core/module.ts";
import type { Place } from "../core/api/automations.ts";
import { automationMutes, automationRuns, automations, automationWaits, outputs, user } from "../db/schema.ts";
import { ownNumbers, readOwners } from "../followups/people.ts";
import { knowsAnswers } from "../metrics/index.ts";
import { DROPPED, HELD, WAITS } from "./errors.ts";
import { readRoutine } from "./routine.ts";
import { BY_HAND, NOTHING, readJson } from "./routine-run.ts";
import { routineSentence } from "./routine-words.ts";
import { fromOld, readNames, readRule } from "./rules.ts";
import { readAutomation } from "./run.ts";
import type { AutomationRow, AutomationsBody } from "./shapes.ts";
import { ruleSentence } from "./words.ts";

const LATEST = 20;

export async function readAutomations(context: Pick<ReadContext, "db" | "env" | "now" | "workspace" | "role" | "personId">): Promise<AutomationsBody> {
  const { db, workspace: { currency }, role, personId } = context;
  const nth = db.$with("nth").as(db.select({
    id: automationRuns.id, automationId: automationRuns.automationId, at: automationRuns.createdAt, status: automationRuns.status, errorCode: automationRuns.errorCode, key: automationRuns.eventKey, outputId: automationRuns.outputId, read: automationRuns.readJson, cost: automationRuns.costEstimate,
    nth: sql<number>`row_number() over (partition by ${automationRuns.automationId} order by ${automationRuns.createdAt} desc, ${automationRuns.id})`.as("nth"),
    total: sql<number>`count(*) over (partition by ${automationRuns.automationId})`.as("total"),
    // What someone ran by hand is for them alone, also that they did.
  }).from(automationRuns).leftJoin(outputs, eq(outputs.id, automationRuns.outputId)).innerJoin(automations, eq(automations.id, automationRuns.automationId)).where(sql`${automationRuns.eventKey} not like ${`${BY_HAND}%`} or coalesce(${outputs.createdBy}, ${automations.createdBy}) = ${personId ?? ""}`));
  const chats = connectedChat(db);
  const [rows, runs, waits, mutes, { owners }, { knowledge }, { names, lists }, people, connected] = await Promise.all([
    db.select({ row: automations, by: user.name }).from(automations).leftJoin(user, eq(user.id, automations.createdBy)).orderBy(desc(automations.createdAt), automations.id),
    db.with(nth).select().from(nth).where(sql`${nth.nth} <= ${LATEST}`).orderBy(sql`${nth.nth}`),
    db.select({ id: automationWaits.automationId, n: sql<number>`count(*)` }).from(automationWaits).where(eq(automationWaits.status, "waiting")).groupBy(automationWaits.automationId),
    db.select({ id: automationMutes.automationId }).from(automationMutes).where(and(eq(automationMutes.userId, personId ?? ""))),
    readOwners(context, false), knowsAnswers(context), chats.then((all) => readNames(db, currency, chatNames(all))),
    db.select({ id: user.id, name: user.name }).from(user).orderBy(sql`lower(${user.name})`, user.id), chats,
  ]);
  const all = rows.map(({ row, by }): AutomationRow => {
    const mine = runs.filter((run) => run.automationId === row.id), own = readRule(row)?.rule ?? null, before = own ? null : readAutomation(row), routine = readRoutine(row)?.routine ?? null;
    const rule = own ?? (before && fromOld(before, currency));
    return {
      id: row.id, on: row.enabled, by, title: rule?.title ?? routine?.title ?? row.name.slice(0, 80), sentence: rule ? ruleSentence(rule, names) : routine ? routineSentence(routine, names) : row.name, rule, routine, mine: row.createdBy === personId, old: before !== null, total: mine[0]?.total ?? 0, later: waits.find(({ id }) => id === row.id)?.n ?? 0,
      runs: mine.map(({ id, at, status, errorCode, key, outputId, read, cost }) => {
        const quiet = errorCode === HELD ? "morning" : errorCode === WAITS ? "waiting" : errorCode === DROPPED ? "dropped" : errorCode === NOTHING ? "nothing" : null;
        return { id, at: at.toISOString(), state: quiet ?? (status === "running" ? "working" : status === "ok" ? "done" : "failed"), problem: errorCode && !quiet ? problemOf(errorCode) : null, routine: routine ? { byHand: key.startsWith(BY_HAND), reads: readJson.safeParse(read).data?.reads ?? [], cost, result: outputId !== null } : null };
      }),
    };
  });
  const toMe = (to: Place | { to: "draft" }) => (to.to === "person" && to.id === personId) || (to.to === "role" && to.role === role) || (to.to === "owner" && personId !== undefined && ownNumbers(owners, personId).length > 0);
  const isMine = ({ rule, routine }: AutomationRow) => (routine ? toMe(routine.to) : rule?.steps.some((step) => step.do === "note" && toMe(step.to)) ?? false);
  const muted = new Set(mutes.map(({ id }) => id));
  const mayEdit = role !== "reader";
  return {
    automations: mayEdit ? all : [], slack: connected.length > 0, contact: knowledge.state === "ok", currency,
    yours: all.flatMap((one) => { const { id, on, title, sentence, old } = one; return on && !old && isMine(one) ? [{ id, title, sentence, muted: muted.has(id) }] : []; }),
    lists: mayEdit ? { ...lists, people } : { stages: [], pipelines: [], owners: [], people: [], tools: [] },
  };
}
const problemOf = (code: string) => { const { what, next } = new AppError(code); return { what, next }; };
