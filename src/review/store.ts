// Saves reviews and everything a person can change in one. Each change is one
// batch with its line in the activity log, and refuses if the review moved on.
import { and, asc, desc, eq, exists, inArray, isNull, ne, not, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import { idsIn } from "../ai/verify.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { findings, outputs, reasons, sharedLinks, workspace } from "../db/schema.ts";
import { findingBody, KIND, MODULE, problemsIn, reviewBody, reviewId, statement, subjectOf, type Draft, type FindingBody, type ReviewBody } from "./body.ts";
import { leadsOf } from "./draft.ts";
import type { Written } from "./write.ts";

defineErrors({
  review_gone: { status: 404, what: "This review isn't there anymore.", next: "Go back to Weekly review and open the newest one." },
  review_changed: { status: 409, what: "Someone changed this review while you had it open.", next: "Reload the page to see it as it is now, and then make your change." },
  review_fixed: { status: 409, what: "This review is approved, so its text can't change.", next: "Choose \"Correct it\" to start a new version." },
  review_has_draft: { status: 409, what: "There is already a draft for this week.", next: "Open it and finish it, or make it again from there." },
  review_text: { status: 400, what: "That wording can't be saved.", next: "Look at the marked field and try again." },
  review_wrong_reason: { status: 409, what: "The text still speaks of a reason that you marked as wrong.", next: "Edit that sentence, or change the mark. Then approve again." },
});

export type Loaded = {
  id: string; status: "draft" | "approved" | "dismissed"; createdAt: Date; approvedAt: Date | null; approvedBy: string | null; body: ReviewBody;
  findings: { id: string; direction: "up" | "down" | "flat"; body: FindingBody; reasons: { id: string; grade: "shown" | "said" | "same_time"; text: string; change: string | null; ids: string[]; evidence: string[]; verdict: "right" | "wrong" | null }[] }[];
};
export const isReview = and(eq(outputs.module, MODULE), eq(outputs.kind, KIND));

export async function loadReview(db: Db, id: string): Promise<Loaded | null> {
  const [[row], found, why] = await db.batch([
    db.select().from(outputs).where(and(eq(outputs.id, id), isReview)).limit(1),
    db.select().from(findings).where(eq(findings.outputId, id)).orderBy(asc(findings.id)),
    db.select({ reason: reasons }).from(reasons).innerJoin(findings, eq(findings.id, reasons.findingId)).where(eq(findings.outputId, id)).orderBy(asc(reasons.id)),
  ]);
  const body = reviewBody.safeParse(row?.bodyJson);
  // Written by a newer version than this one, after going back to an older release.
  if (!row || !body.success) return null;
  return {
    id, status: row.status, createdAt: row.createdAt, approvedAt: row.approvedAt, approvedBy: row.approvedBy, body: body.data,
    findings: found.map((finding) => ({
      id: finding.id, direction: finding.direction, body: findingBody.parse(finding.contributorsJson),
      reasons: why.filter(({ reason }) => reason.findingId === finding.id).map(({ reason }) => ({ id: reason.id, grade: reason.grade, ...statement.parse(reason.statementJson), evidence: reason.evidenceIdsJson, verdict: reason.ownerVerdict })),
    })).sort((a, b) => a.body.order - b.body.order),
  };
}

const revIs = (rev: number): SQL => sql`json_extract(${outputs.bodyJson}, '$.rev') = ${rev}`;
const one = (db: Db, where: SQL | undefined) => exists(db.select({ id: outputs.id }).from(outputs).where(where));
/** A change by a person goes on top of what they had read, and only while it is a draft. */
const checks = (db: Db, by: Person, id: string, rev: number) => ({
  no_access: mayEdit(db, by), review_gone: one(db, and(eq(outputs.id, id), isReview, ne(outputs.status, "dismissed"))),
  review_fixed: one(db, and(eq(outputs.id, id), eq(outputs.status, "draft"))), review_changed: one(db, and(eq(outputs.id, id), revIs(rev))),
});
const audit = (db: Db, by: Person, action: string, id: string) => auditInsert(db, { actorId: by.id, action, targetKind: "review", targetId: id, result: "ok", ipHash: by.ipHash });

/** New rows for a review, whether it was just made or is the copy that a correction starts from. */
function insertRows(db: Db, draft: Draft, createdBy: string | null, now: Date, verdicts = new Map<string, "right" | "wrong" | null>()): [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
  const at = { createdAt: now, updatedAt: now };
  return [
    db.insert(outputs).values({ id: draft.id, module: MODULE, kind: KIND, subjectRef: subjectOf(draft.body.week.from), bodyJson: draft.body, sourcesJson: draft.findings.map((finding) => finding.metric), status: "draft", createdBy, ...at }),
    ...draft.findings.flatMap((finding) => [
      db.insert(findings).values({ id: finding.id, outputId: draft.id, metric: finding.metric, direction: finding.direction, size: finding.size, noiseCheck: finding.noiseCheck, contributorsJson: finding.body, ...at }),
      ...finding.reasons.map((reason) => db.insert(reasons).values({ id: reason.id, findingId: finding.id, grade: reason.grade, statementJson: reason.statement, evidenceIdsJson: reason.evidence, ownerVerdict: verdicts.get(reason.id) ?? null, ...at })),
    ]),
  ];
}

/** The next version of a week: one more than the newest that was approved. */
export async function nextVersion(db: Db, weekStart: string): Promise<number> {
  const [row] = await db.select({ version: sql<number | null>`max(json_extract(${outputs.bodyJson}, '$.version'))` }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(weekStart)), ne(outputs.status, "draft")));
  return (row?.version ?? 0) + 1;
}

