// An owner's yes for the whole workspace. Without it, no assistant reads anything.
import { and, eq, exists } from "drizzle-orm";
import { defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";

defineErrors({
  assistant_off: { status: 403, what: "AI assistants are switched off for this workspace, so nothing was read.", next: "An owner can turn them on in Groundroot, under Your AI assistant." },
});

/** Its row in module_settings. No row means off. */
export const SWITCH = "assistant";
export const switchedOn = async (db: Db): Promise<boolean> => (await db.select({ on: moduleSettings.enabled }).from(moduleSettings).where(eq(moduleSettings.id, SWITCH)))[0]?.on === true;
/** The same, at the moment of a change. */
export const isOn = (db: Db) => exists(db.select({ id: moduleSettings.id }).from(moduleSettings).where(and(eq(moduleSettings.id, SWITCH), eq(moduleSettings.enabled, true))));
