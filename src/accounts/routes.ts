import { API } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { markPromise } from "../followups/promises.ts";
import { readAccount } from "./account.ts";
import { makeBrief, readBriefs } from "./briefs.ts";
import { listCustomers, readRenewalBrief, rowOf } from "./customers.ts";
import { readCustomers } from "../metrics/index.ts";
import { readInvolved, setDealRole } from "./involved.ts";
import { listAccounts } from "./list.ts";
import { readPlan } from "./plans.ts";

/** In 15 minutes. Each brief can cost a little AI. */
const BRIEFS_PER_PERSON = 30;

export const accountsRoutes: Route[] = [
  route({ ...API.accounts, handler: ({ db, query }) => listAccounts(db, new Date(), query) }),
  route({
    ...API.account,
    handler: async ({ db, actor, params }) => {
      const ctx = { db, workspace: await getWorkspace(db), role: actor.role, now: new Date() };
      const [account, involved, { customers: [customer] }] = await Promise.all([readAccount(ctx, params.id!), readInvolved(ctx, params.id!), readCustomers(ctx, params.id!)]);
      if (!account) throw new AppError("not_found");
      return { ...account, involved, customer: customer ? rowOf(customer) : null };
    },
  }),
  route({ ...API.customers, handler: async ({ db, actor, query }) => listCustomers({ db, workspace: await getWorkspace(db), role: actor.role, now: new Date() }, query) }),
  route({ ...API.renewalBrief, handler: async ({ db, actor, params }) => readRenewalBrief({ db, workspace: await getWorkspace(db), role: actor.role, now: new Date() }, params.id!) }),
  route({ ...API.setDealRole, handler: async ({ db, actor, ipHash, params, body }) => { await setDealRole(db, { id: actor.id, ipHash }, params.id!, body.personId, body.role, new Date()); return { ok: true }; } }),
  route({
    ...API.plan,
    handler: async ({ db, params }) => {
      const plan = await readPlan({ db, workspace: await getWorkspace(db), now: new Date() }, params.id!);
      if (!plan) throw new AppError("not_found");
      return plan;
    },
  }),
  route({ ...API.markPromise, handler: async ({ db, actor, ipHash, params, body }) => { await markPromise(db, { id: actor.id, role: actor.role, ipHash }, params.id!, body.done, new Date()); return { ok: true }; } }),
  route({ ...API.briefs, handler: async ({ env, db, query }) => readBriefs({ env, db, workspace: await getWorkspace(db), now: new Date() }, query.day) }),
  route({
    ...API.makeBrief,
    handler: async ({ env, db, actor, ipHash, params }) => {
      await takeTry(db, `brief:${await fingerprint(env.ENCRYPTION_SECRET, "brief", actor.id)}`, BRIEFS_PER_PERSON);
      return makeBrief({ env, db, workspace: await getWorkspace(db), now: new Date() }, params.id!, { id: actor.id, ipHash });
    },
  }),
];
