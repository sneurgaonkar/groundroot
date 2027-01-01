// One name for each channel, whichever way it arrives. A connection and a file
// must agree, or changing the route would split a channel's history in two.
import { CHANNELS, type Channel } from "./tools.ts";

/** Cut short, because the text comes from outside and the rules below would be slow on a very long one. */
const words = (text: string) => text.slice(0, 200).toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();
const KNOWN = new Map(CHANNELS.map((channel) => [words(channel), channel]));

/** The first rule that fits wins. "Paid" is only an ad when nothing says it was free. */
const RULES: [RegExp, Channel][] = [
  [/\bimport(ed|s)?\b/, "Import"],
  [/\borganic (social|video)\b/, "Organic social"],
  [/\borganic\b|\bseo\b/, "Organic search"],
  [/\b(paid|sponsored|ads?|cpc|ppc)\b.*\blinkedin\b|\blinkedin\b/, "LinkedIn"],
  [/\b(bing|microsoft|meta|facebook|instagram|tiktok|reddit|twitter|youtube) ads?\b/, "Other ads"],
  [/\bpaid (search|shopping)\b|\bcross network\b|\bad ?words\b|\bgoogle\b.*\b(ads?|cpc|ppc|paid)\b|\b(paid|cpc|ppc)\b.*\bgoogle\b/, "Google Ads"],
  [/\b(paid|sponsored|ads?|cpc|ppc|display)\b/, "Other ads"],
  [/\be ?mail\b|\bnewsletter\b/, "Email"],
  [/\breferrals?\b|\breferred\b|\bai assistants?\b/, "Referral"],
  [/^\(?direct\)?( traffic)?( \/ \(none\))?$/, "Direct"],
  [/\b(events?|webinars?|conferences?|trade ?shows?)\b/, "Events"],
  [/\b(social|facebook|instagram|twitter|tiktok|youtube)\b/, "Organic social"],
  [/\bsearch\b|^google$/, "Organic search"],
];

/** null for an empty value. Words we don't know become "Other". */
export function channelOf(name: string | null): Channel | null {
  const text = words(name ?? "");
  if (!text) return null;
  return KNOWN.get(text) ?? RULES.find(([rule]) => rule.test(text))?.[1] ?? "Other";
}

/**
 * For a CRM's source, which names the network of a paid social contact in a
 * second field. Without it, LinkedIn's leads would land apart from its spend.
 */
export const channelFrom = (source: string | null, detail: string | null): Channel | null =>
  channelOf(source && detail && words(source) === "paid social" ? `${source} ${detail}` : source);

const PLATFORMS: [RegExp, string][] = [
  [/linked ?in/, "linkedin_ads"],
  [/google|ad ?words|youtube/, "google_ads"],
  [/\bmeta\b|facebook|instagram/, "meta_ads"],
  [/microsoft|\bbing\b/, "microsoft_ads"],
  [/reddit/, "reddit_ads"],
  [/tik ?tok/, "tiktok_ads"],
  [/^(x|twitter)( ads)?$/, "x_ads"],
];

/** What people call a platform, from its name in the daily numbers: "Meta Ads" for "meta_ads". */
export const adName = (source: string): string => ({ linkedin_ads: "LinkedIn Ads", tiktok_ads: "TikTok Ads" })[source] ?? source.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/** Names that aren't written as plain words. */
const MAIL_NAMES: Record<string, string> = { activecampaign: "ActiveCampaign", hubspot: "HubSpot", mailerlite: "MailerLite", sendgrid: "SendGrid", getresponse: "GetResponse" };
/** What people call an email tool, from its name in the daily numbers. */
export const mailName = (source: string): string => MAIL_NAMES[source] ?? source.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/** Letters and digits only, with "_" between the words. Empty if there are none. */
const idOf = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, "_").replaceAll(/^_+|_+$/g, "").slice(0, 100);
/** The name an email tool has in the daily numbers: "constant_contact". null if the text holds no letters or digits. */
export const mailSourceOf = (name: string): string | null => idOf(words(name)) || null;

/** The name an ad platform has in the daily numbers. null if the text holds no letters or digits. */
export function adSourceOf(name: string): string | null {
  const text = words(name);
  const known = PLATFORMS.find(([rule]) => rule.test(text));
  if (known) return known[1];
  const plain = idOf(text);
  if (!plain) return null;
  return /(^|_)ads$/.test(plain) ? plain : `${plain}_ads`;
}
