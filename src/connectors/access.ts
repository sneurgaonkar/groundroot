// What Groundroot reads, what the key would allow beyond that, and who the
// data passes through. The owner reads this before connecting anything.
import type { AccessNote, RouteName, ToolKind } from "./types.ts";

type Direct = { company: string; reads: string[]; wider: string; sees?: string };
const DIRECT: Partial<Record<ToolKind, Direct>> = {
  hubspot: {
    company: "HubSpot",
    reads: [
      "Companies: name, website domain, number of employees and industry",
      "Contacts: name, email, company, created date, qualified date, source and campaign",
      "Deals: name, company, stage, amount, dates, source, and earlier values of stage, amount and close date",
    ],
    wider: "Only what you tick when you make the key. To end the access for good, also delete the key in HubSpot.",
  },
  google_analytics: {
    company: "Google",
    reads: ["Visits and key actions per day and channel. Totals only, nothing about single visitors", "The names of your properties, so that you can pick one"],
    wider: "Whoever has the key can see every property that you let the service account into. As a Viewer it can change nothing. To end the access for good, also delete the key in Google Cloud.",
  },
  search_console: {
    company: "Google",
    reads: ["Clicks and views in Google search per day. Totals only, not the searches themselves", "The list of your websites, so that you can pick one"],
    wider: "Whoever has the key can see every website that you let the service account into. As a Restricted user it can change nothing. To end the access for good, also delete the key in Google Cloud.",
  },
  slack: {
    company: "Slack",
    reads: ["Nothing. It only posts its own notes, to the one channel you pick in Slack"],
    wider: "Whoever has the address can post to that one channel, and nothing else. To end that for good, also remove the webhook in your Slack app.",
    sees: "The notes. They never name a person.",
  },
};

export function accessFor(kind: ToolKind, route: RouteName): AccessNote {
  const cloudflare = { name: "Cloudflare", sees: "Everything, because your Groundroot and its data run in your own Cloudflare account." };
  const direct = DIRECT[kind];
  if (route === "csv" || !direct) return { reads: ["The columns you match in the files you upload. The other columns are deleted after the import"], wider: null, passesThrough: [cloudflare] };
  return { reads: direct.reads, wider: direct.wider, passesThrough: [cloudflare, { name: direct.company, sees: direct.sees ?? "The data is already there. It sees that Groundroot asks for it." }] };
}
