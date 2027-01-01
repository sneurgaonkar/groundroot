// The only file that can approve or retire a fact. Every function needs the
// signed-in person who asked, and the same batch that makes the change checks
// that they are still an owner or editor. Only routes.ts may import this file:
// approval.test.ts reads the code and fails if a job, the AI or an import does.
import { and, eq, exists, ne, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner, personExists } from "../core/auth/guard.ts";
import type { API } from "../core/contract.ts";
import { addDays } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { auditEvents, decisions, documents, facts, factSources, proposedChanges } from "../db/schema.ts";
import { readEvidence, readOption } from "./decisions.ts";
import { cleanDocument } from "./documents.ts";
import { approvedId, cleanFact, listed, newestId, sameFact, sourceRows } from "./facts.ts";
import { mayEdit, type Person } from "./person.ts";
import { stateOf } from "./playbook.ts";
import { checkValue } from "./values.ts";

/** About six months. Facts go stale, so each approved one gets a date to look at it again. */
const REVIEW_DAYS = 182;

const audit = (db: Db, by: Person, action: string, targetId: string, targetKind = "fact") =>
  auditInsert(db, { actorId: by.id, action, targetKind, targetId, result: "ok", ipHash: by.ipHash });
const one = (db: Db, where: SQL | undefined) => exists(db.select({ id: facts.id }).from(facts).where(where));
/** Open questions about these facts are answered by the change itself. */
const closeQuestions = (db: Db, by: Person, keys: readonly string[]) =>
  db.update(decisions).set({ status: "dismissed", decidedBy: by.id, reason: "The fact was changed while this was open." })
    .where(and(eq(decisions.status, "open"), sql`exists(select 1 from json_each(decisions.evidence_json, '$.facts') f where f.value in ${listed(keys)})`));

/**
 * Only the person named as a feature's owner can say that it's Live, on every
 * way in: the form, a draft, an import. An owner of the workspace names that
 * person, or the one who is named hands it on. Otherwise anyone who edits could
 * name themselves and set Live in one go.
 */
function featureRules(db: Db, by: Person, rows: readonly { key: string; type: string; ownerId: string | null; value: unknown }[]): Record<string, SQL> {
  const features = rows.filter((row) => row.type === "feature").map((row) => [row.key, row.ownerId, stateOf(row.value) === "live" ? 1 : 0]);
  if (features.length === 0) return {};
  const named = sql`(select a.owner_id from facts a where a.key = r.value ->> 0 and a.status = 'approved')`;
  const leads = isOwner(db, by.id), all = sql`json_each(${JSON.stringify(features)}) r`;
  return {
    feature_owner: sql`${leads} or not exists(select 1 from ${all} where r.value ->> 1 is not null and r.value ->> 1 is not ${named} and ${named} is not ${by.id})`,
    feature_live: sql`not exists(select 1 from ${all} where r.value ->> 2 = 1 and coalesce(r.value ->> 1, ${named}, iif(${leads}, ${by.id}, null)) is not ${by.id})`,
  };
}

/** D1 takes about 100 values in one statement, so long lists go in as several. */
const groups = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** Turns drafts into the approved versions of their keys. The version each one replaces is retired, never deleted. */
function approveSteps(db: Db, by: Person, ids: readonly string[], keys: readonly string[], now: Date, today: string): BatchItem<"sqlite">[] {
  const drafts = and(sql`${facts.id} in ${listed(ids)}`, eq(facts.status, "draft"));
  return [
    db.update(facts).set({ supersedesId: sql`(select a.id from facts a where a.key = facts.key and a.status = 'approved')` }).where(drafts),
    db.update(facts).set({ status: "retired" }).where(and(sql`${facts.key} in ${listed(keys)}`, eq(facts.status, "approved"))),
    db.update(facts).set({
      status: "approved", approvedBy: by.id, approvedAt: now, lastConfirmedAt: null,
      // A feature keeps the owner it had. Whoever approves one doesn't become its owner by that, unless they lead the workspace.
      ownerId: sql`coalesce(${facts.ownerId}, case when ${facts.type} = 'feature' then (select p.owner_id from facts p where p.id = facts.supersedes_id) end, case when ${facts.type} <> 'feature' or ${isOwner(db, by.id)} then ${by.id} end)`, reviewBy: sql`coalesce(${facts.reviewBy}, ${addDays(today, REVIEW_DAYS)})`,
    }).where(drafts),
    closeQuestions(db, by, keys),
    ...groups(ids, 10).map((some) => db.insert(auditEvents).values(some.map((id) => ({ id: newId(), happenedAt: now, actorId: by.id, action: "fact.approve", targetKind: "fact", targetId: id, result: "ok" as const, ipHash: by.ipHash })))),
  ];
}

