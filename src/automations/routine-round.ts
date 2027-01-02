// When routines start: at their time or after something happened, in the round
// every 15 minutes, and after a sync, from the sync itself.
import { and, eq } from "drizzle-orm";
import { openPages } from "../core/modules.ts";
import { getWorkspace } from "../core/settings.ts";
import { automations } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import type { Synced } from "../sync/after.ts";
import { isEvent, type Routine } from "../core/api/routines.ts";
import type { Db } from "../db/index.ts";
import { knownAndLeft } from "./acts.ts";
import { findHappenings } from "./find.ts";
import { asTrigger, readRoutine, ROUTINE } from "./routine.ts";
import { lastDue, MODULE, runFor, type Cause, type Setting } from "./routine-run.ts";
import type { Row } from "./rules.ts";
import { isTurn, newsSince } from "./run-rule.ts";

/** Each can take a minute, and the morning message waits behind them. The others get their turn in the next round. */
const MOST_IN_A_ROUND = 5;
/** A report that is this late is no longer news. */
const LATE_HOURS = 12;

const turnedOn = (db: Db): Promise<Row[]> => db.select().from(automations).where(and(eq(automations.enabled, true), eq(automations.actionKind, ROUTINE))).orderBy(automations.createdAt, automations.id);

export async function runRoutines(context: Setting): Promise<void> {
  let left = MOST_IN_A_ROUND;
  for (const row of await turnedOn(context.db)) {
    const own = readRoutine(row);
    if (!own) continue;
    try {
      for (const cause of await causesOf(context, row, own.routine)) {
        if (left === 0) return;
        if (await runFor(context, row, own.routine, cause)) left--;
      }
    } catch (error) {
      await recordError(context.db, codeOf(error), "job:automations", row.id); // The others still get their turn.
    }
  }
}

/** What is new for it and hasn't set it off yet, oldest first. */
async function causesOf({ db, now, workspace }: Setting, row: Row, routine: Routine): Promise<Cause[]> {
  const { when, at } = routine, { timeZone } = workspace;
  if (when === "after_sync") return [];
  if (when === "set_time") {
    const due = lastDue(at!, timeZone, now);
    return due <= row.updatedAt || due.getTime() < now.getTime() - LATE_HOURS * 60 * 60_000 ? [] : unknown([{ key: `set_time:${due.toISOString()}`, at: due, found: null }]);
  }
  if (!isEvent(when) || !isTurn(asTrigger(routine), now)) return [];
  const since = newsSince(row, when, timeZone, now);
  const { found } = await findHappenings({ db, now, workspace }, asTrigger(routine), { since, sample: false });
  return unknown(found.filter(({ at: happened }) => happened > since).sort((a, b) => a.at.getTime() - b.at.getTime()).map((one) => ({ key: one.key, at: one.at, found: one })));

  async function unknown(causes: Cause[]): Promise<Cause[]> {
    if (causes.length === 0) return [];
    const { known } = await knownAndLeft({ db, now, workspace }, row.id, causes.map(({ key }) => key), 0);
    return causes.filter(({ key }) => !known.has(key));
  }
}

/** A step of a sync can run twice, so the ID of that sync is the key. Its notes go out with the next round. */
export async function routinesAfterSync({ env, db, now }: { env: Env; db: Db; now: Date }, { kind, runId }: Pick<Synced, "kind" | "runId">): Promise<void> {
  const rows = (await turnedOn(db)).flatMap((row) => { const own = readRoutine(row); return own?.routine.when === "after_sync" && (own.routine.tool === null || own.routine.tool === kind) ? [{ row, routine: own.routine }] : []; });
  // The scheduler looks at the page's own switch for everything else.
  if (rows.length === 0 || !(await openPages(db, "owner")).some(({ to }) => to === `/m/${MODULE}`)) return;
  const workspace = await getWorkspace(db);
  for (const { row, routine } of rows) {
    try { await runFor({ env, db, now, workspace }, row, routine, { key: `after_sync:${runId}`, at: now, found: null }); } catch (error) { await recordError(db, codeOf(error), "job:automations", row.id); }
  }
}
