// Better Auth checks passwords and keeps sessions. Its own web addresses
// aren't switched on: our routes call it, so our access rules, limits, wording
// and audit log apply to everything.
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { isAPIError } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { and, eq, gt, lte, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { openDb, type Db } from "../../db/index.ts";
import { account, attempts, session, user, verification } from "../../db/schema.ts";
import { deriveSecret } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import type { Actor, RouteContext } from "../http.ts";
import { newId } from "../ids.ts";
import { log } from "../log.ts";

defineErrors({
  sign_in_wrong: { status: 401, what: "That email and password don't match an account here.", next: "Check both and try again, or ask an owner for a password reset link." },
});

const DAY = 24 * 60 * 60_000;
export const SESSION_LIFE = 7 * DAY;
export const SESSION_IDLE = DAY;
/** How often use is written down. It keeps ordinary page views from each writing to the database. */
const NOTE_USE_EVERY = 5 * 60_000;

/** True only on the developer's own computer. A browser won't keep secure cookies on plain http elsewhere. */
function isLocalHttp(url: URL): boolean {
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/**
 * Where this Groundroot lives. Cloudflare picks the Worker by this same host,
 * so it can only be an address that leads here. Forwarded-host headers, which
 * a caller can make up, are never read.
 */
export function originOf(request: Request): string {
  const url = new URL(request.url);
  return isLocalHttp(url) ? url.origin : `https://${url.host}`;
}

/** Browsers accept a "__Host-" cookie only if it is secure and belongs to this exact host. */
const cookieFor = (request: Request) =>
  isLocalHttp(new URL(request.url)) ? { name: "groundroot-session", secure: false } : { name: "__Host-groundroot-session", secure: true };

export async function openAuth(db: Db, env: Env, request: Request) {
  const cookie = cookieFor(request);
  return betterAuth({
    baseURL: originOf(request),
    secret: await deriveSecret(env.ENCRYPTION_SECRET, "sessions"),
    // D1 has no open-ended transactions.
    database: drizzleAdapter(db, { provider: "sqlite", schema: { user, session, account, verification }, transaction: false }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 },
    user: { additionalFields: { role: { type: ["owner", "editor", "reader"], required: true, input: false } } },
    // No cached copy in the cookie, so a new role or an ended session counts on the very next request.
    session: { expiresIn: SESSION_LIFE / 1000, disableSessionRefresh: true, cookieCache: { enabled: false } },
    databaseHooks: { session: { create: { before: async () => ({ data: { ipAddress: null, userAgent: null } }) } } },
    advanced: {
      database: { generateId: () => newId() },
      ipAddress: { disableIpTracking: true },
      // The "__Host-" name is set here, because Better Auth would add its own "__Secure-" in front.
      useSecureCookies: false,
      defaultCookieAttributes: { secure: cookie.secure, httpOnly: true, sameSite: "lax", path: "/" },
      cookies: { session_token: { name: cookie.name } },
    },
    telemetry: { enabled: false },
    // Its messages can hold typed values, so keep only the fact that there was one.
    logger: { level: "error", log: () => log("error", "auth_library_error") },
  });
}

export async function getActor(request: Request, env: Env): Promise<Actor | null> {
  const cookies = request.headers.get("cookie");
  if (!cookies?.includes(cookieFor(request).name)) return null;
  const db = openDb(env);
  const auth = await openAuth(db, env, request);
  const found = await auth.api.getSession({ headers: new Headers({ cookie: cookies }) });
  if (!found) return null;

  const idleFor = Date.now() - found.session.updatedAt.getTime();
  if (idleFor >= SESSION_IDLE) {
    await db.delete(session).where(eq(session.id, found.session.id));
    return null;
  }
  if (idleFor >= NOTE_USE_EVERY) await db.update(session).set({ updatedAt: new Date() }).where(eq(session.id, found.session.id));
  const { id, name, email, role } = found.user;
  return { id, name, email, role: role as Actor["role"], sessionId: found.session.id };
}

export const findCredential = async (db: Db, email: string) =>
  (await db
    .select({ userId: user.id, password: account.password })
    .from(user)
    .innerJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
    .where(eq(user.email, email)))[0];

/**
 * Checks the password, starts a session and sends its cookie. Refuses with one
 * message, whatever was wrong. `alongside` is saved before the cookie goes out,
 * so nobody gets in without the audit row that says so.
 */
export async function startSession(ctx: RouteContext<unknown>, email: string, password: string, alongside: BatchItem<"sqlite">[] = []): Promise<void> {
  const auth = await openAuth(ctx.db, ctx.env, ctx.request);
  const before = await findCredential(ctx.db, email);
  const started = await auth.api.signInEmail({ body: { email, password }, headers: new Headers(), returnHeaders: true }).catch((error: unknown) => {
    if (isAPIError(error) && error.statusCode === 401) throw new AppError("sign_in_wrong");
    throw error;
  });
  // Checking a password takes a moment. If it was changed meanwhile, "end every
  // session" may have run just before this one was saved, so end it here.
  const after = await findCredential(ctx.db, email);
  if (!before || before.password !== after?.password) {
    await ctx.db.delete(session).where(eq(session.token, started.response.token));
    throw new AppError("sign_in_wrong");
  }
  const now = Date.now();
  await ctx.db.batch([
    // Tidy up: this person's finished sessions, and the one whose cookie is about to be replaced.
    ctx.db.delete(session).where(or(
      and(eq(session.userId, before.userId), or(lte(session.expiresAt, new Date(now)), lte(session.updatedAt, new Date(now - SESSION_IDLE)))),
      eq(session.id, ctx.actor?.sessionId ?? ""),
    )),
    ...alongside,
  ]);
  for (const cookie of started.headers.getSetCookie()) ctx.headers.append("set-cookie", cookie);
}

export function forgetCookie(ctx: RouteContext<unknown>): void {
  const { name, secure } = cookieFor(ctx.request);
  ctx.headers.append("set-cookie", `${name}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
}

export async function passwordTools(ctx: RouteContext<unknown>) {
  return (await (await openAuth(ctx.db, ctx.env, ctx.request)).$context).password;
}

/** Gives back a try that turned out to be honest, so only failures count toward the limit. */
export const returnTry = (db: Db, key: string) =>
  db
    .update(attempts)
    .set({ times: sql`${attempts.times} - 1` })
    .where(and(eq(attempts.key, key), gt(attempts.windowStart, new Date(Date.now() - 15 * 60_000)), gt(attempts.times, 0)));
