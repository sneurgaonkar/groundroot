import { personOf } from "../brain/person.ts";
import { originOf } from "../core/auth/session.ts";
import { API } from "../core/contract.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { startSummary } from "./run.ts";
import { approveSummary, correctSummary, editSummary, endLink, openLink, shareSummary } from "./store.ts";
import { viewShared } from "./view.ts";

export const leadershipRoutes: Route[] = [
  route({ ...API.makeSummary, handler: async (ctx) => {
    await takeTry(ctx.db, `summary-make:${ctx.actor.id}`, 20);
    await startSummary(ctx.env, ctx.db, await getWorkspace(ctx.db), ctx.body.replace, personOf(ctx), new Date());
  } }),
  route({ ...API.endSummaryLink, handler: async (ctx) => { await endLink(ctx.db, personOf(ctx), ctx.params.id!, new Date()); } }),
  route({ ...API.editSummary, handler: async (ctx) => { await editSummary(ctx.db, personOf(ctx), ctx.params.id!, ctx.body); } }),
  route({ ...API.approveSummary, handler: async (ctx) => { await approveSummary(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.rev, new Date()); } }),
  route({ ...API.correctSummary, handler: async (ctx) => ({ id: await correctSummary(ctx.db, personOf(ctx), ctx.params.id!, new Date()) }) }),
  route({ ...API.shareSummary, handler: async (ctx) => shareSummary(ctx.env, ctx.db, personOf(ctx), ctx.params.id!, ctx.body.showNames, originOf(ctx.request), new Date()) }),
  route({ ...API.sharedSummary, handler: async (ctx) => {
    const { summary, link } = await openLink(ctx.env, ctx.db, ctx.body.token, ctx.ipHash, new Date());
    return viewShared(ctx.db, await getWorkspace(ctx.db), summary, link);
  } }),
];
