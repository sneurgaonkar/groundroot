// Two-step sign-in: after the password, a six-digit code from an app or a
// backup code. Better Auth holds the sign-in open, checks the code, uses up
// backup codes and starts the session. Written here, because it doesn't do it:
// a code works once, every change is saved together with its audit row and with
// the end of other sessions, and moving to a new phone keeps the old one until
// the new one works.
import { isAPIError } from "better-auth/api";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq, exists, inArray, ne, not, notExists, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../db/index.ts";
import { attempts, session, twoFactor, user } from "../../db/schema.ts";
import { openAlert } from "../../ops/alerts.ts";
import { endAssistantsOf } from "../../assistant/keys.ts";
import { auditInsert } from "../audit.ts";
import { API, TWO_STEP_ROLES } from "../contract.ts";
import { decryptText, encryptText } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import { route, type Route, type RouteContext, type SignedIn } from "../http.ts";
import { newId } from "../ids.ts";
import { takeTry } from "../limits.ts";
import { changeIf, isOwner, mustHaveTwoStep, personExists } from "./guard.ts";
import { endCodeSteps, findCredential, finishSession, openAuth, openCodeStep, renewSession, requirePassword, returnTry } from "./session.ts";
import { base32, linkFor, newKey, startOf, stepOf } from "./totp.ts";

defineErrors({
  code_wrong: { status: 400, what: "That code isn't right, or it was already used.", next: "Wait for the next code in your app and type that one. If codes keep failing, check that your phone sets its clock by itself, or use a backup code." },
  codes_spent: { status: 429, what: "There were too many wrong codes for this account today.", next: "Try again tomorrow. If it wasn't you, someone knows your password: ask an owner for a password reset link, which also lets you in right away." },
  set_up_over: { status: 409, what: "This took more than 15 minutes, or it was finished somewhere else.", next: "Start again to get a new QR code." },
  two_step_off: { status: 409, what: "Two-step sign-in isn't on for you.", next: "Reload the page. If it offers to turn two-step sign-in on, you can do it there." },
  two_step_required: { status: 409, what: "Owners and editors need two-step sign-in, so it stays on.", next: "To use another phone, choose \"Use a new phone\"." },
  two_step_self: { status: 409, what: "You can't reset your own two-step sign-in here.", next: "Use a backup code to move it to a new phone in Settings, or ask another owner to reset it." },
  two_step_unreadable: { status: 503, what: "Your two-step sign-in can't be read, because Groundroot's encryption password was changed.", next: "Ask whoever looks after Cloudflare for you to put the old ENCRYPTION_SECRET back. If it's gone, the runbook says how to turn this off for one person." },
});

const WRONG_PER_ACCOUNT = 10;
/** Someone who knows the password could otherwise guess for weeks. At this pace, a right guess takes them decades. */
const WRONG_PER_DAY = 30;
const DAY_MINUTES = 24 * 60;
/** Higher, because a whole office can share one address. */
const WRONG_PER_ADDRESS = 50;
const SET_UP_MINUTES = 15;
const BACKUP_CODES = 10;

const triesKey = (userId: string) => `code:account:${userId}`;
const dayKey = (userId: string) => `code:day:${userId}`;
/** Someone who guessed codes knew the old password. With a new one, its owner starts fresh. */
export const forgetCodeTries = (db: Db, userId: string) => db.delete(attempts).where(inArray(attempts.key, [triesKey(userId), dayKey(userId)]));

/** Counted before the code is checked, so that codes sent all at once can't get past the limit. */
async function countCode(db: Db, userId: string): Promise<BatchItem<"sqlite">[]> {
  await takeTry(db, triesKey(userId), WRONG_PER_ACCOUNT);
  await takeTry(db, dayKey(userId), WRONG_PER_DAY, DAY_MINUTES).catch((error: unknown) => {
    throw error instanceof AppError && error.code === "too_many_tries" ? new AppError("codes_spent") : error;
  });
  return [returnTry(db, triesKey(userId)), returnTry(db, dayKey(userId), DAY_MINUTES)];
}

/** True for the first to ask, and never again. `id` is the setup the code belongs to. */
async function firstUse(db: Db, id: string, step: number): Promise<boolean> {
  try {
    // The window comes from the code's own time, so every try for the same code meets the same row.
    await takeTry(db, `code:used:${id}:${step}`, 1, 15, startOf(step));
    return true;
  } catch (error) {
    if (error instanceof AppError && error.code === "too_many_tries") return false;
    throw error;
  }
}

type Checked = { headers: Headers; token: string; backupCodesLeft: number | null };
/**
 * Checks a code and uses it up. Ask for it only after a right password, or
 * strangers could use up someone's tries. `cookie` is either the half-finished
 * sign-in, which then becomes a session, or a session that is already there.
 */
