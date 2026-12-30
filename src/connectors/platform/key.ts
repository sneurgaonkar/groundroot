// The platform's own key. It sits in one row of `sources`, encrypted like any
// other key, with the few things that belong to it. This row is not a tool.
import type { BatchItem } from "drizzle-orm/batch";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { decryptText, encryptText } from "../../core/crypto.ts";
import { AppError } from "../../core/errors.ts";
import { sources } from "../../db/schema.ts";
import type { ConnectorContext } from "../index.ts";
import { PLATFORM_KIND, PLATFORM_ROUTE } from "../settings.ts";

// One row for the whole install, so saving twice can't make two.
const ROW_ID = "platform";
const CONTEXT = `source:${ROW_ID}`;

const saved = z.object({
  key: z.string(),
  /** Where tool calls go. null until the first tool is set up. */
  url: z.string().nullable(),
});
export type SavedKey = z.output<typeof saved>;

export async function readKey({ env, db }: ConnectorContext): Promise<SavedKey | null> {
  const [row] = await db.select({ secret: sources.secretEncrypted }).from(sources).where(eq(sources.id, ROW_ID));
  return row?.secret ? saved.parse(JSON.parse(await decryptText(env.ENCRYPTION_SECRET, CONTEXT, row.secret))) : null;
}

export async function needKey(context: ConnectorContext): Promise<SavedKey> {
  const key = await readKey(context);
  if (!key) throw new AppError("platform_key_missing");
  return key;
}

export async function hasKey({ db }: ConnectorContext): Promise<boolean> {
  return (await db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, ROW_ID), isNotNull(sources.secretEncrypted)))).length > 0;
}

/** `alongside` is saved in the same step, such as the line in the activity log. */
export async function writeKey({ env, db }: ConnectorContext, value: SavedKey | null, alongside: BatchItem<"sqlite">[] = []): Promise<void> {
  const secretEncrypted = value && await encryptText(env.ENCRYPTION_SECRET, CONTEXT, JSON.stringify(value));
  // "disconnected" on purpose: this row never syncs, so it must never count as late.
  const row: typeof sources.$inferInsert = { id: ROW_ID, kind: PLATFORM_KIND, route: PLATFORM_ROUTE, label: "Connection platform", status: "disconnected", allowedActions: [], secretEncrypted };
  await db.batch([db.insert(sources).values(row).onConflictDoUpdate({ target: sources.id, set: { secretEncrypted } }), ...alongside]);
}
