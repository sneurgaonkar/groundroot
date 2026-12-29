// The error table: codes and counts, kept longer than Cloudflare's own logs.
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { appErrors } from "../db/schema.ts";
import { AppError, defineErrors } from "../core/errors.ts";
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

/** The only part of an error that may be saved or logged. Its text could hold customer data. */
export const codeOf = (error: unknown): string => (error instanceof AppError ? error.code : "internal");

defineErrors({
  job_bad_schedule: { status: 500, what: "A module asks to run between 1:00 and 3:00 AM, when clocks can change, or at a time we can't read.", next: "Turn the module off, and report it to whoever wrote it." },
  backup_not_started: { status: 503, what: "The backup couldn't be started.", next: "Try again in a few minutes." },
  backup_not_verified: { status: 500, what: "The new backup didn't pass its check, so it was thrown away.", next: "Start another one. Your older backups are still there." },
  backup_lost_lock: { status: 500, what: "The backup took too long and was stopped.", next: "Start another one." },
  backup_missing: { status: 404, what: "That backup isn't there any more.", next: "Reload the page. Only the newest eight are kept." },
  backup_not_a_backup: { status: 400, what: "That file isn't a Groundroot backup.", next: "Choose the file you downloaded from Backups in Settings. Its name ends in .backup." },
  backup_wrong_secret: { status: 400, what: "This backup can't be opened here.", next: "It opens only with the same ENCRYPTION_SECRET that was in use when it was made. In Cloudflare, set that value on this Worker, then try again. If it already matches, the file is damaged: download it again." },
  backup_damaged: { status: 400, what: "This backup file is incomplete or damaged, so nothing was set up.", next: "Download it again and retry, or use an older backup." },
  backup_newer: { status: 400, what: "This backup was made by a newer version of Groundroot than this one.", next: "Update this install to the newest version, then restore again." },
  restore_running: { status: 409, what: "A restore is already running, or one stopped a moment ago.", next: "Wait five minutes, then try again." },
  restore_failed: { status: 503, what: "The restore stopped partway, and nothing was set up.", next: "Try again with the same file. It starts over from the beginning." },
});
