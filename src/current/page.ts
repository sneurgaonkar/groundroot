// The one page where people decide about what the nightly look suggested. The
// words of a call are read from the call each time, so they go when it goes.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { readDecisions } from "../brain/decisions.ts";
import type { z } from "zod";
import { viewFacts } from "../brain/facts.ts";
import { textOf } from "../brain/playbook.ts";
import { factView } from "../core/contract.ts";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import type { ReadContext } from "../core/module.ts";
import { facts, jobs, proposedChanges } from "../db/schema.ts";
import { savedChange } from "./check.ts";
import { halfOf, inHalf } from "./gather.ts";
import { readRefs, shownBy, showRefs } from "./refs.ts";
import { LOCK, readState } from "./run.ts";
import { SPEAKERS, type KeepCurrent } from "./shape.ts";

/** After this many days without anyone saying "still right", a fact is on the list. */
export const CONFIRM_DAYS = 90;
const LISTED = 200;

type Fact = z.output<typeof factView>;
const DIGITS = /\d+(?:[.,]\d+)*/g;
/** Amounts and counts in the details belong to the sentence. If the sentence got other numbers, someone has to look at them. */
const detailsOff = (now: Fact, statement: string): boolean =>
  now.sayLine !== null || now.value !== null && Object.values(now.value).flat().some((item) => typeof item === "number") && (now.statement.match(DIGITS) ?? []).join() !== (statement.match(DIGITS) ?? []).join();

export async function readKeepCurrent({ db, now, workspace: { timeZone } }: ReadContext): Promise<KeepCurrent> {
  const today = localDay(now, timeZone), before = instantOf(addDays(today, -CONFIRM_DAYS), "00:00", timeZone).getTime();
  const half = await halfOf(db);
  const confirmed = sql`coalesce(${facts.lastConfirmedAt}, ${facts.approvedAt}, 0)`;
  const [rows, state, [job], questions, stale, features, people] = await Promise.all([
    db.select().from(proposedChanges).where(eq(proposedChanges.status, "open")).orderBy(desc(proposedChanges.createdAt), proposedChanges.id).limit(LISTED),
    readState(db, half),
    db.select().from(jobs).where(eq(jobs.name, LOCK)).limit(1),
    readDecisions(db),
    db.select().from(facts).where(and(eq(facts.status, "approved"), sql`${confirmed} < ${before}`, inHalf("facts.id", half))).orderBy(asc(confirmed), facts.key).limit(LISTED),
    db.select().from(facts).where(and(eq(facts.status, "approved"), eq(facts.type, "feature"), sql`${facts.valueJson} ->> '$.expected' < ${today}`, sql`${facts.valueJson} ->> '$.state' not in ('live', 'not_offered')`)).orderBy(facts.key).limit(LISTED),
    db.all<{ id: string; name: string }>(sql`select id, name from user order by name limit 200`),
  ]);
  const current = new Map((rows.length === 0 ? [] : await viewFacts(db, and(eq(facts.status, "approved"), sql`${facts.id} in (select fact_id from proposed_changes where status = 'open')`)!, sql`${facts.key}`, LISTED)).map((fact) => [fact.id, fact]));
  const refs = rows.map((row) => readRefs(row.evidenceJson)), shown = await showRefs(db, refs.flat(), timeZone);
  return {
    page: "keep-current", today, lookedAt: state?.at.toISOString() ?? null, failed: Boolean(job?.lastErrorCode), questions, unread: state?.state.unread ?? [], people,
    suggestions: rows.flatMap((row, i) => {
      const change = savedChange.safeParse(row.changeJson).data, fact = row.factId === null ? null : current.get(row.factId);
      const type = factView.shape.type.safeParse(change?.type).data, found = refs[i]!.flatMap((ref) => shown.get(shownBy(ref)) ?? []);
      // Without its words there is nothing to go by, and a fact that was changed since needs a new look.
      if (!change || !type || found.length === 0 || (row.kind !== "new" && !fact)) return [];
      return [{ id: row.id, kind: row.kind, saidBy: SPEAKERS.find((one) => one === row.saidByRole) ?? null, now: fact ?? null, next: { ...change, type }, details: row.kind === "edit" && detailsOff(fact!, change.statement), evidence: found }];
    }),
    passed: features.map((fact) => ({ id: fact.id, key: fact.key, statement: fact.statement, since: textOf(fact.valueJson, "expected") })),
    old: stale.map((fact) => ({ id: fact.id, key: fact.key, statement: fact.statement, since: ((at) => at && localDay(at, timeZone))(fact.lastConfirmedAt ?? fact.approvedAt) })),
  };
}
