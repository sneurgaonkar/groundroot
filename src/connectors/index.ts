// The door to every other tool. Code outside this folder uses only this file,
// tools.ts, settings.ts and types.ts.
import { and, eq } from "drizzle-orm";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { sources } from "../db/schema.ts";
import { accessFor } from "./access.ts";
import { answersConnector } from "./answers/index.ts";
import { openCsv } from "./csv/index.ts";
import "./errors.ts";
import { tidyAttioKey } from "./attio/key.ts";
import { attioConnector } from "./attio/read.ts";
import { tidyPipedriveKey } from "./pipedrive/key.ts";
import { pipedriveConnector } from "./pipedrive/read.ts";
import { tidyStripeKey } from "./stripe/key.ts";
import { stripeConnector } from "./stripe/read.ts";
import { fathomConnector } from "./fathom/index.ts";
import { firefliesConnector } from "./fireflies/index.ts";
import { granolaConnector } from "./granola/index.ts";
import { intercomConnector } from "./intercom/index.ts";
import { tidyIntercomKey } from "./intercom/key.ts";
import { googleConnector } from "./google/index.ts";
import type { GoogleKind } from "./google/call.ts";
import { accountEmail, tidyGoogleKey } from "./google/key.ts";
import { directApi, directLine } from "./hubspot/direct.ts";
import { hubspotReads } from "./hubspot/read.ts";
import { accountOf } from "./hubspot/links.ts";
import { tidySalesforceKey } from "./salesforce/key.ts";
import { salesforceConnector } from "./salesforce/read.ts";
import { kindOf, openSettings, routeOf, sealSettings } from "./settings.ts";
import { getWorkspace } from "../core/settings.ts";
import { savedRules } from "../signups/shape.ts";
import { pickerFor } from "../current/pick.ts";
import { outlookConnector, tidyCalendarLinks } from "./outlook/index.ts";
import { channelsConnector, tidySlackToken } from "./slack-channels/index.ts";
import { posthogConnector } from "./posthog/index.ts";
import { tidyPosthogKey } from "./posthog/key.ts";
import { slackConnector, tidySlackAddress } from "./slack/index.ts";
import { sheetConnector } from "./sheets/index.ts";
import { teamsConnector, tidyTeamsAddress } from "./teams/index.ts";
import { readSyncRules } from "./sync-rules.ts";
import { TOOLS } from "./tools.ts";
import { zendeskConnector } from "./zendesk/index.ts";
import { tidyZendeskKey } from "./zendesk/key.ts";
import { zoomConnector } from "./zoom/index.ts";
import { tidyZoomKey } from "./zoom/key.ts";
import { bigquery, projectOf } from "./warehouse/bigquery.ts";
import { warehouseConnector } from "./warehouse/index.ts";
import { isAnswerKind, type Connector, type ConnectionSettings, type SourceRow, type ToolKind } from "./types.ts";

export { accessFor } from "./access.ts";
export { sameStage } from "./hubspot/map.ts";
export { retireOldConnections } from "./retired.ts";
export { recordLink } from "./hubspot/links.ts";
export { canPickPlace, channelsForNotes, checkTeammate, connectedChat, postNote, postToChannel, postToTeammate, wasTaken } from "./notes.ts";
export { NO_WRITES, openSettings, routeOf, sealSettings } from "./settings.ts";
export { ACTIVITY_WORDS, TOOLS } from "./tools.ts";
export { ACTIVITY_KINDS, ANSWER_KINDS, CALENDAR_KINDS, isAnswerKind, TEXT_KINDS, textFlag, type TextKind } from "./types.ts";
export { askProvider, MOST_SEARCHES, MOST_TOKENS_OUT, STOPS_ASKING, type Said } from "./answers/index.ts";
export type { AnswerKind, Connector, SourceRow, ToolKind } from "./types.ts";

export type ConnectorContext = { env: Env; db: Db };
/** Tests pass their own, so nothing leaves the machine. */
export type OpenConnector = (context: ConnectorContext, source: SourceRow) => Promise<Connector>;

/** Route and settings come only from the given row, which may not be saved yet. */
export const openConnector: OpenConnector = async (context, source) => {
  const kind = kindOf(source);
  const route = routeOf(source);
  if (route === "retired") throw new AppError("connection_retired");
  const describeAccess = () => accessFor(kind, route === "direct" ? "direct" : "csv");
  // Uploaded calls are saved at once, so there is nothing to read from later.
  if (route === "csv" && TOOLS[kind].uploads.length > 0) return { ...(await openCsv(context, source)), describeAccess };
  if (route === "direct") return { ...direct(context, kind, await openSettings(context.env, source), source), describeAccess };
  throw new AppError("not_found");
};

