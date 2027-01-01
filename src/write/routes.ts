import { aiState } from "../ai/index.ts";
import { API } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { checkDraft, createDraft, deleteDraft, exportDraft, handOverDraft, readDraft, readyDraft, saveDraft, signOffDraft, type DraftContext } from "./drafts.ts";
import { decideLibraryFile, deleteLibraryFile, readLibraryFile, saveLibraryFile } from "./library.ts";
import { resetRecipe, saveRecipe } from "./recipes.ts";
import { decideComment, reviewDraft } from "./review.ts";
import { decideIdea, deleteTopic, saveTopic } from "./topics.ts";
import { deleteVoice, saveVoice } from "./voice.ts";

/** In 15 minutes, for one person. */
const DRAFTS = { ai: 15, hand: 60 } as const;

const context = async ({ env, db, actor, ipHash }: { env: Env; db: Db; actor: Actor; ipHash: string }): Promise<DraftContext> => ({ env, db, actor, ipHash, workspace: await getWorkspace(db), now: new Date() });

export const writeRoutes: Route[] = [
  route({ ...API.libraryFile, handler: (ctx) => readLibraryFile(ctx, ctx.params.id!) }),
  route({ ...API.saveLibraryFile, handler: async (ctx) => {
    await takeTry(ctx.db, `library:${await fingerprint(ctx.env.ENCRYPTION_SECRET, "library", ctx.actor.id)}`, DRAFTS.hand);
    return saveLibraryFile(ctx, ctx.params.id!, ctx.body);
  } }),
  route({ ...API.decideLibraryFile, handler: (ctx) => decideLibraryFile(ctx, ctx.params.id!, ctx.body.to, ctx.body.mark) }),
  route({ ...API.deleteLibraryFile, handler: async (ctx) => { await deleteLibraryFile(ctx, ctx.params.id!); return { ok: true as const }; } }),
  route({
    ...API.createDraft,
    handler: async (ctx) => {
      const { env, db, actor, body } = ctx;
      const what = `write-${body.how}`;
      await takeTry(db, `${what}:${await fingerprint(env.ENCRYPTION_SECRET, what, actor.id)}`, DRAFTS[body.how]);
      if (body.how === "ai") {
        const state = await aiState(env, db);
        if (state !== "on") throw new AppError(state === "off" ? "ai_off" : "ai_limit");
      }
      return createDraft(await context(ctx), body);
    },
  }),
  route({ ...API.draft, handler: async (ctx) => readDraft(await context(ctx), ctx.params.id!) }),
  route({ ...API.saveDraft, handler: async (ctx) => saveDraft(await context(ctx), ctx.params.id!, ctx.body) }),
  route({ ...API.checkDraft, handler: async (ctx) => checkDraft(await context(ctx), ctx.params.id!, ctx.body.text) }),
  route({ ...API.readyDraft, handler: async (ctx) => readyDraft(await context(ctx), ctx.params.id!, ctx.body) }),
  route({ ...API.signOffDraft, handler: async (ctx) => signOffDraft(await context(ctx), ctx.params.id!, ctx.body.mark) }),
  route({ ...API.reviewDraft, handler: async (ctx) => {
    await takeTry(ctx.db, `write-review:${await fingerprint(ctx.env.ENCRYPTION_SECRET, "write-review", ctx.actor.id)}`, DRAFTS.ai);
    return reviewDraft(await context(ctx), ctx.params.id!, ctx.body.mark);
  } }),
  route({ ...API.decideComment, handler: async (ctx) => decideComment(await context(ctx), ctx.params.id!, ctx.params.comment!, ctx.body.status) }),
  route({ ...API.exportDraft, handler: async (ctx) => {
    const { text, name, type } = await exportDraft(await context(ctx), ctx.params.id!, ctx.params.as!);
    return new Response(text, { headers: { "content-type": `${type}; charset=utf-8`, "content-disposition": `attachment; filename="${name}"` } });
  } }),
  route({ ...API.handOverDraft, handler: async (ctx) => handOverDraft(await context(ctx), ctx.params.id!, ctx.body) }),
  route({ ...API.saveTopic, handler: async (ctx) => { await saveTopic(ctx, ctx.params.id!, ctx.body); return { ok: true as const }; } }),
  route({ ...API.decideIdea, handler: async (ctx) => { await decideIdea(await context(ctx), ctx.params.id!, ctx.body); return { ok: true as const }; } }),
  route({ ...API.deleteTopic, handler: async (ctx) => { await deleteTopic(ctx, ctx.params.id!); return { ok: true as const }; } }),
  route({ ...API.saveVoice, handler: async (ctx) => { await saveVoice(ctx, ctx.body); return { ok: true as const }; } }),
  route({ ...API.deleteVoice, handler: async (ctx) => { await deleteVoice(ctx); return { ok: true as const }; } }),
  route({ ...API.deleteDraft, handler: async (ctx) => { await deleteDraft(await context(ctx), ctx.params.id!); return { ok: true as const }; } }),
  route({ ...API.saveRecipe, handler: ({ db, actor, ipHash, params, body }) => saveRecipe(db, { actorId: actor.id, ipHash }, params.name!, body.recipe, body.add) }),
  route({ ...API.resetRecipe, handler: async ({ db, actor, ipHash, params }) => { await resetRecipe(db, { actorId: actor.id, ipHash }, params.name!); return { ok: true as const }; } }),
];