/** Made by itself on a Monday, and nobody has changed a word or a mark since. */
export const isUntouched = and(isNull(outputs.createdBy), revIs(0))!;

/** Saves a finished draft in place of the one that was there. A repeated step finds its own and changes nothing. */
export async function saveDraft(db: Db, draft: Draft, createdBy: string | null, now: Date): Promise<void> {
  const [there] = await db.select({ id: outputs.id }).from(outputs).where(eq(outputs.id, draft.id)).limit(1);
  if (there) return;
  // Nobody pressed a button for this one, so it never takes the place of a draft that someone made or changed.
  const mayReplace = createdBy !== null ? sql`1` : notExists(db.select({ id: outputs.id }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(draft.body.week.from)), eq(outputs.status, "draft"), not(isUntouched))));
  await changeIf(db, { review_has_draft: mayReplace }, [
    db.delete(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(draft.body.week.from)), eq(outputs.status, "draft"))),
    ...insertRows(db, draft, createdBy, now),
  ]);
}

const set = (values: Record<string, SQL | string | number | null>): SQL => sql`json_set(${outputs.bodyJson}, ${sql.join(Object.entries(values).flatMap(([path, value]) => [sql`${path}`, sql`${value}`]), sql`, `)})`;
const setFinding = (values: Record<string, string>): SQL => sql`json_set(${findings.contributorsJson}, ${sql.join(Object.entries(values).flatMap(([path, value]) => [sql`${path}`, sql`${value}`]), sql`, `)})`;

