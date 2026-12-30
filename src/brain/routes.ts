import { eq, sql } from "drizzle-orm";
import { askModel, type AskModel } from "../ai/index.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { facts, moduleSettings } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { acceptChange, answerDecision, approveFact, confirmFact, importBrain, rejectChange, retireFact, saveFact } from "./approval.ts";
import { CALCULATOR } from "./calculator.ts";
import { readDocument, saveDocument } from "./documents.ts";
import { viewFacts } from "./facts.ts";
import { personOf } from "./person.ts";
import { suggestFacts } from "./suggest.ts";
import { exportZip, previewImport, readUpload } from "./transfer.ts";
import type { Fetch } from "./website.ts";

const today = async (db: Db, now: Date): Promise<string> => localDay(now, (await getWorkspace(db)).timeZone);
const note = (db: Db, { actor, ipHash }: { actor: Actor; ipHash: string }, action: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "brain", targetId: "brain", result: "ok", ipHash });

/** The owner's edited copy wins over the one that ships. */
async function loadRecipe(db: Db): Promise<string> {
  const [own] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, "brain")).limit(1);
  return own?.recipe ?? modules.find((module) => module.manifest.name === "brain")!.recipe;
}

/** Tests pass their own AI and website. */
export function buildBrainRoutes({ ask, fetcher }: { ask: AskModel; fetcher: Fetch }): Route[] {
  return [
    route({ ...API.saveFact, handler: async (ctx) => { const now = new Date(); return saveFact(ctx.db, personOf(ctx), ctx.body, now, await today(ctx.db, now)); } }),
    route({ ...API.approveFact, handler: async (ctx) => { const now = new Date(); await approveFact(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.replaces, now, await today(ctx.db, now)); } }),
    route({ ...API.retireFact, handler: async (ctx) => { await retireFact(ctx.db, personOf(ctx), ctx.params.id!); } }),
    route({ ...API.confirmFact, handler: async (ctx) => { const now = new Date(); await confirmFact(ctx.db, personOf(ctx), ctx.params.id!, now, await today(ctx.db, now)); } }),
    route({ ...API.acceptChange, handler: async (ctx) => { const now = new Date(); await acceptChange(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.fact, now, await today(ctx.db, now)); } }),
    route({ ...API.rejectChange, handler: async (ctx) => { await rejectChange(ctx.db, personOf(ctx), ctx.params.id!, new Date()); } }),
    route({ ...API.shareCalculator, handler: async ({ db, actor, body: { on }, ipHash }) => {
      await changeIf(db, { no_access: isOwner(db, actor.id) }, [
        db.insert(moduleSettings).values({ id: CALCULATOR, enabled: on }).onConflictDoUpdate({ target: moduleSettings.id, set: { enabled: on, updatedAt: new Date() } }),
        auditInsert(db, { actorId: actor.id, action: "price_calculator.share", targetKind: "brain", targetId: "brain", result: "ok", ipHash }),
      ]);
    } }),
    route({
      ...API.factHistory,
      handler: async ({ db, params }) => {
        const [fact] = await db.select({ key: facts.key }).from(facts).where(eq(facts.id, params.id!)).limit(1);
        if (!fact) throw new AppError("not_found");
        return { versions: await viewFacts(db, eq(facts.key, fact.key), sql`${facts.createdAt} desc`, 100) };
      },
    }),
    route({ ...API.answerDecision, handler: async (ctx) => { const now = new Date(); await answerDecision(ctx.db, personOf(ctx), ctx.params.id!, ctx.body, now, await today(ctx.db, now)); } }),
    route({ ...API.document, handler: ({ db, params, query, actor }) => readDocument(db, params.slug!, query.version ? Number(query.version) : null, actor.role !== "reader") }),
    route({ ...API.saveDocument, handler: (ctx) => saveDocument(ctx.db, personOf(ctx), ctx.body) }),
    route({
      ...API.exportBrain,
      handler: async (ctx) => {
        await takeTry(ctx.db, `brain-export:${ctx.actor.id}`, 10);
        await note(ctx.db, ctx, "brain.export");
        return new Response(exportZip(ctx.db), { headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="groundroot-brain.zip"' } });
      },
    }),
    route({
      ...API.previewImport,
      handler: async ({ db, actor, request }) => {
        await takeTry(db, `brain-import:${actor.id}`, 30);
        return previewImport(db, await readUpload(request.body));
      },
    }),
    route({ ...API.importBrain, handler: async (ctx) => { const now = new Date(); return importBrain(ctx.db, personOf(ctx), ctx.body, now, await today(ctx.db, now)); } }),
    route({
      ...API.suggestFacts,
      handler: async (ctx) => {
        await takeTry(ctx.db, `brain-website:${ctx.actor.id}`, 6);
        await note(ctx.db, ctx, "brain.website");
        return suggestFacts({ env: ctx.env, db: ctx.db, ask, fetcher, recipe: await loadRecipe(ctx.db) }, ctx.body.address, new URL(ctx.request.url).hostname);
      },
    }),
  ];
}

export const brainRoutes: Route[] = buildBrainRoutes({ ask: askModel, fetcher: (url, init) => fetch(url, init) });
