import { and, eq } from "drizzle-orm";
import { askModel, type AskModel } from "../ai/index.ts";
import { itsCall, customersOnly } from "../ask/words.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { calls, quotes, utterances } from "../db/schema.ts";
import { linesAround, mayBeUsed, readVoices, seesCalls } from "./page.ts";
import { readCalls, waitAgain } from "./read.ts";
import { voicesRecipe } from "./recipe.ts";

defineErrors({
  lines_gone: { status: 404, what: "The transcript of this call isn't here any more.", next: "The quote itself stays. Transcripts are deleted after the time an owner chose." },
  quote_not_usable: { status: 409, what: "This quote holds a contact detail or something that isn't meant for people, so it can't be marked safe.", next: "Choose another quote." },
});

/** Few enough to answer within a minute. The page asks again while there are more. */
const CALLS_AT_ONCE = 3;

/** Tests pass their own AI. */
export const buildVoicesRoutes = (ask: AskModel): Route[] => [
  route({
    ...API.voices,
    handler: async ({ db, env, actor, query }) => {
      // Each search asks the AI for the meaning of the words.
      if (query.words) await takeTry(db, `voices-search:${actor.id}`, 200);
      return readVoices({ db, env, now: new Date(), workspace: await getWorkspace(db), role: actor.role }, query);
    },
  }),
  route({
    ...API.readCalls,
    handler: async ({ db, env, actor, ipHash, body: { again } }) => {
      await takeTry(db, `voices-read:${actor.id}`, 200);
      const now = new Date();
      const [workspace, recipe] = await Promise.all([getWorkspace(db), voicesRecipe(db)]);
      if (again) await waitAgain(db);
      const { read, ...rest } = await readCalls({ db, env, now, workspace, recipe, ask }, { most: CALLS_AT_ONCE, seconds: 45, again: false });
      if (read.length + rest.failed > 0) await auditInsert(db, { actorId: actor.id, action: "calls.read", targetKind: "calls", targetId: "voices", result: "ok", ipHash });
      return { ...rest, read: read.length, readAt: now.toISOString() };
    },
  }),
  route({
    ...API.markQuote,
    handler: async ({ db, actor, params, ipHash, body: { safe } }) => {
      const [quote] = await db.select({ text: quotes.text, safe: quotes.approvedForUse }).from(quotes)
        .leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, itsCall).where(and(eq(quotes.id, params.id!), customersOnly)).limit(1);
      if (!quote) throw new AppError("not_found");
      if (safe && !mayBeUsed(quote.text)) throw new AppError("quote_not_usable");
      const note = { actorId: actor.id, targetKind: "quote", targetId: params.id!, result: "ok" as const, ipHash };
      // Asking twice changes nothing and leaves one line in the activity log.
      if (quote.safe !== safe) {
        await db.batch([
          db.update(quotes).set({ approvedForUse: safe, updatedAt: new Date() }).where(eq(quotes.id, params.id!)),
          auditInsert(db, safe ? { ...note, action: "quote.safe" } : { ...note, action: "quote.not_safe" }),
        ]);
      }
      return { ok: true as const };
    },
  }),
  route({
    ...API.aroundQuote,
    handler: async ({ db, env, actor, params }) => {
      if (!seesCalls(actor.role, await getWorkspace(db))) throw new AppError("no_access");
      return { lines: await linesAround(env, params.id!) };
    },
  }),
];
export const voicesRoutes: Route[] = buildVoicesRoutes(askModel);
