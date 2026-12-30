// What the owner reads when a connected tool can't be used. 409 and not 401 or
// 403, because those mean that the person is signed out of Groundroot itself.
import { defineErrors } from "../core/errors.ts";

export const TOOL_ERRORS = defineErrors({
  connection_retired: { status: 409, what: "This was connected through a sign-in service that Groundroot no longer uses.", next: "Connect it again under Connections. Everything that came in before is still here. You can also remove the old sign-in from the list of connected apps in the tool itself." },
  tool_signed_out: { status: 409, what: "The tool didn't accept the key.", next: "Make a new key in the tool and connect it again under Connections. Nothing you already have is lost." },
  tool_no_permission: { status: 409, what: "The key isn't allowed to read this.", next: "Allow reading for that key in the tool, or make a new key that can, and connect it again under Connections." },
  tool_choice_missing: { status: 409, what: "Nothing is picked for this tool yet.", next: "Pick the website under Connections." },
  tool_choice_gone: { status: 409, what: "The tool can't find the website you picked.", next: "Pick it again under Connections. It may have been renamed or removed." },
  tool_daily_limit: { status: 409, what: "The tool's limit for today is used up.", next: "Nothing to do. The next nightly sync reads the rest. If it happens often, another app may be using the same limit." },
  tool_refused: { status: 409, what: "The tool didn't accept what Groundroot asked for.", next: "Try again. If it keeps happening, check for an update of Groundroot, and connect the tool with a file until then." },
  tool_bad_answer: { status: 409, what: "The tool sent an answer that Groundroot can't read.", next: "Try again. If it keeps happening, check for an update of Groundroot, and connect the tool with a file until then." },
  tool_action_refused: { status: 403, what: "Groundroot refused that, because it isn't on the short list of things it may do in this tool.", next: "Make the change in the tool itself." },
  google_key_form: { status: 400, what: "That isn't the key of a Google service account.", next: "Use the file that Google downloaded when you made the key, and paste all of it, from the first { to the last }. An API key or a client ID file doesn't work here." },
  google_key_revoked: { status: 409, what: "Google didn't accept the key. It was deleted, turned off or has expired, or its service account is gone.", next: "In Google Cloud, open the service account, then Keys, and make a new key. Then connect again under Connections." },
  google_clock: { status: 503, what: "Google says that the time on Groundroot's server is wrong.", next: "Your key is fine. Try again in a few minutes. If it keeps happening, look at cloudflarestatus.com, because Cloudflare sets that clock." },
  google_api_off_analytics: { status: 409, what: "Google Analytics isn't turned on for programs in your Google Cloud project.", next: "In Google Cloud, open the project that the key belongs to, then the API Library. Enable both the Google Analytics Admin API and the Google Analytics Data API, wait five minutes, and try again." },
  google_api_off_search: { status: 409, what: "Search Console isn't turned on for programs in your Google Cloud project.", next: "In Google Cloud, open the project that the key belongs to, then the API Library. Enable the Google Search Console API, wait five minutes, and try again." },
  google_no_access_analytics: { status: 409, what: "The service account isn't allowed to see this in Google Analytics.", next: "In Google Analytics, open Admin, then Access management, and add the service account's email address as a Viewer. Then try again." },
  google_api_off_calendar: { status: 409, what: "Google Calendar isn't turned on for programs in your Google Cloud project.", next: "In Google Cloud, open the project that the key belongs to, then the API Library. Enable the Google Calendar API, wait five minutes, and try again." },
  google_no_access_calendar: { status: 409, what: "None of the calendars is shared with the service account any more, or only their free and busy times are.", next: "In Google Calendar, open Settings and sharing of each calendar, and share it with the service account's email address. Pick “See event details”. Then try again." },
  google_no_access_search: { status: 409, what: "The service account isn't allowed to see this website in Search Console.", next: "In Search Console, open Settings, then Users and permissions, and add the service account's email address with the permission Restricted. Then try again." },
  slack_address_form: { status: 400, what: "That isn't a Slack webhook address.", next: "In your Slack app, open Incoming Webhooks and copy the whole address. It starts with https://hooks.slack.com/services/." },
  slack_address_gone: { status: 409, what: "Slack no longer accepts notes at this address.", next: "In your Slack app, open Incoming Webhooks and add a new webhook. Then connect Slack again under Connections with the new address." },
  slack_channel_gone: { status: 409, what: "The Slack channel for notes is gone or archived.", next: "In your Slack app, open Incoming Webhooks and add a new webhook for another channel. Then connect Slack again under Connections with the new address." },
  slack_not_allowed: { status: 409, what: "Your Slack workspace doesn't allow notes in this channel.", next: "Ask a Slack admin to allow it, or add a webhook for another channel. Then connect Slack again under Connections." },
  fireflies_key_wrong: { status: 409, what: "Fireflies didn't accept the key.", next: "In Fireflies, open Settings, then Developer settings. Copy the key again, or make a new one, and paste it under Connections." },
  fathom_key_wrong: { status: 409, what: "Fathom didn't accept the key.", next: "In Fathom, open User Settings, then API Access. Make a new key and paste it under Connections." },
  hubspot_key_wrong: { status: 409, what: "HubSpot didn't accept the service key.", next: "In HubSpot, open Development, then Keys, then Service keys. Copy the key again and paste it under Connections." },
  hubspot_needs_companies: { status: 409, what: "The HubSpot key isn't allowed to read companies.", next: "In HubSpot, edit the service key, add the scope crm.objects.companies.read, and try again." },
  hubspot_needs_contacts: { status: 409, what: "The HubSpot key isn't allowed to read contacts.", next: "In HubSpot, edit the service key, add the scope crm.objects.contacts.read, and try again." },
  hubspot_needs_deals: { status: 409, what: "The HubSpot key isn't allowed to read deals.", next: "In HubSpot, edit the service key, add the scope crm.objects.deals.read, and try again." },
});
