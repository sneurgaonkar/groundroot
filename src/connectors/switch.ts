// Stands in for the version on area/connections-page, which replaces this file.
import { eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { sources } from "../db/schema.ts";
import type { ConnectorContext, OpenConnector } from "./index.ts";
import { routeInDatabase, sealSettings } from "./settings.ts";
import { TOOLS } from "./tools.ts";
import type { ConnectionSettings, RouteName, SourceRow, ToolKind } from "./types.ts";

/** Makes a route the one in use, together with `alongside`. The data and its history stay. */
export async function switchRoute(
  { env, db }: ConnectorContext, source: SourceRow, next: { route: RouteName; settings: ConnectionSettings },
  { alongside }: { alongside: BatchItem<"sqlite">[]; openConnector: OpenConnector },
): Promise<SourceRow> {
  const changed = { route: routeInDatabase(next.route), status: "connected" as const, secretEncrypted: await sealSettings(env, source.id, next.settings) };
  await db.batch([db.update(sources).set(changed).where(eq(sources.id, source.id)), ...alongside]);
  return { ...source, ...changed };
}

export async function findSource(db: Db, id: string | undefined): Promise<SourceRow & { kind: ToolKind }> {
  const [source] = id ? await db.select().from(sources).where(eq(sources.id, id)) : [];
  if (!source || source.route === "sample" || !Object.hasOwn(TOOLS, source.kind)) throw new AppError("not_found");
  return source as SourceRow & { kind: ToolKind };
}
