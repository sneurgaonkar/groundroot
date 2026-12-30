// The only file that can approve or retire a fact. Every function needs the
// signed-in person who asked, and the same batch that makes the change checks
// that they are still an owner or editor. Only routes.ts may import this file:
// approval.test.ts reads the code and fails if a job, the AI or an import does.
import { and, eq, exists, ne, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { changeIf, personExists } from "../core/auth/guard.ts";
import type { API } from "../core/contract.ts";
import { addDays } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { decisions, documents, facts, factSources } from "../db/schema.ts";
import { readEvidence, readOption } from "./decisions.ts";
import { cleanDocument } from "./documents.ts";
import { approvedId, cleanFact, listed, newestId, sameFact, sourceRows } from "./facts.ts";
import { mayEdit, type Person } from "./person.ts";
import { checkValue } from "./values.ts";

/** About six months. Facts go stale, so each approved one gets a date to look at it again. */
const REVIEW_DAYS = 182;

const audit = (db: Db, by: Person, action: string, targetId: string, targetKind = "fact") =>
  auditInsert(db, { actorId: by.id, action, targetKind, targetId, result: "ok", ipHash: by.ipHash });
const one = (db: Db, where: SQL | undefined) => exists(db.select({ id: facts.id }).from(facts).where(where));
/** Open questions about these facts are answered by the change itself. */
const closeQuestions = (db: Db, by: Person, keys: readonly string[]) =>
  db.update(decisions).set({ status: "dismissed", decidedBy: by.id, reason: "The fact was changed while this was open." })
    .where(and(eq(decisions.status, "open"), sql`exists(select 1 from json_each(${decisions.evidenceJson}, '$.facts') f where f.value in ${listed(keys)})`));

/** Turns drafts into the approved versions of their keys. The version each one replaces is retired, never deleted. */
function approveSteps(db: Db, by: Person, ids: readonly string[], keys: readonly string[], now: Date, today: string): BatchItem<"sqlite">[] {
  const drafts = and(sql`${facts.id} in ${listed(ids)}`, eq(facts.status, "draft"));
  return [
    db.update(facts).set({ supersedesId: sql`(select a.id from facts a where a.key = ${facts.key} and a.status = 'approved')` }).where(drafts),
    db.update(facts).set({ status: "retired" }).where(and(sql`${facts.key} in ${listed(keys)}`, eq(facts.status, "approved"))),
    db.update(facts).set({
      status: "approved", approvedBy: by.id, approvedAt: now,
      ownerId: sql`coalesce(${facts.ownerId}, ${by.id})`, reviewBy: sql`coalesce(${facts.reviewBy}, ${addDays(today, REVIEW_DAYS)})`,
    }).where(drafts),
    closeQuestions(db, by, keys),
    db.run(sql`insert into audit_events (id, happened_at, actor_id, action, target_kind, target_id, result, ip_hash)
      select value ->> 0, ${now.getTime()}, ${by.id}, 'fact.approve', 'fact', value ->> 1, 'ok', ${by.ipHash} from json_each(${JSON.stringify(ids.map((id) => [newId(), id]))})`),
  ];
}

type Save = z.output<typeof API.saveFact.body>;
/** Adds a fact or a new version of one. Saving the same text twice, as after a lost answer, saves it once. */
export async function saveFact(db: Db, by: Person, input: Save, now: Date, today: string): Promise<{ id: string }> {
  const fact = cleanFact(input);
  const [newest] = await db.select().from(facts).where(eq(facts.id, newestId(fact.key))).limit(1);
  if (newest && newest.id !== input.seen && sameFact(fact, newest) && newest.status === (input.approve ? "approved" : "draft")) return { id: newest.id };
  const [based] = input.basedOn ? await db.select().from(facts).where(and(eq(facts.id, input.basedOn), eq(facts.key, fact.key))).limit(1) : [];
  if (input.basedOn && !based) throw new AppError("not_found");

  const id = newId();
  const earlier = based ? await db.select().from(factSources).where(eq(factSources.factId, based.id)).limit(20) : [];
  const sources = [
    ...earlier.filter((row) => row.kind !== "person" || row.ref !== by.id).map((row) => ({ ...row, id: newId(), factId: id, createdAt: now, updatedAt: now })),
    ...sourceRows(id, [{ kind: "person", ref: by.id }], now),
  ];
  await changeIf(db, {
    no_access: mayEdit(db, by),
    ...(input.ownerId && { person_unknown: personExists(db, input.ownerId) }),
    [based ? "fact_changed" : "fact_exists"]: sql`(${newestId(fact.key)} is ${input.seen}) and ${based ? one(db, and(eq(facts.id, based.id), ne(facts.status, "retired"))) : sql`1`}`,
  }, [
    ...(based?.status === "draft" ? [db.update(facts).set({ status: "retired" }).where(and(eq(facts.id, based.id), eq(facts.status, "draft")))] : []),
    db.insert(facts).values({ id, key: fact.key, type: fact.type, statement: fact.statement, valueJson: fact.value, status: "draft", ownerId: input.ownerId, reviewBy: input.reviewBy, supersedesId: based?.id ?? null, createdAt: now }),
    ...sources.map((row) => db.insert(factSources).values(row)),
    audit(db, by, based ? "fact.edit" : "fact.add", id),
    ...(input.approve ? approveSteps(db, by, [id], [fact.key], now, today) : []),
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
  }, approveSteps(db, by, [id], [row.key], now, today));
}

/** Takes a fact out of use, or sets a draft aside. It stays in the history. */
export async function retireFact(db: Db, by: Person, id: string): Promise<void> {
  const [row] = await db.select().from(facts).where(eq(facts.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  if (row.status === "retired") return;
  await changeIf(db, { no_access: mayEdit(db, by), approval_stale: one(db, and(eq(facts.id, id), eq(facts.status, row.status))) }, [
    db.update(facts).set({ status: "retired" }).where(eq(facts.id, id)),
    ...(row.status === "approved" ? [closeQuestions(db, by, [row.key])] : []),
    audit(db, by, "fact.retire", id),
  ]);
}

/** Records the answer and does what that side said it would, or nothing at all. */
export async function answerDecision(db: Db, by: Person, id: string, { answer, reason }: z.output<typeof API.answerDecision.body>, today: string): Promise<void> {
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
      : [db.update(facts).set({ reviewBy: addDays(today, REVIEW_DAYS) }).where(eq(facts.id, one.factId)), audit(db, by, "fact.review", one.factId)]),
    ...(effects.some((one) => one.do === "retire") ? [closeQuestions(db, by, readEvidence(row.evidenceJson).facts)] : []),
    audit(db, by, chosen ? "decision.choose" : "decision.dismiss", id, "decision"),
  ]);
}

