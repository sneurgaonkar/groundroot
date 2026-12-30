// What the owner reads when a connected tool can't be used. 409 and not 401 or
// 403, because those mean that the person is signed out of Groundroot itself.
import { defineErrors } from "../core/errors.ts";

export const TOOL_ERRORS = defineErrors({
  platform_key_missing: { status: 409, what: "Groundroot has no key for the connection platform.", next: "Paste the key under Connections first, then connect the tool." },
  platform_key_form: { status: 400, what: "That doesn't look like a key for the connection platform.", next: "Copy the whole key. It starts with ck_cloud_ and has a dot in it." },
  platform_key_wrong: { status: 409, what: "The connection platform didn't accept the key.", next: "Copy the key again from the platform's website and save it under Connections. If you made a new key there, the old one stopped working." },
  platform_refused: { status: 409, what: "The connection platform refused to set this up.", next: "Its plan may be full. Open the platform's website, check how many tools and connections your plan allows, then remove one or change the plan and try again." },
  platform_blocks_reading: { status: 409, what: "A setting on the connection platform stops Groundroot from using this tool.", next: "Open the platform's website, find this tool under Groundroot, and allow reading. For Slack, also allow posting messages." },
  tool_signed_out: { status: 409, what: "The sign-in for this tool has ended.", next: "Sign in again under Connections. Nothing you already have is lost." },
  tool_not_set_up: { status: 409, what: "This tool is no longer set up on the connection platform.", next: "Connect it again under Connections." },
  tool_no_permission: { status: 409, what: "The account that signed in isn't allowed to read this.", next: "Sign in again with an account that can see it, and allow everything the sign-in page asks for." },
  tool_choice_missing: { status: 409, what: "Nothing is picked for this tool yet.", next: "Pick the website or channel under Connections." },
  tool_choice_gone: { status: 409, what: "The tool can't find the website or channel you picked.", next: "Pick it again under Connections. It may have been renamed or removed." },
  tool_daily_limit: { status: 409, what: "The tool's limit for today is used up.", next: "Nothing to do. The next nightly sync reads the rest. If it happens often, another app may be using the same limit." },
  tool_refused: { status: 409, what: "The tool didn't accept what Groundroot asked for.", next: "Try again. If it keeps happening, check for an update of Groundroot, and connect the tool with a file until then." },
  tool_bad_answer: { status: 409, what: "The tool sent an answer that Groundroot can't read.", next: "Try again. If it keeps happening, check for an update of Groundroot, and connect the tool with a file until then." },
  tool_action_refused: { status: 403, what: "Groundroot refused that, because it isn't on the short list of things it may do in this tool.", next: "Make the change in the tool itself." },
  hubspot_key_wrong: { status: 409, what: "HubSpot didn't accept the service key.", next: "In HubSpot, open Development, then Keys, then Service keys. Copy the key again and paste it under Connections." },
  hubspot_needs_companies: { status: 409, what: "The HubSpot key isn't allowed to read companies.", next: "In HubSpot, edit the service key, add the scope crm.objects.companies.read, and try again." },
  hubspot_needs_contacts: { status: 409, what: "The HubSpot key isn't allowed to read contacts.", next: "In HubSpot, edit the service key, add the scope crm.objects.contacts.read, and try again." },
  hubspot_needs_deals: { status: 409, what: "The HubSpot key isn't allowed to read deals.", next: "In HubSpot, edit the service key, add the scope crm.objects.deals.read, and try again." },
});
