// Private, single-use links: an invite for a new person, or a password reset.
// The token is shown once, to the owner who made it. Only its fingerprint is saved.
import { and, eq, exists, isNull, lte, not, or } from "drizzle-orm";
import type { Db } from "../../db/index.ts";
import { openAlert } from "../../ops/alerts.ts";
import { account, invites, session, user } from "../../db/schema.ts";
import { endAssistantsOf } from "../../assistant/keys.ts";
import { auditInsert } from "../audit.ts";
import { API } from "../contract.ts";
import { fingerprint } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import { route, type Route, type RouteContext } from "../http.ts";
import { newId, newToken } from "../ids.ts";
import { takeTry } from "../limits.ts";
import { getWorkspace } from "../settings.ts";
import { changeIf, isOpen, isOwner, personExists } from "./guard.ts";
import { refuseEasyPassword } from "./passwords.ts";
import { endCodeSteps, originOf, passwordTools, startSession } from "./session.ts";
import { forgetCodeTries } from "./two-step.ts";

defineErrors({
  link_dead: { status: 404, what: "This link doesn't work anymore. It was already used, replaced or canceled, or it ran out.", next: "Ask an owner of your Groundroot for a new link." },
  reset_self: { status: 409, what: "You can't make a reset link for yourself.", next: "Change your password in Settings, or ask another owner for a link." },
  already_member: { status: 409, what: "Someone with that email already has an account here.", next: "Change their role on the People page, or make them a password reset link." },
});

const HOUR = 60 * 60_000;
const LIFE = { invite: 7 * 24 * HOUR, reset: 24 * HOUR };

const hashOf = (env: Env, token: string) => fingerprint(env.ENCRYPTION_SECRET, "link", token);
const hasAccount = (db: Db, email: string) => exists(db.select({ id: user.id }).from(user).where(eq(user.email, email)));

async function findLink(ctx: RouteContext<{ token: string }>) {
  await takeTry(ctx.db, `link:${ctx.ipHash}`, 30);
  const [link] = await ctx.db.select().from(invites).where(and(eq(invites.tokenHash, await hashOf(ctx.env, ctx.body.token)), isOpen(new Date())));
  if (!link) throw new AppError("link_dead");
  return link;
}

async function newLink(ctx: RouteContext<unknown>, purpose: "invite" | "reset") {
  const token = newToken();
  const expiresAt = new Date(Date.now() + LIFE[purpose]);
  return {
    row: { id: newId(), purpose, tokenHash: await hashOf(ctx.env, token), expiresAt },
    // The part after # stays in the browser, so it never reaches a server's logs.
    view: { url: `${originOf(ctx.request)}/${purpose}#${token}`, expiresAt: expiresAt.toISOString() },
  };
}

export const linkRoutes: Route[] = [
  route({
    ...API.lookUpLink,
    handler: async (ctx) => {
      const link = await findLink(ctx);
      return { purpose: link.purpose, email: link.email, role: link.role, workspaceName: (await getWorkspace(ctx.db)).name };
    },
  }),

  route({
    ...API.acceptLink,
    handler: async (ctx) => {
      const { db, body, ipHash } = ctx;
      const link = await findLink(ctx);
      if (link.purpose === "invite" && !body.name) throw new AppError("bad_input", { name: "Enter a name." });
      const [person] = link.userId ? await db.select({ name: user.name }).from(user).where(eq(user.id, link.userId)) : [];
      refuseEasyPassword(body.password, "password", [body.name ?? "", person?.name ?? "", link.email, (await getWorkspace(db)).name]);
      const password = await (await passwordTools(ctx)).hash(body.password);

      const now = new Date();
      const stillOpen = exists(db.select({ id: invites.id }).from(invites).where(and(eq(invites.id, link.id), isOpen(now))));
      const markUsed = db.update(invites).set({ usedAt: now }).where(eq(invites.id, link.id));
      if (link.purpose === "invite") {
        const userId = newId();
        await changeIf(db, { link_dead: stillOpen, already_member: not(hasAccount(db, link.email)) }, [
          db.insert(user).values({ id: userId, name: body.name!, email: link.email, role: link.role }),
          db.insert(account).values({ id: newId(), accountId: userId, providerId: "credential", userId, password }),
          markUsed,
          ...(link.role === "owner" ? [openAlert(db, "new_owner", userId)] : []),
          auditInsert(db, { actorId: userId, action: "invite.accept", targetKind: "invite", targetId: link.id, result: "ok", ipHash }),
        ]);
      } else {
        const userId = link.userId!;
        await changeIf(db, { link_dead: stillOpen }, [
          db.update(account).set({ password }).where(and(eq(account.userId, userId), eq(account.providerId, "credential"))),
          db.delete(session).where(eq(session.userId, userId)),
          endCodeSteps(db, userId),
          ...endAssistantsOf(db, userId),
          forgetCodeTries(db, userId),
          markUsed,
          auditInsert(db, { actorId: userId, action: "password.reset", targetKind: "person", targetId: userId, result: "ok", ipHash }),
        ]);
      }
      // A new password isn't a second step: whoever has two-step sign-in on still needs a code.
      const { codeNeeded } = await startSession(ctx, link.email, body.password);
      return { ok: true, codeNeeded };
    },
  }),

  route({
    ...API.invite,
    handler: async (ctx) => {
      const { db, actor, body, ipHash } = ctx;
      const { row, view } = await newLink(ctx, "invite");
      await changeIf(db, { no_access: isOwner(db, actor.id), already_member: not(hasAccount(db, body.email)) }, [
        // A new invite replaces the open one. Ones that ran out go too, so old emails don't pile up.
        db.delete(invites).where(and(eq(invites.purpose, "invite"), isNull(invites.usedAt), or(eq(invites.email, body.email), lte(invites.expiresAt, new Date())))),
        db.insert(invites).values({ ...row, email: body.email, role: body.role, createdBy: actor.id }),
        auditInsert(db, { actorId: actor.id, action: "invite.create", targetKind: "invite", targetId: row.id, result: "ok", ipHash }),
      ]);
      return view;
    },
  }),

  route({
    ...API.cancelInvite,
    handler: async ({ db, actor, params, ipHash }) => {
      const id = params.id!;
      const target = and(eq(invites.id, id), isNull(invites.usedAt));
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: exists(db.select({ id: invites.id }).from(invites).where(target)) }, [
        db.delete(invites).where(target),
        auditInsert(db, { actorId: actor.id, action: "invite.cancel", targetKind: "invite", targetId: id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),

  route({
    ...API.resetLink,
    handler: async (ctx) => {
      const { db, actor, ipHash } = ctx;
      // Otherwise a stolen session could set a new password without knowing the old one.
      if (ctx.params.id === actor.id) throw new AppError("reset_self");
      const [person] = await db.select().from(user).where(eq(user.id, ctx.params.id!));
      if (!person) throw new AppError("not_found");
      const { row, view } = await newLink(ctx, "reset");
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: personExists(db, person.id) }, [
        db.delete(invites).where(and(eq(invites.userId, person.id), isNull(invites.usedAt))),
        db.insert(invites).values({ ...row, email: person.email, role: person.role, userId: person.id, createdBy: actor.id }),
        auditInsert(db, { actorId: actor.id, action: "reset_link.create", targetKind: "person", targetId: person.id, result: "ok", ipHash }),
      ]);
      return view;
    },
  }),
];
