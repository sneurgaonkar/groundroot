import { personOf } from "../brain/person.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { route, type Route } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { readCampaignReport } from "../metrics/index.ts";
import { addCampaign, addLink, addStep, adoptCampaign, deleteCampaign, editCampaign, logChange, moveCampaign, removeChange, removeLink, removeStep, tickStep } from "./manage.ts";

const today = async (db: Db): Promise<string> => localDay(new Date(), (await getWorkspace(db)).timeZone);

export const campaignsRoutes: Route[] = [
  route({ ...API.campaignReport, handler: async (ctx) => readCampaignReport({ db: ctx.db, workspace: await getWorkspace(ctx.db), now: new Date() }, ctx.params.id!, ctx.actor!.role !== "reader") }),
  route({ ...API.addCampaign, handler: async (ctx) => addCampaign(ctx.db, personOf(ctx), ctx.body, await getWorkspace(ctx.db)) }),
  route({ ...API.editCampaign, handler: async (ctx) => { await editCampaign(ctx.db, personOf(ctx), ctx.params.id!, ctx.body); } }),
  route({ ...API.moveCampaign, handler: async (ctx) => { await moveCampaign(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.to, ctx.body.on, await today(ctx.db)); } }),
  route({ ...API.deleteCampaign, handler: async (ctx) => { await deleteCampaign(ctx.db, personOf(ctx), ctx.params.id!); } }),
  route({ ...API.addStep, handler: async (ctx) => { await addStep(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.text); } }),
  route({ ...API.tickStep, handler: async (ctx) => { await tickStep(ctx.db, personOf(ctx), ctx.params.id!, ctx.params.step!, ctx.body.done); } }),
  route({ ...API.removeStep, handler: async (ctx) => { await removeStep(ctx.db, personOf(ctx), ctx.params.id!, ctx.params.step!); } }),
  route({ ...API.addLink, handler: async (ctx) => addLink(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.address, ctx.body.place) }),
  route({ ...API.removeLink, handler: async (ctx) => { await removeLink(ctx.db, personOf(ctx), ctx.params.id!, ctx.params.link!); } }),
  route({ ...API.adoptCampaign, handler: async (ctx) => adoptCampaign(ctx.db, personOf(ctx), ctx.body, await getWorkspace(ctx.db), new Date()) }),
  route({ ...API.logChange, handler: async (ctx) => logChange(ctx.db, personOf(ctx), ctx.body, await today(ctx.db)) }),
  route({ ...API.removeChange, handler: async (ctx) => { await removeChange(ctx.db, personOf(ctx), ctx.params.id!); } }),
];
