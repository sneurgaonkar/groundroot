import { and, desc, eq, exists, inArray, isNull, max, ne, not, or } from "drizzle-orm";
import type { Db } from "../../db/index.ts";
import { closeAlert, openAlert } from "../../ops/alerts.ts";
import { auditEvents, invites, outputs, session, user } from "../../db/schema.ts";
import { endAssistantsOf } from "../../assistant/keys.ts";
import { auditInsert } from "../audit.ts";
import { API } from "../contract.ts";
import { AppError, defineErrors } from "../errors.ts";
import { route, type Route } from "../http.ts";
import { changeIf, isOpen, isOwner, personExists } from "./guard.ts";
import { endCodeSteps } from "./session.ts";

defineErrors({
  own_role: { status: 409, what: "You can't change your own role.", next: "Ask another owner to change it for you. If there is none, make someone an owner first." },
  last_owner: { status: 409, what: "This is the only owner, and Groundroot needs at least one.", next: "Make someone else an owner first, then try again." },
});

const anotherOwner = (db: Db, id: string) => exists(db.select({ id: user.id }).from(user).where(and(eq(user.role, "owner"), ne(user.id, id))));
/** True unless this person is the only owner left. */
const ownerRemains = (db: Db, id: string) => or(not(isOwner(db, id)), anotherOwner(db, id))!;
/** Someone who stops being an owner may have kept a link they made, so those links end too. */
const endLinksBy = (db: Db, id: string) => db.delete(invites).where(and(eq(invites.createdBy, id), isNull(invites.usedAt)));

export const peopleRoutes: Route[] = [
  route({
    ...API.people,
    handler: async ({ db }) => {
      const [people, open, sessions, events] = await Promise.all([
        db.select().from(user).orderBy(user.name, user.id),
        db.select().from(invites).where(isOpen(new Date())).orderBy(desc(invites.createdAt)),
        db.select({ userId: session.userId, at: max(session.updatedAt) }).from(session).groupBy(session.userId),
        // Signing out deletes the session, so the audit log fills in for people with none.
        db.select({ userId: auditEvents.actorId, at: max(auditEvents.happenedAt) }).from(auditEvents)
          .where(and(eq(auditEvents.result, "ok"), inArray(auditEvents.actorId, db.select({ id: user.id }).from(user)))).groupBy(auditEvents.actorId),
      ]);
      const lastSeen = new Map<string | null, Date>();
      for (const { userId, at } of [...sessions, ...events]) if (at && at > (lastSeen.get(userId) ?? 0)) lastSeen.set(userId, at);
      return {
        people: people.map(({ id, name, email, role, twoFactorEnabled }) => ({ id, name, email, role, twoStep: twoFactorEnabled, lastSeenAt: lastSeen.get(id)?.toISOString() ?? null })),
        invites: open.map(({ id, purpose, email, role, expiresAt }) => ({ id, purpose, email, role, expiresAt: expiresAt.toISOString() })),
      };
    },
  }),

  route({
    ...API.changeRole,
    handler: async ({ db, actor, params, body, ipHash }) => {
      const id = params.id!;
      if (id === actor.id) throw new AppError("own_role");
      const [person] = await db.select({ role: user.role }).from(user).where(eq(user.id, id));
      if (!person) throw new AppError("not_found");
      if (person.role === body.role) return { ok: true };
      const becomesOwner = body.role === "owner";
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: personExists(db, id), ...(becomesOwner ? {} : { last_owner: ownerRemains(db, id) }) }, [
        db.update(user).set({ role: body.role }).where(eq(user.id, id)),
        ...(becomesOwner ? [openAlert(db, "new_owner", id)] : [endLinksBy(db, id), closeAlert(db, "new_owner", id)]),
        auditInsert(db, { actorId: actor.id, action: "role.change", targetKind: "person", targetId: id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),

  route({
    ...API.endPersonSessions,
    handler: async ({ db, actor, params, ipHash }) => {
      const id = params.id!;
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: personExists(db, id) }, [
        db.delete(session).where(eq(session.userId, id)),
        endCodeSteps(db, id),
        ...endAssistantsOf(db, id),
        auditInsert(db, { actorId: actor.id, action: "person.sign_out", targetKind: "person", targetId: id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),

  route({
    ...API.removePerson,
    handler: async ({ db, actor, params, ipHash }) => {
      const id = params.id!;
      const theirEmail = db.select({ email: user.email }).from(user).where(eq(user.id, id));
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: personExists(db, id), last_owner: ownerRemains(db, id) }, [
        endLinksBy(db, id),
        // The invite they once used still holds their email.
        db.delete(invites).where(inArray(invites.email, theirEmail)),
        closeAlert(db, "new_owner", id),
        closeAlert(db, "two_step_reset", id),
        // Only they could see or delete their saved answers, so nobody could afterwards.
        db.delete(outputs).where(eq(outputs.subjectRef, `user:${id}`)),
        // The same goes for what a routine wrote when they ran it by hand.
        db.delete(outputs).where(and(eq(outputs.module, "automations"), eq(outputs.kind, "routine_by_hand"), eq(outputs.createdBy, id))),
        // Their sessions and password go with them. Audit rows keep the id, which now leads to no name.
        db.delete(user).where(eq(user.id, id)),
        auditInsert(db, { actorId: actor.id, action: "person.remove", targetKind: "person", targetId: id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),
];
