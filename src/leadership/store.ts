// Saves leadership summaries, what an owner changes in one, and its private
// links. Each change is one batch with its line in the activity log. Only an
// owner may do any of it, and that is checked again in the batch itself.
import { and, desc, eq, exists, gt, inArray, isNull, ne, notExists, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Person } from "../brain/person.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId, newToken } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { outputs, sharedLinks } from "../db/schema.ts";
import { LINK_DAYS, problemsIn, reviewId } from "../review/body.ts";
import { PLAIN } from "../review/store.ts";
import { KIND, MODULE, SECTIONS, subjectOf, summaryBody, type SectionId, type SummaryBody } from "./body.ts";
import type { Written } from "./write.ts";

defineErrors({
  summary_gone: { status: 404, what: "This summary isn't there anymore.", next: "Go back to Leadership summary and open the newest one." },
  summary_changed: { status: 409, what: "Someone changed this summary while you had it open.", next: "Reload the page to see it as it is now, and then make your change." },
  summary_fixed: { status: 409, what: "This summary is approved, so its text can't change.", next: "Choose \"Correct it\" to start a new version." },
  summary_has_draft: { status: 409, what: "There is already a draft for this month.", next: "Open it and finish it, or make it again from there." },
  summary_text: { status: 400, what: "That wording can't be saved.", next: "Look at the marked field and try again." },
  summary_unfinished: { status: 409, what: "A part of this summary is still empty.", next: "Write what's next and what's needed. If there is nothing, say so in a sentence. Then approve again." },
  summary_link_dead: { status: 404, what: "This link doesn't work anymore. It ran out, or someone ended it.", next: "Ask whoever sent it to you for a new one." },
  summary_not_approved: { status: 409, what: "Only an approved summary can be shared.", next: "Approve it first." },
});

export type Loaded = { id: string; status: "draft" | "approved" | "dismissed"; approvedAt: Date | null; approvedBy: string | null; body: SummaryBody };
const isSummary = and(eq(outputs.module, MODULE), eq(outputs.kind, KIND));

export async function loadSummary(db: Db, id: string): Promise<Loaded | null> {
  const [row] = await db.select().from(outputs).where(and(eq(outputs.id, id), isSummary)).limit(1);
  const body = summaryBody.safeParse(row?.bodyJson);
  // Written by a newer version than this one, after going back to an older release.
  return row && body.success ? { id, status: row.status, approvedAt: row.approvedAt, approvedBy: row.approvedBy, body: body.data } : null;
}

export type Listed = { id: string; status: "draft" | "approved"; month: string; version: number };
/** Newest month first. A draft comes before the approved version that it corrects. */
export const listSummaries = async (db: Db, limit = 60): Promise<Listed[]> =>
  (await db.select({ id: outputs.id, status: outputs.status, month: sql<string>`json_extract(${outputs.bodyJson}, '$.month')`, version: sql<number>`json_extract(${outputs.bodyJson}, '$.version')` })
    .from(outputs).where(and(isSummary, inArray(outputs.status, ["draft", "approved"]))).orderBy(desc(outputs.subjectRef), desc(outputs.status)).limit(limit)) as Listed[];

const one = (db: Db, where: SQL | undefined) => exists(db.select({ id: outputs.id }).from(outputs).where(where));
const revIs = (rev: number): SQL => sql`json_extract(${outputs.bodyJson}, '$.rev') = ${rev}`;
const draftOf = (month: string) => and(isSummary, eq(outputs.subjectRef, subjectOf(month)), eq(outputs.status, "draft"));
/** A change goes on top of what the person had read, and only while it is a draft. */
const checks = (db: Db, by: Person, id: string, rev: number) => ({
  no_access: isOwner(db, by.id), summary_gone: one(db, and(eq(outputs.id, id), isSummary, ne(outputs.status, "dismissed"))),
  summary_fixed: one(db, and(eq(outputs.id, id), eq(outputs.status, "draft"))), summary_changed: one(db, and(eq(outputs.id, id), revIs(rev))),
});
const audit = (db: Db, by: Person, action: string, id: string, targetKind = "summary") => auditInsert(db, { actorId: by.id, action, targetKind, targetId: id, result: "ok", ipHash: by.ipHash });
const insert = (db: Db, id: string, body: SummaryBody, createdBy: string | null, now: Date) => db.insert(outputs).values({ id, module: MODULE, kind: KIND, subjectRef: subjectOf(body.month), bodyJson: body, sourcesJson: ["funnel", "pipeline", "paid"], status: "draft", createdBy, createdAt: now, updatedAt: now });
const set = (values: Record<string, string | number | null>): SQL => sql`json_set(${outputs.bodyJson}, ${sql.join(Object.entries(values).flatMap(([path, value]) => [sql`${path}`, sql`${value}`]), sql`, `)})`;

