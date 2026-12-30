// Everything Groundroot may do in a tool through the platform. The platform's
// sign-in allows far more than this, so this list is what keeps us to reading.
import { AppError } from "../../core/errors.ts";

export type PluginId = "hubspot" | "googleanalytics" | "googlesearchconsole" | "slack";

const READS: Record<PluginId, readonly string[]> = {
  // Companies have no search of their own here. "Recently created" is one, and it gives the total.
  hubspot: ["companies.getMany", "contacts.getMany", "deals.getMany", "contacts.search", "deals.search", "companies.getRecentlyCreated"],
  googleanalytics: ["accounts.listSummaries", "reports.run"],
  googlesearchconsole: ["sites.list", "searchanalytics.query"],
  slack: ["channels.list"],
};

/** What a call is for. A note names the one channel that the owner picked. */
export type Purpose = "read" | { noteTo: string };

/** Asked right before every call leaves. */
export function checkAllowed(plugin: PluginId, operation: string, args: Record<string, unknown>, purpose: Purpose): void {
  const allowed = purpose === "read"
    ? READS[plugin].includes(operation)
    : plugin === "slack" && operation === "messages.post" && args.channel === purpose.noteTo;
  if (!allowed) throw new AppError("tool_action_refused");
}
