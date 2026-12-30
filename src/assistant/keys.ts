// Personal keys: how a person's own AI assistant proves who it works for. Only
// a one-way fingerprint is saved, so nobody can read a key back. The person and
// their role are read again at every call.
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { fingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { addressHash, type Actor } from "../core/http.ts";
import { newToken } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { openDb, type Db } from "../db/index.ts";
import { personalKeys, user } from "../db/schema.ts";

defineErrors({
  key_missing: { status: 401, what: "This address needs a personal key, and none came with the request.", next: "Make one in Groundroot, under Your AI assistant. Send it in the Authorization header as Bearer, a space, then the key." },
  key_wrong: { status: 401, what: "That isn't a key that works here.", next: "Copy the whole key again, or make a new one in Groundroot, under Your AI assistant." },
  key_over: { status: 401, what: "This key has ended.", next: "Make a new one in Groundroot, under Your AI assistant." },
  key_many: { status: 409, what: "You already have 10 keys that work.", next: "End one you don't use any more, then try again." },
});

/** So that a program that looks for leaked secrets can recognize one. */
const PREFIX = "grk_";
export const newKey = (): string => PREFIX + newToken();
export const keyHash = (secret: string, key: string) => fingerprint(secret, "personal-key", key);

/** In 15 minutes. Right keys don't count, because an AI provider's customers all call from the same few addresses. */
const WRONG_PER_ADDRESS = 30;
const NOTE_USE_EVERY = 5 * 60_000;

/** Who a key belongs to, with the role they have right now. `sessionId` is the key's own id. */
export async function getKeyActor(request: Request, env: Env): Promise<Actor | null> {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const db = openDb(env);
  const key = /^bearer +(\S+)$/i.exec(header)?.[1];
  const [found] = key?.startsWith(PREFIX)
    ? await db.select({ key: personalKeys, person: user }).from(personalKeys).innerJoin(user, eq(user.id, personalKeys.userId)).where(eq(personalKeys.keyHash, await keyHash(env.ENCRYPTION_SECRET, key)))
    : [];
  if (!found) {
    await takeTry(db, `key-wrong:${await addressHash(request, env)}`, WRONG_PER_ADDRESS);
    throw new AppError("key_wrong");
  }
  if (found.key.revokedAt || found.key.expiresAt.getTime() <= Date.now()) throw new AppError("key_over");
  const { id, name, email, role, twoFactorEnabled } = found.person;
  return { id, name, email, role, sessionId: found.key.id, twoStep: twoFactorEnabled };
}

/** Shows the person that it works, and which keys nobody uses. Written at most every 5 minutes. */
export async function noteUse(db: Db, id: string, now = new Date()): Promise<void> {
  await db.update(personalKeys).set({ lastUsedAt: now })
    .where(and(eq(personalKeys.id, id), or(isNull(personalKeys.lastUsedAt), lte(personalKeys.lastUsedAt, new Date(now.getTime() - NOTE_USE_EVERY)))));
}

/** Whatever signs a person out everywhere ends their keys too: someone else may hold one. */
export const endKeysOf = (db: Db, userId: string) =>
  db.update(personalKeys).set({ revokedAt: new Date() }).where(and(eq(personalKeys.userId, userId), isNull(personalKeys.revokedAt)));
