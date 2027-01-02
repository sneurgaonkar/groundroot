import { aiState } from "../ai/index.ts";
import { personOf } from "../brain/person.ts";
import { API } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { draftForGroup } from "./draft.ts";
import { clearEvent, keepFor, loadList, readEvent } from "./store.ts";

export const eventRoutes: Route[] = [
  route({ ...API.eventPeople, handler: async ({ env, db, params }) => readEvent({ env, db, workspace: await getWorkspace(db), now: new Date() }, params.id!) }),
  route({ ...API.loadEventList, handler: async (ctx) => {
    await takeTry(ctx.db, `event:${ctx.actor.id}`, 20);
    return loadList(ctx.env, ctx.db, personOf(ctx), ctx.params.id!, ctx.params.list!, ctx.request.body, new Date());
  } }),
  route({ ...API.clearEvent, handler: async (ctx) => { await clearEvent(ctx.db, personOf(ctx), ctx.params.id!); return { ok: true as const }; } }),
  route({ ...API.draftForGroup, handler: async ({ env, db, actor, ipHash, params, body }) => {
    // The same numbers as for other drafts, and counted with them.
    const what = `write-${body.how}`;
    await takeTry(db, `${what}:${await fingerprint(env.ENCRYPTION_SECRET, what, actor.id)}`, body.how === "ai" ? 15 : 60);
    if (body.how === "ai") {
      const state = await aiState(env, db);
      if (state !== "on") throw new AppError(state === "off" ? "ai_off" : "ai_limit");
    }
    return draftForGroup({ env, db, actor, ipHash, workspace: await getWorkspace(db), now: new Date() }, params.id!, body);
  } }),
  route({ ...API.keepEventLists, handler: async (ctx) => { await keepFor(ctx.db, personOf(ctx), ctx.body.days); return { ok: true as const }; } }),
];