type Save = z.output<typeof API.saveFact.body>;
/** Closes a suggestion in the same batch that does what it says. */
type Settles = { guard: Record<string, SQL>; steps: BatchItem<"sqlite">[] };
const settle = (db: Db, by: Person, id: string, status: "accepted" | "rejected", now: Date): Settles => ({
  guard: { change_closed: exists(db.select({ id: proposedChanges.id }).from(proposedChanges).where(and(eq(proposedChanges.id, id), eq(proposedChanges.status, "open")))) },
  steps: [db.update(proposedChanges).set({ status, decidedBy: by.id, decidedAt: now }).where(eq(proposedChanges.id, id)), audit(db, by, status === "accepted" ? "change.accept" : "change.reject", id, "suggestion")],
});
/** Adds a fact or a new version of one. Saving the same text twice, as after a lost answer, saves it once. */
export async function saveFact(db: Db, by: Person, input: Save, now: Date, today: string, settles?: Settles): Promise<{ id: string }> {
  const [[newest], [based]] = await Promise.all([
    db.select().from(facts).where(eq(facts.id, newestId(input.key))).limit(1),
    input.basedOn ? db.select().from(facts).where(and(eq(facts.id, input.basedOn), eq(facts.key, input.key))).limit(1) : [],
  ]);
  const before = based ?? newest;
  const fact = cleanFact({ ...input, audience: input.audience ?? before?.audience, sayLine: input.sayLine === undefined ? before?.sayLine : input.sayLine });
  if (newest && newest.id !== input.seen && sameFact(fact, newest) && newest.status === (input.approve ? "approved" : "draft")) {
    if (settles) await changeIf(db, { no_access: mayEdit(db, by), ...settles.guard }, settles.steps);
    return { id: newest.id };
  }
  if (input.basedOn && !based) throw new AppError("not_found");

  const id = newId();
  const earlier = based ? await db.select().from(factSources).where(eq(factSources.factId, based.id)).limit(20) : [];
  const sources = [
    ...earlier.filter((row) => row.kind !== "person" || row.ref !== by.id).map((row) => ({ ...row, id: newId(), factId: id, createdAt: now, updatedAt: now })),
    ...sourceRows(id, [{ kind: "person", ref: by.id }], now),
  ];
  await changeIf(db, {
    no_access: mayEdit(db, by),
    ...settles?.guard,
    ...(input.ownerId && { person_unknown: personExists(db, input.ownerId) }),
    [based ? "fact_changed" : "fact_exists"]: sql`(${newestId(fact.key)} is ${input.seen}) and ${based ? one(db, and(eq(facts.id, based.id), ne(facts.status, "retired"))) : sql`1`}`,
    ...(input.approve && featureRules(db, by, [{ ...fact, ownerId: input.ownerId }])),
  }, [
    ...(based?.status === "draft" ? [db.update(facts).set({ status: "retired" }).where(and(eq(facts.id, based.id), eq(facts.status, "draft")))] : []),
    db.insert(facts).values({ id, key: fact.key, type: fact.type, statement: fact.statement, valueJson: fact.value, audience: fact.audience, sayLine: fact.sayLine, status: "draft", ownerId: input.ownerId, reviewBy: input.reviewBy, supersedesId: based?.id ?? null, createdAt: now }),
    ...sources.map((row) => db.insert(factSources).values(row)),
    audit(db, by, based ? "fact.edit" : "fact.add", id),
    ...(input.approve ? approveSteps(db, by, [id], [fact.key], now, today) : []),
    ...(settles?.steps ?? []),
  ]);
  return { id };
}

