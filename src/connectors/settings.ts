// A source's saved key and choices, encrypted as one piece in its own row.
import { decryptText, encryptText } from "../core/crypto.ts";
import { connectionSettings, type ConnectionSettings, type RouteName, type SourceRow, type ToolKind } from "./types.ts";

/**
 * The label on connections made through the sign-in service that early versions
 * used. Nothing can be read that way any more. See retired.ts.
 */
export const RETIRED_ROUTE = "corsair" satisfies SourceRow["route"];
/** The row that held the key to that service. It was never a tool. */
export const RETIRED_KEY_KIND = "platform";

export const routeOf = (source: Pick<SourceRow, "route">): RouteName | "sample" | "retired" => (source.route === RETIRED_ROUTE ? "retired" : source.route);
export const kindOf = (source: Pick<SourceRow, "kind">): ToolKind => source.kind as ToolKind;

const context = (sourceId: string) => `source:${sourceId}`;
type Secrets = Pick<Env, "ENCRYPTION_SECRET">;

/** Takes away the second key, the one that Clean-up may change records with. Whatever changes about a connection, this goes with it, and the owner turns it on again. */
export const NO_WRITES = { writesOn: false, writeSecretEncrypted: null } as const;

/** Everything this version doesn't know is left out. `outdated` says whether there was any. */
export async function readSettings(env: Secrets, source: Pick<SourceRow, "id" | "secretEncrypted">): Promise<{ settings: ConnectionSettings; outdated: boolean }> {
  if (!source.secretEncrypted) return { settings: {}, outdated: false };
  const text = await decryptText(env.ENCRYPTION_SECRET, context(source.id), source.secretEncrypted);
  const settings = connectionSettings.parse(JSON.parse(text));
  return { settings, outdated: JSON.stringify(settings) !== text };
}
export const openSettings = async (env: Secrets, source: Pick<SourceRow, "id" | "secretEncrypted">): Promise<ConnectionSettings> => (await readSettings(env, source)).settings;

export const sealSettings = (env: Secrets, sourceId: string, settings: ConnectionSettings): Promise<string> =>
  encryptText(env.ENCRYPTION_SECRET, context(sourceId), JSON.stringify(connectionSettings.parse(settings)));
