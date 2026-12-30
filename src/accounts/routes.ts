import { API } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { readAccount } from "./account.ts";
import { makeBrief, readBriefs } from "./briefs.ts";
import { listAccounts } from "./list.ts";

/** In 15 minutes. Each brief can cost a little AI. */
const BRIEFS_PER_PERSON = 30;

export const accountsRoutes: Route[] = [
  route({ ...API.accounts, handler: ({ db, query }) => listAccounts(db, new Date(), query) }),
  route({
    ...API.account,
    handler: async ({ db, actor, params }) => {
      const account = await readAccount({ db, workspace: await getWorkspace(db), role: actor.role, now: new Date() }, params.id!);
      if (!account) throw new AppError("not_found");
      return account;
    },
  }),
  route({ ...API.briefs, handler: async ({ env, db, query }) => readBriefs({ env, db, workspace: await getWorkspace(db), now: new Date() }, query.day) }),
  route({
    ...API.makeBrief,
    handler: async ({ env, db, actor, ipHash, params }) => {
      await takeTry(db, `brief:${await fingerprint(env.ENCRYPTION_SECRET, "brief", actor.id)}`, BRIEFS_PER_PERSON);
      return makeBrief({ env, db, workspace: await getWorkspace(db), now: new Date() }, params.id!, { id: actor.id, ipHash });
    },
  }),
];
