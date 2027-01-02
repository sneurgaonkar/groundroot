// How a person's own AI assistant proves who it works for: with a key that they
// copied into it, or with access from the sign-in in sign-in.ts. Only a one-way
// fingerprint is saved, so nobody can read either back. The person and their
// role are read again at every call.
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { MCP_PATH } from "../core/api/assistant.ts";
import { originOf } from "../core/auth/session.ts";
import { addressHash, type Actor } from "../core/http.ts";
import { newToken } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { openDb, type Db } from "../db/index.ts";
import { oauthConsents, oauthTokens, personalKeys, user } from "../db/schema.ts";

defineErrors({
  key_missing: { status: 401, what: "This address is for AI assistants, and this request didn't say whose it is.", next: "Sign in from your assistant, or make a key in Groundroot, under Your AI assistant. A key goes in the Authorization header as Bearer, a space, then the key." },
  key_wrong: { status: 401, what: "That isn't a key that works here.", next: "Copy the whole key again, or make a new one in Groundroot, under Your AI assistant." },
  key_over: { status: 401, what: "This key has ended.", next: "Make a new one in Groundroot, under Your AI assistant." },
  access_over: { status: 401, what: "This assistant's access has run out or was ended.", next: "It renews by itself if the connection still works. If not, connect it again from your assistant." },
  key_many: { status: 409, what: "You already have 10 keys that work.", next: "End one you don't use any more, then try again." },
});

/** So that a program that looks for leaked secrets can recognize one. */
const PREFIX = "grk_";
/** What the sign-in gives out. Each kind works in one place only. */
export const TOKENS = { access: "gra_", refresh: "grr_", code: "grc_" } as const;
export type TokenKind = keyof typeof TOKENS;
export const newAccess = (kind: TokenKind): string => TOKENS[kind] + newToken();
export const accessHash = (secret: string, token: string) => fingerprint(secret, "assistant-access", token);
/** The one address that access is given for. A Groundroot with two addresses has two of these. */
export const resourceOf = (request: Request): string => originOf(request) + MCP_PATH;

export const newKey = (): string => PREFIX + newToken();
export const keyHash = (secret: string, key: string) => fingerprint(secret, "personal-key", key);

/** In 15 minutes. Right keys don't count, because an AI provider's customers all call from the same few addresses. */
const WRONG_PER_ADDRESS = 30;
export const countWrong = async (db: Db, ipHash: string) => takeTry(db, `key-wrong:${ipHash}`, WRONG_PER_ADDRESS);
const NOTE_USE_EVERY = 5 * 60_000;

/** Who a key or access belongs to, with the role they have right now. `sessionId` is the id of the key or the connection. */
export async function getKeyActor(request: Request, env: Env): Promise<Actor | null> {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const db = openDb(env);
  const key = /^bearer +(\S+)$/i.exec(header)?.[1];
  if (key?.startsWith(TOKENS.access)) return getAccessActor(request, env, db, key);
  const [found] = key?.startsWith(PREFIX)
    ? await db.select({ key: personalKeys, person: user }).from(personalKeys).innerJoin(user, eq(user.id, personalKeys.userId)).where(eq(personalKeys.keyHash, await keyHash(env.ENCRYPTION_SECRET, key)))
    : [];
  if (!found) {
    await countWrong(db, await addressHash(request, env));
    throw new AppError("key_wrong");
  }
  if (found.key.revokedAt || found.key.expiresAt.getTime() <= Date.now()) throw new AppError("key_over");
  const { id, name, email, role, twoFactorEnabled } = found.person;
  return { id, name, email, role, sessionId: found.key.id, twoStep: twoFactorEnabled };
}

/** The same for access that a program got by signing in. */
async function getAccessActor(request: Request, env: Env, db: Db, token: string): Promise<Actor> {
  const [found] = await db.select({ token: oauthTokens, consent: oauthConsents, person: user }).from(oauthTokens)
    .innerJoin(oauthConsents, eq(oauthConsents.id, oauthTokens.consentId)).innerJoin(user, eq(user.id, oauthConsents.userId))
    .where(and(eq(oauthTokens.tokenHash, await accessHash(env.ENCRYPTION_SECRET, token)), eq(oauthTokens.kind, "access")));
  // Given for another address of ours counts as wrong: nothing that one host holds may open another.
  if (!found || found.consent.resource !== resourceOf(request)) {
    await countWrong(db, await addressHash(request, env));
    throw new AppError("key_wrong");
  }
  const now = Date.now();
  if (found.token.expiresAt.getTime() <= now || found.consent.endedAt || found.consent.expiresAt.getTime() <= now) throw new AppError("access_over");
  const { id, name, email, role, twoFactorEnabled } = found.person;
  return { id, name, email, role, sessionId: found.consent.id, twoStep: twoFactorEnabled };
}

/** Shows the person that it works, and what nobody uses. The id is a key's or a connection's. Written at most every 5 minutes. */
export async function noteUse(db: Db, id: string, now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - NOTE_USE_EVERY);
  await db.batch([
    db.update(personalKeys).set({ lastUsedAt: now }).where(and(eq(personalKeys.id, id), or(isNull(personalKeys.lastUsedAt), lte(personalKeys.lastUsedAt, before)))),
    db.update(oauthConsents).set({ lastUsedAt: now }).where(and(eq(oauthConsents.id, id), or(isNull(oauthConsents.lastUsedAt), lte(oauthConsents.lastUsedAt, before)))),
  ]);
}

/** Whatever signs a person out everywhere ends their keys and connected assistants too: someone else may hold one. */
export const endAssistantsOf = (db: Db, userId: string) => [
  db.update(personalKeys).set({ revokedAt: new Date() }).where(and(eq(personalKeys.userId, userId), isNull(personalKeys.revokedAt))),
  db.update(oauthConsents).set({ endedAt: new Date() }).where(and(eq(oauthConsents.userId, userId), isNull(oauthConsents.endedAt))),
];
