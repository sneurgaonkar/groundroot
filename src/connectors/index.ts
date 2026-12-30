// The door to every other tool. Code outside this folder uses only this file,
// tools.ts, settings.ts and types.ts, and never learns which platform is behind it.
import { and, eq, ne } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { sources } from "../db/schema.ts";
import { accessFor } from "./access.ts";
import { openCsv } from "./csv/index.ts";
import "./errors.ts";
import { analyticsReads } from "./google/analytics.ts";
import { searchReads } from "./google/search.ts";
import { directApi, directLine } from "./hubspot/direct.ts";
import { platformApi } from "./hubspot/platform.ts";
import { hubspotReads } from "./hubspot/read.ts";
import { platformLine } from "./platform/index.ts";
import { kindOf, openSettings, PLATFORM_ROUTE, routeOf } from "./settings.ts";
import { postMessage, slackReads } from "./slack/index.ts";
import type { Connector, ConnectionSettings, SourceRow } from "./types.ts";

export { accessFor } from "./access.ts";
export { sameStage } from "./hubspot/map.ts";
export { disconnectPlatform, platformView, savePlatformKey } from "./platform/index.ts";
export { openSettings, routeOf, sealSettings } from "./settings.ts";
export { TOOLS } from "./tools.ts";
export type { Connector, SourceRow, ToolKind } from "./types.ts";

export type ConnectorContext = {
  env: Env;
  db: Db;
  /** Where the owner lands after signing in to a tool: a full address in this app. Only connect() uses it. */
  returnTo?: string;
};
/** Tests pass their own, so nothing leaves the machine. */
export type OpenConnector = (context: ConnectorContext, source: SourceRow) => Promise<Connector>;

/** Route and settings come only from the given row, which may not be saved yet. */
export const openConnector: OpenConnector = async (context, source) => {
  const kind = kindOf(source);
  const route = routeOf(source);
  const settings = await openSettings(context.env, source);
  if (route === "direct" && kind === "hubspot") {
    return { ...directLine(settings), read: hubspotReads(context.db, directApi(settings)), describeAccess: () => accessFor(kind, route) };
  }
  if (route === "platform") {
    const { open, ...line } = platformLine(context, kind, settings);
    return { ...line, read: platformReads(context, kind, settings, { open, ...line }), describeAccess: () => accessFor(kind, route) };
  }
  if (route === "csv") return { ...(await openCsv(context, source)), describeAccess: () => accessFor(kind, route) };
  throw new AppError("not_found");
};

function platformReads({ db }: ConnectorContext, kind: string, settings: ConnectionSettings, line: ReturnType<typeof platformLine>): Connector["read"] {
  if (kind === "hubspot") return hubspotReads(db, platformApi(line));
  if (kind === "google_analytics") return analyticsReads(line, settings);
  if (kind === "search_console") return searchReads(line, settings);
  return slackReads(line);
}

/** Posts one of our own messages to the channel the owner picked. Returns false if no channel is set. */
export async function postNote(context: ConnectorContext, text: string): Promise<boolean> {
  const [source] = await context.db.select().from(sources).where(and(eq(sources.kind, "slack"), eq(sources.route, PLATFORM_ROUTE), ne(sources.status, "disconnected"))).limit(1);
  if (!source) return false;
  const settings = await openSettings(context.env, source);
  if (!settings.choice) return false;
  await postMessage(await platformLine(context, "slack", settings).open(), settings.choice.id, text);
  return true;
}