export async function nextVersion(db: Db, month: string): Promise<number> {
  const [row] = await db.select({ version: sql<number | null>`max(json_extract(${outputs.bodyJson}, '$.version'))` }).from(outputs).where(and(isSummary, eq(outputs.subjectRef, subjectOf(month)), ne(outputs.status, "draft")));
  return (row?.version ?? 0) + 1;
}

/** Saves a finished draft in place of the one that was there. A repeated step finds its own and changes nothing. */
export async function saveDraft(db: Db, run: string, body: SummaryBody, createdBy: string | null, now: Date): Promise<string> {
  const id = reviewId(run, body.sample);
  const [there] = await db.select({ id: outputs.id }).from(outputs).where(eq(outputs.id, id)).limit(1);
  if (there) return id;
  // Nobody pressed a button for this one, so it never takes the place of what someone made.
  const mayReplace = createdBy !== null ? sql`1` : notExists(db.select({ id: outputs.id }).from(outputs).where(and(isSummary, eq(outputs.subjectRef, subjectOf(body.month)))));
  await changeIf(db, { summary_has_draft: mayReplace }, [db.delete(outputs).where(draftOf(body.month)), insert(db, id, body, createdBy, now)]);
  return id;
}

/** Puts the AI's wording in, unless a person was faster. Theirs is never written over. */
export async function saveWriting(db: Db, id: string, result: Written | { code: string }): Promise<void> {
  const values = "code" in result ? { "$.writtenCode": result.code as string } : { ...Object.fromEntries(Object.entries(result).map(([part, text]) => [`$.sections.${part}`, text])), "$.written": "ai", "$.writtenCode": null };
  await db.update(outputs).set({ bodyJson: set(values) }).where(and(eq(outputs.id, id), eq(outputs.status, "draft"), revIs(0)));
}

const mustLoad = async (db: Db, id: string): Promise<Loaded> => {
  const summary = await loadSummary(db, id);
  if (!summary || summary.status === "dismissed") throw new AppError("summary_gone");
  return summary;
};

export async function editSummary(db: Db, by: Person, id: string, { rev, section, text }: { rev: number; section: SectionId; text: string }): Promise<void> {
  const { body } = await mustLoad(db, id);
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "").join("\n");
  const [wrong] = problemsIn(lines, { packet: { ...body.packet, changes: {} } });
  if (wrong) throw new AppError("summary_text", { text: PLAIN[wrong.code] ?? "Write plain sentences, and keep the numbers in braces as they are." });
  await changeIf(db, checks(db, by, id, rev), [db.update(outputs).set({ bodyJson: set({ "$.rev": rev + 1, [`$.sections.${section}`]: lines }) }).where(eq(outputs.id, id)), audit(db, by, "summary.edit", id)]);
}

