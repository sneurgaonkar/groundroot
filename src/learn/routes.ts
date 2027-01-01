// Setting up the Brain from a website, help docs and files. The work runs in
// the background: see run.ts. Approving what it found is in src/brain/approval.ts.
import { eq } from "drizzle-orm";
import { aiState } from "../ai/index.ts";
import { readUpload } from "../brain/transfer.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { ownWebsite } from "../site/index.ts";
import { keepFile } from "./files.ts";
import { latestRun, startLearning } from "./run.ts";

/** The owner's edited copy wins over the one that ships. */
export async function brainRecipe(db: Db): Promise<string> {
  const [own] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, "brain")).limit(1);
  return own?.recipe ?? modules.find((module) => module.manifest.name === "brain")!.recipe;
}

export const learnRoutes: Route[] = [
  route({
    ...API.learn,
    handler: async ({ env, db }) => {
      const now = new Date();
      const [ai, website, run] = await Promise.all([aiState(env, db, now), ownWebsite({ env, db }), latestRun(db, now)]);
      return { ai, website, run };
    },
  }),
  route({
    ...API.uploadToLearn,
    handler: async ({ env, db, actor, ipHash, query, request }) => {
      await takeTry(db, `brain-file:${actor.id}`, 40);
      const kept = await keepFile(env, query.name, await readUpload(request.body), new Date());
      await auditInsert(db, { actorId: actor.id, action: "brain.learn_file", targetKind: "brain", targetId: kept.id, result: "ok", ipHash });
      return kept;
    },
  }),
  route({
    ...API.startLearning,
    handler: async ({ env, db, actor, ipHash, body, request }) => {
      await takeTry(db, `brain-learn:${actor.id}`, 6);
      await startLearning(env, db, body, { id: actor.id, ipHash }, new URL(request.url).hostname, new Date());
      return { ok: true };
    },
  }),
];
