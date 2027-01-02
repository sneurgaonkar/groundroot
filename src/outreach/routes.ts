import { aiState } from "../ai/index.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { emailsFile, peopleFile } from "./file.ts";
import { loadResults } from "./results.ts";
import { readSeries, readyFiles, saveSeries, signOffSeries, writeEmail, type OutreachContext } from "./series.ts";

type Ctx = { env: Env; db: Db; actor: Actor; ipHash: string; params: Record<string, string> };
const context = async ({ env, db, actor, ipHash }: Ctx): Promise<OutreachContext> => ({ env, db, actor, ipHash, workspace: await getWorkspace(db), now: new Date() });

async function download(ctx: Ctx, name: string, type: string, make: (ready: Awaited<ReturnType<typeof readyFiles>>) => string | Promise<string>): Promise<Response> {
  const text = await make(await readyFiles(await context(ctx), ctx.params.id!));
  await auditInsert(ctx.db, { actorId: ctx.actor.id, action: "outreach.download", targetKind: "campaign", targetId: ctx.params.id!, result: "ok", ipHash: ctx.ipHash });
  return new Response(text, { headers: { "content-type": `${type}; charset=utf-8`, "content-disposition": `attachment; filename="${name}"` } });
}

export const outreachRoutes: Route[] = [
  route({ ...API.outreach, handler: async (ctx) => readSeries(await context(ctx), ctx.params.id!) }),
  route({ ...API.saveSeries, handler: async (ctx) => saveSeries(await context(ctx), ctx.params.id!, ctx.body.seen, ctx.body.series) }),
  route({ ...API.writeEmail, handler: async (ctx) => {
    const { env, db, actor, body } = ctx;
    // The same number as for other drafts, and counted with them.
    await takeTry(db, `write-ai:${await fingerprint(env.ENCRYPTION_SECRET, "write-ai", actor.id)}`, 15);
    const state = await aiState(env, db);
    if (state !== "on") throw new AppError(state === "off" ? "ai_off" : "ai_limit");
    return writeEmail(await context(ctx), ctx.params.id!, body.series, body.step, body.version);
  } }),
  route({ ...API.signOffSeries, handler: async (ctx) => signOffSeries(await context(ctx), ctx.params.id!, ctx.body.mark) }),
  route({ ...API.outreachPeople, handler: (ctx) => download(ctx, "people.csv", "text/csv", (ready) => peopleFile(ctx.env.ENCRYPTION_SECRET, ctx.params.id!, ready)) }),
  route({ ...API.outreachEmails, handler: (ctx) => download(ctx, "emails.txt", "text/plain", (ready) => emailsFile(ready.name, ready.series)) }),
  route({ ...API.loadResults, handler: async (ctx) => {
    await takeTry(ctx.db, `results:${ctx.actor.id}`, 20);
    return loadResults(await context(ctx), ctx.params.id!, ctx.request.body);
  } }),
];
