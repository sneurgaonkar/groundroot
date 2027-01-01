import { aiState } from "../ai/index.ts";
import { API, IN_PARTS } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { inParts, route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { answerQuestion, answerReady, type Answer, type AskContext } from "./answer.ts";
import { countOldChats, deleteChat, keepTurn, listChats, openTurn, readChat, renameChat, setChatDays, type LookedFor, type Place } from "./chats.ts";
import { READY } from "./ready.ts";
import { deleteAnswer, listAnswers, saveAnswer } from "./saved.ts";

defineErrors({
  asked_enough_today: { status: 429, what: "You've asked 100 questions today, which is the most for one person.", next: "Ask again tomorrow. The ready-made questions still work." },
});

/** In 15 minutes. An office can share one address, so that limit is higher. */
const PER_PERSON = 20;
const PER_ADDRESS = 100;
const READY_PER_PERSON = 60;
/** So that one person can't use up the month's AI money for everyone. */
const PER_DAY = 100;
const DAY = 24 * 60;

type Limited = { env: Env; db: Db; actor: Actor; ipHash: string };
const person = async (what: string, { env, actor }: Limited) => `${what}:${await fingerprint(env.ENCRYPTION_SECRET, what, actor.id)}`;
const today = async (ctx: Limited) => {
  try {
    await takeTry(ctx.db, await person("ask-day", ctx), PER_DAY, DAY);
  } catch (error) {
    throw error instanceof AppError && error.code === "too_many_tries" ? new AppError("asked_enough_today") : error;
  }
};
const ok = { ok: true } as const;

/** One turn of a chat: `answer` gives it, and this keeps it. Asked for a second time, it comes back as it was. */
async function inChat({ env, db, actor }: Limited, place: Place, allow: () => Promise<void>) {
  const chat = { env, db, actor, workspace: await getWorkspace(db) };
  const start = await openTurn(chat, place);
  if ("given" in start) return { given: start.given };
  await allow();
  const now = new Date();
  let looked: LookedFor = { lookups: [], reading: null };
  const asking: AskContext = { env, db, role: actor.role, workspace: chat.workspace, now, earlier: start.opened.earlier, onPlan: ({ lookups, reading }) => { looked = { lookups: [...lookups], reading }; } };
  return { asking, keep: (answer: Answer) => keepTurn(chat, start.opened, answer, looked, now) };
}

export const askRoutes: Route[] = [
  route({
    ...API.ask,
    handler: async (ctx) => {
      const { env, db, body } = ctx;
      const turn = await inChat(ctx, body, async () => {
        await takeTry(db, await person("ask", ctx), PER_PERSON);
        await takeTry(db, `ask-address:${ctx.ipHash}`, PER_ADDRESS);
        const state = await aiState(env, db);
        if (state !== "on") throw new AppError(state === "off" ? "ai_off" : "ai_limit");
        await today(ctx);
      });
      if (turn.given) return turn.given;
      const ask = async (onFound?: (found: Answer) => void) => turn.keep(await answerQuestion({ ...turn.asking, onFound }, body.question));
      if (!ctx.request.headers.get("accept")?.includes(IN_PARTS)) return ask();
      let tell!: (found: Answer) => void;
      const found = new Promise<Answer>((done) => { tell = done; });
      const work = ask(tell);
      // Whatever ends before anything was found is a normal answer or error.
      const early = await Promise.race([found, work.then(() => null)]);
      return early ? inParts(ctx, API.ask.path, early, work) : work;
    },
  }),
  route({
    ...API.askReady,
    handler: async (ctx) => {
      const turn = await inChat(ctx, ctx.body, async () => takeTry(ctx.db, await person("ask-ready", ctx), READY_PER_PERSON));
      if (turn.given) return turn.given;
      const { label, lookups } = READY[ctx.body.id];
      return turn.keep(await answerReady(turn.asking, label, lookups));
    },
  }),
  route({ ...API.chats, handler: async ({ db, actor, query }) => ({ ...(await listChats(db, actor, query.before)), keepDays: (await getWorkspace(db)).chatDays }) }),
  route({ ...API.chat, handler: async ({ env, db, actor, params }) => readChat({ env, db, actor, workspace: await getWorkspace(db) }, params.id!) }),
  route({ ...API.renameChat, handler: async ({ db, actor, params, body }) => { await renameChat(db, actor, params.id!, body.title); return ok; } }),
  route({ ...API.deleteChat, handler: async ({ db, actor, ipHash, params }) => { await deleteChat(db, actor, ipHash, params.id!); return ok; } }),
  route({ ...API.chatDays, handler: async ({ db, query }) => { const { chatDays } = await getWorkspace(db); return { days: chatDays, older: await countOldChats(db, Number(query.days ?? chatDays), new Date()) }; } }),
  route({ ...API.keepChats, handler: async ({ db, actor, ipHash, body }) => { await setChatDays(db, actor, ipHash, body.days); return ok; } }),
  route({ ...API.answers, handler: async ({ db, actor }) => ({ answers: await listAnswers(db, actor, await getWorkspace(db)) }) }),
  route({ ...API.saveAnswer, handler: async ({ env, db, actor, ipHash, body }) => ({ id: await saveAnswer(env, db, actor, ipHash, body.sealed) }) }),
  route({ ...API.deleteAnswer, handler: async ({ db, actor, ipHash, params }) => { await deleteAnswer(db, actor, ipHash, params.id!); return { ok: true }; } }),
];
