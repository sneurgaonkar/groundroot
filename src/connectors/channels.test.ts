import { expect, test } from "vitest";
import { adSourceOf, channelOf } from "./channels.ts";
import { CHANNELS } from "./tools.ts";

test("our own names stay as they are", () => {
  for (const channel of CHANNELS) expect(channelOf(channel)).toBe(channel);
});

test.each([
  // Google Analytics channel groups
  ["Organic Search", "Organic search"], ["Paid Search", "Google Ads"], ["Paid Shopping", "Google Ads"], ["Cross-network", "Google Ads"],
  ["Paid Social", "Other ads"], ["Display", "Other ads"], ["Paid Video", "Other ads"], ["Paid Other", "Other ads"], ["Organic Social", "Organic social"],
  ["Organic Video", "Organic social"], ["Email", "Email"], ["Referral", "Referral"], ["Direct", "Direct"], ["Unassigned", "Other"], ["Affiliates", "Other"], ["SMS", "Other"],
  // HubSpot sources
  ["Paid social LinkedIn", "LinkedIn"], ["Organic social LinkedIn", "Organic social"], ["Email marketing", "Email"], ["Referrals", "Referral"], ["AI referrals", "Referral"],
  ["Direct traffic", "Direct"], ["Other campaigns", "Other"], ["Offline sources", "Other"], ["PAID_SEARCH", "Google Ads"],
  // What people type
  ["linkedin", "LinkedIn"], ["google / cpc", "Google Ads"], ["Microsoft Ads", "Other ads"], ["Trade show", "Events"], ["Webinar", "Events"], ["Direct mail", "Other"], ["Important person", "Other"], ["CSV import", "Import"],
])("%s is %s", (name, channel) => expect(channelOf(name)).toBe(channel));

test("an empty source stays empty", () => {
  expect(channelOf(null)).toBeNull();
  expect(channelOf("  ")).toBeNull();
});

test.each([
  ["LinkedIn Ads", "linkedin_ads"], ["LinkedIn", "linkedin_ads"], ["Google Ads", "google_ads"], ["Google AdWords", "google_ads"], ["Facebook", "meta_ads"], ["Bing", "microsoft_ads"], ["X", "x_ads"],
  ["Podcast network", "podcast_network_ads"], ["Podcast Ads", "podcast_ads"], ["--", null],
])("the ad platform %s is saved as %s", (name, source) => expect(adSourceOf(name)).toBe(source));

test("a very long text from outside is read quickly", () => {
  const started = Date.now();
  expect(channelOf("paid ".repeat(200_000))).toBe("Other ads");
  expect(adSourceOf("- ".repeat(500_000))).toBeNull();
  expect(Date.now() - started).toBeLessThan(1_000);
});
