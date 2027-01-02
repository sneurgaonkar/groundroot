// HubSpot with a service key that the owner pastes in. All requests only read.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { MissingRight, TryAgain, type Connector, type ConnectionSettings } from "../types.ts";
import { ROLE_FIELD } from "./map.ts";
import type { HubspotApi, HubspotObject, ListQuery } from "./read.ts";

// HubSpot names its versions by date, and supports each for at least 18 months.
const API = "https://api.hubapi.com";
const VERSION = "2026-09";
const refusal = z.object({ policyName: z.string().optional() });

const OBJECTS: readonly HubspotObject[] = ["companies", "contacts", "deals"];

/**
 * `object` is what the key must be allowed to read. null: Groundroot can do without the answer.
 * `partly` also lets through an answer that names errors for some records. The caller has to look at those.
 */
async function ask(settings: ConnectionSettings, object: HubspotObject | null, path: string, search?: object, partly = false): Promise<unknown> {
  if (!settings.key) throw new AppError("hubspot_key_wrong");
  const { status, body, waitSeconds } = await send("hubspot", `${API}${path}`, { method: search ? "POST" : "GET", key: settings.key, ...(search && { body: search }) });
  if (status === 200 || (partly && status === 207)) return body;
  if (status === 401) throw new AppError("hubspot_key_wrong");
  if (status === 403) throw object ? new AppError(`hubspot_needs_${object}`) : new MissingRight();
  const problem = refusal.safeParse(body);
  if (status === 429 && problem.success && problem.data.policyName === "DAILY") throw new AppError("tool_daily_limit");
  // 423 is a short lock, and 477 means that HubSpot is moving the account: https://developers.hubspot.com/docs/api-reference/error-handling
  if (status === 423 || status === 477) throw new TryAgain("tool_unavailable", waitSeconds);
  throwIfBusy(status, waitSeconds);
  throw new AppError("tool_refused");
}

export function directApi(settings: ConnectionSettings): HubspotApi {
  return {
    list: (object, query) => ask(settings, object, `/crm/objects/${VERSION}/${object}?${toQuery(query)}`),
    search: (object) => ask(settings, object, `/crm/objects/${VERSION}/${object}/search`, { limit: 1, properties: ["hs_object_id"], filterGroups: [] }),
    newContacts: (question) => ask(settings, "contacts", `/crm/objects/${VERSION}/contacts/search`, question),
    // A contact that was deleted meanwhile is named as an error beside the others.
    roles: (ids) => ask(settings, "contacts", `/crm/objects/${VERSION}/contacts/batch/read`, { properties: [ROLE_FIELD], inputs: ids.map((id) => ({ id })) }, true),
    fields: (object) => ask(settings, object, `/crm/properties/${VERSION}/${object}`),
    pipelines: () => ask(settings, "deals", `/crm/pipelines/${VERSION}/deals`),
    owners: (query) => ask(settings, null, `/crm/owners/${VERSION}?${new URLSearchParams(query)}`),
    // Forms have no dated version yet. HubSpot supports this older one until September 2027.
    forms: (query) => ask(settings, null, `/marketing/v3/forms?${new URLSearchParams(query)}`),
    activity: (kind, question) => ask(settings, null, `/crm/objects/${VERSION}/${kind}/search`, question),
    texts: (kind, properties, ids) => ask(settings, null, `/crm/objects/${VERSION}/${kind}/batch/read`, { properties, inputs: ids.map((id) => ({ id })) }, true),
    links: (kind, to, ids) => ask(settings, null, `/crm/associations/${VERSION}/${kind}/${to}/batch/read`, { inputs: ids.map((id) => ({ id })) }, true),
  };
}

function toQuery(query: ListQuery): string {
  const params = new URLSearchParams({ limit: String(query.limit), properties: query.properties.join(",") });
  if (query.after) params.set("after", query.after);
  if (query.propertiesWithHistory) params.set("propertiesWithHistory", query.propertiesWithHistory.join(","));
  if (query.associations) params.set("associations", query.associations.join(","));
  return params.toString();
}

export function directLine(settings: ConnectionSettings): Pick<Connector, "connect" | "status" | "disconnect"> {
  const api = directApi(settings);
  /** One record of each kind, so a missing permission shows now and not in tonight's sync. */
  const check = async () => {
    for (const object of OBJECTS) await api.list(object, { limit: 1, properties: [] });
  };
  return {
    connect: check,
    status: () => stateOf(check),
    // Only HubSpot can end a service key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
