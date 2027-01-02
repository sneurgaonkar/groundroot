import { and, desc, eq, sql } from "drizzle-orm";
import { connectedChat } from "../connectors/index.ts";
import { chatNames } from "../core/chat.ts";
import { AppError } from "../core/errors.ts";
import type { ReadContext } from "../core/module.ts";
import type { Rule } from "../core/api/automations.ts";
import { automationMutes, automationRuns, automations, automationWaits, user } from "../db/schema.ts";
import { ownNumbers, readOwners } from "../followups/people.ts";
import { knowsAnswers } from "../metrics/index.ts";
import { DROPPED, HELD, WAITS } from "./errors.ts";
import { fromOld, readNames, readRule } from "./rules.ts";
import { readAutomation } from "./run.ts";
import type { AutomationRow, AutomationsBody } from "./shapes.ts";
import { ruleSentence } from "./words.ts";

const LATEST = 20;

export async function readAutomations(context: Pick<ReadContext, "db" | "env" | "now" | "workspace" | "role" | "personId">): Promise<AutomationsBody> {
  const { db, workspace: { currency }, role, personId } = context;
  const nth = db.$with("nth").as(db.select({
    id: automationRuns.id, automationId: automationRuns.automationId, at: automationRuns.createdAt, status: automationRuns.status, errorCode: automationRuns.errorCode,
    nth: sql<number>`row_number() over (partition by ${automationRuns.automationId} order by ${automationRuns.createdAt} desc, ${automationRuns.id})`.as("nth"),
    total: sql<number>`count(*) over (partition by ${automationRuns.automationId})`.as("total"),
  }).from(automationRuns));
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
    const mine = runs.filter((run) => run.automationId === row.id), own = readRule(row)?.rule ?? null, before = own ? null : readAutomation(row);
    const rule = own ?? (before && fromOld(before, currency));
    return {
      id: row.id, on: row.enabled, by, title: rule?.title ?? row.name.slice(0, 80), sentence: rule ? ruleSentence(rule, names) : row.name, rule, old: before !== null, total: mine[0]?.total ?? 0, later: waits.find(({ id }) => id === row.id)?.n ?? 0,
      runs: mine.map(({ id, at, status, errorCode }) => {
        const quiet = errorCode === HELD ? "morning" : errorCode === WAITS ? "waiting" : errorCode === DROPPED ? "dropped" : null;
        return { id, at: at.toISOString(), state: quiet ?? (status === "running" ? "working" : status === "ok" ? "done" : "failed"), problem: errorCode && !quiet ? problemOf(errorCode) : null };
      }),
    };
  });
  const isMine = (rule: Rule) => rule.steps.some((step) => step.do === "note" && ((step.to.to === "person" && step.to.id === personId) || (step.to.to === "role" && step.to.role === role) || (step.to.to === "owner" && personId !== undefined && ownNumbers(owners, personId).length > 0)));
  const muted = new Set(mutes.map(({ id }) => id));
  const mayEdit = role !== "reader";
  /** What the channels are called is for those who pick them: private ones are on that list too. */
  const unnamed = (rule: Rule): Rule => ({ ...rule, steps: rule.steps.map((step) => (step.do === "note" && step.to.to === "channel" ? { ...step, to: { ...step.to, label: "" } } : step)) });
  return {
    automations: mayEdit ? all : [], slack: connected.length > 0, contact: knowledge.state === "ok", currency,
    yours: all.flatMap(({ id, on, title, sentence, rule, old }) => (on && !old && rule && isMine(rule) ? [{ id, title, sentence: mayEdit ? sentence : ruleSentence(unnamed(rule), names), muted: muted.has(id) }] : [])),
    lists: mayEdit ? { ...lists, people } : { stages: [], pipelines: [], owners: [], people: [] },
  };
}
const problemOf = (code: string) => { const { what, next } = new AppError(code); return { what, next }; };
