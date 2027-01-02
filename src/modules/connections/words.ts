import type { IconName } from "../../web/icons.tsx";
import { chatName, isChat } from "../../core/chat.ts";
import type { Connection, ToolShown } from "./output.ts";

type Kind = ToolShown["kind"];
/** A sign for what a tool is, and never its maker's logo. */
export const SIGN: Record<Kind, IconName> = {
  hubspot: "crm", salesforce: "crm", attio: "crm", pipedrive: "crm", other_crm: "file", bigquery: "warehouse", google_analytics: "website", search_console: "search", seo_files: "numbers",
  google_ads: "ads", ad_spend: "file", email_files: "file", stripe: "numbers", billing_files: "file", google_calendar: "calendar", outlook_calendar: "calendar", fireflies: "calls", fathom: "calls", zoom: "calls", granola: "calls", call_files: "file", intercom: "chat", zendesk: "chat", ticket_files: "file",
  slack: "chat", teams: "chat", slack_channels: "chat", posthog: "product", other_product: "file", openai: "ai", anthropic: "ai", perplexity: "ai",
};
/** The tools by what they are for, in the order that most people need them. */
export const GROUPS: readonly { title: string; kinds: readonly Kind[] }[] = [
  { title: "Customers and deals", kinds: ["hubspot", "salesforce", "attio", "pipedrive", "other_crm", "bigquery"] },
  { title: "Billing", kinds: ["stripe", "billing_files"] },
  { title: "Website and search", kinds: ["google_analytics", "search_console", "seo_files"] },
  { title: "Ads", kinds: ["google_ads", "ad_spend"] },
  { title: "Email", kinds: ["email_files"] },
  { title: "Calls and meetings", kinds: ["fireflies", "fathom", "zoom", "granola", "google_calendar", "outlook_calendar", "call_files"] },
  { title: "Support", kinds: ["intercom", "zendesk", "ticket_files"] },
  { title: "Your team's chat", kinds: ["slack", "teams", "slack_channels"] },
  { title: "Your product", kinds: ["posthog", "other_product"] },
  { title: "AI answers", kinds: ["openai", "anthropic", "perplexity"] },
];

export const isRunning = (connection: Connection | null): boolean => connection?.sync?.status === "running";

/** What someone picks once a key works, in this tool's words. */
export const choiceWords = ({ choice }: ToolShown) => (choice?.what === "channels"
  ? { label: "Channels", pick: "Pick the channels", change: "Change channels", left: "The key works. Pick the channels. Then post a notice in each, and reading starts." }
  : choice?.what === "calendars"
  ? { label: "Calendars", pick: "Add the calendars", change: "Change calendars", left: "The key works. Add the calendars, and loading starts." }
  : choice?.what === "account" ? { label: "Ad account", pick: "Pick the ad account", change: "Change ad account", left: "The key works. Pick the ad account, and loading starts." }
  : choice?.what === "steps"
  ? { label: "Steps", pick: "Set the steps", change: "Change the steps, or who counts", left: "The key works. Say what counts as a signup, and loading starts." }
  : choice?.what === "tables"
  ? { label: "Tables", pick: "Name the tables", change: "Change tables or columns", left: "The key works. Name the tables it may read, and loading starts." }
  : choice?.what === "model" ? { label: "Model", pick: "Pick the model", change: "Change model", left: "The key works. Pick the model, and then switch it on under AI answers." }
  : { label: "Website", pick: "Pick the website", change: `Change website${choice?.asksBrandWords ? " or names" : ""}`, left: "The key works. Pick the website, and loading starts." });

/** With a key, these read a Google Sheet in place of a file. */
export const readsSheets = (tool: Pick<ToolShown, "kind">): boolean => ["ad_spend", "other_crm", "seo_files", "other_product"].includes(tool.kind);

/** Its file has a fixed form, so nobody matches columns. */
export const readsCalendar = (tool: Pick<ToolShown, "kind">): boolean => ["google_calendar", "outlook_calendar"].includes(tool.kind);