/** Cut so that no statement comes near D1's limit of 2 MB. */
function chunks<T>(rows: readonly T[]): string[] {
  const out: string[] = [];
  let part: string[] = [], size = 0;
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (part.length === 500 || (part.length > 0 && size + text.length > 400_000)) { out.push(`[${part.join(",")}]`); part = []; size = 0; }
    part.push(text);
    size += text.length;
  }
  if (part.length > 0) out.push(`[${part.join(",")}]`);
  return out;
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
  }, [
    ...chunks(rows.map((row) => [row.id, row.key, row.type, row.statement, row.value && JSON.stringify(row.value), row.ownerId, row.reviewBy])).map((part) => db.run(sql`
      insert into facts (id, key, type, statement, value_json, status, owner_id, review_by, created_at, updated_at)
      select value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, 'draft', value ->> 5, value ->> 6, ${now.getTime()}, ${now.getTime()} from json_each(${part}) where true order by key`)),
    ...chunks(rows.map((row) => [newId(), row.id, `facts/${row.key}.md`])).map((part) => db.run(sql`
      insert into fact_sources (id, fact_id, kind, ref, seen_at) select value ->> 0, value ->> 1, 'import', value ->> 2, ${now.getTime()} from json_each(${part}) where true`)),
    ...papers.map(({ slug, title, markdown, seen: version }) => db.insert(documents).values({ id: newId(), slug, title, markdown, version: (version ?? 0) + 1, editedBy: by.id })),
    audit(db, by, "brain.import", "brain", "brain"),
    ...(approved.length > 0 ? approveSteps(db, by, approved.map((row) => row.id), approved.map((row) => row.key), now, today) : []),
  ]);
  return { facts: rows.length, approved: approved.length, documents: papers.length };
}
