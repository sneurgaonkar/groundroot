// Better Auth checks passwords, holds a sign-in until its second step, and keeps sessions. Its own web addresses
// aren't switched on: our routes call it, so our access rules, limits, wording
// and audit log apply to everything.
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { isAPIError } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { betterAuth } from "better-auth/minimal";
import { twoFactor as twoFactorPlugin } from "better-auth/plugins/two-factor";
import { and, eq, gt, lte, or, relations, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import { openDb, type Db } from "../../db/index.ts";
import { account, attempts, session, twoFactor, user, verification } from "../../db/schema.ts";
import { auditInsert } from "../audit.ts";
import { deriveSecret } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import type { Actor, RouteContext, SignedIn } from "../http.ts";
import { newId, newToken } from "../ids.ts";
import { takeTry } from "../limits.ts";
import { log } from "../log.ts";

defineErrors({
  sign_in_wrong: { status: 401, what: "That email and password don't match an account here.", next: "Check both and try again, or ask an owner for a password reset link." },
  password_wrong: { status: 400, what: "Your current password isn't right, so nothing was changed.", next: "Type the password you signed in with, or ask an owner for a password reset link." },
  code_step_over: { status: 401, what: "This sign-in took too long, or something about your account changed meanwhile.", next: "Sign in again with your email and password, then enter a new code." },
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
function cookiesFor(request: Request) {
  const local = isLocalHttp(new URL(request.url));
  const start = local ? "" : "__Host-";
  // `code` stands for a right password that still waits for its second step. It opens nothing by itself.
  return { session: `${start}groundroot-session`, code: `${start}groundroot-code`, secure: !local };
}
/** How long someone has for the second step. */
export const CODE_STEP_LIFE = 10 * 60_000;

/** What the library needs to ask for a session and its person in one trip. Every request starts with that question. */
const LINKED = { user, session, ofSession: relations(session, ({ one }) => ({ user: one(user, { fields: [session.userId], references: [user.id] }) })) };

/** `inOneTrip` is only for reading a session: the rest of the library asks for links that LINKED doesn't name. */
export async function openAuth(db: Db, env: Env, request: Request, inOneTrip = false) {
  const cookies = cookiesFor(request);
  return betterAuth({
    baseURL: originOf(request),
    secret: await deriveSecret(env.ENCRYPTION_SECRET, "sessions"),
    // D1 has no open-ended transactions.
    database: drizzleAdapter(inOneTrip ? drizzle(db.$client, { schema: LINKED }) : db, { provider: "sqlite", schema: { user, session, account, verification, twoFactor }, transaction: false }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 },
    user: { additionalFields: { role: { type: ["owner", "editor", "reader"], required: true, input: false } } },
    // No cached copy in the cookie, so a new role or an ended session counts on the very next request.
    session: { expiresIn: SESSION_LIFE / 1000, disableSessionRefresh: true, cookieCache: { enabled: false } },
    // Our own limits count wrong codes (two-step.ts), so its lock on the account is off. No code is ever
    // sent, and "trust this device" is never offered: only a caller can ask for it, and ours don't.
    plugins: [twoFactorPlugin({ issuer: "Groundroot", accountLockout: { enabled: false }, twoFactorCookieMaxAge: CODE_STEP_LIFE / 1000 })],
    databaseHooks: { session: { create: { before: async () => ({ data: { ipAddress: null, userAgent: null } }) } } },
    advanced: {
      database: { generateId: () => newId(), joins: inOneTrip },
      ipAddress: { disableIpTracking: true },
      // The "__Host-" name is set here, because Better Auth would add its own "__Secure-" in front.
      useSecureCookies: false,
      defaultCookieAttributes: { secure: cookies.secure, httpOnly: true, sameSite: "lax", path: "/" },
      cookies: { session_token: { name: cookies.session }, two_factor: { name: cookies.code } },
    },
    telemetry: { enabled: false },
    // Its messages can hold typed values, so keep only the fact that there was one.
    logger: { level: "error", log: () => log("error", "auth_library_error") },
  });
}

export async function getActor(request: Request, env: Env): Promise<Actor | null> {
  const cookies = request.headers.get("cookie");
  if (!cookies?.includes(cookiesFor(request).session)) return null;
  const db = openDb(env);
  const auth = await openAuth(db, env, request, true);
  const found = await auth.api.getSession({ headers: new Headers({ cookie: cookies }) });
  if (!found) return null;

  const idleFor = Date.now() - found.session.updatedAt.getTime();
  if (idleFor >= SESSION_IDLE) {
    await db.delete(session).where(eq(session.id, found.session.id));
    return null;
  }
  if (idleFor >= NOTE_USE_EVERY) await db.update(session).set({ updatedAt: new Date() }).where(eq(session.id, found.session.id));
  const { id, name, email, role, twoFactorEnabled } = found.user;
  return { id, name, email, role: role as Actor["role"], sessionId: found.session.id, twoStep: twoFactorEnabled === true };
}

type Who = { email: string } | { id: string };
export const findCredential = async (db: Db, who: Who) =>
  (await db
    .select({ userId: user.id, password: account.password, twoStep: user.twoFactorEnabled, twoStepId: twoFactor.id })
    .from(user)
    .innerJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
    .leftJoin(twoFactor, eq(twoFactor.userId, user.id))
    .where("id" in who ? eq(user.id, who.id) : eq(user.email, who.email)))[0];
type Credential = Awaited<ReturnType<typeof findCredential>>;
const same = (a: Credential, b: Credential) => !!a && !!b && a.password === b.password && a.twoStep === b.twoStep && a.twoStepId === b.twoStepId;

/** Ends every sign-in of this person that still waits for its second step. */
export const endCodeSteps = (db: Db, userId: string) => db.delete(verification).where(eq(verification.value, userId));

/**
 * Checks the password. Without two-step sign-in, that starts a session. With
 * it, nobody is signed in yet: this browser gets a short-lived cookie that is
 * only good for the second step. Refuses with one message, whatever was wrong.
 * `counted` is saved either way, and `alongside` before a session's cookie goes
 * out, so nobody gets in without the audit row that says so.
 */
export async function startSession(ctx: RouteContext<unknown>, email: string, password: string, counted: BatchItem<"sqlite">[] = [], alongside: BatchItem<"sqlite">[] = []): Promise<{ codeNeeded: boolean }> {
  const { db } = ctx;
  const auth = await openAuth(db, ctx.env, ctx.request);
  const before = await findCredential(db, { email });
  const started = await auth.api.signInEmail({ body: { email, password }, headers: new Headers(), returnHeaders: true }).catch((error: unknown) => {
    if (isAPIError(error) && error.statusCode === 401) throw new AppError("sign_in_wrong");
    throw error;
  });
  // Left out of the library's type: with two-step sign-in on, it answers this and ends the session it had begun.
  const codeNeeded = "twoFactorRedirect" in started.response;
  // Checking a password takes a moment. If it was changed meanwhile, or two-step sign-in was turned on,
  // "end every session" may have run just before this one was saved, so end it here.
  const after = await findCredential(db, { email });
  if (!before || !same(before, after) || before.twoStep !== codeNeeded) {
    if (!codeNeeded) await db.delete(session).where(eq(session.token, started.response.token));
    else if (before) await endCodeSteps(db, before.userId);
    throw new AppError(before?.password === after?.password ? "code_step_over" : "sign_in_wrong");
  }
  await letIn(ctx, before.userId, codeNeeded ? counted : [...counted, ...alongside]);
  const { code } = cookiesFor(ctx.request);
  // The library also sends the ended session's cookie. It is worthless, and it isn't passed on.
  for (const cookie of started.headers.getSetCookie()) if (!codeNeeded || cookie.startsWith(`${code}=`)) ctx.headers.append("set-cookie", cookie);
  if (codeNeeded && ctx.actor) forgetCookie(ctx);
  return { codeNeeded };
}

/** Tidies up this person's finished sessions, and the one whose cookie is about to be replaced. */
async function letIn(ctx: RouteContext<unknown>, userId: string, alongside: BatchItem<"sqlite">[]): Promise<void> {
  const now = Date.now();
  await ctx.db.batch([
    ctx.db.delete(session).where(or(
      and(eq(session.userId, userId), or(lte(session.expiresAt, new Date(now)), lte(session.updatedAt, new Date(now - SESSION_IDLE)))),
      eq(session.id, ctx.actor?.sessionId ?? ""),
    )),
    ...alongside,
  ]);
}

/** The sign-in that this browser is in the middle of. `cookie` is all that the library gets to see of the request. */
export async function openCodeStep(ctx: RouteContext<unknown>): Promise<{ userId: string; cookie: string }> {
  const { code } = cookiesFor(ctx.request);
  const cookie = ctx.request.headers.get("cookie")?.split("; ").find((one) => one.startsWith(`${code}=`));
  if (!cookie) throw new AppError("code_step_over");
  // The library checks the signature later. This only finds out whose wrong codes to count.
  const [identifier] = cookie.slice(code.length + 1).split(".");
  const [step] = await ctx.db.select({ userId: verification.value }).from(verification).where(and(eq(verification.identifier, identifier!), gt(verification.expiresAt, new Date())));
  if (!step) throw new AppError("code_step_over");
  return { userId: step.userId, cookie };
}

/** Sends the session that the right code started, unless the account changed while it was being checked. */
export async function finishSession(ctx: RouteContext<unknown>, before: Credential, started: { headers: Headers; token: string }, alongside: BatchItem<"sqlite">[]): Promise<void> {
  if (!before || !same(before, await findCredential(ctx.db, { id: before.userId }))) {
    await ctx.db.delete(session).where(eq(session.token, started.token));
    throw new AppError("code_step_over");
  }
  await letIn(ctx, before.userId, alongside);
  for (const cookie of started.headers.getSetCookie()) ctx.headers.append("set-cookie", cookie);
}

export function forgetCookie(ctx: RouteContext<unknown>): void {
  const { session: name, secure } = cookiesFor(ctx.request);
  ctx.headers.append("set-cookie", `${name}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
}

/**
 * Gives this session a new secret, so that a copy of its cookie stops working.
 * Put `change` in the batch that needs it, and call `send` once that is saved.
 */
export async function renewSession(ctx: SignedIn<unknown>): Promise<{ change: BatchItem<"sqlite">; send: () => void }> {
  const token = newToken();
  const { secret } = await (await openAuth(ctx.db, ctx.env, ctx.request)).$context;
  const value = encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
  const { session: name, secure } = cookiesFor(ctx.request);
  return {
    change: ctx.db.update(session).set({ token }).where(eq(session.id, ctx.actor.sessionId)),
    send: () => ctx.headers.append("set-cookie", `${name}=${value}; Max-Age=${SESSION_LIFE / 1000}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`),
  };
}

export const PASSWORD_TRIES = 10;
/** Asks a signed-in person for their password once more. Answers with its saved hash. `action` names the audit row of a refusal. */
export async function requirePassword(ctx: SignedIn<unknown>, typed: string, action: string, field: string): Promise<string> {
  const { db, actor, ipHash } = ctx;
  await takeTry(db, `password:${actor.id}`, PASSWORD_TRIES);
  const saved = (await findCredential(db, { id: actor.id }))?.password;
  if (!saved || !(await (await passwordTools(ctx)).verify({ hash: saved, password: typed }))) {
    await auditInsert(db, { actorId: actor.id, action, result: "refused", ipHash });
    throw new AppError("password_wrong", { [field]: "That isn't your current password." });
  }
  return saved;
}

export async function passwordTools(ctx: RouteContext<unknown>) {
  return (await (await openAuth(ctx.db, ctx.env, ctx.request)).$context).password;
}

/** Gives back a try that turned out to be honest, so only failures count toward the limit. */
export const returnTry = (db: Db, key: string, windowMinutes = 15) =>
  db
    .update(attempts)
    .set({ times: sql`${attempts.times} - 1` })
    .where(and(eq(attempts.key, key), gt(attempts.windowStart, new Date(Date.now() - windowMinutes * 60_000)), gt(attempts.times, 0)));