/** From here on its text stays as it is, and an owner may share it. */
export async function approveSummary(db: Db, by: Person, id: string, rev: number, now: Date): Promise<void> {
  const { status, approvedBy, body } = await mustLoad(db, id);
  if (status === "approved" && approvedBy === by.id && body.rev === rev) return; // Asked twice.
  if (SECTIONS.some(([part]) => body.sections[part].trim() === "")) throw new AppError("summary_unfinished");
  const older = alias(outputs, "older");
  const before = db.select({ id: older.id }).from(older).where(and(eq(older.module, MODULE), eq(older.subjectRef, subjectOf(body.month)), eq(older.status, "approved"), ne(older.id, id)));
  await changeIf(db, checks(db, by, id, rev), [
    // Whoever has a private link to this month sees the corrected version.
    db.update(sharedLinks).set({ outputId: id }).where(inArray(sharedLinks.outputId, before)),
    db.update(outputs).set({ status: "dismissed" }).where(and(isSummary, eq(outputs.subjectRef, subjectOf(body.month)), eq(outputs.status, "approved"), ne(outputs.id, id))),
    db.update(outputs).set({ status: "approved", approvedBy: by.id, approvedAt: now }).where(eq(outputs.id, id)),
    audit(db, by, "summary.approve", id),
  ]);
}

/** Copies an approved summary into a draft, with the same frozen numbers. The approved one stays until the copy is approved. */
export async function correctSummary(db: Db, by: Person, id: string, now: Date): Promise<string> {
  const { status, body } = await mustLoad(db, id);
  if (status !== "approved") throw new AppError("summary_has_draft");
  const copy = reviewId(newId(), body.sample);
  await changeIf(db, {
    no_access: isOwner(db, by.id), summary_gone: one(db, and(eq(outputs.id, id), eq(outputs.status, "approved"))), summary_has_draft: notExists(db.select({ id: outputs.id }).from(outputs).where(draftOf(body.month))),
  }, [insert(db, copy, { ...body, version: body.version + 1, rev: 0 }, by.id, now), audit(db, by, "summary.correct", copy)]);
  return copy;
}

/** Not the weekly review's word, so that a token for one never opens the other. */
const hashOf = (env: Env, token: string) => fingerprint(env.ENCRYPTION_SECRET, "summary_link", token);

export async function shareSummary(env: Env, db: Db, by: Person, id: string, showNames: boolean, origin: string, now: Date): Promise<{ url: string; expiresAt: string }> {
  await takeTry(db, `summary-share:${by.id}`, 20);
  const token = newToken();
  const row = { id: newId(), outputId: id, tokenHash: await hashOf(env, token), showNames, createdBy: by.id, expiresAt: new Date(now.getTime() + LINK_DAYS * 86_400_000) };
  await changeIf(db, { no_access: isOwner(db, by.id), summary_not_approved: one(db, and(eq(outputs.id, id), isSummary, eq(outputs.status, "approved"))) }, [db.insert(sharedLinks).values(row), audit(db, by, "summary.share", row.id, "summary_link")]);
  // The part after # stays in the browser, so it never reaches a server's logs.
  return { url: `${origin}/shared-summary#${token}`, expiresAt: row.expiresAt.toISOString() };
}

export async function endLink(db: Db, by: Person, id: string, now: Date): Promise<void> {
  const open = and(eq(sharedLinks.id, id), isNull(sharedLinks.revokedAt), one(db, and(eq(outputs.id, sharedLinks.outputId), isSummary)));
  await changeIf(db, { no_access: isOwner(db, by.id), not_found: exists(db.select({ id: sharedLinks.id }).from(sharedLinks).where(open)) }, [db.update(sharedLinks).set({ revokedAt: now }).where(open), audit(db, by, "summary.unshare", id, "summary_link")]);
}

/** The approved summary behind a link that still works. */
export async function openLink(env: Env, db: Db, token: string, ipHash: string, now: Date): Promise<{ summary: Loaded; link: typeof sharedLinks.$inferSelect }> {
  await takeTry(db, `summary-link:${ipHash}`, 60);
  const [link] = await db.select().from(sharedLinks).where(and(eq(sharedLinks.tokenHash, await hashOf(env, token)), isNull(sharedLinks.revokedAt), gt(sharedLinks.expiresAt, now))).limit(1);
  const summary = link && (await loadSummary(db, link.outputId));
  if (!summary || summary.status !== "approved") throw new AppError("summary_link_dead");
  // Hiding names reads many rows, so a link that went around widely can't cost much.
  await takeTry(db, `summary-link:${link.id}`, 300);
  return { summary, link };
}
