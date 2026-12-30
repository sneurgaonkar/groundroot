import { aiState } from "../ai/index.ts";
import { API, IN_PARTS } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { inParts, route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import { answerQuestion, answerReady, type Answer, type AskContext } from "./answer.ts";
import { READY } from "./ready.ts";
import { deleteAnswer, listAnswers, saveAnswer, seal } from "./saved.ts";

/** In 15 minutes. An office can share one address, so that limit is higher. */
const PER_PERSON = 20;
const PER_ADDRESS = 100;
const READY_PER_PERSON = 60;

type Limited = { env: Env; db: Db; actor: Actor; ipHash: string };
const context = async ({ env, db, actor }: Limited): Promise<AskContext> => ({ env, db, role: actor.role, workspace: await getWorkspace(db), now: new Date() });
const person = async (what: string, { env, actor }: Limited) => `${what}:${await fingerprint(env.ENCRYPTION_SECRET, what, actor.id)}`;

export const askRoutes: Route[] = [
  route({
    ...API.ask,
    handler: async (ctx) => {
      const { env, db, actor, body } = ctx;
      await takeTry(db, await person("ask", ctx), PER_PERSON);
      await takeTry(db, `ask-address:${ctx.ipHash}`, PER_ADDRESS);
      const state = await aiState(env, db);
      if (state !== "on") throw new AppError(state === "off" ? "ai_off" : "ai_limit");
      const asking = await context(ctx);
      const forgotten = await countForgotten(env);
      const ask = async (onFound?: (found: Answer) => void) => {
        const answer = await answerQuestion({ ...asking, onFound }, body.question);
        return { answer, sealed: await seal(env, actor.id, answer, forgotten) };
      };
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
      await takeTry(ctx.db, await person("ask-ready", ctx), READY_PER_PERSON);
      const { label, lookups } = READY[ctx.body.id];
      const forgotten = await countForgotten(ctx.env);
      const answer = await answerReady(await context(ctx), label, lookups);
      return { answer, sealed: await seal(ctx.env, ctx.actor.id, answer, forgotten) };
    },
  }),
  route({ ...API.answers, handler: async ({ db, actor }) => ({ answers: await listAnswers(db, actor, await getWorkspace(db)) }) }),
  route({ ...API.saveAnswer, handler: async ({ env, db, actor, ipHash, body }) => ({ id: await saveAnswer(env, db, actor, ipHash, body.sealed) }) }),
  route({ ...API.deleteAnswer, handler: async ({ db, actor, ipHash, params }) => { await deleteAnswer(db, actor, ipHash, params.id!); return { ok: true }; } }),
];
