import { personOf } from "../brain/person.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { route, type Route } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { addGroup, decide, deleteGroup, editGroup, listGroups } from "./manage.ts";

const today = async (db: Db): Promise<string> => localDay(new Date(), (await getWorkspace(db)).timeZone);

export const groupsRoutes: Route[] = [
  route({ ...API.pageGroups, handler: async ({ db }) => ({ groups: await listGroups(db, await today(db)) }) }),
  route({ ...API.addPageGroup, handler: async (ctx) => addGroup(ctx.db, personOf(ctx), ctx.body, await today(ctx.db)) }),
  route({ ...API.editPageGroup, handler: async (ctx) => { await editGroup(ctx.db, personOf(ctx), ctx.params.id!, ctx.body, await today(ctx.db)); } }),
  route({ ...API.deletePageGroup, handler: async (ctx) => { await deleteGroup(ctx.db, personOf(ctx), ctx.params.id!); } }),
  route({ ...API.decidePageGroup, handler: async (ctx) => { await decide(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.decision, await today(ctx.db)); } }),
];