/** Puts the AI's wording in, unless a person was faster. Theirs is never written over. */
export async function saveWriting(db: Db, id: string, result: Written | { code: string }): Promise<void> {
  const untouched = and(eq(outputs.id, id), eq(outputs.status, "draft"), revIs(0));
  if ("code" in result) return void await db.update(outputs).set({ bodyJson: set({ "$.writtenCode": result.code }) }).where(untouched);
  await db.batch([
    ...result.findings.map((finding) => db.update(findings).set({ contributorsJson: setFinding({ "$.text": finding.text, "$.next": finding.next }) }).where(and(eq(findings.id, finding.id), one(db, untouched)))),
    db.update(outputs).set({ bodyJson: set({ "$.summary": result.summary, "$.written": "ai", "$.writtenCode": null }) }).where(untouched),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
}

const mustLoad = async (db: Db, id: string): Promise<Loaded> => {
  const review = await loadReview(db, id);
  if (!review || review.status === "dismissed") throw new AppError("review_gone");
  return review;
};

export async function editReview(db: Db, by: Person, id: string, input: { rev: number; finding: string | null; text: string; next: string | null }): Promise<void> {
  const review = await mustLoad(db, id);
  const finding = review.findings.find((item) => item.id === input.finding);
  if (input.finding !== null && !finding) throw new AppError("review_gone");
  const next = finding ? input.next ?? finding.body.next : null;
  const wrong = Object.fromEntries(Object.entries({ text: input.text, ...(next !== null && { next }) }).flatMap(([field, text]) => { const [first] = problemsIn(text, review.body); return first ? [[field, PLAIN[first.code] ?? "Write plain sentences, and keep the numbers in braces as they are."]] : []; }));
  if (Object.keys(wrong).length > 0) throw new AppError("review_text", wrong);
  await changeIf(db, checks(db, by, id, input.rev), [
    db.update(outputs).set({ bodyJson: set({ "$.rev": input.rev + 1, ...(!finding && { "$.summary": input.text }) }) }).where(eq(outputs.id, id)),
    ...(finding ? [db.update(findings).set({ contributorsJson: setFinding({ "$.text": input.text, "$.next": next! }) }).where(eq(findings.id, finding.id))] : []),
    audit(db, by, "review.edit", id),
  ]);
}
/** The verifier's own words are meant for an AI. These are for people. */
export const PLAIN: Record<string, string> = {
  empty: "Write something here.",
  hidden_text: "There is an invisible character in this text. Type it again instead of pasting it.",
  number: "Numbers can't be typed, not even as words such as \"two\" or \"half\". Use one of the numbers below the text.",
  unknown_id: "A number in braces was changed. Take it out, and put it in again from the list below the text.",
  glued: "Leave a space around each number in braces, and add no sign or unit to it.",
  changed_quote: "A customer's words can't be typed or changed. The quotes below stay as they were said.",
  cause: "Say \"That may be related\" and not that one thing caused another. Nobody can know that from these numbers.",
  link: "Leave out links and addresses.",
  wrong_fact: "A sentence names one thing and shows the number of another. Check which number belongs to it.",
  wrong_direction: "A sentence says that a number went up when it went down, or the other way round.",
};

export async function removeFinding(db: Db, by: Person, id: string, findingId: string, rev: number): Promise<void> {
  const review = await mustLoad(db, id);
  const gone = review.findings.find((item) => item.id === findingId);
  if (!gone) throw new AppError("review_gone");
  const rest = review.findings.filter((item) => item !== gone);
  // A summary that still speaks of it would tell others about something they can't find.
  const speaks = idsIn(review.body.summary).some((one) => gone.body.ids.includes(one)) || review.body.summary.toLowerCase().includes(gone.body.title.toLowerCase());
  const summary = !speaks ? review.body.summary : rest.length > 0 ? leadsOf(rest.map((item) => item.body)) : "There is nothing to report for this week.";
  await changeIf(db, checks(db, by, id, rev), [
    db.delete(findings).where(and(eq(findings.id, findingId), eq(findings.outputId, id))),
    db.update(outputs).set({ bodyJson: set({ "$.rev": rev + 1, "$.summary": summary }) }).where(eq(outputs.id, id)),
    audit(db, by, "review.remove_finding", id),
  ]);
}

export async function judgeReason(db: Db, by: Person, id: string, reasonId: string, rev: number, verdict: "right" | "wrong" | null): Promise<void> {
  const review = await mustLoad(db, id);
  if (!review.findings.some((finding) => finding.reasons.some((reason) => reason.id === reasonId))) throw new AppError("review_gone");
  await changeIf(db, checks(db, by, id, rev), [
    db.update(reasons).set({ ownerVerdict: verdict }).where(eq(reasons.id, reasonId)),
    db.update(outputs).set({ bodyJson: set({ "$.rev": rev + 1 }) }).where(eq(outputs.id, id)),
    audit(db, by, "review.judge", reasonId),
  ]);
}

/** From here on others see it, and its text stays as it is. */
export async function approveReview(db: Db, by: Person, id: string, rev: number, now: Date): Promise<void> {
  const review = await mustLoad(db, id);
  if (review.status === "approved" && review.approvedBy === by.id && review.body.rev === rev) return; // Asked twice.
  const wrong = new Set(review.findings.flatMap((finding) => finding.reasons.filter((reason) => reason.verdict === "wrong").flatMap((reason) => reason.ids)));
  if ([review.body.summary, ...review.findings.flatMap((finding) => [finding.body.text, finding.body.next])].flatMap(idsIn).some((one) => wrong.has(one))) throw new AppError("review_wrong_reason");
  const older = alias(outputs, "older");
  const before = db.select({ id: older.id }).from(older).where(and(eq(older.module, MODULE), eq(older.subjectRef, subjectOf(review.body.week.from)), eq(older.status, "approved"), ne(older.id, id)));
  await changeIf(db, checks(db, by, id, rev), [
    // Whoever has a private link to this week sees the corrected version.
    db.update(sharedLinks).set({ outputId: id }).where(inArray(sharedLinks.outputId, before)),
    db.update(outputs).set({ status: "dismissed" }).where(and(isReview, eq(outputs.subjectRef, subjectOf(review.body.week.from)), eq(outputs.status, "approved"), ne(outputs.id, id))),
    // Whether it goes to Slack is decided in the same moment, so a switch flipped right after changes nothing.
    db.update(outputs).set({ status: "approved", approvedBy: by.id, approvedAt: now, bodyJson: sql`iif(coalesce((select ${workspace.reviewToSlack} from ${workspace} limit 1), 0), json_set(${outputs.bodyJson}, '$.slack', json_object('state', 'waiting', 'code', null, 'at', ${now.toISOString()})), ${outputs.bodyJson})` }).where(eq(outputs.id, id)),
    audit(db, by, "review.approve", id),
  ]);
}

/** Copies an approved review into a draft. Others keep seeing the approved one until the copy is approved. */
export async function correctReview(db: Db, by: Person, id: string, now: Date): Promise<string> {
  const review = await mustLoad(db, id);
  if (review.status !== "approved") throw new AppError("review_has_draft");
  const copy = reviewId(newId(), review.body.sample);
  const verdicts = new Map<string, "right" | "wrong" | null>();
  const rows = await db.select().from(findings).where(eq(findings.outputId, id));
  const draft: Draft = {
    id: copy, body: { ...review.body, version: review.body.version + 1, rev: 0, slack: null },
    findings: review.findings.map((finding, i) => {
      const { metric, noiseCheck, size } = rows.find((row) => row.id === finding.id)!;
      return {
        id: `${copy}-${i + 1}`, metric, noiseCheck, size: size ?? 0, direction: finding.direction, body: finding.body,
        reasons: finding.reasons.map(({ grade, text, change, ids, evidence, verdict }, n) => { const own = `${copy}-${i + 1}-r${n + 1}`; verdicts.set(own, verdict); return { id: own, grade, statement: { text, change, ids }, evidence }; }),
      };
    }),
  };
  await changeIf(db, {
    no_access: mayEdit(db, by), review_gone: one(db, and(eq(outputs.id, id), eq(outputs.status, "approved"))),
    review_has_draft: notExists(db.select({ id: outputs.id }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(review.body.week.from)), eq(outputs.status, "draft")))),
  }, [...insertRows(db, draft, by.id, now, verdicts), audit(db, by, "review.correct", copy)]);
  return copy;
}

export type Listed = { id: string; status: "draft" | "approved"; week: string; to: string; version: number; createdAt: Date; approvedAt: Date | null };
/** Newest week first. A draft comes before the approved version that it corrects. */
export async function listReviews(db: Db, canEdit: boolean, limit = 60): Promise<Listed[]> {
  const rows = await db.select({ id: outputs.id, status: outputs.status, week: sql<string>`json_extract(${outputs.bodyJson}, '$.week.from')`, to: sql<string>`json_extract(${outputs.bodyJson}, '$.week.to')`, version: sql<number>`json_extract(${outputs.bodyJson}, '$.version')`, createdAt: outputs.createdAt, approvedAt: outputs.approvedAt })
    .from(outputs).where(and(isReview, inArray(outputs.status, canEdit ? ["draft", "approved"] : ["approved"]))).orderBy(desc(outputs.subjectRef), desc(outputs.status)).limit(limit);
  return rows as Listed[];
}
