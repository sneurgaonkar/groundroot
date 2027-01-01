// Tagged links: the words that tell an analytics tool and a CRM where a visit
// came from. One fixed list, so that "LinkedIn", "linkedin" and "li" can't
// become three channels. No database here: the page imports it too.

import { LONGEST_TAG, type PLACE_IDS } from "../core/api/campaigns.ts";

export type Place = (typeof PLACE_IDS)[number];
/** The pairs land in the right channel in Google Analytics and in HubSpot, by the rules each of them publishes. */
export const PLACES = {
  linkedin_ad: { label: "LinkedIn ad", source: "linkedin", medium: "paid-social" },
  google_ad: { label: "Google ad", source: "google", medium: "cpc" },
  bing_ad: { label: "Microsoft (Bing) ad", source: "bing", medium: "cpc" },
  facebook_ad: { label: "Facebook ad", source: "facebook", medium: "paid-social" },
  instagram_ad: { label: "Instagram ad", source: "instagram", medium: "paid-social" },
  email: { label: "Email or newsletter", source: "newsletter", medium: "email" },
  linkedin_post: { label: "LinkedIn post", source: "linkedin", medium: "social" },
  facebook_post: { label: "Facebook post", source: "facebook", medium: "social" },
  instagram_post: { label: "Instagram post", source: "instagram", medium: "social" },
  event: { label: "Event or webinar page", source: "event", medium: "event" },
  partner: { label: "Partner's website", source: "partner", medium: "referral" },
  print: { label: "Printed page or QR code", source: "print", medium: "offline" },
} as const satisfies Record<Place, { label: string; source: string; medium: string }>;

/** Small letters and digits, with single "-", "_" or "." between them. */
export const TAG = /^[a-z0-9]+([._-][a-z0-9]+)*$/;

/** "Clinics: Spring 2027" becomes "clinics-spring-2027". */
export const tagOf = (name: string): string =>
  name.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").slice(0, LONGEST_TAG).replaceAll(/^-+|-+$/g, "");