/** The steps of connecting, in one or two words each. */
export function trailOf(tool: ToolShown, step: "paste" | "choose" | "sheet" | "file"): string[] {
  if (step === "file") return readsCalendar(tool) ? ["File", "Result"] : ["File", "Columns", "Result"];
  if (readsSheets(tool) && step !== "choose") return ["Key", "Sheet", "Columns"];
  if (!tool.choice) return [];
  return ["Key", tool.choice.what === "steps" ? "What counts" : choiceWords(tool).label, ...(tool.choice.what === "channels" ? ["Notice"] : [])];
}

/** What is picked from a list, in the middle of a sentence. */
export const picksWhat = ({ choice }: ToolShown): "ad account" | "model" | "website" => (choice?.what === "account" ? "ad account" : choice?.what === "model" ? "model" : "website");
export const withArticle = (what: string): string => `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`;

/** Its models are asked questions, and only their answers are kept. */
export const isAsked = (tool: Pick<ToolShown, "kind">): boolean => ["openai", "anthropic", "perplexity"].includes(tool.kind);
/** Slack and Teams only get notes. Everything else leaves data here. */
export const bringsData = (tool: Pick<ToolShown, "kind">): boolean => !isChat(tool.kind);
/** What someone pastes: an address for a tool that only gets notes, a link for a published calendar, and a key for the others. */
export const secretWord = (tool: Pick<ToolShown, "kind">): string => (isChat(tool.kind) ? "address" : tool.kind === "outlook_calendar" ? "link" : "key");
export const chatOf = ({ kind }: Pick<ToolShown, "kind">): string => (isChat(kind) ? chatName(kind) : "");
/** Files that people upload on the Voices page. Here they can only be deleted. */
export const isUploadedCalls = (tool: Pick<ToolShown, "kind">): boolean => tool.kind === "call_files";

/** Where the owner deletes a key for good, after Groundroot has forgotten it. */
export const KEY_HOME: Partial<Record<ToolShown["kind"], string>> = {
  hubspot: "The key itself keeps working until you delete it in HubSpot, under Service keys.",
  salesforce: "The app in Salesforce keeps working until you delete it there, under External Client App Manager. Also deactivate the integration user if nothing else uses it.",
  pipedrive: "The token itself keeps working. To end it, make a new one in Pipedrive, in Personal preferences under API. That also stops every other tool that uses this user's token.",
  stripe: "The key itself keeps working until you delete it in Stripe, on the API keys page.",
  attio: "The token itself keeps working until you delete it in Attio, in Workspace settings under Developers.",
  google_analytics: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.",
  search_console: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.",
  google_calendar: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account. Each person can also stop sharing in their calendar's settings.",
  outlook_calendar: "The link itself keeps working until the calendar is unpublished in Outlook, under Shared calendars.",
  google_ads: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account. You can also remove its address in Google Ads, under Access and security.",
  ...Object.fromEntries((["ad_spend", "other_crm", "seo_files", "other_product"] as const).map((kind) => [kind, "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account. You can also take its address off the sheet, under Share."])),
  fireflies: "The key itself keeps working until you delete it in Fireflies, under Developer settings.",
  fathom: "The key itself keeps working until you delete it in Fathom, under API Access.",
  zoom: "The app in Zoom keeps working until you deactivate or delete it there, in the App Marketplace.",
  granola: "The key itself keeps working until you delete it in Granola, under Workspace API keys.",
  intercom: "The token itself keeps working until you delete the app in Intercom's Developer Hub.",
  zendesk: "The OAuth client keeps working until you delete it in Zendesk's Admin Center, under OAuth clients.",
  bigquery: "The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.",
  posthog: "The key itself keeps working until you delete it in PostHog, under Personal API keys.",
  slack_channels: "The token itself keeps working until you delete the app in Slack.",
  openai: "The key itself keeps working until you delete it in your OpenAI account.",
  anthropic: "The key itself keeps working until you delete it in the Claude Console.",
  perplexity: "The key itself keeps working until you delete it in your Perplexity account.",
  slack: "The address itself keeps working until you remove the webhook in your Slack app.",
  teams: "The address itself keeps working until you delete the workflow in Teams.",
};

export function asRunning(tool: ToolShown): string {
  if (tool.connection!.state === "disconnected") return `Deleting the data from ${tool.title}.`;
  const done = tool.connection!.sync!.progress.filter((part) => part.done).map((part) => part.label);
  return `${tool.title} is loading.${done.length > 0 ? ` Done: ${done.join(", ")}.` : ""}`;
}
