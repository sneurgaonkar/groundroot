// The page about someone's own AI assistant, and the address that assistants use.
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { requirePassword, originOf } from "../core/auth/session.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { CONNECT_PATH, MCP_PATH, type keyView } from "../core/api/assistant.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { moduleSettings, personalKeys, user } from "../db/schema.ts";
import { keyHash, newKey, noteUse } from "./keys.ts";
import { answerMessage, mcpError } from "./mcp.ts";
import { buildSignInRoutes, challenge, listConnected } from "./sign-in.ts";
import { SWITCH, switchedOn } from "./switch.ts";
import { assistantServer } from "./tools.ts";

/** Each in 15 minutes. An AI provider's customers share its addresses, so that limit is higher. */
const PER_KEY = 300;
const PER_ADDRESS = 1_000;
const MOST_KEYS = 10;
/** A question is short. */
const MCP_BYTES = 64 * 1024;

const works = (now: Date) => and(isNull(personalKeys.revokedAt), gt(personalKeys.expiresAt, now));
const show = ({ id, label, lastFour, createdAt, expiresAt, lastUsedAt }: typeof personalKeys.$inferSelect, now: Date): z.output<typeof keyView> =>
  ({ id, label, lastFour, createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString(), lastUsedAt: lastUsedAt?.toISOString() ?? null, over: expiresAt <= now });

/** No stream is offered and no session kept, so only POST means something here. */
const onlyPost = (method: "GET" | "DELETE") => route({
  method, path: MCP_PATH, access: "public", by: "key", challenge,
  // Only a browser asks for a page. The one it gets says how to connect, and nothing about the company.
  handler: async ({ request }) => method === "GET" && !request.headers.has("authorization") && /\btext\/html\b/.test(request.headers.get("accept") ?? "")
    ? new Response(null, { status: 303, headers: { location: CONNECT_PATH, vary: "accept" } })
    : new Response(null, { status: 405, headers: { allow: "POST" } }),
});

export const assistantRoutes: Route[] = [
  route({
    ...API.assistant,
    handler: async ({ db, actor }) => {
      const now = new Date();
      const rows = await db.select({ key: personalKeys, person: user.name }).from(personalKeys).innerJoin(user, eq(user.id, personalKeys.userId))
        .where(and(isNull(personalKeys.revokedAt), actor.role === "owner" ? undefined : eq(personalKeys.userId, actor.id))).orderBy(desc(personalKeys.createdAt), personalKeys.id);
      return {
        on: await switchedOn(db),
        keys: rows.filter(({ key }) => key.userId === actor.id).map(({ key }) => show(key, now)),
        others: rows.filter(({ key }) => key.userId !== actor.id).map(({ key, person }) => ({ ...show(key, now), person })),
        ...(await listConnected(db, actor, now)),
      };
    },
  }),

  route({
    ...API.switchAssistant,
    handler: async ({ db, actor, body: { on }, ipHash }) => {
      // Asking twice changes nothing and leaves one line in the activity log.
      if ((await switchedOn(db)) === on) return { ok: true };
      await changeIf(db, { no_access: isOwner(db, actor.id) }, [
        db.insert(moduleSettings).values({ id: SWITCH, enabled: on }).onConflictDoUpdate({ target: moduleSettings.id, set: { enabled: on, updatedAt: new Date() } }),
        auditInsert(db, { actorId: actor.id, action: "assistant.switch", targetKind: "workspace", targetId: on ? "on" : "off", result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),

  route({
    ...API.makeKey,
    handler: async (ctx) => {
      const { env, db, actor, body, ipHash } = ctx;
      if (!(await switchedOn(db))) throw new AppError("assistant_off");
      // A key works for months. Whoever finds an open screen shouldn't get one.
      await requirePassword(ctx, body.password, "key.create", "password");
      const now = new Date();
      const id = newId();
      const key = newKey();
      const expiresAt = new Date(now.getTime() + body.days * 24 * 60 * 60_000);
      const working = db.select({ n: sql`count(*)` }).from(personalKeys).where(and(eq(personalKeys.userId, actor.id), works(now)));
      await changeIf(db, { key_many: sql`${working} < ${MOST_KEYS}` }, [
        db.insert(personalKeys).values({ id, userId: actor.id, label: body.label, keyHash: await keyHash(env.ENCRYPTION_SECRET, key), lastFour: key.slice(-4), expiresAt }),
        auditInsert(db, { actorId: actor.id, action: "key.create", targetKind: "key", targetId: id, result: "ok", ipHash }),
      ]);
      return { key, expiresAt: expiresAt.toISOString() };
    },
  }),

  route({
    ...API.endKey,
    handler: async ({ db, actor, params, ipHash }) => {
      const mine = and(eq(personalKeys.id, params.id!), actor.role === "owner" ? undefined : eq(personalKeys.userId, actor.id));
      const [found] = await db.select({ id: personalKeys.id, revokedAt: personalKeys.revokedAt }).from(personalKeys).where(mine);
      if (!found) throw new AppError("not_found");
      if (found.revokedAt) return { ok: true };
      await db.batch([
        db.update(personalKeys).set({ revokedAt: new Date() }).where(and(mine, isNull(personalKeys.revokedAt))),
        auditInsert(db, { actorId: actor.id, action: "key.end", targetKind: "key", targetId: found.id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),

  ...buildSignInRoutes({ fetcher: (url, init) => fetch(url, init) }),

  onlyPost("GET"),
  onlyPost("DELETE"),
  route({
    ...API.mcp, by: "key", challenge, maxBytes: MCP_BYTES, errorBody: mcpError,
    handler: async ({ env, db, actor, body, request, ipHash }) => {
      await takeTry(db, `key:${actor.sessionId}`, PER_KEY);
      await takeTry(db, `key-address:${ipHash}`, PER_ADDRESS);
      if (!(await switchedOn(db))) throw new AppError("assistant_off");
      await noteUse(db, actor.sessionId);
      const server = assistantServer({ env, db, workspace: await getWorkspace(db), role: actor.role, personId: actor.id, now: new Date(), origin: originOf(request) });
      const { status, body: answer } = await answerMessage(body, request.headers, server);
      return answer === null ? new Response(null, { status }) : Response.json(answer, { status });
    },
  }),
];
