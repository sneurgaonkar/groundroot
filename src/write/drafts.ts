// Saved drafts. They belong to the team: owners and editors see all of them,
// and readers see the ones that someone marked ready. Each is a row in
// `outputs`, so forgetting a person and the export reach it like any other.
import { and, desc, eq, exists, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { AskModel } from "../ai/index.ts";
import { mayEdit } from "../brain/person.ts";
import type { draftRow, draftView, writeApi } from "../core/api/write.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { outputs, user, type Json } from "../db/schema.ts";
import { FACT_KINDS, QUOTE_TOPICS } from "../recipes/format.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import { outline, writeDraft } from "./draft.ts";
import { checkText, factLabel, factLink, readCleared, readExtras, readMaterial, type MaterialContext } from "./material.ts";
import { findRecipe } from "./recipes.ts";

defineErrors({
  drafts_full: { status: 409, what: "There are already 300 drafts, which is the most we keep.", next: "Delete some you don't need, then try again." },
  draft_changed: { status: 409, what: "Someone else changed this draft since you opened it, so yours wasn't saved.", next: "Copy your text, reload the page, and put in what is still missing." },
  draft_stopped: { status: 409, what: "Someone asked to be forgotten while this was being written, so we threw it away.", next: "Try again. The new draft leaves them out." },
  draft_open_claims: { status: 409, what: "More of this draft has no source now than when you looked.", next: "Check the marked sentences again, then decide." },
});

type Row = typeof outputs.$inferSelect;
type DraftRow = z.output<typeof draftRow>;
type DraftView = z.output<typeof draftView>;
export type DraftContext = MaterialContext & { ipHash: string; ask?: AskModel; timeoutMs?: number };

const MODULE = "write";
const KIND = "draft";
const MOST = 300;
const MOST_VERSIONS = 10;

const sourced = z.object({
  extras: z.array(z.object({ label: z.string(), text: z.string(), link: z.string().startsWith("/").nullable() })),
  /** IDs of the quotes in the text or an earlier version. Forgetting whoever said one finds the draft by them, however short the quote is. */
  quotes: z.array(z.string()),
});
const stored = z.object({
  title: z.string(), text: z.string(), recipe: z.string(), email: z.boolean(), check: z.array(z.string()), notes: z.array(z.string()),
  /** What the person typed at the start, for checking names and dates later. */
  typed: z.string(),
  reads: z.object({ facts: z.array(z.enum(FACT_KINDS)), quotes: z.array(z.enum(QUOTE_TOPICS)) }),
  savedAt: z.iso.datetime(), savedBy: z.string(),
  versions: z.array(z.object({ title: z.string(), text: z.string(), savedAt: z.iso.datetime(), savedBy: z.string() })),
});
type Stored = z.output<typeof stored>;
/** The text of the row as it is saved. Every change compares it, also one made by forgetting a person. */
const raw = sql<string>`${outputs.bodyJson} || ${outputs.status}`;

const isDraft = and(eq(outputs.module, MODULE), eq(outputs.kind, KIND));
const oneOf = (id: string): SQL => and(isDraft, eq(outputs.id, id))!;
const markOf = (env: Env, text: string) => fingerprint(env.ENCRYPTION_SECRET, "write.draft", text);

async function read({ db, actor }: Pick<DraftContext, "db" | "actor">, id: string): Promise<{ row: Row; body: Stored; from: z.output<typeof sourced>; raw: string }> {
  const [found] = await db.select({ row: outputs, raw }).from(outputs).where(oneOf(id)).limit(1);
  // A draft that isn't ready doesn't exist for a reader, and the answer is the same.
  if (!found || (actor.role === "reader" && found.row.status !== "approved")) throw new AppError("not_found");
  return { row: found.row, raw: found.raw, body: stored.parse(found.row.bodyJson), from: sourced.parse(found.row.sourcesJson) };
}

const quotesIn = async (db: Db, text: string) => (await readCleared(db, { inText: text })).map((quote) => quote.id);
const names = async (db: Db): Promise<Map<string, string>> => new Map((await db.select({ id: user.id, name: user.name }).from(user)).map((row) => [row.id, row.name]));

async function show(ctx: DraftContext, { row, body, from: { extras }, raw: text }: Awaited<ReturnType<typeof read>>): Promise<DraftView> {
  const { env, db, workspace, actor } = ctx;
  const people = await names(db);
  const { title, recipe, savedAt, email, check } = body;
  const basic = { id: row.id, title, recipe, savedAt, email, check, text: body.text, mark: await markOf(env, text), status: row.status === "approved" ? "approved" as const : "draft" as const, by: people.get(body.savedBy) ?? null };
  if (actor.role === "reader") return { ...basic, claims: [], notes: [], material: { facts: [], quotes: [] }, versions: [] };
  const [material, claims] = await Promise.all([readMaterial(db, body.reads, `${title}\n${body.typed}`), checkText(db, workspace, body.text, { extras, typed: body.typed })]);
  return {
    ...basic, notes: body.notes, claims: claims.map(({ text: sentence, kind, why, sources }) => ({ text: sentence, kind, why, sources })),
    material: { facts: [...extras, ...material.facts.map((fact) => ({ label: factLabel(fact.key), text: fact.statement, link: factLink(fact.key) }))], quotes: material.quotes.map(({ company, text: words }) => ({ company, text: words })) },
    versions: body.versions.map(({ savedBy, ...version }) => ({ ...version, by: people.get(savedBy) ?? null })),
  };
}

export const readDraft = async (ctx: DraftContext, id: string): Promise<DraftView> => show(ctx, await read(ctx, id));

export async function listDrafts(db: Db, reader: boolean): Promise<DraftRow[]> {
  const value = (name: string) => sql<string>`json_extract(${outputs.bodyJson}, ${`$.${name}`})`;
  const rows = await db.select({ id: outputs.id, title: value("title"), recipe: value("recipe"), savedAt: value("savedAt"), savedBy: value("savedBy"), status: outputs.status })
    .from(outputs).where(and(isDraft, reader ? eq(outputs.status, "approved") : undefined)).orderBy(desc(value("savedAt")), outputs.id).limit(MOST);
  const people = await names(db);
  return rows.map(({ savedBy, status, ...row }) => ({ ...row, status: status === "approved" ? "approved" : "draft", by: people.get(savedBy) ?? null }));
}

type Create = z.output<typeof writeApi.createDraft.body>;
export async function createDraft(ctx: DraftContext, { id, how, answers, campaign, company, answer, recipe: name }: Create): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const again = async () => (await db.select({ by: outputs.createdBy }).from(outputs).where(oneOf(id)).limit(1))[0]?.by === actor.id;
  if (await again()) return readDraft(ctx, id);

  const forgotten = await countForgotten(env);
  const { recipe } = await findRecipe(db, name);
  const asked = recipe.ask.map((question, i) => ({ question: question.name, answer: answers[i] ?? "" }));
  const typed = [...asked.map((item) => item.answer), company ?? ""].filter(Boolean).join("\n");
  const { extras, notes, quoted } = await readExtras(ctx, recipe, { campaign, company, answer });
  const material = await readMaterial(db, recipe, typed, quoted);
  const { title, text } = how === "ai" ? await writeDraft(ctx, { recipe, asked, company, material, extras }) : outline(recipe);
  const questioned = material.facts.filter((fact) => fact.questioned).length;
  const body: Stored = {
    title, text, recipe: recipe.title, email: recipe.email, check: recipe.check, typed, reads: { facts: recipe.facts, quotes: recipe.quotes },
    notes: [...notes, ...(questioned > 0 ? [`${questioned === 1 ? "A fact it could use is" : `${questioned} facts it could use are`} being questioned in the Brain.`] : [])],
    savedAt: now.toISOString(), savedBy: actor.id, versions: [],
  };
  await changeIf(db, {
    no_access: mayEdit(db, { id: actor.id, ipHash }),
    // What was read before the AI started may quote someone who is gone by now.
    draft_stopped: sql`(select count(*) from forgotten) = ${forgotten}`,
    drafts_full: sql`(select count(*) from ${outputs} where ${isDraft}) < ${MOST}`,
  }, [
    db.insert(outputs).values({ id, module: MODULE, kind: KIND, subjectRef: `recipe:${name}`, bodyJson: body as Json, sourcesJson: { extras, quotes: await quotesIn(db, text) } as Json, status: "draft", createdBy: actor.id }).onConflictDoNothing(),
    auditInsert(db, { actorId: actor.id, action: "draft.create", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

/** An outline that no person asked for, so without AI and without a name. The same id again changes nothing. */
export async function startDraft({ db, now }: { db: Db; now: Date }, { id, recipe: name, note }: { id: string; recipe: string; note: string }): Promise<void> {
  const { recipe } = await findRecipe(db, name);
  const body: Stored = {
    ...outline(recipe), recipe: recipe.title, email: recipe.email, check: recipe.check, typed: "", reads: { facts: recipe.facts, quotes: recipe.quotes },
    notes: [note], savedAt: now.toISOString(), savedBy: "", versions: [],
  };
  await changeIf(db, { drafts_full: sql`(select count(*) from ${outputs} where ${isDraft}) < ${MOST}` }, [
    db.insert(outputs).values({ id, module: MODULE, kind: KIND, subjectRef: `recipe:${name}`, bodyJson: body as Json, sourcesJson: { extras: [], quotes: [] }, status: "draft" }).onConflictDoNothing(),
  ]);
}

/** The row must still be what the person saw, checked in the same step as the change. */
const unchanged = (db: Db, id: string, seen: string) => exists(db.select({ id: outputs.id }).from(outputs).where(and(oneOf(id), sql`${raw} = ${seen}`)));

export async function saveDraft(ctx: DraftContext, id: string, { title, text, mark }: { title: string; text: string; mark: string }): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const { body, from, raw: seen } = await read(ctx, id);
  if (body.title === title && body.text === text) return readDraft(ctx, id); // Nothing new, or the same request again.
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  const { savedAt, savedBy } = body;
  const next: Stored = { ...body, title, text, savedAt: now.toISOString(), savedBy: actor.id, versions: [{ title: body.title, text: body.text, savedAt, savedBy }, ...body.versions].slice(0, MOST_VERSIONS) };
  const sources = { ...from, quotes: [...new Set([...from.quotes, ...await quotesIn(db, text)])] };
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen) }, [
    // Readers were shown another text, so a new one waits until someone marks it ready again.
    db.update(outputs).set({ bodyJson: next as Json, sourcesJson: sources as Json, status: "draft", approvedBy: null, approvedAt: null }).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: "draft.save", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

export async function checkDraft(ctx: DraftContext, id: string, text: string): Promise<Pick<DraftView, "claims">> {
  const { body, from: { extras } } = await read(ctx, id);
  const claims = await checkText(ctx.db, ctx.workspace, text, { extras, typed: body.typed });
  return { claims: claims.map(({ text: sentence, kind, why, sources }) => ({ text: sentence, kind, why, sources })) };
}

/** Marking it ready is a person's yes, with the number of open claims they were shown. */
export async function readyDraft(ctx: DraftContext, id: string, { ready, mark, open }: { ready: boolean; mark: string; open: number }): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const { row, body, raw: seen } = await read(ctx, id);
  if ((row.status === "approved") === ready) return readDraft(ctx, id);
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  if (ready && (await checkDraft(ctx, id, body.text)).claims.filter((claim) => claim.why !== null).length > open) throw new AppError("draft_open_claims");
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen) }, [
    db.update(outputs).set(ready ? { status: "approved", approvedBy: actor.id, approvedAt: now } : { status: "draft", approvedBy: null, approvedAt: null }).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: ready ? "draft.ready" : "draft.unready", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

/** Deleting twice changes nothing more and leaves one line in the activity log. */
export async function deleteDraft(ctx: DraftContext, id: string): Promise<void> {
  const { db, actor, ipHash } = ctx;
  const [there] = await db.select({ id: outputs.id }).from(outputs).where(oneOf(id)).limit(1);
  if (!there) return;
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }) }, [
    db.delete(outputs).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: "draft.delete", targetKind: "draft", targetId: there.id, result: "ok", ipHash }),
  ]);
}
