// What Groundroot reads, what the sign-in would allow beyond that, and who the
// data passes through. The owner reads this before connecting anything.
import { PLATFORM_NAME } from "./platform/index.ts";
import type { AccessNote, RouteName, ToolKind } from "./types.ts";

const READS: Record<ToolKind, string[]> = {
  hubspot: [
    "Companies: name, website domain, number of employees and industry",
    "Contacts: name, email, company, created date, qualified date, source and campaign",
    "Deals: name, company, owner's ID, stage, amount, dates, source, and earlier values of stage, amount, close date and owner",
  ],
  google_analytics: ["Visits and key actions per day and channel. Totals only, nothing about single visitors", "The names of your properties, so that you can pick one"],
  search_console: ["Clicks and views in Google search per day. Totals only, not the searches themselves", "The list of your websites, so that you can pick one"],
  ad_spend: ["The file you upload: spend and clicks per day, platform and campaign"],
  other_crm: ["The files you upload: companies, contacts and deals"],
  slack: ["The names of your channels, so that you can pick one", "It reads no messages. It posts its own notes to the one channel you pick"],
};

const PLATFORM_WIDER: Partial<Record<ToolKind, string>> = {
  hubspot: "HubSpot's sign-in page also asks for permission to edit contacts, companies and deals. Groundroot refuses every edit.",
  google_analytics: "Google's sign-in page also asks for permission to change your Google Analytics settings. Groundroot refuses every change.",
  search_console: "Google's sign-in page also asks for permission to add and remove websites in Search Console. Groundroot refuses every change.",
  slack: "Slack's sign-in page asks for much more, such as reading messages and files and managing channels. Groundroot refuses all of it. It can only list channels and post to the one you pick.",
};
const TOOL_COMPANY: Partial<Record<ToolKind, string>> = { hubspot: "HubSpot", google_analytics: "Google", search_console: "Google", slack: "Slack" };

export function accessFor(kind: ToolKind, route: RouteName): AccessNote {
  const cloudflare = { name: "Cloudflare", sees: "Everything, because your Groundroot and its data run in your own Cloudflare account." };
  const company = TOOL_COMPANY[kind];
  const reads = READS[kind];
  if (route === "csv" || !company) return { reads, wider: null, passesThrough: [cloudflare] };
  const tool = { name: company, sees: "The data is already there. It sees that Groundroot asks for it." };
  if (route === "direct") {
    return { reads, wider: `Only what you tick when you make the key. To end the access for good, also delete the key in ${company}.`, passesThrough: [cloudflare, tool] };
  }
  return {
    reads,
    wider: `${PLATFORM_WIDER[kind] ?? ""} After you disconnect here, also remove ${PLATFORM_NAME} from the connected apps in ${company}, which ends the permission there.`.trim(),
    passesThrough: [cloudflare, tool, { name: PLATFORM_NAME, sees: kind === "slack" ? "Your Slack sign-in, your channel names and the notes. It may keep a copy." : `Your ${company} sign-in and all the data above on its way through. It may keep a copy.` }],
  };
}
