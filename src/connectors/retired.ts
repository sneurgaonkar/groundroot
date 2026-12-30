// Early versions could sign in to a tool through another company's service.
// That is gone, and this tidies up what it left in the database. Nothing here
// contacts that service. It runs again and again without doing harm, so it also
// catches a backup from before, or a version that was rolled back for a while.
// The version before this one still runs on what it leaves behind.
import { and, eq, isNull } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import { sources } from "../db/schema.ts";
import type { ConnectorContext } from "./index.ts";
import { readSettings, RETIRED_KEY_KIND, RETIRED_ROUTE, sealSettings } from "./settings.ts";
import type { SourceRow } from "./types.ts";

/** Forgets the service's key, and marks each tool that used it as one to connect again. The data, the choices and the history stay. */
export async function retireOldConnections({ env, db }: ConnectorContext): Promise<void> {
  await db.delete(sources).where(and(eq(sources.kind, RETIRED_KEY_KIND), eq(sources.route, RETIRED_ROUTE)));
  for (const source of await db.select().from(sources).where(eq(sources.route, RETIRED_ROUTE))) {
    const secret = await withoutSignIn(env, source);
    if (secret === source.secretEncrypted && source.status !== "connected") continue;
    // Someone may be connecting it again right now, and theirs counts.
    const unchanged = source.secretEncrypted === null ? isNull(sources.secretEncrypted) : eq(sources.secretEncrypted, source.secretEncrypted);
    await db.update(sources).set({ secretEncrypted: secret, ...(source.status === "connected" && { status: "needs_attention" as const }) })
      .where(and(eq(sources.id, source.id), eq(sources.route, RETIRED_ROUTE), unchanged));
  }
}

/** The saved choices without the sign-in's name at the service, which this version doesn't know and therefore leaves out. */
async function withoutSignIn(env: Env, source: SourceRow): Promise<string | null> {
  try {
    const { settings, outdated } = await readSettings(env, source);
    return outdated ? await sealSettings(env, source.id, settings) : source.secretEncrypted;
  } catch (error) {
    // It was saved with another encryption password. It stays shut, and is tidied once the old password is back.
    if (error instanceof AppError && error.code === "decrypt_failed") return source.secretEncrypted;
    throw error;
  }
}
