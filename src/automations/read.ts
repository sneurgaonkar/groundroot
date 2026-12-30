import { desc, eq, sql } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import type { ReadContext } from "../core/module.ts";
import { automationRuns, automations, user } from "../db/schema.ts";
import { HELD } from "./errors.ts";
import { readAutomation } from "./run.ts";
import type { AutomationRow } from "./shapes.ts";

const LATEST = 20;

export async function readAutomations({ db }: Pick<ReadContext, "db">): Promise<AutomationRow[]> {
  const nth = db.$with("nth").as(db.select({
    id: automationRuns.id, automationId: automationRuns.automationId, at: automationRuns.createdAt, status: automationRuns.status, errorCode: automationRuns.errorCode,
    nth: sql<number>`row_number() over (partition by ${automationRuns.automationId} order by ${automationRuns.createdAt} desc, ${automationRuns.id})`.as("nth"),
    total: sql<number>`count(*) over (partition by ${automationRuns.automationId})`.as("total"),
  }).from(automationRuns));
  const [rows, runs] = await Promise.all([
    db.select({ row: automations, by: user.name }).from(automations).leftJoin(user, eq(user.id, automations.createdBy)).orderBy(desc(automations.createdAt), automations.id),
    db.with(nth).select().from(nth).where(sql`${nth.nth} <= ${LATEST}`).orderBy(sql`${nth.nth}`),
  ]);
  return rows.map(({ row, by }) => {
    const mine = runs.filter((run) => run.automationId === row.id);
    return {
      id: row.id, on: row.enabled, by, sentence: row.name, rule: readAutomation(row), total: mine[0]?.total ?? 0,
      runs: mine.map(({ id, at, status, errorCode }) => ({ id, at: at.toISOString(), done: status === "running" ? null : status === "ok", waits: errorCode === HELD, problem: errorCode && errorCode !== HELD ? problemOf(errorCode) : null })),
    };
  });
}
const problemOf = (code: string) => { const { what, next } = new AppError(code); return { what, next }; };
