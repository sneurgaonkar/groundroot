import { askModel, type AskModel } from "../ai/index.ts";
import { personOf } from "../brain/person.ts";
import type { Fetch } from "../brain/website.ts";
import { API } from "../core/contract.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { loadRecipe } from "./recipe.ts";
import { draftFromSignal, hideAccount, settleSignal } from "./settle.ts";
import { addPage, checkNow, removePage } from "./watch.ts";

/** Tests pass their own AI and website. */
export function buildSignalsRoutes({ ask, fetcher }: { ask: AskModel; fetcher: Fetch }): Route[] {
  return [
    route({
      ...API.addPage,
      handler: async (ctx) => {
        await takeTry(ctx.db, `watch:${ctx.actor.id}`, 30);
        return addPage({ env: ctx.env, db: ctx.db, fetcher }, personOf(ctx), ctx.body, new URL(ctx.request.url).hostname);
      },
    }),
    route({
      ...API.checkPage,
      handler: async (ctx) => {
        await takeTry(ctx.db, `watch:${ctx.actor.id}`, 30);
        return checkNow({ env: ctx.env, db: ctx.db, ask, fetcher, recipe: await loadRecipe(ctx.db) }, personOf(ctx), ctx.params.id!);
      },
    }),
    route({ ...API.removePage, handler: async (ctx) => { await removePage(ctx, personOf(ctx), ctx.params.id!); } }),
    route({ ...API.settleSignal, handler: async (ctx) => { await settleSignal(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.to); } }),
    route({ ...API.draftFromSignal, handler: (ctx) => draftFromSignal(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.statement) }),
    route({ ...API.hideAccount, handler: async (ctx) => { await hideAccount(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.hidden); } }),
  ];
}

export const signalsRoutes: Route[] = buildSignalsRoutes({ ask: askModel, fetcher: (url, init) => fetch(url, init) });