function direct(context: ConnectorContext, kind: ToolKind, settings: ConnectionSettings, source: SourceRow): Omit<Connector, "describeAccess"> {
  const { db } = context;
  if (TOOLS[kind].sheet) return sheetConnector(context, { id: source.id, kind }, settings);
  if (kind === "hubspot") return { ...directLine(settings), read: hubspotReads(db, directApi(settings), readSyncRules(source.syncRulesJson)) };
  if (kind === "salesforce") return salesforceConnector(db, settings, undefined, readSyncRules(source.syncRulesJson));
  if (kind === "attio") return attioConnector(db, settings, source.id, readSyncRules(source.syncRulesJson));
  if (kind === "pipedrive") return pipedriveConnector(db, settings, source.id, readSyncRules(source.syncRulesJson));
  if (kind === "stripe") return stripeConnector(db, settings);
  if (GOOGLE.includes(kind)) return googleConnector(kind as GoogleKind, settings);
  if (kind === "fireflies") return firefliesConnector(settings);
  if (kind === "fathom") return fathomConnector(settings);
  if (kind === "zoom") return zoomConnector(settings);
  if (kind === "intercom") return intercomConnector(settings);
  if (kind === "zendesk") return zendeskConnector(settings);
  if (kind === "granola") return granolaConnector(settings);
  if (isAnswerKind(kind)) return answersConnector(kind, settings);
  if (kind === "slack") return slackConnector(settings);
  if (kind === "outlook_calendar") return outlookConnector(settings);
  if (kind === "teams") return teamsConnector(settings);
  if (kind === "slack_channels") return channelsConnector(settings, () => pickerFor(db));
  if (kind === "posthog") return posthogConnector(settings, async () => { const { signupRulesJson, timeZone } = await getWorkspace(db); return { rules: savedRules(signupRulesJson), zone: timeZone }; });
  if (kind === "bigquery") return warehouseConnector(settings, bigquery(settings.key), () => getWorkspace(db));
  throw new AppError("not_found");
}

const GOOGLE: readonly ToolKind[] = ["google_analytics", "search_console", "google_calendar", "google_ads"] satisfies GoogleKind[];
/** One Google key can serve every one of these. */
const GOOGLE_KEYS: readonly ToolKind[] = [...GOOGLE, ...Object.values(TOOLS).filter((tool) => tool.sheet).map((tool) => tool.kind)];
/** Checks the form of a pasted key and keeps only what is needed of it. Whether it works is for connect() to find out. */
export const tidyKey = (kind: ToolKind, pasted: string, address?: string, clientId?: string): string =>
  GOOGLE_KEYS.includes(kind) ? tidyGoogleKey(pasted) : kind === "slack" ? tidySlackAddress(pasted) : kind === "teams" ? tidyTeamsAddress(pasted) : kind === "outlook_calendar" ? tidyCalendarLinks(pasted) : kind === "slack_channels" ? tidySlackToken(pasted) : kind === "posthog" ? tidyPosthogKey(pasted, address) : kind === "salesforce" ? tidySalesforceKey(pasted, address, clientId) : kind === "attio" ? tidyAttioKey(pasted) : kind === "stripe" ? tidyStripeKey(pasted) : kind === "pipedrive" ? tidyPipedriveKey(pasted, address) : kind === "zoom" ? tidyZoomKey(pasted, address, clientId) : kind === "intercom" ? tidyIntercomKey(pasted, address) : kind === "zendesk" ? tidyZendeskKey(pasted, address, clientId) : kind === "bigquery" ? tidyWarehouseKey(pasted) : pasted.trim();
/** The same file from Google, whose address also has to name the project that pays. */
function tidyWarehouseKey(pasted: string): string {
  const key = tidyGoogleKey(pasted);
  projectOf(key);
  return key;
}
/** The tools that may already have a key which works here too: one Google key can serve every Google tool. */
export const sharesKeyWith = (kind: ToolKind): ToolKind[] => (GOOGLE_KEYS.includes(kind) ? GOOGLE_KEYS.filter((other) => other !== kind) : []);
/** The address that a key signs in as, which the owner lets in at the tool. null for tools that don't work that way. */
export const keyEmail = (kind: ToolKind, { waiting, key }: ConnectionSettings): string | null => (GOOGLE_KEYS.includes(kind) || kind === "bigquery" ? accountEmail(waiting?.key ?? key) : null);

/** Notes where people find this account's records in the tool, so that a page can link to them. It asks the tool only once. */
export async function rememberAccount({ env, db }: ConnectorContext, source: SourceRow): Promise<void> {
  if (source.kind !== "hubspot" || source.route !== "direct" || source.status !== "connected" || !source.secretEncrypted) return;
  const settings = await openSettings(env, source);
  if (settings.webAddress) return;
  const api = directApi(settings);
  for (const object of ["deals", "contacts", "companies"] as const) {
    const webAddress = accountOf(await api.list(object, { limit: 1, properties: [] }));
    if (!webAddress) continue;
    // Unless someone changed the connection meanwhile.
    await db.update(sources).set({ secretEncrypted: await sealSettings(env, source.id, { ...settings, webAddress }) }).where(and(eq(sources.id, source.id), eq(sources.secretEncrypted, source.secretEncrypted)));
    return;
  }
}
