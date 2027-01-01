import { eq } from "drizzle-orm";
import { newestId } from "../brain/facts.ts";
import { API } from "../core/contract.ts";
import type { Actor, Route } from "../core/http.ts";
import { route } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { facts } from "../db/schema.ts";
import { FOLLOWUP_KEY, onlySample, readFollowupRules } from "../metrics/index.ts";
import { showOwnActivity, showTeamActivity } from "./activity.ts";
import { countFollowups, listFollowups, markFollowup, unmarkFollowup, type ListContext } from "./list.ts";
import { linkOwner, showOwners } from "./people.ts";

const open = async ({ env, db, actor, ipHash }: { env: Env; db: Db; actor: Actor; ipHash: string }): Promise<ListContext> => ({ env, db, workspace: await getWorkspace(db), now: new Date(), person: { id: actor.id, role: actor.role, ipHash } });

export const followupsRoutes: Route[] = [
  route({ ...API.followups, handler: async (ctx) => listFollowups(await open(ctx), ctx.query.who) }),
  route({ ...API.followupCount, handler: async (ctx) => countFollowups(await open(ctx)) }),
  route({ ...API.ownActivity, handler: async (ctx) => showOwnActivity(await open(ctx)) }),
  route({ ...API.teamActivity, handler: async (ctx) => showTeamActivity(await open(ctx)) }),
  route({ ...API.markFollowup, handler: async (ctx) => { await markFollowup(await open(ctx), ctx.body.item, ctx.body.action, ctx.body.until); return { ok: true }; } }),
  route({ ...API.unmarkFollowup, handler: async (ctx) => { await unmarkFollowup(await open(ctx), ctx.body.item); return { ok: true }; } }),
  route({
    ...API.followupSetup,
    handler: async ({ env, db }) => {
      const [people, rules, [newest]] = await Promise.all([onlySample(db).then((sample) => showOwners({ env, db }, sample)), readFollowupRules({ db }), db.select({ id: facts.id }).from(facts).where(eq(facts.id, newestId(FOLLOWUP_KEY)))]);
      return { ...people, ...rules, ruleFact: newest?.id ?? null };
    },
  }),
  route({ ...API.linkOwner, handler: async ({ db, actor, params, body, ipHash }) => { await linkOwner(db, params.id!, body.personId, { id: actor.id, ipHash }); return { ok: true }; } }),
];
