// HubSpot with a service key that the owner pastes in. Nothing but the four
// requests below can leave, and all of them only read.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { TryAgain, type Connector, type ConnectionSettings } from "../types.ts";
import type { HubspotApi, HubspotObject, ListQuery } from "./read.ts";

// HubSpot names its versions by date, and supports each for at least 18 months.
const API = "https://api.hubapi.com";
const VERSION = "2026-09";
const pipelines = z.object({ results: z.array(z.object({ stages: z.array(z.object({ id: z.string(), label: z.string() })) })) });
const refusal = z.object({ policyName: z.string().optional() });

const OBJECTS: readonly HubspotObject[] = ["companies", "contacts", "deals"];

async function ask(settings: ConnectionSettings, object: HubspotObject, path: string, search?: object): Promise<unknown> {
  if (!settings.key) throw new AppError("hubspot_key_wrong");
  const { status, body, waitSeconds } = await send(`${API}${path}`, { method: search ? "POST" : "GET", key: settings.key, body: search });
  if (status === 200) return body;
  if (status === 401) throw new AppError("hubspot_key_wrong");
  if (status === 403) throw new AppError(`hubspot_needs_${object}`);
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
    async stages() {
      const { results } = expectShape(pipelines, await ask(settings, "deals", `/crm/pipelines/${VERSION}/deals`));
      return new Map(results.flatMap(({ stages }) => stages.map(({ id, label }) => [id, label.trim().slice(0, 500) || id] as const)));
    },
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
    async connect() {
      await check();
      return { next: "ready" };
    },
    status: () => stateOf(async () => {
      await check();
      return { state: "connected" };
    }),
    // Only HubSpot can end a service key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
