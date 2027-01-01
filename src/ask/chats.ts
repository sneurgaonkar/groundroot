// Chats: a person's questions and answers, kept so that they can go on asking.
// Every read and write goes by whose chat it is. There is no way in for anyone
// else, an owner neither. What happens to an old answer when a role changes is
// in seen.ts.
import { and, desc, eq, exists, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { answerView, type chatRow, type turnView } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import type { Page } from "../core/page-list.ts";
import type { Db } from "../db/index.ts";
import { chats, chatTurns, workspace as workspaces, type Json } from "../db/schema.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import type { Answer } from "./answer.ts";
import type { Earlier } from "./follow-up.ts";
import { lookedAt } from "./looked.ts";
import { LOOKUP_KINDS, realDoors, type Lookup } from "./lookups.ts";
import { seal } from "./saved.ts";
import { seenNow, seesCalls } from "./seen.ts";

defineErrors({
  chat_gone: { status: 404, what: "This chat isn't here any more, so nothing was added to it.", next: "Start a new chat and ask again." },
  chat_full: { status: 409, what: "This chat has 50 questions, which is the most for one.", next: "Start a new chat, and ask there." },
  asked_again: { status: 409, what: "That question was already sent once, but its answer isn't yours to open.", next: "Ask it again in a new chat." },
  forgotten_meanwhile: { status: 409, what: "Someone was taken out of your data while I was looking, so I threw this answer away.", next: "Ask again. It takes a moment." },
});

const MOST_TURNS = 50;
const REMEMBERED = 4;
const ON_A_PAGE = 30;
const TITLE = 80;

type Turn = z.output<typeof turnView>;
type Context = { env: Env; db: Db; actor: Actor; workspace: Workspace };
const theirs = (actor: Actor, id: string) => and(eq(chats.id, id), eq(chats.userId, actor.id));

/** Saved next to each answer. Which pages to name is decided when it is shown. */
const lookedForm = z.object({
  lookups: z.array(z.custom<Lookup>((value) => LOOKUP_KINDS.includes((value as { kind?: Lookup["kind"] } | null)?.kind as Lookup["kind"]))),
  reading: z.string().nullable(), sawCalls: z.boolean(),
});
export type LookedFor = Pick<z.output<typeof lookedForm>, "lookups" | "reading">;
type Row = Pick<typeof chatTurns.$inferSelect, "id" | "answerJson" | "lookedAtJson">;
type Read = { id: string; answer: Answer } & z.output<typeof lookedForm>;

/** Old turns as this person may see them today. */
async function readTurns({ db, actor, workspace }: Context, rows: readonly Row[]): Promise<{ turns: Read[]; pages: Page[] }> {
  if (rows.length === 0) return { turns: [], pages: [] };
  const pages = await realDoors.openPages(db, actor.role);
  const kept = rows.flatMap(({ id, answerJson, lookedAtJson }): Read[] => {
    const answer = answerView.safeParse(answerJson), looked = lookedForm.safeParse(lookedAtJson);
    return answer.success && looked.success ? [{ id, answer: answer.data, ...looked.data }] : [];
  });
  const seen = await seenNow(db, actor.role, workspace, pages, kept);
  return { turns: kept.map((turn, i) => ({ ...turn, answer: seen[i]! })), pages };
}

async function showTurns(ctx: Context, rows: readonly Row[]): Promise<Turn[]> {
  const { env, actor, workspace } = ctx;
  const [{ turns, pages }, forgotten] = await Promise.all([readTurns(ctx, rows), countForgotten(env)]);
  return Promise.all(turns.map(async ({ id, answer, reading, lookups }) => ({
    id, answer, sealed: await seal(env, actor.id, answer, forgotten), reading,
    looked: lookedAt({ now: new Date(answer.askedAt), workspace }, pages, lookups),
  })));
}

const columns = { id: chatTurns.id, answerJson: chatTurns.answerJson, lookedAtJson: chatTurns.lookedAtJson };
async function turnOf(ctx: Context, id: string): Promise<(Turn & { chat: { id: string; title: string } }) | null> {
  const [row] = await ctx.db.select({ ...columns, chat: chats.id, title: chats.title }).from(chatTurns).innerJoin(chats, eq(chats.id, chatTurns.chatId)).where(and(eq(chatTurns.id, id), eq(chats.userId, ctx.actor.id))).limit(1);
  const [turn] = row ? await showTurns(ctx, [row]) : [];
  return turn ? { ...turn, chat: { id: row!.chat, title: row!.title } } : null;
}

export type Place = { chat?: string | null; turn?: string };
type Opened = { turnId: string; chatId: string; isNew: boolean; forgotten: number; earlier: Earlier[] };

/** Before a question: the answer if it was given already, or else what the chat remembers. */
export async function openTurn(ctx: Context, { chat, turn: turnId = newId() }: Place): Promise<{ given: NonNullable<Awaited<ReturnType<typeof turnOf>>> } | { opened: Opened }> {
  const { env, db, actor } = ctx;
  const given = await turnOf(ctx, turnId);
  if (given) return { given };
  const forgotten = await countForgotten(env);
  if (!chat) return { opened: { turnId, chatId: turnId, isNew: true, forgotten, earlier: [] } };
  const [found] = await db.select({ turns: db.$count(chatTurns, eq(chatTurns.chatId, chats.id)) }).from(chats).where(theirs(actor, chat)).limit(1);
  if (!found) throw new AppError("chat_gone");
  if (found.turns >= MOST_TURNS) throw new AppError("chat_full");
  const last = await db.select(columns).from(chatTurns).where(eq(chatTurns.chatId, chat)).orderBy(desc(chatTurns.position)).limit(REMEMBERED);
  const { turns } = await readTurns(ctx, last.reverse());
  return { opened: { turnId, chatId: chat, isNew: false, forgotten, earlier: turns.map(({ id, answer, reading, lookups }) => ({ id, question: reading ?? answer.question, lookups, answer })) } };
}

/** Adds the answer to the chat. Doing it twice adds it once, and both get the same back. */
export async function keepTurn(ctx: Context, { turnId, chatId, isNew, forgotten }: Opened, answer: Answer, looked: LookedFor, now: Date) {
  const { db, actor, workspace } = ctx;
  const title = answer.question.replace(/\s+/g, " ").slice(0, TITLE);
  const lookedAtJson = { ...looked, sawCalls: seesCalls(actor.role, workspace) } satisfies z.output<typeof lookedForm>;
  await changeIf(db, {
    // The answer may hold the words of someone who was forgotten while it was made.
    forgotten_meanwhile: sql`(select count(*) from forgotten) = ${forgotten}`,
    // The IDs come from the page, so they can be anything, even those of someone else's chat.
    asked_again: sql`not exists (select 1 from chats left join chat_turns on chat_turns.chat_id = chats.id where chats.user_id <> ${actor.id} and (chats.id = ${turnId} or chat_turns.id = ${turnId}))`,
    ...(!isNew && {
      chat_gone: exists(db.select({ id: chats.id }).from(chats).where(theirs(actor, chatId))),
      chat_full: sql`(select count(*) from chat_turns where chat_id = ${chatId}) < ${MOST_TURNS}`,
    }),
  }, [
    ...(isNew ? [db.insert(chats).values({ id: chatId, userId: actor.id, title, lastAt: now }).onConflictDoNothing()] : []),
    db.insert(chatTurns).values({
      id: turnId, chatId, question: answer.question, answerJson: answerView.parse(answer) as Json, lookedAtJson: lookedAtJson as unknown as Json,
      // Taken in the same step, so two questions at once can't share a place.
      position: sql`(select coalesce(max(position), 0) + 1 from chat_turns where chat_id = ${chatId})`,
    }).onConflictDoNothing({ target: chatTurns.id }),
    db.update(chats).set({ lastAt: now }).where(theirs(actor, chatId)),
  ]);
  const turn = await turnOf(ctx, turnId);
  if (!turn) throw new AppError("chat_gone");
  return turn;
}

export async function listChats(db: Db, actor: Actor, before: string | undefined): Promise<{ chats: z.output<typeof chatRow>[]; before: string | null }> {
  const [at, id] = before?.split(".") ?? [];
  const rows = await db.select({ id: chats.id, title: chats.title, lastAt: chats.lastAt }).from(chats)
    .where(and(eq(chats.userId, actor.id), before ? sql`(${chats.lastAt}, ${chats.id}) < (${Number(at)}, ${id})` : undefined))
    .orderBy(desc(chats.lastAt), desc(chats.id)).limit(ON_A_PAGE + 1);
  const shown = rows.slice(0, ON_A_PAGE);
  const last = shown.at(-1);
  return { chats: shown.map((row) => ({ ...row, lastAt: row.lastAt.toISOString() })), before: rows.length > ON_A_PAGE && last ? `${last.lastAt.getTime()}.${last.id}` : null };
}

export async function readChat(ctx: Context, id: string): Promise<{ id: string; title: string; turns: Turn[] }> {
  const { db, actor } = ctx;
  const [chat] = await db.select({ id: chats.id, title: chats.title }).from(chats).where(theirs(actor, id)).limit(1);
  if (!chat) throw new AppError("not_found");
  return { ...chat, turns: await showTurns(ctx, await db.select(columns).from(chatTurns).where(eq(chatTurns.chatId, id)).orderBy(chatTurns.position)) };
}

export async function renameChat(db: Db, actor: Actor, id: string, title: string): Promise<void> {
  const changed = await db.update(chats).set({ title }).where(theirs(actor, id)).returning({ id: chats.id });
  if (changed.length === 0) throw new AppError("not_found");
}

/** Its questions and answers go with it. */
export async function deleteChat(db: Db, actor: Actor, ipHash: string, id: string): Promise<void> {
  await changeIf(db, { not_found: exists(db.select({ id: chats.id }).from(chats).where(theirs(actor, id))) }, [
    db.delete(chats).where(theirs(actor, id)),
    auditInsert(db, { actorId: actor.id, action: "chat.delete", targetKind: "chat", targetId: id, result: "ok", ipHash }),
  ]);
}

/** One answer of theirs, for a draft in Write. */
export async function findTurn(ctx: Context, id: string): Promise<Answer | null> {
  const rows = await ctx.db.select(columns).from(chatTurns).innerJoin(chats, eq(chats.id, chatTurns.chatId)).where(and(eq(chatTurns.id, id), eq(chats.userId, ctx.actor.id))).limit(1);
  return (await readTurns(ctx, rows)).turns[0]?.answer ?? null;
}

export async function countOldChats(db: Db, days: number, now: Date): Promise<number> {
  return db.$count(chats, lt(chats.lastAt, new Date(now.getTime() - days * 24 * 60 * 60_000)));
}

export async function setChatDays(db: Db, actor: Actor, ipHash: string, days: number): Promise<void> {
  await changeIf(db, { no_access: isOwner(db, actor.id) }, [
    db.update(workspaces).set({ chatDays: days }),
    auditInsert(db, { actorId: actor.id, action: "chat.keep", targetKind: "workspace", targetId: "workspace", result: "ok", ipHash }),
  ]);
}
