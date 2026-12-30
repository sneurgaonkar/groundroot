// The door to every other tool. Code outside this folder uses only this file,
// tools.ts, settings.ts and types.ts, and never learns which platform is behind it.
import type { Db } from "../db/index.ts";
import { AppError } from "../core/errors.ts";
import type { AccessNote, Connector, RouteName, SourceRow, ToolKind } from "./types.ts";

export { openSettings, routeOf, sealSettings } from "./settings.ts";
export { TOOLS } from "./tools.ts";
export type { Connector, SourceRow, ToolKind } from "./types.ts";

export type ConnectorContext = { env: Env; db: Db; /** Where the person lands after signing in. */ returnTo?: string };
/** Tests pass their own, so nothing leaves the machine. */
export type OpenConnector = (context: ConnectorContext, source: SourceRow) => Promise<Connector>;

export const openConnector: OpenConnector = async () => {
  throw new AppError("not_found");
};

/** What Groundroot reads and who sees it, known before anything is connected. */
export function accessFor(_kind: ToolKind, _route: RouteName): AccessNote {
  return { reads: [], wider: null, passesThrough: [] };
}

/** Posts one of our own messages to the channel the owner picked. Returns false if no channel is set. */
export async function postNote(_context: ConnectorContext, _text: string): Promise<boolean> {
  return false;
}
