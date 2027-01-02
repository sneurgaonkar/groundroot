import { personOf } from "../brain/person.ts";
import { API } from "../core/contract.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { dismissNews, watchList } from "../news/show.ts";
import { addFile } from "./list-file.ts";
import { addCompanies, removeList, saveList, showList, showLists, showSimilar, takeOff } from "./lists.ts";

/** In 15 minutes. */
const FILES_PER_PERSON = 20;
const ok = { ok: true as const };

export const accountListRoutes: Route[] = [
  route({ ...API.accountLists, handler: async ({ db, actor }) => showLists({ db, workspace: await getWorkspace(db), now: new Date(), role: actor.role }) }),
  route({ ...API.accountList, handler: async ({ env, db, actor, params }) => showList({ env, db, workspace: await getWorkspace(db), now: new Date(), role: actor.role }, params.id!) }),
  route({ ...API.saveAccountList, handler: (ctx) => saveList(ctx.db, personOf(ctx), ctx.params.id!, ctx.body, new Date()) }),
  route({ ...API.removeAccountList, handler: async (ctx) => { await removeList(ctx.db, personOf(ctx), ctx.params.id!); return ok; } }),
  route({ ...API.addToAccountList, handler: async (ctx) => { await addCompanies(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.companyIds, new Date()); return ok; } }),
  route({ ...API.takeOffAccountList, handler: async (ctx) => { await takeOff(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.companyIds); return ok; } }),
  route({ ...API.addFileToAccountList, handler: async (ctx) => {
    await takeTry(ctx.db, `account-file:${ctx.actor.id}`, FILES_PER_PERSON);
    return addFile(ctx.db, personOf(ctx), ctx.params.id!, ctx.request.body, new Date());
  } }),
  route({ ...API.watchAccountList, handler: async (ctx) => { await watchList(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.on); return ok; } }),
  route({ ...API.dismissNews, handler: async (ctx) => { await dismissNews(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.dismissed, new Date()); return ok; } }),
  route({ ...API.similarCompanies, handler: ({ db, params }) => showSimilar(db, params.id!) }),
];
