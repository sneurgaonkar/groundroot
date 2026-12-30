import { callTool } from "../platform/call.ts";
import type { PlatformLine } from "../platform/index.ts";
import type { HubspotApi } from "./read.ts";

const COUNTS = { companies: ["companies.getRecentlyCreated", { count: 1 }], contacts: ["contacts.search", { limit: 1 }], deals: ["deals.search", { limit: 1 }] } as const;

export function platformApi(line: PlatformLine): HubspotApi {
  return {
    list: async (object, query) => callTool(await line.open(), `${object}.getMany`, query),
    search: async (object) => callTool(await line.open(), COUNTS[object][0], COUNTS[object][1]),
    // The platform has no way to ask for stage names. HubSpot's own stages get
    // their usual names, and a stage the owner made shows as "Stage 123456".
    stages: async () => null,
  };
}
