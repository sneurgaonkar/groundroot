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
import { cleaned, toPlain } from "../modules/write/copy.ts";
import { type Mail, mailFrom, type Pick as Picked } from "../modules/write/mail.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import { commentsOf, reviewOf, stopsIn, textHash } from "./comments.ts";
import { outline, writeDraft, type Written } from "./draft.ts";
import { checkText, factLabel, factLink, readCleared, readExtras, readMaterial, sourcesNow, withoutTeamNotes, type Extra, type MaterialContext } from "./material.ts";
import { blanksIn } from "./passes.ts";
import { findRecipe } from "./recipes.ts";
import { findLinked, isFree, linkTopic, topicFor } from "./topics.ts";
import { isOpenVoice, readVoice } from "./voice.ts";

defineErrors({
  drafts_full: { status: 409, what: "There are already 300 drafts, which is the most we keep.", next: "Delete some you don't need, then try again." },
  draft_changed: { status: 409, what: "Someone else changed this draft since you opened it, so yours wasn't saved.", next: "Copy your text, reload the page, and put in what is still missing." },
  draft_stopped: { status: 409, what: "Someone asked to be forgotten while this was being written, so we threw it away.", next: "Try again. The new draft leaves them out." },
  draft_open_claims: { status: 409, what: "This draft says something that has no source, so it can't go out yet.", next: "Change or take out each marked sentence. Or add what is true to the Brain, and it counts once it's approved." },
  draft_needs_sign_off: { status: 409, what: "This draft touches a legal, tax, medical or money topic, and nobody has signed off this version of the text.", next: "Read the marked sentences. If you take responsibility for them, sign off, then try again." },
  draft_nothing_to_sign: { status: 409, what: "Nothing in this draft needs a sign-off now.", next: "Reload the page to see where it stands." },
  draft_sources_changed: { status: 409, what: "A fact, a quote or a voice profile changed in the same moment, so nothing was done.", next: "Try again. The draft is then checked against what is approved now." },
  draft_not_ready: { status: 409, what: "Only a draft that is marked ready can go to a mail program, and this one isn't.", next: "Press \"Mark it ready for readers\", then try again." },
  draft_no_part: { status: 400, what: "This draft doesn't have the subject or the part you picked.", next: "Reload the page and pick again." },
  draft_blanks: { status: 409, what: "This draft still has blanks in square brackets, so it stays here for now.", next: "Fill them in or take them out, and save. For words that really belong in brackets, use round ones." },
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
  /** The person it is written for. */
  voice: z.string().nullable().default(null),
  /** The version of the text that someone signed off. It counts for no other. */
  signed: z.string().nullable().default(null),
  savedAt: z.iso.datetime(), savedBy: z.string(),
  versions: z.array(z.object({ title: z.string(), text: z.string(), savedAt: z.iso.datetime(), savedBy: z.string() })),
});
export type Stored = z.output<typeof stored>;
/** The text of the row as it is saved. Every change compares it, also one made by forgetting a person. */
const raw = sql<string>`${outputs.bodyJson} || ${outputs.status}`;

const isDraft = and(eq(outputs.module, MODULE), eq(outputs.kind, KIND));
export const oneOf = (id: string): SQL => and(isDraft, eq(outputs.id, id))!;
export const markOf = (env: Env, text: string) => fingerprint(env.ENCRYPTION_SECRET, "write.draft", text);

export async function read({ db, actor }: Pick<DraftContext, "db" | "actor">, id: string): Promise<{ row: Row; body: Stored; from: z.output<typeof sourced>; raw: string }> {
  const [found] = await db.select({ row: outputs, raw }).from(outputs).where(oneOf(id)).limit(1);
  // A draft that isn't ready doesn't exist for a reader, and the answer is the same.
  if (!found || (actor.role === "reader" && found.row.status !== "approved")) throw new AppError("not_found");
  return { row: found.row, raw: found.raw, body: stored.parse(found.row.bodyJson), from: sourced.parse(found.row.sourcesJson) };
}

const quotesIn = async (db: Db, text: string) => (await readCleared(db, { inText: text })).map((quote) => quote.id);
const names = async (db: Db): Promise<Map<string, string>> => new Map((await db.select({ id: user.id, name: user.name }).from(user)).map((row) => [row.id, row.name]));

