// A source's saved key and choices, encrypted as one piece in its own row.
import { decryptText, encryptText } from "../core/crypto.ts";
import { connectionSettings, type ConnectionSettings, type RouteName, type SourceRow, type ToolKind } from "./types.ts";

/** The database keeps the platform's own name, which nothing outside this folder may use. */
export const PLATFORM_ROUTE = "corsair" satisfies SourceRow["route"];
/** The row that holds the platform's key. It is not a tool, so lists of tools leave it out. */
export const PLATFORM_KIND = "platform";

export const routeOf = (source: Pick<SourceRow, "route">): RouteName | "sample" => (source.route === PLATFORM_ROUTE ? "platform" : source.route);
export const routeInDatabase = (route: RouteName): SourceRow["route"] => (route === "platform" ? PLATFORM_ROUTE : route);
export const kindOf = (source: Pick<SourceRow, "kind">): ToolKind => source.kind as ToolKind;

const context = (sourceId: string) => `source:${sourceId}`;

export async function openSettings(env: Pick<Env, "ENCRYPTION_SECRET">, source: Pick<SourceRow, "id" | "secretEncrypted">): Promise<ConnectionSettings> {
  if (!source.secretEncrypted) return {};
  return connectionSettings.parse(JSON.parse(await decryptText(env.ENCRYPTION_SECRET, context(source.id), source.secretEncrypted)));
}

export const sealSettings = (env: Pick<Env, "ENCRYPTION_SECRET">, sourceId: string, settings: ConnectionSettings): Promise<string> =>
  encryptText(env.ENCRYPTION_SECRET, context(sourceId), JSON.stringify(connectionSettings.parse(settings)));