async function useCode(ctx: RouteContext<unknown>, userId: string, typed: string, cookie: string, refused: string): Promise<Checked> {
  const { db } = ctx;
  const wrong = async (): Promise<never> => {
    await auditInsert(db, { actorId: userId, action: refused, result: "refused", ipHash: ctx.ipHash });
    throw new AppError("code_wrong", { code: "Enter another code." });
  };
  const giveBack = await countCode(db, userId);
  const [saved] = await db.select().from(twoFactor).where(eq(twoFactor.userId, userId));
  if (!saved) throw new AppError("two_step_off");

  const auth = await openAuth(db, ctx.env, ctx.request);
  const key = (await auth.$context).secretConfig;
  let secret: string;
  let backupCodes: string[];
  try {
    secret = (await symmetricDecrypt({ key, data: saved.secret })).slice(PREFIX.length);
    backupCodes = JSON.parse(await symmetricDecrypt({ key, data: saved.backupCodes })) as string[];
  } catch {
    throw new AppError("two_step_unreadable");
  }

  const headers = new Headers({ cookie });
  const digits = typed.replace(/[\s-]/g, "");
  const isBackup = !/^\d{6}$/.test(digits);
  try {
    let answer: { headers: Headers; response: { token: string } };
    if (isBackup) {
      answer = await auth.api.verifyBackupCode({ body: { code: asBackupCode(digits) }, headers, returnHeaders: true }) as typeof answer;
    } else {
      const step = await stepOf(secret, digits);
      if (step === null || !(await firstUse(db, saved.id, step))) return await wrong();
      answer = await auth.api.verifyTOTP({ body: { code: digits }, headers, returnHeaders: true });
    }
    await db.batch(giveBack as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return { headers: answer.headers, token: answer.response.token, backupCodesLeft: isBackup ? backupCodes.length - 1 : null };
  } catch (error) {
    if (!isAPIError(error)) throw error;
    // CONFLICT: another request used up a backup code at the same moment.
    if (["INVALID_BACKUP_CODE", "INVALID_CODE"].includes(error.body?.code ?? "") || error.status === "CONFLICT") return await wrong();
    if (["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"].includes(error.body?.code ?? "")) throw new AppError("code_step_over");
    throw error;
  }
}

/** How Better Auth marks a key that is written in base32. */
const PREFIX = "base32:";
const asBackupCode = (typed: string) => `${typed.slice(0, 5)}-${typed.slice(5)}`.toLowerCase();
/** 50 bits each. They are only good for a few guesses, and only after the password. */
const newBackupCodes = () => Array.from({ length: BACKUP_CODES }, () => asBackupCode(base32(crypto.getRandomValues(new Uint8Array(7))).slice(0, 10)));

/** Encrypts the way Better Auth reads it back. */
export async function seal(ctx: Pick<RouteContext, "db" | "env" | "request">, text: string): Promise<string> {
  return symmetricEncrypt({ key: (await (await openAuth(ctx.db, ctx.env, ctx.request)).$context).secretConfig, data: text });
}
const sealKey = (ctx: RouteContext<unknown>, key: string) => seal(ctx, PREFIX + key);
const sealCodes = (ctx: RouteContext<unknown>, codes: string[]) => seal(ctx, JSON.stringify(codes));

const rowFor = (db: Db, userId: string) => db.select({ id: twoFactor.id }).from(twoFactor).where(eq(twoFactor.userId, userId));
const stillHas = (db: Db, id: string) => exists(db.select({ id: twoFactor.id }).from(twoFactor).where(eq(twoFactor.id, id)));
const sessionOpen = ({ db, actor }: SignedIn<unknown>) => exists(db.select({ id: session.id }).from(session).where(eq(session.id, actor.sessionId)));
/** Other browsers signed in under the old rules, or may be in the middle of it. */
const endOthers = ({ db, actor }: SignedIn<unknown>) => [
  db.delete(session).where(and(eq(session.userId, actor.id), ne(session.id, actor.sessionId))),
  endCodeSteps(db, actor.id),
  ...endAssistantsOf(db, actor.id),
];
const done = ({ db, actor, ipHash }: SignedIn<unknown>, action: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "person", targetId: actor.id, result: "ok", ipHash });
const cookieOf = (ctx: RouteContext<unknown>) => ctx.request.headers.get("cookie") ?? "";

/** What a start hands out, encrypted, so that nothing is saved before it is confirmed. */
type SetUp = { id: string; key: string; replaces: string | null; until: number };
const sealedFor = ({ actor }: SignedIn<unknown>) => `two_step:${actor.id}:${actor.sessionId}`;

