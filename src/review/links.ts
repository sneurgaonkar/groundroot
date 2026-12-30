// Private links to one approved review. The token is shown once, to whoever
// made the link, and only its fingerprint is saved.
import { and, eq, exists, gt, isNull } from "drizzle-orm";
import { mayEdit, type Person } from "../brain/person.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId, newToken } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { LoadedModule, Workspace } from "../core/module.ts";
import { isFor } from "../core/modules.ts";
import type { Db } from "../db/index.ts";
import { outputs, sharedLinks } from "../db/schema.ts";
import { LINK_DAYS } from "./body.ts";
import { isReview, loadReview } from "./store.ts";
import { viewShared } from "./view.ts";

defineErrors({
  review_link_dead: { status: 404, what: "This link doesn't work anymore. It ran out, or someone ended it.", next: "Ask whoever sent it to you for a new one." },
  review_not_for_all: { status: 409, what: "Not every role may open the weekly review here, so it can't be shared by link.", next: "Invite the person under People, with a role that may open it." },
  review_not_approved: { status: 409, what: "Only an approved review can be shared.", next: "Approve it first." },
  review_names_owner: { status: 403, what: "Only an owner can make a link that shows customers' names.", next: "Make a link with the names hidden, or ask an owner." },
});

/** Someone with a link has no role, so a page that isn't for every role has no links. Older ones stop working too. */
const hasLinks = (list?: readonly LoadedModule[]) => isFor("reader", "weekly-review", list);

const hashOf = (env: Env, token: string) => fingerprint(env.ENCRYPTION_SECRET, "review_link", token);

export async function shareReview(env: Env, db: Db, by: Person, reviewId: string, showNames: boolean, origin: string, now: Date, list?: readonly LoadedModule[]): Promise<{ url: string; expiresAt: string }> {
  if (!hasLinks(list)) throw new AppError("review_not_for_all");
  await takeTry(db, `review-share:${by.id}`, 20);
  const token = newToken();
  const row = { id: newId(), outputId: reviewId, tokenHash: await hashOf(env, token), showNames, createdBy: by.id, expiresAt: new Date(now.getTime() + LINK_DAYS * 24 * 60 * 60_000) };
  await changeIf(db, {
    no_access: mayEdit(db, by), ...(showNames && { review_names_owner: isOwner(db, by.id) }),
    review_not_approved: exists(db.select({ id: outputs.id }).from(outputs).where(and(eq(outputs.id, reviewId), isReview, eq(outputs.status, "approved")))),
  }, [
    db.insert(sharedLinks).values(row),
    auditInsert(db, { actorId: by.id, action: "review.share", targetKind: "review_link", targetId: row.id, result: "ok", ipHash: by.ipHash }),
  ]);
  // The part after # stays in the browser, so it never reaches a server's logs.
  return { url: `${origin}/shared#${token}`, expiresAt: row.expiresAt.toISOString() };
}

export async function endLink(db: Db, by: Person, id: string, now: Date): Promise<void> {
  // A leadership summary has links too, and only an owner may end those.
  const open = and(eq(sharedLinks.id, id), isNull(sharedLinks.revokedAt), exists(db.select({ id: outputs.id }).from(outputs).where(and(eq(outputs.id, sharedLinks.outputId), isReview))));
  await changeIf(db, { no_access: mayEdit(db, by), not_found: exists(db.select({ id: sharedLinks.id }).from(sharedLinks).where(open)) }, [
    db.update(sharedLinks).set({ revokedAt: now }).where(open),
    auditInsert(db, { actorId: by.id, action: "review.unshare", targetKind: "review_link", targetId: id, result: "ok", ipHash: by.ipHash }),
  ]);
}

export async function openLink(env: Env, db: Db, workspace: Workspace, token: string, ipHash: string, now: Date, list?: readonly LoadedModule[]) {
  await takeTry(db, `review-link:${ipHash}`, 60);
  const [link] = await db.select().from(sharedLinks).where(and(eq(sharedLinks.tokenHash, await hashOf(env, token)), isNull(sharedLinks.revokedAt), gt(sharedLinks.expiresAt, now))).limit(1);
  const review = link && hasLinks(list) && (await loadReview(db, link.outputId));
  if (!review || review.status !== "approved") throw new AppError("review_link_dead");
  // Hiding names reads many rows, so a link that went around widely can't cost much.
  await takeTry(db, `review-link:${link.id}`, 300);
  return viewShared(db, workspace, review, link);
}
