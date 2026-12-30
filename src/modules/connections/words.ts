import type { Connection, ToolShown } from "./output.ts";

export const isRunning = (connection: Connection | null): boolean => connection?.sync?.status === "running";

/** Where the owner deletes a key for good, after Groundroot has forgotten it. */
export const KEY_HOME: Partial<Record<ToolShown["kind"], string>> = {
  hubspot: "The key itself keeps working until you delete it in HubSpot, under Service keys.",
  google_analytics: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.",
  search_console: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.",
  slack: "The address itself keeps working until you remove the webhook in your Slack app.",
};

export function asRunning(tool: ToolShown): string {
  if (tool.connection!.state === "disconnected") return `Deleting the data from ${tool.title}.`;
  const done = tool.connection!.sync!.progress.filter((part) => part.done).map((part) => part.label);
  return `${tool.title} is loading.${done.length > 0 ? ` Done: ${done.join(", ")}.` : ""}`;
}