export const twoStepRoutes: Route[] = [
  route({
    ...API.signInCode,
    handler: async (ctx) => {
      const { db, ipHash } = ctx;
      const addressKey = `code:address:${ipHash}`;
      await takeTry(db, addressKey, WRONG_PER_ADDRESS);
      const { userId, cookie } = await openCodeStep(ctx);
      const before = await findCredential(db, { id: userId });
      const { backupCodesLeft, ...started } = await useCode(ctx, userId, ctx.body.code, cookie, "sign_in");
      await finishSession(ctx, before, started, [returnTry(db, addressKey), auditInsert(db, { actorId: userId, action: "sign_in", result: "ok", ipHash })]);
      return { ok: true, backupCodesLeft };
    },
  }),

  route({
    ...API.startTwoStep,
    handler: async (ctx) => {
      const { db, actor, body } = ctx;
      await requirePassword(ctx, body.password, "two_step.on", "password");
      const [current] = await rowFor(db, actor.id);
      if (current) {
        if (!body.code) throw new AppError("bad_input", { code: "Enter a code." });
        await useCode(ctx, actor.id, body.code, cookieOf(ctx), "two_step.on");
      }
      const key = newKey();
      const setUp: SetUp = { id: newId(), key, replaces: current?.id ?? null, until: Date.now() + SET_UP_MINUTES * 60_000 };
      return { key, link: linkFor(key, actor.email), sealed: await encryptText(ctx.env.ENCRYPTION_SECRET, sealedFor(ctx), JSON.stringify(setUp)) };
    },
  }),

  route({
    ...API.confirmTwoStep,
    handler: async (ctx) => {
      const { db, actor, body } = ctx;
      const opened = await decryptText(ctx.env.ENCRYPTION_SECRET, sealedFor(ctx), body.sealed).catch((error: unknown) => {
        // Made up, or from another session. Either way there is nothing to finish.
        throw error instanceof AppError && error.code === "decrypt_failed" ? new AppError("set_up_over") : error;
      });
      const { id, key, replaces, until } = JSON.parse(opened) as SetUp;
      if (until <= Date.now()) throw new AppError("set_up_over");
      const step = await stepOf(key, body.code.replace(/\s/g, ""));
      if (step === null || !(await firstUse(db, id, step))) throw new AppError("code_wrong", { code: "Enter another code." });

      const codes = newBackupCodes();
      const renewed = await renewSession(ctx);
      const unchanged: SQL = replaces ? stillHas(db, replaces) : notExists(rowFor(db, actor.id));
      await changeIf(db, { signed_out: sessionOpen(ctx), set_up_over: unchanged }, [
        db.delete(twoFactor).where(eq(twoFactor.userId, actor.id)),
        db.insert(twoFactor).values({ id, userId: actor.id, secret: await sealKey(ctx, key), backupCodes: await sealCodes(ctx, codes), verified: true }),
        db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, actor.id)),
        ...endOthers(ctx),
        renewed.change,
        done(ctx, "two_step.on"),
      ]);
      renewed.send();
      return { backupCodes: codes };
    },
  }),

  route({
    ...API.newBackupCodes,
    handler: async (ctx) => {
      const { db, actor, body } = ctx;
      const current = await checkBoth(ctx, body, "two_step.codes");
      const codes = newBackupCodes();
      await changeIf(db, { signed_out: sessionOpen(ctx), two_step_off: stillHas(db, current) }, [
        db.update(twoFactor).set({ backupCodes: await sealCodes(ctx, codes) }).where(and(eq(twoFactor.id, current), eq(twoFactor.userId, actor.id))),
        done(ctx, "two_step.codes"),
      ]);
      return { backupCodes: codes };
    },
  }),

  route({
    ...API.turnOffTwoStep,
    handler: async (ctx) => {
      const { db, actor, body } = ctx;
      if (TWO_STEP_ROLES.includes(actor.role)) throw new AppError("two_step_required");
      const current = await checkBoth(ctx, body, "two_step.off");
      const renewed = await renewSession(ctx);
      // Asked again inside the batch: their role may have changed a moment ago.
      await changeIf(db, { signed_out: sessionOpen(ctx), two_step_required: not(mustHaveTwoStep(db, actor.id)), two_step_off: stillHas(db, current) }, [
        ...remove(db, actor.id),
        ...endOthers(ctx),
        renewed.change,
        done(ctx, "two_step.off"),
      ]);
      renewed.send();
      return { ok: true };
    },
  }),

  route({
    ...API.resetTwoStep,
    handler: async ({ db, actor, params, ipHash }) => {
      const id = params.id!;
      // Otherwise a stolen session could drop the second step without the password or a code.
      if (id === actor.id) throw new AppError("two_step_self");
      const [person] = await db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, id));
      if (!person) throw new AppError("not_found");
      if (!person.on) return { ok: true };
      await changeIf(db, { no_access: isOwner(db, actor.id), not_found: personExists(db, id) }, [
        ...remove(db, id),
        db.delete(session).where(eq(session.userId, id)),
        endCodeSteps(db, id),
        ...endAssistantsOf(db, id),
        openAlert(db, "two_step_reset", id),
        auditInsert(db, { actorId: actor.id, action: "two_step.reset", targetKind: "person", targetId: id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),
];

const remove = (db: Db, userId: string) => [
  db.delete(twoFactor).where(eq(twoFactor.userId, userId)),
  db.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, userId)),
];

/** The password first: only someone who knows it may use up tries for the code. Answers with the setup that the code belongs to. */
export async function checkBoth(ctx: SignedIn<unknown>, { password, code }: { password: string; code: string }, action: string): Promise<string> {
  await requirePassword(ctx, password, action, "password");
  const [current] = await rowFor(ctx.db, ctx.actor.id);
  if (!current) throw new AppError("two_step_off");
  await useCode(ctx, ctx.actor.id, code, cookieOf(ctx), action);
  return current.id;
}
