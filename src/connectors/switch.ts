// The one place that saves how a source is connected. Every change is refused
// if someone else changed the source meanwhile, or if a sync is reading from it.
import { and, eq, exists, isNull, not, notExists, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { dailyMetrics, sources } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import type { ConnectorContext, OpenConnector } from "./index.ts";
import { openSettings, routeInDatabase, routeOf, sealSettings } from "./settings.ts";
import { forgetWeeks } from "../metrics/snapshots.ts";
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
  values?: Partial<Pick<SourceRow, "route" | "status">>;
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
    id, kind, route: routeInDatabase(route), label: TOOLS[kind].title, status: "disconnected" as const,
    secretEncrypted: await sealSettings(env, id, settings), allowedActions: allowedActions(kind),
  };
  await changeIf(db, { ...checks, connection_changed: notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, kind))) }, [db.insert(sources).values(row), ...alongside]);
  return (await db.select().from(sources).where(eq(sources.id, id)))[0]!;
}
const allowedActions = (kind: ToolKind): string[] => {
  const { objects, choice } = TOOLS[kind];
  return [...objects.map((object) => `${object}.page`), ...(objects.length > 0 ? ["count"] : []), ...(choice ? ["choices"] : [])];
};

/** The same source on another route or with other settings, without saving anything. */
export async function asIf(env: Env, source: SourceRow, route: RouteName, settings: ConnectionSettings): Promise<SourceRow> {
  return { ...source, route: routeInDatabase(route), secretEncrypted: await sealSettings(env, source.id, settings) };
}

/** Ends what the platform still holds for a source. Its name there is forgotten only once that worked. */
export async function endPlatformAccess(context: ConnectorContext, source: SourceRow, openConnector: OpenConnector): Promise<SourceRow> {
  const { tenant, ...rest } = await openSettings(context.env, source);
  if (!tenant) return source;
  await (await openConnector(context, await asIf(context.env, source, "platform", { tenant }))).disconnect();
  return saveSource(context, source, { settings: rest, evenWhileDeleting: true, alongside: [] });
}

/** For the end of an install. Returns the tools whose access could not be ended from here, by name. */
export async function endAllAccess(context: ConnectorContext, openConnector: OpenConnector): Promise<string[]> {
  const left: string[] = [];
  for (const source of await context.db.select().from(sources)) {
    if (!Object.hasOwn(TOOLS, source.kind)) continue; // the sample, or the platform itself
    const { title } = TOOLS[source.kind as ToolKind];
    try {
      const { key } = await openSettings(context.env, source);
      await endPlatformAccess(context, source, openConnector);
      if (key) left.push(title); // the owner made this key at the tool, and only they can delete it there
    } catch (error) {
      await recordError(context.db, "old_access_not_ended", "endAllAccess", codeOf(error));
      left.push(title);
    }
  }
  return left;
}

type SwitchOptions = {
  alongside: BatchItem<"sqlite">[];
  openConnector: OpenConnector;
  /** The daily numbers saved so far are about another website, so they go in the same step. */
  otherSite?: boolean;
  /** Everything is read again, which replaces the old split day by day. */
  otherWords?: boolean;
  checks?: Record<string, SQL>;
};
/**
 * Makes a route the one in use, once it is known to work. The data and its
 * history stay. If the old way in can't be ended just now, that is recorded,
 * and disconnecting later tries again.
 */
export async function switchRoute(
  context: ConnectorContext,
  source: SourceRow,
  next: { route: RouteName; settings: ConnectionSettings },
  { alongside, openConnector, otherSite = false, otherWords = false, checks }: SwitchOptions,
): Promise<SourceRow> {
  const { db } = context;
  const { pending: _pending, key, ...settings } = next.settings;
  const before = routeOf(source);
  const moves = before !== next.route;
  // A place in one route's pages means nothing to another.
  const startOver = moves || otherSite || otherWords;
  const old = moves && before === "csv" ? await openConnector(context, source) : null;
  const saved = await saveSource(context, source, {
    values: { route: routeInDatabase(next.route), status: "connected" },
    settings: next.route === "direct" ? { ...settings, key } : settings,
    mustBeIdle: startOver,
    checks,
    alongside: [
      ...(startOver ? [forgetPosition(db, source.id)] : []),
      ...(otherSite ? [db.delete(dailyMetrics).where(eq(dailyMetrics.sourceId, source.id))] : []),
      // The weeks saved so far were counted from the old site, or split by the old words.
      ...(otherSite || otherWords ? [forgetWeeks(db, source.id)] : []),
      ...alongside,
    ],
  });
  if (!moves) return saved;
  try {
    await old?.disconnect();
    return next.route === "platform" ? saved : await endPlatformAccess(context, saved, openConnector);
  } catch (error) {
    await recordError(db, "old_access_not_ended", "switchRoute", codeOf(error));
    return saved;
  }
}

export async function findSource(db: Db, id: string | undefined): Promise<SourceRow & { kind: ToolKind }> {
  const [source] = id ? await db.select().from(sources).where(eq(sources.id, id)) : [];
  if (!source || source.route === "sample" || !Object.hasOwn(TOOLS, source.kind)) throw new AppError("not_found");
  return source as SourceRow & { kind: ToolKind };
}
