// Stand-ins for parts that other areas write. The names and shapes are agreed.
// The lead points the imports at the real ones when the areas are joined.
import { and, desc, eq, exists, gt, inArray, or, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { platformView as platformShape, syncView } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { jobs, sources, syncCursors, syncRuns } from "../db/schema.ts";
import type { ConnectorContext } from "./index.ts";
import { PLATFORM_KIND } from "./settings.ts";
import { TOOLS } from "./tools.ts";
import type { ToolKind } from "./types.ts";

// --- src/connectors/index.ts, by "tools" ---

/** Checks the key, then saves it together with `alongside`. */
export async function savePlatformKey(_context: ConnectorContext, _key: string, _alongside: BatchItem<"sqlite">[] = []): Promise<void> {
  throw new AppError("not_found");
}

export async function platformView({ db }: ConnectorContext): Promise<z.output<typeof platformShape>> {
  const rows = await db.select({ id: sources.id }).from(sources).where(eq(sources.kind, PLATFORM_KIND)).limit(1);
  return { name: "Corsair", saved: rows.length > 0, why: "It holds the sign-ins, so you don't have to register an app with each tool.", steps: ["Open a free account.", "Copy your key."], link: "https://corsair.dev" };
}

// --- src/sync/index.ts, by "sync" ---

const locked = (db: Db, names: string[], now: Date): SQL =>
  exists(db.select({ id: jobs.id }).from(jobs).where(and(or(...names.map((name) => eq(jobs.name, name))), gt(jobs.lockedUntil, now))));
export const isDeleting = (db: Db, sourceId: string, now = new Date()): SQL => locked(db, [`delete:${sourceId}`], now);
/** True in SQL while a sync or a removal is running for this source. */
export const isBusy = (db: Db, sourceId: string, now = new Date()): SQL => locked(db, [`sync:${sourceId}`, `delete:${sourceId}`], now);

/** A statement that hasn't run, so that it can go in a batch. */
export const forgetPosition = (db: Db, sourceId: string) => db.delete(syncCursors).where(eq(syncCursors.sourceId, sourceId));

/** The code of the last failure, by source id. */
export async function lastSyncErrors(db: Db, sourceIds: string[]): Promise<Map<string, string>> {
  if (sourceIds.length === 0) return new Map();
  const rows = await db.select({ name: jobs.name, code: jobs.lastErrorCode }).from(jobs).where(inArray(jobs.name, sourceIds.map((id) => `sync:${id}`)));
  return new Map(rows.flatMap(({ name, code }) => (code ? [[name.slice("sync:".length), code] as const] : [])));
}

type SyncView = z.output<typeof syncView>;
const LABELS = { companies: "Companies", contacts: "Contacts", deals: "Deals", days: "Daily numbers" } as const;
/** The newest run of each source, by source id. */
export async function latestSyncs(db: Db, sourceIds: string[]): Promise<Map<string, SyncView>> {
  const found = new Map<string, SyncView>();
  if (sourceIds.length === 0) return found;
  const [kinds, runs] = await db.batch([
    db.select({ id: sources.id, kind: sources.kind }).from(sources).where(inArray(sources.id, sourceIds)),
    db.select().from(syncRuns).where(inArray(syncRuns.sourceId, sourceIds)).orderBy(desc(syncRuns.started)).limit(200),
  ]);
  for (const run of runs) {
    if (found.has(run.sourceId)) continue;
    const { objects } = TOOLS[kinds.find((source) => source.id === run.sourceId)!.kind as ToolKind];
    found.set(run.sourceId, {
      id: run.id, status: run.status, started: run.started.toISOString(), finished: run.finished?.toISOString() ?? null,
      rowsIn: run.rowsIn, rowsSkipped: run.rowsSkipped, missing: run.errorPlain,
      progress: objects.map((object) => ({ object, label: LABELS[object], done: run.status !== "running" })),
    });
  }
  return found;
}