/** Everything the text states, with what backs it. Once a voice isn't approved any more, its stories back nothing. */
async function claimsOf({ db, workspace }: Pick<DraftContext, "db" | "workspace">, { typed, voice }: Stored, extras: Extra[], text: string): Promise<DraftView["claims"]> {
  const person = voice === null ? null : await readVoice(db, voice) ?? { stories: [] };
  return (await checkText(db, workspace, text, { extras, typed, voice: person })).map(({ text: sentence, kind, why, sources }) => ({ text: sentence, kind, why, sources }));
}

async function show(ctx: DraftContext, { row, body, from: { extras }, raw: text }: Awaited<ReturnType<typeof read>>): Promise<DraftView> {
  const { env, db, actor } = ctx;
  const people = await names(db);
  const { title, recipe, savedAt, email, check } = body;
  const hash = await textHash(env, body.text);
  const basic = { id: row.id, title, recipe, savedAt, email, check, text: body.text, mark: await markOf(env, text), status: row.status === "approved" ? "approved" as const : "draft" as const, by: people.get(body.savedBy) ?? null };
  if (actor.role === "reader") return { ...basic, claims: [], notes: [], material: { facts: [], quotes: [] }, versions: [], stops: [], signedOff: null, review: null, voice: null, topic: null };
  const [material, claims, comments, voice, topic] = await Promise.all([
    readMaterial(db, body.reads, `${title}\n${body.typed}`), claimsOf(ctx, body, extras, body.text), commentsOf(db, row.id), body.voice ? readVoice(db, body.voice) : null, topicFor(db, row.id),
  ]);
  return {
    ...basic, notes: body.notes, claims, topic,
    stops: stopsIn(body.text, comments), review: reviewOf(row, body.text, hash, comments, people),
    signedOff: body.signed === hash && row.signedOffAt ? { by: people.get(row.signedOffBy ?? "") ?? null, at: row.signedOffAt.toISOString() } : null,
    voice: body.voice ? { name: people.get(body.voice) ?? null, open: voice !== null } : null,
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
/** `part` takes what is needed out of the finished draft, or refuses it. */
export async function createDraft(ctx: DraftContext, { id, how, answers, campaign, company, answer, recipe: name, voice: personId, topic: topicId }: Create, part: (written: Written) => Written = (written) => written): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const again = async () => (await db.select({ by: outputs.createdBy }).from(outputs).where(oneOf(id)).limit(1))[0]?.by === actor.id;
  if (await again()) return readDraft(ctx, id);

  const forgotten = await countForgotten(env);
  const { recipe } = await findRecipe(db, name);
  const voice = personId === null ? null : await readVoice(db, personId);
  if (personId !== null && !voice) throw new AppError("voice_closed");
  const topic = topicId === null ? null : await findLinked(ctx, topicId);
  // Someone can paste a note that is for the team. It goes no further than their own keyboard.
  let kept = false;
  const clean = async (text: string) => { const { text: left, leftOut } = await withoutTeamNotes(db, text); kept ||= leftOut; return left.trim(); };
  const asked: { question: string; answer: string }[] = topic ? [{ question: "What it is about", answer: await clean([topic.title, topic.brief ?? ""].join("\n")) }] : [];
  for (const [i, question] of recipe.ask.entries()) asked.push({ question: question.name, answer: await clean(answers[i] ?? "") });
  const typed = [...asked.map((item) => item.answer), company ?? ""].filter(Boolean).join("\n");
  const told = voice && { ...voice, about: await clean(voice.about), how: await clean(voice.how), stories: await Promise.all(voice.stories.map(async (story) => ({ ...story, text: await clean(story.text) }))) };
  const { extras, notes, quoted } = await readExtras(ctx, recipe, { campaign, company, answer });
  const material = await readMaterial(db, recipe, typed, quoted);
  const { title, text } = part(how === "ai" ? await writeDraft(ctx, { recipe, asked, company, material, extras, voice: told }) : outline(recipe));
  const questioned = material.facts.filter((fact) => fact.questioned).length;
  const body: Stored = {
    title, text, recipe: recipe.title, email: recipe.email, check: recipe.check, typed, reads: { facts: recipe.facts, quotes: recipe.quotes },
    notes: [...notes, ...(questioned > 0 ? [`${questioned === 1 ? "A fact it could use is" : `${questioned} facts it could use are`} being questioned in the Brain.`] : []), ...(kept ? ["Something you typed is marked as internal in the Brain, so it was left out."] : [])],
    voice: personId, signed: null,
    savedAt: now.toISOString(), savedBy: actor.id, versions: [],
  };
  await changeIf(db, {
    no_access: mayEdit(db, { id: actor.id, ipHash }),
    // What was read before the AI started may quote someone who is gone by now.
    draft_stopped: sql`(select count(*) from forgotten) = ${forgotten}`,
    drafts_full: sql`(select count(*) from ${outputs} where ${isDraft}) < ${MOST}`,
    ...(personId !== null && { voice_closed: isOpenVoice(personId) }),
    ...(topicId !== null && { topic_taken: isFree(topicId) }),
  }, [
    db.insert(outputs).values({ id, module: MODULE, kind: KIND, subjectRef: `recipe:${name}`, bodyJson: body as Json, sourcesJson: { extras, quotes: await quotesIn(db, text) } as Json, status: "draft", createdBy: actor.id }).onConflictDoNothing(),
    ...(topicId === null ? [] : [linkTopic(db, topicId, id, now)]),
    auditInsert(db, { actorId: actor.id, action: "draft.create", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

/** An outline that no person asked for, so without AI and without a name. The same id again changes nothing. */
export async function startDraft({ db, now }: { db: Db; now: Date }, { id, recipe: name, note }: { id: string; recipe: string; note: string }): Promise<void> {
  const { recipe } = await findRecipe(db, name);
  const body: Stored = {
    ...outline(recipe), recipe: recipe.title, email: recipe.email, check: recipe.check, typed: "", reads: { facts: recipe.facts, quotes: recipe.quotes },
    notes: [note], voice: null, signed: null, savedAt: now.toISOString(), savedBy: "", versions: [],
  };
  await changeIf(db, { drafts_full: sql`(select count(*) from ${outputs} where ${isDraft}) < ${MOST}` }, [
    db.insert(outputs).values({ id, module: MODULE, kind: KIND, subjectRef: `recipe:${name}`, bodyJson: body as Json, sourcesJson: { extras: [], quotes: [] }, status: "draft" }).onConflictDoNothing(),
  ]);
}

/** The row must still be what the person saw, checked in the same step as the change. */
export const unchanged = (db: Db, id: string, seen: string) => exists(db.select({ id: outputs.id }).from(outputs).where(and(oneOf(id), sql`${raw} = ${seen}`)));

export async function saveDraft(ctx: DraftContext, id: string, { title, text, mark }: { title: string; text: string; mark: string }): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const { body, from, raw: seen } = await read(ctx, id);
  if (body.title === title && body.text === text) return readDraft(ctx, id); // Nothing new, or the same request again.
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  const { savedAt, savedBy } = body;
  const next: Stored = { ...body, title, text, savedAt: now.toISOString(), savedBy: actor.id, signed: null, versions: [{ title: body.title, text: body.text, savedAt, savedBy }, ...body.versions].slice(0, MOST_VERSIONS) };
  const quoted = JSON.stringify([...new Set([...from.quotes, ...await quotesIn(db, text)])]);
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen) }, [
    // Readers were shown another text, so a new one waits until someone marks it ready again.
    db.update(outputs).set({ bodyJson: next as Json, sourcesJson: sql`json_set(${outputs.sourcesJson}, '$.quotes', json(${quoted}))`, status: "draft", approvedBy: null, approvedAt: null, signedOffBy: null, signedOffAt: null }).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: "draft.save", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

export async function checkDraft(ctx: DraftContext, id: string, text: string): Promise<Pick<DraftView, "claims" | "stops">> {
  const { body, from: { extras } } = await read(ctx, id);
  const [claims, comments] = await Promise.all([claimsOf(ctx, body, extras, text), commentsOf(ctx.db, id)]);
  return { claims, stops: stopsIn(text, comments) };
}

const signedFor = async (env: Env, row: Row, body: Stored) => row.signedOffAt !== null && body.signed === await textHash(env, body.text);
/** What keeps a saved draft inside the team. No page decides this: every way out asks here. */
async function refuseIfStopped(ctx: DraftContext, { row, body }: Awaited<ReturnType<typeof read>>): Promise<void> {
  const { claims, stops } = await checkDraft(ctx, row.id, body.text);
  // First, because a sign-off can't open it.
  if (claims.some((claim) => claim.why !== null)) throw new AppError("draft_open_claims");
  if (stops.length > 0 && !await signedFor(ctx.env, row, body)) throw new AppError("draft_needs_sign_off");
}
const readSources = async (db: Db): Promise<string> => (await db.all<{ now: string }>(sql`select ${sourcesNow} as now`))[0]!.now;

export async function readyDraft(ctx: DraftContext, id: string, { ready, mark }: { ready: boolean; mark: string }): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const sources = await readSources(db);
  const found = await read(ctx, id);
  const { row, raw: seen } = found;
  if ((row.status === "approved") === ready) return readDraft(ctx, id);
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  if (ready) await refuseIfStopped(ctx, found);
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen), ...(ready && { draft_sources_changed: sql`${sourcesNow} = ${sources}` }) }, [
    db.update(outputs).set(ready ? { status: "approved", approvedBy: actor.id, approvedAt: now } : { status: "draft", approvedBy: null, approvedAt: null }).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: ready ? "draft.ready" : "draft.unready", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

/** One person answers for exactly this text. It opens no claim without a source. */
export async function signOffDraft(ctx: DraftContext, id: string, mark: string): Promise<DraftView> {
  const { env, db, actor, ipHash, now } = ctx;
  const { row, body, raw: seen } = await read(ctx, id);
  // The same request again, or a second person who was a moment later.
  if (await signedFor(env, row, body)) return readDraft(ctx, id);
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  if (stopsIn(body.text, await commentsOf(db, id)).length === 0) throw new AppError("draft_nothing_to_sign");
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen) }, [
    db.update(outputs).set({ bodyJson: { ...body, signed: await textHash(env, body.text) } as Json, signedOffBy: actor.id, signedOffAt: now }).where(oneOf(id)),
    auditInsert(db, { actorId: actor.id, action: "draft.sign_off", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return readDraft(ctx, id);
}

/** The saved text and nothing else: no name of the draft, no marks, no comments, no sources. */
export async function exportDraft(ctx: DraftContext, id: string, as: string): Promise<{ text: string; name: string; type: string }> {
  const { db, actor, ipHash } = ctx;
  if (as !== "md" && as !== "txt") throw new AppError("not_found");
  const found = await read(ctx, id);
  const { body, raw: seen } = found;
  await refuseIfStopped(ctx, found);
  if (blanksIn(body.text).length > 0) throw new AppError("draft_blanks");
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen) }, [
    auditInsert(db, { actorId: actor.id, action: "draft.export", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  const clean = cleaned(body.text);
  const slug = body.title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return { text: `${as === "md" ? clean : toPlain(clean)}\n`, name: `${slug || "draft"}.${as}`, type: as === "md" ? "text/markdown" : "text/plain" };
}

/**
 * The words for a mail that the person opens on their own computer. It goes
 * nowhere from here. A fact can have changed since the draft was marked ready,
 * so everything is looked at again. The name of the draft stays behind, because
 * nobody checks it. The activity log gets the ID and no word of the text.
 */
export async function handOverDraft(ctx: DraftContext, id: string, { mark, ...pick }: { mark: string } & Picked): Promise<Mail> {
  const { env, db, actor, ipHash } = ctx;
  const sources = await readSources(db);
  const found = await read(ctx, id);
  const { row, body, raw: seen } = found;
  if (mark !== await markOf(env, seen)) throw new AppError("draft_changed");
  if (row.status !== "approved") throw new AppError("draft_not_ready");
  await refuseIfStopped(ctx, found);
  if (blanksIn(body.text).length > 0) throw new AppError("draft_blanks");
  const mail = mailFrom(body.text, pick);
  if (!mail) throw new AppError("draft_no_part");
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), draft_changed: unchanged(db, id, seen), draft_sources_changed: sql`${sourcesNow} = ${sources}` }, [
    auditInsert(db, { actorId: actor.id, action: "draft.hand_over", targetKind: "draft", targetId: id, result: "ok", ipHash }),
  ]);
  return mail;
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
