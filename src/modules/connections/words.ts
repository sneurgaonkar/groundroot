import type { Connection, ToolShown } from "./output.ts";

export const isRunning = (connection: Connection | null): boolean => connection?.sync?.status === "running";

/** What the owner picks for this tool. */
export function siteWord(tool: ToolShown, atStart = false): string {
  const word = tool.uploads.length === 0 ? "channel" : "website";
  return atStart ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

export function asRunning(tool: ToolShown): string {
  if (tool.connection!.state === "disconnected") return `Deleting the data from ${tool.title}.`;
  const done = tool.connection!.sync!.progress.filter((part) => part.done).map((part) => part.label);
  return `${tool.title} is loading.${done.length > 0 ? ` Done: ${done.join(", ")}.` : ""}`;
}
