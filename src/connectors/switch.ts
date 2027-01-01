// The one place that saves how a source is connected. Every change is refused
// if someone else changed the source meanwhile, or if a sync is reading from it.
import { and, eq, exists, isNull, not, notExists, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { dailyMetrics, searchRows, settingsSnapshots, sources } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import type { ConnectorContext, OpenConnector } from "./index.ts";
import { NO_WRITES, openSettings, routeOf, sealSettings } from "./settings.ts";
import { forgetWeeks } from "../metrics/snapshots.ts";
import { forgetReports } from "../reports/saved.ts";
import { forgetPosition, isBusy, isDeleting } from "../sync/index.ts";
import { TOOLS } from "./tools.ts";
import type { ConnectionSettings, RouteName, SourceRow, ToolKind } from "./types.ts";

defineErrors({
  connection_changed: { status: 409, what: "This connection was changed a moment ago, perhaps by someone else, so we didn't save yours.", next: "Reload the page, look at how it is now, and try again." },
  connection_busy: { status: 409, what: "Groundroot is still loading or deleting data from this tool.", next: "Wait until that has finished, then try again. You can disconnect at any time." },
});

/** Text that differs each time it is sealed, so an unchanged value means that nobody saved anything since. */
const unchanged = (db: Db, source: SourceRow) => exists(db.select({ id: sources.id }).from(sources)
  .where(and(eq(sources.id, source.id), eq(sources.status, source.status), source.secretEncrypted === null ? isNull(sources.secretEncrypted) : eq(sources.secretEncrypted, source.secretEncrypted))));

type Save = {
  values?: Partial<Pick<SourceRow, "route" | "status" | "activityKinds" | "allowedActions" | "writesOn" | "writeSecretEncrypted">>;
  settings: ConnectionSettings;
  alongside: BatchItem<"sqlite">[];
  /** Refuse while a sync is running. */
  mustBeIdle?: boolean;
  /** Everything but disconnecting waits until a removal has finished. */
  evenWhileDeleting?: boolean;
  checks?: Record<string, SQL>;
};
/** Saves settings and status in one step with `alongside`, and returns the row as it is now. */
export async function saveSource({ env, db }: ConnectorContext, source: SourceRow, { values = {}, settings, alongside, mustBeIdle = false, evenWhileDeleting = false, checks = {} }: Save): Promise<SourceRow> {
  const changed = { ...values, secretEncrypted: await sealSettings(env, source.id, settings) };
  const busy = mustBeIdle ? isBusy(db, source.id) : isDeleting(db, source.id);
  await changeIf(db, { ...checks, connection_changed: unchanged(db, source), ...(!evenWhileDeleting && { connection_busy: not(busy) }) }, [
    db.update(sources).set(changed).where(eq(sources.id, source.id)),
    ...alongside,
  ]);
  return { ...source, ...changed };
}

/** Adds the one row a tool may have. A second request at the same moment is refused. */
export async function addSource({ env, db }: ConnectorContext, id: string, kind: ToolKind, route: RouteName, settings: ConnectionSettings, alongside: BatchItem<"sqlite">[], checks: Record<string, SQL> = {}): Promise<SourceRow> {
  const row = {
    id, kind, route, label: TOOLS[kind].title, status: "disconnected" as const,
    secretEncrypted: await sealSettings(env, id, settings), allowedActions: allowedActions(kind),
  };
  await changeIf(db, { ...checks, connection_changed: notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, kind))) }, [db.insert(sources).values(row), ...alongside]);
  return (await db.select().from(sources).where(eq(sources.id, id)))[0]!;
}
export const allowedActions = (kind: ToolKind): string[] => {
  const { objects, choice } = TOOLS[kind];
  return [...objects.map((object) => `${object}.page`), ...(objects.length > 0 ? ["count"] : []), ...(choice ? ["choices"] : [])];
};

/** The same source on another route or with other settings, without saving anything. */
export async function asIf(env: Env, source: SourceRow, route: RouteName, settings: ConnectionSettings): Promise<SourceRow> {
  return { ...source, route, secretEncrypted: await sealSettings(env, source.id, settings) };
}

/** For the end of an install: the tools where a key still works, which only the owner can end, by name. */
export async function keysLeftBehind({ env, db }: ConnectorContext): Promise<string[]> {
  const left: string[] = [];
  for (const source of await db.select().from(sources)) {
    if (!Object.hasOwn(TOOLS, source.kind)) continue; // the sample
    const settings = await openSettings(env, source).catch(async (error: unknown) => {
      await recordError(db, codeOf(error), "keysLeftBehind");
      return null;
    });
    // Of a key that can't be opened, or a sign-in at the service of old versions, we can't know that it has ended.
    if (settings === null || settings.key || settings.waiting || source.writeSecretEncrypted || routeOf(source) === "retired") left.push(TOOLS[source.kind as ToolKind].title);
  }
  return left;
}

type SwitchOptions = {
  alongside: BatchItem<"sqlite">[];
  openConnector: OpenConnector;
  /** The daily numbers saved so far are about another website, so they go in the same step. */
  otherSite?: boolean;
  /** The same records from another tool's connection. Everything is read again, and nothing that is here goes. */
  otherTool?: boolean;
  /** Everything is read again, which replaces the old split day by day. */
  otherWords?: boolean;
  checks?: Record<string, SQL>;
};
/**
 * Makes a route the one in use, once it is known to work. The data and its
 * history stay. If the old file can't be deleted just now, that is recorded,
 * and the next upload deletes it.
 */
export async function switchRoute(
  context: ConnectorContext,
  source: SourceRow,
  next: { route: RouteName; settings: ConnectionSettings },
  { alongside, openConnector, otherSite = false, otherWords = false, otherTool = false, checks }: SwitchOptions,
): Promise<SourceRow> {
  const { db } = context;
  const { pending: _pending, waiting: _waiting, key, ...settings } = next.settings;
  const before = routeOf(source);
  const moves = before !== next.route;
  // A place in one route's pages means nothing to another.
  const startOver = moves || otherSite || otherWords || otherTool;
  const old = moves && before === "csv" ? await openConnector(context, source) : null;
  const saved = await saveSource(context, source, {
    // The second key belongs to the account that was connected until now.
    values: { route: next.route, status: "connected", ...NO_WRITES },
    settings: next.route === "direct" ? { ...settings, key } : settings,
    mustBeIdle: startOver,
    checks,
    alongside: [
      ...(startOver ? [forgetPosition(db, source.id)] : []),
      ...(otherSite ? [db.delete(dailyMetrics).where(eq(dailyMetrics.sourceId, source.id)), db.delete(searchRows).where(eq(searchRows.sourceId, source.id)), db.delete(settingsSnapshots).where(eq(settingsSnapshots.sourceId, source.id))] : []),
      // The weeks saved so far were counted from the old site, or split by the old words.
      ...(otherSite || otherWords ? [forgetWeeks(db, source.id), forgetReports(db)] : []),
      ...alongside,
    ],
  });
  try {
    await old?.disconnect();
  } catch (error) {
    await recordError(db, "old_file_not_deleted", "switchRoute", codeOf(error));
  }
  return saved;
}

export async function findSource(db: Db, id: string | undefined): Promise<SourceRow & { kind: ToolKind }> {
  const [source] = id ? await db.select().from(sources).where(eq(sources.id, id)) : [];
  if (!source || source.route === "sample" || !Object.hasOwn(TOOLS, source.kind)) throw new AppError("not_found");
  return source as SourceRow & { kind: ToolKind };
}