export async function approveFact(db: Db, by: Person, id: string, replaces: string | null, now: Date, today: string): Promise<void> {
  const [row] = await db.select().from(facts).where(eq(facts.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  if (row.status === "approved" && row.approvedBy === by.id) return; // Asked twice.
  const checked = checkValue(row.key, row.valueJson);
  if ("problem" in checked) throw new AppError("fact_value", { value: checked.problem });
  await changeIf(db, {
    no_access: mayEdit(db, by),
    fact_not_draft: one(db, and(eq(facts.id, id), eq(facts.status, "draft"))),
    approval_stale: sql`${approvedId(row.key)} is ${replaces}`,
    ...featureRules(db, by, [{ ...row, value: row.valueJson }]),
  }, approveSteps(db, by, [id], [row.key], now, today));
}

/**
 * Everything a person has in front of them, all of it or nothing. What came from
 * other companies' websites isn't among it: those words need a closer look, one
 * by one.
 */
export async function approveFacts(db: Db, by: Person, chosen: readonly { id: string; replaces: string | null }[], now: Date, today: string): Promise<{ approved: number }> {
  const ids = chosen.map(({ id }) => id);
  const rows = await db.select().from(facts).where(sql`${facts.id} in ${listed(ids)}`);
  if (rows.length < new Set(ids).size) throw new AppError("fact_not_draft");
  if (rows.every((row) => row.status === "approved" && row.approvedBy === by.id)) return { approved: rows.length }; // Asked twice.
  const keys = rows.map((row) => row.key);
  if (new Set(keys).size < chosen.length) throw new AppError("approve_twice");
  for (const row of rows) { const checked = checkValue(row.key, row.valueJson); if ("problem" in checked) throw new AppError("fact_value", { value: checked.problem }); }
  const named = JSON.stringify(rows.map((row) => [row.key, chosen.find(({ id }) => id === row.id)!.replaces]));
  await changeIf(db, {
    no_access: mayEdit(db, by),
    fact_not_draft: sql`(select count(*) from facts d where d.id in ${listed(ids)} and d.status = 'draft') = ${rows.length}`,
    approve_web: sql`not exists(select 1 from fact_sources s where s.fact_id in ${listed(ids)} and s.kind = 'web')`,
    approval_stale: sql`not exists(select 1 from json_each(${named}) r where (select a.id from facts a where a.key = r.value ->> 0 and a.status = 'approved') is not (r.value ->> 1))`,
    ...featureRules(db, by, rows.map((row) => ({ ...row, value: row.valueJson }))),
  }, approveSteps(db, by, ids, keys, now, today));
  return { approved: rows.length };
}

/** Takes a fact out of use, or sets a draft aside. It stays in the history. */
export async function retireFact(db: Db, by: Person, id: string, settles?: Settles): Promise<void> {
  const [row] = await db.select().from(facts).where(eq(facts.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  if (row.status === "retired" && !settles) return;
  await changeIf(db, { no_access: mayEdit(db, by), ...settles?.guard, approval_stale: one(db, and(eq(facts.id, id), eq(facts.status, row.status))) }, [
    db.update(facts).set({ status: "retired" }).where(eq(facts.id, id)),
    ...(row.status === "approved" ? [closeQuestions(db, by, [row.key])] : []),
    audit(db, by, "fact.retire", id),
    ...(settles?.steps ?? []),
  ]);
}

/** Someone looked at an approved fact and it's still right. The words are the same, so this isn't a new version. */
export async function confirmFact(db: Db, by: Person, id: string, now: Date, today: string): Promise<void> {
  await changeIf(db, { no_access: mayEdit(db, by), approval_stale: one(db, and(eq(facts.id, id), eq(facts.status, "approved"))) }, [
    db.update(facts).set({ reviewBy: addDays(today, REVIEW_DAYS), lastConfirmedAt: now }).where(eq(facts.id, id)), audit(db, by, "fact.review", id),
  ]);
}

/** Does what a suggestion says, by the same rules as if the person had typed it. It is about the fact it was made for, and no other. */
export async function acceptChange(db: Db, by: Person, id: string, fact: Save | null, now: Date, today: string): Promise<void> {
  const [row] = await db.select().from(proposedChanges).where(eq(proposedChanges.id, id)).limit(1);
  if (!row) throw new AppError("change_closed");
  if (row.status === "accepted" && row.decidedBy === by.id) return; // Asked twice.
  if (row.status !== "open") throw new AppError("change_closed");
  const settles = settle(db, by, id, "accepted", now);
  if (row.kind === "retire") {
    if (fact || !row.factId) throw new AppError("bad_input", { form: "This suggestion takes a fact out of use. There is nothing to edit." });
    return retireFact(db, by, row.factId, settles);
  }
  if (!fact || fact.basedOn !== row.factId || fact.key !== (row.changeJson as { key?: unknown }).key) throw new AppError("bad_input", { form: "This isn't the fact that the suggestion is about." });
  await saveFact(db, by, fact, now, today, settles);
}

/** The idea stays on file, so that it isn't suggested again. */
export async function rejectChange(db: Db, by: Person, id: string, now: Date): Promise<void> {
  const [row] = await db.select().from(proposedChanges).where(eq(proposedChanges.id, id)).limit(1);
  if (row?.status === "rejected") return;
  const { guard, steps } = settle(db, by, id, "rejected", now);
  await changeIf(db, { no_access: mayEdit(db, by), ...guard }, steps);
}

/** Records the answer and does what that side said it would, or nothing at all. */
export async function answerDecision(db: Db, by: Person, id: string, { answer, reason }: z.output<typeof API.answerDecision.body>, now: Date, today: string): Promise<void> {
  const [row] = await db.select().from(decisions).where(eq(decisions.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  const chosen = answer === "neither" ? null : answer;
  if (row.status !== "open") {
    if (row.decidedBy === by.id && row.chosen === chosen && row.status === (chosen ? "decided" : "dismissed")) return;
    throw new AppError("decision_closed");
  }
  const effects = chosen ? readOption(chosen === "a" ? row.optionAJson : row.optionBJson).effects ?? [] : [];
  const standing = effects.map(({ factId }) => one(db, and(eq(facts.id, factId), eq(facts.status, "approved"))));
  await changeIf(db, {
    no_access: mayEdit(db, by),
    decision_closed: exists(db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.id, id), eq(decisions.status, "open")))),
    ...(standing.length > 0 && { decision_stale: sql.join(standing, sql` and `) }),
  }, [
    db.update(decisions).set({ status: chosen ? "decided" : "dismissed", chosen, reason, decidedBy: by.id }).where(eq(decisions.id, id)),
    ...effects.flatMap((one): BatchItem<"sqlite">[] => one.do === "retire"
      ? [db.update(facts).set({ status: "retired" }).where(eq(facts.id, one.factId)), audit(db, by, "fact.retire", one.factId)]
      // Only the review date moves. The words are the same, so this isn't a new version, and numbers counted by it stay comparable.
      : [db.update(facts).set({ reviewBy: addDays(today, REVIEW_DAYS), lastConfirmedAt: now }).where(eq(facts.id, one.factId)), audit(db, by, "fact.review", one.factId)]),
    ...(effects.some((one) => one.do === "retire") ? [closeQuestions(db, by, readEvidence(row.evidenceJson).facts)] : []),
    audit(db, by, chosen ? "decision.choose" : "decision.dismiss", id, "decision"),
  ]);
}

/**
 * Saves what the person chose from an import's preview, all of it or nothing.
 * Every fact comes in as a draft. Those they ticked are then approved by them,
 * with one line each in the activity log.
 */
export async function importBrain(db: Db, by: Person, input: z.output<typeof API.importBrain.body>, now: Date, today: string): Promise<{ facts: number; approved: number; documents: number }> {
  const rows = input.facts.map((item) => ({ ...item, ...cleanFact(item), id: newId() }));
  const approved = rows.filter((row) => row.approve);
  const papers = input.documents.map((item) => ({ ...cleanDocument(item), seen: item.seen }));
  if (rows.length + papers.length === 0) return { facts: 0, approved: 0, documents: 0 };
  const twice = (keys: string[]) => new Set(keys).size < keys.length;
  if (twice(approved.map((row) => row.key)) || twice(papers.map((paper) => paper.slug))) throw new AppError("bad_input", { form: "One name is in this import twice." });

  const seen = [...new Map(rows.map((row) => [row.key, [row.key, row.seen]])).values()];
  const owners = [...new Set(rows.flatMap((row) => row.ownerId ?? []))];
  await changeIf(db, {
    no_access: mayEdit(db, by),
    person_unknown: sql`not exists(select 1 from json_each(${JSON.stringify(owners)}) o where o.value not in (select id from user))`,
    import_stale: sql`not exists(select 1 from json_each(${JSON.stringify(seen)}) s where ${newestId(sql`s.value ->> 0`)} is not (s.value ->> 1))
      and not exists(select 1 from json_each(${JSON.stringify(papers.map((paper) => [paper.slug, paper.seen]))}) s where (select max(d.version) from documents d where d.slug = s.value ->> 0) is not (s.value ->> 1))`,
    ...featureRules(db, by, approved),
  }, [
    ...groups(rows, 8).map((some) => db.insert(facts).values(some.map(({ id, key, type, statement, value, audience, sayLine, ownerId, reviewBy }) => ({ id, key, type, statement, valueJson: value, audience, sayLine, status: "draft" as const, ownerId, reviewBy, createdAt: now })))),
    ...groups(rows, 12).map((some) => db.insert(factSources).values(some.flatMap((row) => sourceRows(row.id, [{ kind: "import", ref: `facts/${row.key}.md` }], now)))),
    ...papers.map(({ slug, title, markdown, seen: version }) => db.insert(documents).values({ id: newId(), slug, title, markdown, version: (version ?? 0) + 1, editedBy: by.id })),
    audit(db, by, "brain.import", "brain", "brain"),
    ...(approved.length > 0 ? approveSteps(db, by, approved.map((row) => row.id), approved.map((row) => row.key), now, today) : []),
  ]);
  return { facts: rows.length, approved: approved.length, documents: papers.length };
}
