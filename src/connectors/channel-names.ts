/** One vocabulary for channels, whatever a tool calls them, so that spend, visits and leads line up. In a file of its own, because every screen loads it. */
export const CHANNELS = ["LinkedIn", "Google Ads", "Other ads", "Organic search", "Organic social", "Email", "AI assistants", "Referral", "Direct", "Events", "Import", "Other"] as const;
export type Channel = (typeof CHANNELS)[number];
