import { and, eq, exists, inArray } from "drizzle-orm";
import { personOf } from "../brain/person.ts";
import { postNote } from "../connectors/index.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { originOf } from "../core/auth/session.ts";
import { CHAT_TOOLS, NO_CHAT } from "../core/chat.ts";
import { API } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { sources, workspace } from "../db/schema.ts";
import { sendDigest, type SlackResult } from "./digest.ts";
import { endLink, openLink, shareReview } from "./links.ts";
import { startReview } from "./run.ts";
import { approveReview, correctReview, editReview, judgeReason, loadReview, removeFinding } from "./store.ts";

defineErrors({ review_no_slack: { status: 409, what: `${NO_CHAT}, so there is nowhere to send reviews.`, next: "Connect one under Connections, and then turn this on." } });

/** Tests pass their own chat. */
export function buildReviewRoutes(post: typeof postNote): Route[] {
  const send = async (ctx: SignedIn<unknown, unknown>, again: boolean): Promise<SlackResult> => {
    const review = await loadReview(ctx.db, ctx.params.id!);
    if (!review) throw new AppError("review_gone");
    const space = await getWorkspace(ctx.db);
    // The sample company's has no place among real news.
    if (!again && space.reviewToSlack && space.morningNote && !review.body.sample) return "morning";
    return sendDigest(ctx.env, ctx.db, space, review, originOf(ctx.request), new Date(), again, post);
  };
  return [
    route({
      ...API.makeReview,
      handler: async (ctx) => {
        await takeTry(ctx.db, `review-make:${ctx.actor.id}`, 20);
        await startReview(ctx.env, ctx.db, await getWorkspace(ctx.db), ctx.body, personOf(ctx), new Date());
      },
    }),
    route({ ...API.reviewToSlack, handler: async ({ db, actor, body: { on }, ipHash }) => {
      const connected = exists(db.select({ id: sources.id }).from(sources).where(and(inArray(sources.kind, CHAT_TOOLS), eq(sources.route, "direct"), eq(sources.status, "connected"))));
      await changeIf(db, { no_access: isOwner(db, actor.id), ...(on && { review_no_slack: connected }) }, [
        db.update(workspace).set({ reviewToSlack: on }),
        auditInsert(db, { actorId: actor.id, action: "review.slack_switch", targetKind: "workspace", targetId: "workspace", result: "ok", ipHash }),
      ]);
    } }),
    route({ ...API.endReviewLink, handler: async (ctx) => { await endLink(ctx.db, personOf(ctx), ctx.params.id!, new Date()); } }),
    route({ ...API.editReview, handler: async (ctx) => { await editReview(ctx.db, personOf(ctx), ctx.params.id!, ctx.body); } }),
    route({ ...API.removeFinding, handler: async (ctx) => { await removeFinding(ctx.db, personOf(ctx), ctx.params.id!, ctx.params.finding!, ctx.body.rev); } }),
    route({ ...API.judgeReason, handler: async (ctx) => { await judgeReason(ctx.db, personOf(ctx), ctx.params.id!, ctx.params.reason!, ctx.body.rev, ctx.body.verdict); } }),
    // The chat comes after the approval is saved. Whatever happens there, the review stays approved.
    route({ ...API.approveReview, handler: async (ctx) => { await approveReview(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.rev, new Date()); return { ok: true, slack: await send(ctx, false) }; } }),
    route({ ...API.correctReview, handler: async (ctx) => ({ id: await correctReview(ctx.db, personOf(ctx), ctx.params.id!, new Date()) }) }),
    route({
      ...API.sendReview,
      handler: async (ctx) => {
        await takeTry(ctx.db, `review-slack:${ctx.actor.id}`, 10);
        if (!(await getWorkspace(ctx.db)).reviewToSlack) throw new AppError("review_no_slack");
        await auditInsert(ctx.db, { actorId: ctx.actor.id, action: "review.send", targetKind: "review", targetId: ctx.params.id!, result: "ok", ipHash: ctx.ipHash });
        return { ok: true, slack: await send(ctx, true) };
      },
    }),
    route({ ...API.shareReview, handler: async (ctx) => shareReview(ctx.env, ctx.db, personOf(ctx), ctx.params.id!, ctx.body.showNames, originOf(ctx.request), new Date()) }),
    route({ ...API.sharedReview, handler: async (ctx) => openLink(ctx.env, ctx.db, await getWorkspace(ctx.db), ctx.body.token, ctx.ipHash, new Date()) }),
  ];
}

export const reviewRoutes: Route[] = buildReviewRoutes(postNote);
