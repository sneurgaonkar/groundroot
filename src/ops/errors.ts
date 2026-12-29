// The error table: codes and counts, kept longer than Cloudflare's own logs.
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { appErrors } from "../db/schema.ts";
import { newId } from "../core/ids.ts";
import { log } from "../core/log.ts";
import { VERSION } from "../core/version.ts";

/** Never throws: reporting a problem must not cause another one. */
export async function recordError(db: Db, code: string, route: string, ref?: string): Promise<void> {
  log("error", code, { route, ref });
  const now = new Date();
  try {
    await db
      .insert(appErrors)
      .values({ id: newId(), fingerprint: `${code}|${route}|${VERSION}`, code, route, version: VERSION, firstSeen: now, lastSeen: now, times: 1 })
      .onConflictDoUpdate({ target: appErrors.fingerprint, set: { lastSeen: now, updatedAt: now, times: sql`${appErrors.times} + 1` } });
  } catch {
    log("error", "error_table_unavailable", { route, ref });
  }
}
