// The logos of the tools we connect to. They belong to their companies, and only say which
// tool is meant. Where they come from stands in logos/README.md. A tool without one, such as
// a file, has a sign from words.ts. "no-inline" keeps them files, because pages may not load
// pictures that are written into the code.
import anthropic from "./logos/anthropic.svg?no-inline";
import attio from "./logos/attio.svg?no-inline";
import bigquery from "./logos/bigquery.svg?no-inline";
import fathom from "./logos/fathom.svg?no-inline";
import fireflies from "./logos/fireflies.svg?no-inline";
import googleAds from "./logos/google-ads.svg?no-inline";
import googleAnalytics from "./logos/google-analytics.svg?no-inline";
import googleCalendar from "./logos/google-calendar.svg?no-inline";
import granola from "./logos/granola.svg?no-inline";
import hubspot from "./logos/hubspot.svg?no-inline";
import openai from "./logos/openai.svg?no-inline";
import perplexity from "./logos/perplexity.svg?no-inline";
import pipedrive from "./logos/pipedrive.svg?no-inline";
import posthog from "./logos/posthog.svg?no-inline";
import salesforce from "./logos/salesforce.svg?no-inline";
import searchConsole from "./logos/search-console.svg?no-inline";
import slack from "./logos/slack.svg?no-inline";
import zoom from "./logos/zoom.svg?no-inline";
import type { ToolShown } from "./output.ts";

export const LOGO: Partial<Record<ToolShown["kind"], string>> = {
  hubspot, salesforce, attio, pipedrive, bigquery, google_analytics: googleAnalytics, search_console: searchConsole, google_ads: googleAds, google_calendar: googleCalendar,
  fireflies, fathom, zoom, granola, slack, slack_channels: slack, posthog, openai, anthropic, perplexity,
};
