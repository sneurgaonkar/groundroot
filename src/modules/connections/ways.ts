// How each way of connecting is described, step by step. The names of menus and
// buttons are the tools' own, from their official guides (December 2026).
import type { ToolKind } from "../../connectors/index.ts";
import { isCalendar } from "../../connectors/types.ts";
import { MANIFEST_LINK, MANIFEST_TEXT } from "../../connectors/slack-channels/notice.ts";
import type { Connection, KeyHelp, ToolShown } from "./output.ts";

type Way = Omit<ToolShown["routes"][number], "access">;
type Help = Omit<KeyHelp, "shared" | "copy" | "address" | "clientId"> & { how: string; copy?: KeyHelp["copy"]; address?: KeyHelp["address"]; clientId?: KeyHelp["clientId"]; /** To use the key of another Google tool here. */ sharing?: Omit<NonNullable<KeyHelp["shared"]>, "tool"> };

export const fileWay = (kind: ToolKind): Way => ({
  route: "csv", title: "Use a file", needsKey: null,
  how: isCalendar(kind) ? "You save your calendar as a file and upload it. Meetings change when you upload a newer one." : "You save your records as a file and upload it. The numbers change when you upload a newer one.",
});

const CLOUD = "https://console.cloud.google.com";
const api = (title: string, name: string) => ({ title: `Turn on the ${title}`, url: `${CLOUD}/apis/library/${name}.googleapis.com` });
const ACCOUNTS = { title: "Open service accounts", url: `${CLOUD}/iam-admin/serviceaccounts` };

function google(tool: string, apis: ReturnType<typeof api>[], names: string, letIn: KeyHelp["letIn"], refusal: string, wayAround: KeyHelp["trouble"] = []): Help {
  const turnOn = `Turn on ${names} with the ${apis.length > 1 ? "links" : "link"} below: check that your project is picked at the top, then press Enable.`;
  return {
    label: "Text of the key file", heading: "Make a key for a Google service account", submit: "Connect", isFile: true,
    how: `A service account is a Google account for a program. It can see nothing until you let it into ${tool}, and Groundroot only ever asks to read.`,
    steps: [
      "Open service accounts with the first link below, and sign in. If Google asks for a project, pick one or create one named Groundroot.",
      turnOn,
      "Back under Service accounts, press Create service account. Name it Groundroot, press Create and continue, leave the optional parts empty, and press Done.",
      "Click the email address of the new account and open Keys. Press Add key, then Create new key. Keep JSON, and press Create. Google downloads a file.",
      `Choose that file here. Groundroot then shows you which address to let into ${tool}.`,
    ],
    links: [ACCOUNTS, ...apis],
    letIn,
    trouble: [
      {
        title: "Google says “Service account key creation is disabled”",
        text: "Google blocks new keys by default in organizations made since May 2024. You can use a project that belongs to no organization, such as one you create with a personal Google account. Or someone with the role Organization Policy Administrator can allow it for this one project: open Organization policies, pick the project, open “Disable service account key creation”, press Manage policy, choose Override parent's policy, add a rule with Enforcement set to Off, and press Set policy. Once you have the key, they can turn it on again.",
        links: [{ title: "Open organization policies", url: `${CLOUD}/iam-admin/orgpolicies` }, { title: "Read Google's guide", url: "https://docs.cloud.google.com/iam/docs/troubleshoot-org-policies" }],
      },
      {
        title: `${tool} doesn't accept the address`,
        text: `${refusal} Google has refused many new service accounts this way since spring 2026. Check the address first. Then keep the same account and try again after a few hours, and after that once a day. The key of an older service account usually works at once.`,
        links: [],
      },
      ...wayAround,
      { title: "Nothing helps", text: "Close this and use a file instead. You can change to a key at any time, and what you uploaded stays.", links: [] },
    ],
    sharing: { steps: [turnOn.replace("your project", "the project of that key"), `Use the key. Groundroot then shows you which address to let into ${tool}.`], links: apis },
  };
}

type MissingRight = { what: string; box: string };
/** By what a sync writes in sources.missing_rights. */
const HUBSPOT_RIGHTS: Record<string, MissingRight> = {
  owners: { what: "Owners. Your deals show no owner.", box: "crm.objects.owners.read" },
  forms: { what: "Forms. Groundroot doesn't know the names of your forms.", box: "forms" },
  activity_email: { what: "Emails. You picked them, but none come in.", box: "sales-email-read" },
  ...Object.fromEntries(["call", "meeting", "note", "task"].map((kind) => [`activity_${kind}`, { what: `${kind[0]!.toUpperCase()}${kind.slice(1)}s. You picked them, but none come in.`, box: "crm.objects.contacts.read" }])),
  text_email: { what: "What was written in emails. The emails themselves come in.", box: "sales-email-read" },
  ...Object.fromEntries(["call", "meeting", "note"].map((kind) => [`text_${kind}`, { what: `What was written in ${kind}s. The ${kind}s themselves come in.`, box: "crm.objects.contacts.read" }])),
};
/** The same for Salesforce, whose user gets a permission and not its key. */
const SALESFORCE_RIGHTS: Record<string, MissingRight> = {
  owners: { what: "Owners. Your deals show no owner.", box: "View All Users" },
  activity_email: { what: "Emails. You picked them, but none come in.", box: "Access Activities" },
  ...Object.fromEntries(["call", "meeting", "task"].map((kind) => [`activity_${kind}`, { what: `${kind[0]!.toUpperCase()}${kind.slice(1)}s. You picked them, but none come in.`, box: "Access Activities" }])),
};
/** Each of these is a field in Salesforce, or a list of its own. `box` says where its switch is. */
const SALESFORCE_FIELDS: Record<string, MissingRight> = {
  companies_owner: { what: "The owners of accounts.", box: "Accounts: Account Owner" },
  companies_region: { what: "The billing country of accounts, which counts as their region.", box: "Accounts: Billing Address" },
  people_jobTitle: { what: "The titles of contacts or leads.", box: "Contacts and Leads: Title" },
  people_owner: { what: "The owners of contacts or leads.", box: "Contacts and Leads: Owner" },
  people_optedOut: { what: "Who opted out of email. Nobody shows as opted out.", box: "Contacts and Leads: Email Opt Out" },
  deals_people: { what: "The contacts on an opportunity, and their roles.", box: "Opportunities and Contacts: Read and View All Records" },
};
/** For Attio, what a token may not read, and what the company hasn't made a place for. `box` is a scope, and for the rest it is empty. */
const ATTIO_LACKS: Record<string, MissingRight> = {
  deals: { what: "Deals. They are switched off in Attio, so there are no deals, no pipeline and no won revenue.", box: "" },
  owners: { what: "Owners. Your deals show no owner.", box: "User management" },
  deals_closeDate: { what: "The close date of deals. Pushed deals can't be counted, and a won deal counts on the day it was moved to its stage.", box: "" },
  deals_source: { what: "The source of deals. They all count as having none.", box: "" },
  people_source: { what: "The source of people. Leads can't be split by channel.", box: "" },
  people_qualified: { what: "The day someone was qualified. Qualified leads stay at zero.", box: "" },
  people_campaign: { what: "The campaign of people. Leads can't be matched to a campaign.", box: "" },
  stages_won: { what: "A stage for deals you won. Won revenue and win rate stay empty.", box: "" },
  stages_lost: { what: "A stage for deals you lost. Win rate would look too good.", box: "" },
  stages_closed: { what: "Whether deals in a stage named only Closed were won. They count as not won.", box: "" },
  activity_call: { what: "Calls. You picked them, but none come in.", box: "Activity configuration and Activity records" },
  activity_meeting: { what: "Meetings. You picked them, but none come in.", box: "Meetings" },
  activity_task: { what: "Tasks. You picked them, but none come in.", box: "Tasks" },
};
/** What to name a new attribute, and its type. fields.ts looks for these. */
const ATTIO_MAKE: Record<string, [where: string, what: string]> = {
  deals_closeDate: ["Deals", "Close date (type Date)"], deals_source: ["Deals", "Source (type Select)"],
  people_source: ["People", "Lead source (type Select)"], people_qualified: ["People", "Qualified on (type Date)"], people_campaign: ["People", "Campaign (type Text)"],
};
function attioHelp(lacks: readonly string[]): Connection["missing"] {
  const known = lacks.filter((one) => Object.hasOwn(ATTIO_LACKS, one));
  if (known.length === 0) return null;
  const boxes = [...new Set(known.flatMap((one) => ATTIO_LACKS[one]!.box || []))];
  const make = ["Deals", "People"].flatMap((where) => { const own = known.flatMap((one) => (ATTIO_MAKE[one]?.[0] === where ? [ATTIO_MAKE[one][1]] : [])); return own.length > 0 ? [`In Attio, open Workspace settings, then Objects and ${where}. Under Attributes, add ${and(own)}. If you already have one under another name, rename it, and nothing in it is lost.`] : []; });
  return {
    title: "Some numbers need more from Attio", how: "Each of these is a change in Attio. The token stays the same, so there is nothing to paste here.",
    stillWorks: "Everything else comes in as usual. These don't:", what: known.map((one) => ATTIO_LACKS[one]!.what),
    steps: [
      ...(boxes.length > 0 ? [`In Attio, open Workspace settings, then Developers. Click the three dots next to your token, then Edit. Set ${and(boxes)} to Read, and save.`] : []),
      ...(known.includes("deals") ? ["An Attio admin opens Workspace settings, then Objects, and switches Deals on."] : []),
      ...make,
      ...(known.some((one) => one.startsWith("stages_")) ? ["In Attio, open Workspace settings, then Objects, Deals and the attribute Deal stage. Name the two last stages so that the words Won and Lost are in them."] : []),
      "Come back here and press Sync now.",
    ],
  };
}
/** For Pipedrive, what the user may not see, and what the company has no field for. */
const PIPEDRIVE_LACKS: Record<string, string> = {
  deals_people: "The people on a deal, where there is more than one.",
  owners: "The owners of some deals. Those deals show no owner.",
  deals_archived: "Deals in the archive. They are missing from every number.",
  deals_source: "The source of deals. They all count as having none.",
  people_source: "The source of people. Leads can't be split by channel.",
  people_qualified: "The day someone was qualified. Qualified leads stay at zero.",
  people_campaign: "The campaign of people. Leads can't be matched to a campaign.",
  activity_call: "Calls. You picked them, but none come in.", activity_meeting: "Meetings. You picked them, but none come in.", activity_task: "Tasks. You picked them, but none come in.",
};
/** What to name a new custom field, and its type. fields.ts looks for these. */
const PIPEDRIVE_MAKE: Record<string, [where: string, what: string]> = {
  deals_source: ["Deal", "Deal source (type Single option)"],
  people_source: ["Person", "Lead source (type Single option)"], people_qualified: ["Person", "Qualified on (type Date)"], people_campaign: ["Person", "Campaign (type Text)"],
};
function pipedriveHelp(lacks: readonly string[]): Connection["missing"] {
  const known = [...new Set(lacks)].filter((one) => Object.hasOwn(PIPEDRIVE_LACKS, one));
  if (known.length === 0) return null;
  const make = ["Deal", "Person"].flatMap((where) => { const own = known.flatMap((one) => (PIPEDRIVE_MAKE[one]?.[0] === where ? [PIPEDRIVE_MAKE[one][1]] : [])); return own.length > 0 ? [`In Pipedrive, click your name at the top right, then Personal preferences, Data fields and ${where}. Press + Custom field and add ${and(own)}. If you already have one under another name, rename it, and nothing in it is lost.`] : []; });
  return {
    title: "Some numbers need more from Pipedrive", how: "Each of these is a change in Pipedrive. The token stays the same, so there is nothing to paste here.",
    stillWorks: "Everything else comes in as usual. These don't:", what: known.map((one) => PIPEDRIVE_LACKS[one]!),
    steps: [
      ...(known.includes("owners") ? ["In Pipedrive, an admin opens Manage users, then Permission sets, picks the global set of the user you made for Groundroot, and ticks See other users' data. If the owner was deleted in Pipedrive, give the deal a new one."] : []),
      ...(known.some((one) => one === "deals_archived" || one === "deals_people" || one.startsWith("activity_")) ? ["Sign in to Pipedrive as the user you made for Groundroot, and check that you can see these there. If not, an admin has to let the user see them, under Manage users."] : []),
      ...make,
      "Come back here and press Sync now.",
    ],
  };
}
const and = (items: readonly string[]) => new Intl.ListFormat("en-US").format(items);

export function missingHelp(kind: ToolKind, rights: readonly string[]): Connection["missing"] {
  if (kind === "attio") return attioHelp(rights);
  if (kind === "pipedrive") return pipedriveHelp(rights);
  if (kind === "salesforce") {
    const lost = rights.flatMap((right) => (Object.hasOwn(SALESFORCE_RIGHTS, right) ? [SALESFORCE_RIGHTS[right]!] : []));
    const fields = [...new Set(rights)].flatMap((right) => (Object.hasOwn(SALESFORCE_FIELDS, right) ? [SALESFORCE_FIELDS[right]!] : []));
    return lost.length + fields.length === 0 ? null : {
      title: "The Salesforce user can't read everything", how: "To add it, give the integration user one more permission. The key stays the same, so there is nothing to paste here.",
      stillWorks: "Accounts, contacts, leads and opportunities come in as usual. These don't:", what: [...lost, ...fields].map(({ what }) => what),
      steps: [
        "In Salesforce, open Setup, then Permission Sets, and click the one you made for Groundroot.",
        ...(lost.length > 0 ? [`Open System Permissions, press Edit, and tick ${[...new Set(lost.map(({ box }) => box))].join(", and ")}. Press Save.`] : []),
        ...(fields.length > 0 ? [`Open Object Settings, press Edit in each of these, and tick Read for what is named: ${fields.map(({ box }) => box).join("; ")}. Press Save.`] : []),
        "Come back here and press Sync now.",
      ],
    };
  }
  const found = kind === "hubspot" ? rights.flatMap((right) => (Object.hasOwn(HUBSPOT_RIGHTS, right) ? [HUBSPOT_RIGHTS[right]!] : [])) : [];
  if (found.length === 0) return null;
  const boxes = [...new Set(found.map(({ box }) => box))];
  return {
    title: "Your key can't read everything", how: "To add it, change the key in HubSpot. The key itself stays the same, so there is nothing to paste here.",
    stillWorks: "Companies, contacts and deals come in as usual. These don't:", what: found.map(({ what }) => what),
    steps: [
      "In HubSpot, open Development, then Keys and Service keys. Click the name of your key, and press Edit.",
      `Press Add new scope and tick ${boxes.length > 1 ? `${boxes.slice(0, -1).join(", ")} and ${boxes.at(-1)}` : boxes[0]}. Then press Update.`,
      "Come back here and press Sync now.",
    ],
  };
}

/** The same for every tool that takes a file. */
const SHEET: Help = google(
  "Google Sheets",
  [api("Google Sheets API", "sheets")],
  "the Google Sheets API",
  {
    steps: [
      "In Google Sheets, open the sheet and press Share. You need to be its owner, or an editor who may share it.",
      "Paste the address above, and choose Viewer, which can only read.",
      "Untick Notify people, because nobody reads mail at this address. Then press Share.",
    ],
    links: [{ title: "Open Google Sheets", url: "https://docs.google.com/spreadsheets/" }, { title: "Read Google's guide", url: "https://support.google.com/docs/answer/2494822" }],
  },
  "It may warn that the address is outside your company, which is right: press Share anyway. Or it may not find the address.",
  [{
    title: "My company doesn't allow sharing with anyone outside",
    text: "Google counts the service account as outside. A Google Workspace admin can allow it: in the Admin console they open Apps, Google Workspace, Drive and Docs, then Sharing settings. If that isn't an option, save the sheet as CSV and upload it as a file.",
    links: [{ title: "Read Google's guide for admins", url: "https://knowledge.workspace.google.com/admin/drive/manage-external-sharing-for-your-organization" }],
  }, {
    title: "The service account should see only what Groundroot needs",
    text: "A key opens every sheet that is shared with its account, with all tabs. So keep a spreadsheet for Groundroot alone, and share nothing else with this address.",
    links: [],
  }],
);

const KEYS: Partial<Record<ToolKind, Help>> = {
  hubspot: {
    label: "HubSpot service key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null, trouble: [],
    how: "You make a key in HubSpot that can only read, and paste it here. The data comes straight to Groundroot.",
    steps: [
      "In HubSpot, open Development. You need to be a super admin, or have the “Developer tools access” permission.",
      "Open Keys, then Service keys, and press Create service key. Name it Groundroot.",
      "Press Add new scope and tick these four: crm.objects.companies.read, crm.objects.contacts.read, crm.objects.deals.read and crm.objects.owners.read. Then press Update.",
      "If you want the names of your forms too, also tick forms. HubSpot has only this one box for them, which would allow changes as well. Groundroot only reads them.",
      "Press Create and confirm. Open the key, press Show, then Copy, and paste it below.",
    ],
    links: [{ title: "See the steps with pictures at HubSpot", url: "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys" }],
  },
  ad_spend: SHEET, other_crm: SHEET, seo_files: SHEET, other_product: SHEET,
  salesforce: {
    label: "Consumer secret", heading: "Make an app that can only read, then paste its key", submit: "Connect", isFile: false, letIn: null,
    how: "You make an app in Salesforce that signs in as a user who can only read. A Salesforce admin needs about 20 minutes. You need Enterprise, Unlimited, Performance or Developer Edition, or Professional with the API added.",
    steps: [
      "In Salesforce, open Setup, then Users, and press New User. Pick the license Salesforce Integration and the profile Minimum Access - API Only Integrations. Name it Groundroot, and save.",
      "Open that user. Under Permission Set License Assignments, press Edit Assignments, tick Salesforce API Integration, and save.",
      "In Setup, open Permission Sets and press New. Name it Groundroot read only, choose the license Salesforce API Integration, and save.",
      "Open Object Settings there. For Accounts, Contacts, Leads and Opportunities, press Edit and tick Read and View All Records, and no box that creates, edits or deletes. Further down, tick Read Access for the fields that Groundroot reads. The guide below lists them.",
      "Press Manage Assignments, and add the user Groundroot.",
      "In Setup, open External Client App Manager and press New External Client App. Name it Groundroot, enter your email, and leave Distribution State on Local.",
      "Open API (Enable OAuth Settings) and tick Enable OAuth. Enter your own Salesforce address as Callback URL, which nothing uses. Pick only the scope Manage user data via APIs (api), tick Enable Client Credentials Flow, and press Create.",
      "In the app, open Policies and press Edit. Under OAuth Policies, tick Enable Client Credentials Flow, and under Run As enter the username of the user Groundroot. Press Save.",
      "Open Settings, then OAuth Settings, and press Consumer Key and Secret. Copy both, and paste them below. A new app can take 10 minutes until it works.",
    ],
    links: [{ title: "Read Salesforce's guide", url: "https://help.salesforce.com/s/articleView?id=xcloud.configure_client_credentials_flow_for_external_client_apps.htm&type=5" }],
    clientId: { label: "Consumer key", hint: "The longer one of the two. It starts with 3MVG." },
    address: { label: "Address of your Salesforce", hint: "Copy it from the browser. Such as https://harborlane.lightning.force.com or https://harborlane.my.salesforce.com." },
    trouble: [
      { title: "I uploaded files from Salesforce before", text: "They stay. If the files stand under Another CRM and come from this same Salesforce, Groundroot moves them here when you connect, and the history goes on. Salesforce then replaces what the file said about a deal now.", links: [] },
      { title: "The numbers look too low", text: "The user then sees only some records. Salesforce doesn't tell us that, so check the permission set: View All Records has to be ticked for Accounts, Contacts, Leads and Opportunities. Press Save, then Sync now.", links: [] },
      { title: "We have no API", text: "Close this and use a file instead. You can change to the connection at any time, and what you uploaded stays.", links: [] },
    ],
  },
  // https://pipedrive.readme.io/docs/core-api-concepts-authentication
  pipedrive: {
    label: "Pipedrive API token", heading: "Copy the token of a user with few rights", submit: "Connect", isFile: false, letIn: null,
    how: "You copy the API token of one Pipedrive user and paste it here. A token there can do all that its user can, and Pipedrive has none that only reads. So make a user for Groundroot with few rights. A Pipedrive admin needs about 15 minutes, and the user takes a seat on your plan.",
    steps: [
      "In Pipedrive, open Manage users, then Permission sets. Press + Permission set and make one for Global and one for Deals, both named Groundroot. In the global one, tick See other users' data and Access their own API token. Untick everything that adds, edits, deletes, imports or exports, in both. Smaller plans have no sets of your own: use the regular ones there.",
      "Add a user with an email address of your own, and give it those two permission sets and no admin rights. Check that it can see all deals, people and organizations.",
      "Sign in as that user. Click the name at the top right, then Personal preferences and API.",
      "Copy the token that is there, and paste it below. Don't make a new one if another tool uses this user: each user has only one token, and a new one stops every tool that has the old one.",
    ],
    links: [{ title: "Read Pipedrive's guide", url: "https://support.pipedrive.com/en/article/how-can-i-find-my-personal-api-key" }],
    address: { label: "Address of your Pipedrive", hint: "Copy it from the browser. Such as https://harborlane.pipedrive.com." },
    trouble: [
      { title: "We don't want to pay for one more user", text: "You can use the token of someone who is there already. Groundroot still only reads. But whoever gets hold of that token can do all that this person can, so don't use an admin's.", links: [] },
      { title: "The user has no page called API", text: "An admin opens Manage users, then Permission sets, picks the global set of this user, and ticks Access their own API token.", links: [] },
      { title: "The numbers look too low", text: "The user then sees only some records. Pipedrive doesn't tell us that. Sign in as that user and compare the number of deals with what an admin sees. Records that only their owner may see stay hidden from it. An admin can change that under Manage users, in Visibility groups.", links: [] },
      { title: "I uploaded files from Pipedrive before", text: "They stay. If the files stand under Another CRM and come from this same Pipedrive, Groundroot moves them here when you connect, and the history goes on.", links: [] },
    ],
  },
  // https://docs.stripe.com/keys/restricted-api-keys
  stripe: {
    label: "Restricted key from Stripe", heading: "Make a key that can only read, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "You make a restricted key in Stripe that may read six things and change nothing, and paste it here. Groundroot refuses a key with full access. An admin of your Stripe account needs about 5 minutes.",
    steps: [
      "Sign in to Stripe as an admin or a developer, and open the API keys page. Check that you look at your live account and not at a sandbox.",
      "Press Create secret key. Choose to set the permissions yourself, and not the choice with full access. Name the key Groundroot.",
      "Set these six to Read: Customers, Subscriptions, Invoices, Products, Prices and Coupons. Leave everything else on None.",
      "Press Create key, copy it, and paste it below. It starts with rk_live_.",
    ],
    links: [{ title: "Open the API keys page", url: "https://dashboard.stripe.com/apikeys" }, { title: "Read Stripe's guide", url: "https://docs.stripe.com/keys/restricted-api-keys" }],
    trouble: [
      { title: "My key starts with sk_", text: "That is a key with full access, which can also move money. Make one where you choose the permissions yourself. It then starts with rk_.", links: [] },
      { title: "It says that the key may not read all that is needed", text: "On the API keys page, open the menu beside the key and edit it. All six from the steps have to be on Read. Stripe groups them, so Products, Prices and Coupons may stand under one heading.", links: [] },
      { title: "We sell in Stripe without subscriptions", text: "Connect it all the same. What you billed then stands beside your won deals. Monthly recurring revenue stays at zero.", links: [] },
      { title: "We use another billing tool", text: "Close this and pick Another billing tool. It takes a file with your subscriptions and one with your invoices.", links: [] },
    ],
  },
  // https://attio.com/help/reference/apps/generating-an-api-key
  attio: {
    label: "Attio access token", heading: "Make a token that can only read, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "You make an access token in Attio that can only read, and paste it here. It takes an Attio admin about five minutes, on any plan.",
    steps: [
      "In Attio, click the name of your workspace, then Workspace settings. Open Developers, and press New access token. Name it Groundroot.",
      "Under Scopes, set these three to Read: Records, Object configuration and User management. Leave everything else empty. Groundroot refuses a token that could change something.",
      "If you want to see when your team last met or called a customer, also set Meetings, Tasks, Activity configuration and Activity records to Read. You can add them later.",
      "Save it, click the token to copy it, and paste it below. Treat it like a password.",
      "Check that Deals are on: in Workspace settings, open Objects. Attio keeps them off until an admin switches them on.",
    ],
    links: [{ title: "Read Attio's guide", url: "https://attio.com/help/reference/apps/generating-an-api-key" }],
    trouble: [
      { title: "We don't use Deals in Attio", text: "Connect it all the same. Companies, people and leads come in. Deals, pipeline and won revenue stay empty, and this page says so. Deals that you keep in a list in Attio can't be read.", links: [] },
      { title: "Which of our own attributes count?", text: "Attio has no fixed place for a close date, a source or the day someone was qualified. Groundroot looks for attributes with these names, and says here which ones it didn't find. The guide lists all the names.", links: [] },
      { title: "I uploaded files from Attio before", text: "They stay. If the files stand under Another CRM and come from this same Attio, Groundroot moves them here when you connect, and the history goes on.", links: [] },
    ],
  },
  google_analytics: google(
    "Google Analytics",
    [api("Google Analytics Admin API", "analyticsadmin"), api("Google Analytics Data API", "analyticsdata")],
    "the Google Analytics Admin API and the Google Analytics Data API",
    {
      steps: [
        "In Google Analytics, open Admin, and under Property open Access Management. You need the Administrator role.",
        "Press +, then Add users, and paste the address above.",
        "Untick “Notify new users by email”, keep the role Viewer, and press Add.",
      ],
      links: [{ title: "Open Google Analytics", url: "https://analytics.google.com/" }, { title: "Read Google's guide", url: "https://support.google.com/analytics/answer/9305788" }],
    },
    "It may say “This email doesn't match a Google Account”.",
    [{
      title: "I don't want to wait: add it through Google's own page",
      text: "This worked in December 2026 for an address that the form had just refused. In Google Analytics, open Admin, Property, Property details, and copy the Property ID, which is only digits. Then open Google's page below and find “Try this method”. As parent, enter properties/ and your Property ID, such as properties/123456789. As request body, enter {\"user\": \"the address above\", \"roles\": [\"predefinedRoles/viewer\"]} with the real address in it. Press Execute, sign in as an Administrator of your Analytics, and allow it. 200 means that it worked: come back and press Look again. You can then take the permission back in your Google account. It was Google's page that got it, never Groundroot.",
      links: [{ title: "Open Google's page for adding an address", url: "https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1alpha/properties.accessBindings/create" }, { title: "Take the permission back", url: "https://myaccount.google.com/connections" }],
    }],
  ),
  search_console: google(
    "Search Console",
    [api("Google Search Console API", "searchconsole")],
    "the Google Search Console API",
    {
      steps: [
        "In Search Console, pick your website, then open Settings and Users and permissions. You need to be an owner of the website there.",
        "Press Add user, and paste the address above.",
        "Choose the permission Restricted, and press Add.",
      ],
      links: [{ title: "Open users and permissions", url: "https://search.google.com/search-console/users" }, { title: "Read Google's guide", url: "https://support.google.com/webmasters/answer/7687615" }],
    },
    "It may say “Failed to add user: email not found”.",
  ),
  google_calendar: google(
    "Google Calendar",
    [api("Google Calendar API", "calendar-json")],
    "the Google Calendar API",
    {
      steps: [
        "On a computer, each person opens Google Calendar. Under My calendars, point to your own calendar, press the three dots, and open Settings and sharing.",
        "Under Share with specific people or groups, press Add people and groups, and paste the address above.",
        "Choose the permission See event details, which can only read, and press Send.",
      ],
      links: [{ title: "Open Google Calendar", url: "https://calendar.google.com/" }, { title: "Read Google's guide", url: "https://support.google.com/calendar/answer/37082" }],
    },
    "It may say that the address isn't valid, or not send the invitation.",
    [{
      title: "Google only offers to share free and busy times",
      text: "In most companies, an admin has to allow sharing with an address from outside, and Google counts the service account as outside. A Google Workspace admin opens Apps, Google Workspace, Calendar, then Sharing settings. Under the external sharing options for primary calendars, they choose “Share all information, but outsiders cannot change calendars”. It can take up to a day. This lets people share. It shares nobody's calendar by itself.",
      links: [{ title: "Read Google's guide for admins", url: "https://knowledge.workspace.google.com/admin/calendar/set-google-calendar-sharing-options" }],
    }, {
      title: "Meetings come in without their guests",
      text: "Then whoever set up the meeting has switched off “See guest list” for it, so Groundroot can't tell which company it is with. It leaves such a meeting out and guesses nothing.",
      links: [],
    }],
  ),
  // https://developers.google.com/google-ads/api/docs/oauth/service-accounts and https://developers.google.com/google-ads/api/docs/api-policy/access-levels
  google_ads: google(
    "Google Ads",
    [api("Google Ads API", "googleads")],
    "the Google Ads API",
    {
      steps: [
        "First, your Google Cloud project needs access to real ad accounts. Open the overview of the Google Ads API with the link below and check that your project is picked at the top. Press Upgrade access level, then Apply for access. The first level, Explorer, is enough. Google usually gives it at once.",
        "In Google Ads, open the account your ads run in, not a manager account. Open Admin, then Access and security. You need admin access.",
        "Press +, paste the address above, choose the access level Read only, and press Add account. In some accounts a second admin has to confirm it.",
      ],
      links: [{ title: "Open the overview of the Google Ads API", url: `${CLOUD}/google/ads-apis/overview` }, { title: "Open Google Ads", url: "https://ads.google.com/" }, { title: "Read Google's guide", url: "https://developers.google.com/google-ads/api/docs/oauth/service-accounts" }],
    },
    "It may say that the email address isn't valid.",
    [{
      title: "Google doesn't give my project access",
      text: "Then it looks at your request first. You can use a file under Ad spend for as long as that takes. Your numbers stay when you change to the key.",
      links: [{ title: "Read about the levels of access", url: "https://developers.google.com/google-ads/api/docs/api-policy/access-levels" }],
    }],
  ),
  // https://guide.fireflies.ai/articles/3737786777-fireflies-api-overview-get-api-key and https://docs.fireflies.ai/fundamentals/authorization
  fireflies: {
    label: "Fireflies API key", heading: "Copy your key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot reads finished transcripts every night, starting with the last 26 weeks. It never records or joins a call.",
    steps: [
      "Sign in to Fireflies as the person whose calls you want. The key of a team admin also sees the team's calls.",
      "Open Integrations, then Fireflies API, and press Get API Key. It is also in Settings, under Developer settings.",
      "Copy your API key. If you are offered a key with chosen rights, one that may only read meetings is enough.",
      "Paste it below.",
    ],
    links: [{ title: "Open Fireflies", url: "https://app.fireflies.ai/login" }, { title: "Read Fireflies' guide", url: "https://guide.fireflies.ai/articles/3737786777-fireflies-api-overview-get-api-key" }],
    trouble: [{ title: "I'm on the free plan", text: "It works. Fireflies answers a limited number of requests a day, so a long history may take a few nights. Each night goes on where the last one stopped.", links: [{ title: "See Fireflies' limits", url: "https://docs.fireflies.ai/fundamentals/limits" }] }],
  },
  // https://developers.fathom.ai/quickstart and https://developers.fathom.ai/faq
  fathom: {
    label: "Fathom API key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot reads finished transcripts every night, starting with the last 26 weeks. It never records or joins a call.",
    steps: [
      "Sign in to Fathom as the person whose calls you want. The key sees the calls they recorded, and the ones shared with them or their team.",
      "Open User Settings and find API Access.",
      "Make a new key, copy it, and paste it below.",
    ],
    links: [{ title: "Open API Access in Fathom", url: "https://fathom.video/customize#api-access-header" }, { title: "Read Fathom's guide", url: "https://developers.fathom.ai/quickstart" }],
    trouble: [{ title: "Some of our calls are missing", text: "A key sees only what its owner sees. In Fathom, share the calls of your team with that person, or connect with the key of someone who can see them all.", links: [] }],
  },
  // https://developers.zoom.us/docs/internal-apps/create/ and https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0076632
  zoom: {
    label: "Client secret", heading: "Make an app that can only read, then paste its key", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot reads the transcripts that Zoom writes of your meetings every night, starting with the last 26 weeks. It never joins a meeting, and never asks for video or sound. A Zoom admin needs about 10 minutes, and a Pro, Business or Enterprise plan.",
    steps: [
      "As a Zoom admin, open your account settings for meetings. Turn on Meeting transcript and let it start by itself, and turn on Meeting summary. Groundroot finds your meetings by their summaries, and doesn't read those.",
      "Open the Zoom App Marketplace. Under Developers, choose Build an app, then Server-to-Server OAuth app. Name it Groundroot.",
      "Under Information, fill in a contact name and email.",
      "Under Scopes, add these three and no others: meeting:read:list_summaries:admin, cloud_recording:read:meeting_transcript:admin and meeting:read:list_past_participants:admin.",
      "Under Activation, activate the app. Then open App Credentials, copy all three parts, and paste them below.",
    ],
    links: [{ title: "Open the Zoom App Marketplace", url: "https://marketplace.zoom.us/" }, { title: "Read Zoom's guide", url: "https://developers.zoom.us/docs/internal-apps/create/" }],
    clientId: { label: "Client ID", hint: "Under App Credentials." },
    address: { label: "Account ID", hint: "Also under App Credentials. It isn't the number of your account.", isId: true },
    trouble: [
      { title: "Calls with customers are left out", text: "Zoom shows the email address of a guest only if they were invited through a calendar that is connected to Zoom, registered, or signed in. Without one, Groundroot can't tell who was there, so it leaves the call out. Connect your calendar to Zoom, or upload the transcript as a file on the Voices page.", links: [] },
      { title: "We record to the cloud", text: "The transcript of a cloud recording is another one. The right to read it would also show every video, so Groundroot doesn't ask for it. Turn on Meeting transcript for new calls. For old ones, download the transcript in Zoom and upload it on the Voices page.", links: [] },
      { title: "Zoom doesn't show me Build an app", text: "Your role in Zoom lacks the right to make such apps. Ask the owner of your Zoom account to add it to your role, or to do these steps.", links: [] },
    ],
  },
  // https://developers.intercom.com/docs/build-an-integration/learn-more/authentication
  intercom: {
    label: "Access token", heading: "Make an app that can only read, then paste its token", submit: "Connect", isFile: false, letIn: null,
    how: "You make a small app in your own Intercom workspace and paste its token here. Each night Groundroot reads how many tickets a company has open, since when and about what. Intercom can't leave out what people wrote, so it sends that along, and Groundroot drops it at once. It takes about 5 minutes.",
    steps: [
      "Sign in to Intercom as someone who can see all conversations. The token sees only what that person sees.",
      "In Intercom, open Settings, then Integrations and Developer Hub. Press New app, name it Groundroot, and choose your workspace.",
      "In the app, open Configure, then Authentication, and press Edit. Tick these four and nothing else: Read conversations, Read tickets, Read one user and one company, and Read and list users and companies. Save.",
      "Copy the access token on the same page, and paste it below.",
      "Copy the address of your Intercom from the browser. It tells where your data is kept.",
    ],
    links: [{ title: "Read Intercom's guide", url: "https://developers.intercom.com/docs/build-an-integration/learn-more/authentication" }],
    address: { label: "Address of your Intercom", hint: "Such as https://app.intercom.com, https://app.eu.intercom.com or https://app.au.intercom.com." },
    trouble: [
      { title: "We don't want to give a token for conversations", text: "Close this and use a file instead. Export your conversations without their text. You can change to the connection at any time.", links: [] },
      { title: "A company shows no tickets", text: "Groundroot finds the company by its website or its exact name. In Intercom, check that the customer belongs to a company, and that it has the same website as in your CRM.", links: [] },
      { title: "The numbers look too low", text: "The token sees only the conversations that the person who made the app may see. Conversations that your team began, such as a message to many people, don't count as tickets.", links: [] },
    ],
  },
  // https://support.zendesk.com/hc/en-us/articles/4408845965210-Using-OAuth-authentication-with-your-application
  zendesk: {
    label: "Secret", heading: "Make an OAuth client that can only read, then paste its secret", submit: "Connect", isFile: false, letIn: null,
    how: "A Zendesk admin makes an OAuth client in your own Zendesk. Each night Groundroot reads how many tickets a company has open, since when and about what. Zendesk can't leave out what people wrote, so it sends that along, and Groundroot drops it at once. It takes about 10 minutes.",
    steps: [
      "Sign in to Zendesk as an admin, best with an account made for such connections. The client sees what this person sees, and stops when they leave.",
      "In Admin Center, open Apps and integrations, APIs, then OAuth clients. Press Add OAuth client and name it Groundroot.",
      "As client kind, choose Confidential. If it asks for a redirect URL, enter https://localhost. Groundroot doesn't use it.",
      "Under scopes, allow these three and no others: tickets:read, organizations:read and account_settings:read. The last one is for the names in your drop-downs. Left empty, every scope is allowed.",
      "Save. Copy the identifier and the secret, which Zendesk shows in full only once, and paste them below.",
    ],
    links: [{ title: "Read Zendesk's guide", url: "https://support.zendesk.com/hc/en-us/articles/4408845965210-Using-OAuth-authentication-with-your-application" }],
    clientId: { label: "Identifier", hint: "Also called unique identifier. Such as groundroot." },
    address: { label: "Address of your Zendesk", hint: "Copy it from the browser. Such as https://harborlane.zendesk.com." },
    trouble: [
      { title: "We have an API token", text: "Zendesk ends its API tokens on April 30, 2027, and one can do all that its admin can. So Groundroot takes only an OAuth client.", links: [] },
      { title: "A company shows no tickets", text: "Groundroot finds the company by the organization of the ticket: by its first domain, or by its exact name. In Zendesk, check that the customer belongs to an organization, and that it has the same domain as the website in your CRM.", links: [] },
      { title: "Every topic says Question or Incident", text: "Groundroot found no drop-down for the topic. It looks for an active one with a name such as Topic, Category, Contact reason or Request type. Check also that the client may use the scope account_settings:read.", links: [] },
    ],
  },
  // https://docs.granola.ai/help-center/sharing/integrations/granola-api
  granola: {
    label: "Granola workspace key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot reads finished transcripts every night, starting with the last 26 weeks. It never records or joins a call. You need to be an admin in Granola, with the plan Business or Enterprise.",
    steps: [
      "In Granola, open Connect, then Workspace API keys. Don't use a personal key: one of those can also add and delete notes.",
      "Make a key named Groundroot. Pick only the spaces that hold customer calls.",
      "Copy the key, and paste it below.",
    ],
    links: [{ title: "Read Granola's guide", url: "https://docs.granola.ai/help-center/sharing/integrations/granola-api" }],
    trouble: [
      { title: "Some of our calls are missing", text: "A workspace key sees the notes in the spaces you picked, and never a private one. Move the notes of customer calls to such a space.", links: [] },
      { title: "A call gives no quotes", text: "Granola often knows only two voices: whoever took the note, and everyone else together. Groundroot doesn't guess who of them spoke. Open the call under Voices and say who the customer is.", links: [] },
    ],
  },
  slack: {
    label: "Slack webhook address", heading: "Make an address for one channel, then paste it", submit: "Connect and send a first note", isFile: false, letIn: null,
    how: "Slack gives you an address that can only post, and only to one channel. Groundroot sends its notes there and can read nothing in Slack.",
    steps: [
      "Open Slack's app page with the link below and press Create New App. Choose Pick features and press Continue. Name the app Groundroot, choose your workspace, press Continue until you can review it, then press Create.",
      "In the app's menu, open Incoming Webhooks and switch Activate Incoming Webhooks on.",
      "Press Add New Webhook to Workspace, pick the channel for the notes, and allow it. For a private channel, you have to be in it yourself.",
      "Under Webhook URLs for Your Workspace, copy the new address and paste it below. Treat it like a password.",
    ],
    links: [{ title: "Open Slack's app page", url: "https://api.slack.com/apps?new_app=1" }, { title: "Read Slack's guide", url: "https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks" }],
    trouble: [{ title: "Slack doesn't let me add an app", text: "In some workspaces an admin has to allow apps first. Ask one to approve it, or to do these steps and give you the address.", links: [] }],
  },
  // https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars
  outlook_calendar: {
    label: "ICS link of the calendar", heading: "Publish a calendar in Outlook, then paste its link", submit: "Connect", isFile: false, letIn: null,
    how: "Outlook can publish a calendar at a secret link. Groundroot reads that link every night and again at 5:30 PM. It can change nothing in Outlook.",
    steps: [
      "Open Outlook on the web. Each person does this for their own calendar, if they agree to it.",
      "Open Settings, then Calendar, then Shared calendars.",
      "Under Publish a calendar, pick the calendar and “Can view all details”, and press Publish. With less detail, nobody can see who is invited.",
      "Copy the ICS link, not the HTML link, and paste it below. Treat it like a password.",
      "For several people, paste all of their links with a space between them. To add someone later, paste all of them again.",
    ],
    links: [{ title: "Open Outlook on the web", url: "https://outlook.office.com/calendar/" }, { title: "Read Microsoft's guide", url: "https://support.microsoft.com/en-us/outlook/introduction-to-publishing-internet-calendars" }],
    trouble: [
      { title: "It says that the calendar doesn't name who is invited", text: "Check that it is published with “Can view all details”. Since spring 2026, people report that Microsoft leaves guests out of published calendars all the same. We can't change that. Classic Outlook for Windows can save a calendar as a file instead: close this and press Use a file instead.", links: [{ title: "See the question at Microsoft", url: "https://learn.microsoft.com/en-us/answers/questions/5927937" }] },
      { title: "I can't find “Publish a calendar”, or the level of detail", text: "An admin decides whether people may publish calendars, and with how much detail. Ask one to allow it in the sharing policy of Exchange, or use a calendar file.", links: [{ title: "Read Microsoft's guide for admins", url: "https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars" }] },
      { title: "How soon does a moved meeting show up?", text: "By the next morning. Groundroot reads the link twice a day. Microsoft doesn't say how quickly it updates a published calendar, so now and then it can take a day longer.", links: [] },
      { title: "How do we stop it?", text: "Unpublish the calendar in the same settings. The link then stops working for everyone. Publishing again makes a new one.", links: [] },
    ],
  },
  // https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook
  teams: {
    label: "Webhook link of the workflow", heading: "Make a workflow for one channel, then paste its link", submit: "Connect and send a first note", isFile: false, letIn: null,
    how: "Teams has an app named Workflows that can post to one channel. It gives you a link, and Groundroot sends its notes there. It can read nothing in Teams.",
    steps: [
      "In Teams, find the channel for the notes. Point to it, press the three dots, and open Workflows.",
      "Pick the template Send webhook alerts to a channel. Sign in if Teams asks.",
      "Check the team and the channel, and press Save. If it asks who can trigger the workflow, choose Anyone: Groundroot can't sign in to Microsoft.",
      "Copy the webhook link that Teams shows and paste it below. Treat it like a password.",
    ],
    links: [{ title: "Read Microsoft's guide", url: "https://support.microsoft.com/en-us/office/send-messages-in-teams-using-incoming-webhooks-323660ec-12ca-40b1-a1d3-a3df47e808c4" }],
    trouble: [
      { title: "I can't find Workflows, or the template", text: "An admin can turn the Workflows app off, or stop workflows that anyone can trigger. Ask one to allow it, or to do these steps and give you the link.", links: [] },
      { title: "It is connected, but no note is in the channel", text: "Teams says only that the workflow took the note. Open the workflow under Workflows and look at its latest runs: they say what went wrong, such as a channel that was deleted.", links: [] },
      { title: "We have an older link with webhook.office.com or logic.azure.com", text: "Microsoft has switched those off. Make a workflow with the steps above and use its new link.", links: [] },
      { title: "What happens when the person who made it leaves?", text: "The workflow belongs to whoever made it, and stops when their account is closed. Add a second owner to it under Workflows.", links: [] },
    ],
  },
  // https://docs.cloud.google.com/bigquery/docs/access-control
  bigquery: {
    label: "Text of the key file", heading: "Make a service account that can read a few tables", submit: "Connect", isFile: true,
    how: "This is a job for whoever looks after your warehouse. You make a service account of its own, and let it read only the tables that Groundroot should have.",
    steps: [
      "Open service accounts with the first link below, and pick the project that should pay for the questions.",
      "Turn on the BigQuery API there, if it isn't on yet.",
      "Press Create service account and name it Groundroot. Give it one role on the project: BigQuery Job User. It may then ask questions, and still sees no data.",
      "Click the email address of the new account and open Keys. Press Add key, then Create new key. Keep JSON, and press Create. Google downloads a file.",
      "Choose that file here. Next, you name the tables.",
    ],
    links: [ACCOUNTS, api("BigQuery API", "bigquery")],
    letIn: {
      steps: ["In BigQuery, open the table, press Share, then Manage permissions and Add principal. Paste the address above.", "Give it the role BigQuery Data Viewer. Do that for each table, and never for the whole project or dataset."],
      links: [{ title: "Open BigQuery", url: `${CLOUD}/bigquery` }, { title: "Read Google's guide", url: "https://docs.cloud.google.com/bigquery/docs/control-access-to-resources-iam" }],
    },
    trouble: [
      { title: "We use Snowflake, Databricks or another warehouse", text: "Only Google BigQuery works so far. From another one, save companies, contacts and deals as files, and upload them at Another CRM.", links: [] },
      { title: "Our data looks different", text: "Make a table with one row for each company, contact or deal, and columns for what Groundroot asks. Keep each record's ID the same from night to night, because it tells Groundroot which one a row is about.", links: [] },
    ],
  },
  // https://posthog.com/docs/api and https://posthog.com/docs/api/personal-api-keys
  posthog: {
    label: "Personal API key", heading: "Make a key that can only ask, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "You make a personal key in PostHog that may only ask questions about one project. Groundroot asks who signed up and when they did the steps you name, every few hours. If you want, also how often each event happened, without who did it.",
    steps: [
      "In PostHog, open Settings, then Personal API keys, and press Create personal API key. Name it Groundroot.",
      "Under scopes, set Query to Read, and leave everything else at No access.",
      "Limit the key to the one project of your product, if PostHog offers that.",
      "Create the key and copy it. It starts with phx_, and PostHog shows it only once. Paste it below.",
      "Open your project in PostHog, and copy its address from the browser.",
    ],
    address: { label: "Address of your project in PostHog", hint: "Such as https://us.posthog.com/project/12345 or https://eu.posthog.com/project/12345." },
    links: [{ title: "Open personal API keys in PostHog", url: "https://app.posthog.com/settings/user-api-keys" }, { title: "Read PostHog's guide", url: "https://posthog.com/docs/api" }],
    trouble: [
      { title: "My company runs its own PostHog", text: "Groundroot only sends requests to a fixed list of addresses, and your own server isn't on it. Save the people who signed up as a file, and upload it under Another product tool.", links: [] },
      { title: "PostHog asks for more than a key", text: "The key belongs to the person who makes it, and stops when they leave. So make it with an account that stays.", links: [] },
    ],
  },
  // https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests
  slack_channels: {
    label: "Bot User OAuth Token", heading: "Make a Slack app of your own, then paste its token", submit: "Connect", isFile: false, letIn: null,
    how: "You make a small app in your own Slack. It can read only the channels you invite it to, and it has no right to read direct messages. Automations can then also send a note to a channel you pick or to one person. Your notes from Groundroot, if you get any, stay as they are.",
    steps: [
      "Open the first link below. Slack opens with the app already described. Choose your workspace, press Next, and check the list of rights. Then press Create.",
      "In the app's menu, open Install App, press Install to Workspace, and allow it.",
      "Copy the Bot User OAuth Token. It starts with xoxb-. Paste it below, and treat it like a password.",
      "In Slack, open each channel you want it to read, or to get notes in, and type /invite @Groundroot.",
    ],
    links: [{ title: "Make the app in Slack", url: MANIFEST_LINK }, { title: "Read Slack's guide", url: "https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests" }],
    copy: { label: "The app's description, if you'd rather paste it: in Slack press Create New App, From a manifest, and choose JSON", text: MANIFEST_TEXT },
    trouble: [
      { title: "Slack doesn't let me add an app", text: "In some workspaces an admin has to allow apps first. Ask one to approve it, or to do these steps and give you the token.", links: [] },
      { title: "I made this app before January 2027 and want notes to people", text: "It is missing one right: to open a direct message. In Slack, open the app, then OAuth & Permissions. Under Bot Token Scopes, press Add an OAuth Scope and add im:write. Check that chat:write, users:read and users:read.email are there too. Then press Reinstall to Workspace. The token normally stays the same. If Slack shows a new one, paste it here. Without it, all else goes on as before.", links: [{ title: "Open your Slack apps", url: "https://api.slack.com/apps" }] },
      { title: "I only want to send notes, and read no channel", text: "Paste the token and close this. Automations can use it right away, and no channel is read until you pick one.", links: [] },
      { title: "I already have a Groundroot app for notes", text: "Leave it as it is. This one is a second app, so you can delete one without the other.", links: [] },
    ],
  },
  openai: {
    label: "OpenAI API key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot asks OpenAI's model your buyers' questions once a month, through its paid API. Connecting alone asks nothing: an owner sees the likely cost on the page AI answers and switches it on there.",
    steps: ["Sign in to the OpenAI platform. It is a different account from ChatGPT, with its own billing.", "Make a project named Groundroot, add credit, and set a monthly limit for the project.", "Under API keys, make a new secret key for that project. If you limit its rights, allow Models and Responses.", "Copy it and paste it below."],
    links: [{ title: "Open API keys", url: "https://platform.openai.com/api-keys" }, { title: "See what it costs", url: "https://platform.openai.com/docs/pricing" }],
    trouble: [{ title: "Is this the same as asking the app?", text: "Not quite. The API gives the model's own answer after a web search. The app may use another model, and what it knows about the person asking.", links: [] }],
  },
  anthropic: {
    label: "Anthropic API key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot asks Anthropic's model your buyers' questions once a month, through its paid API. Connecting alone asks nothing: an owner sees the likely cost on the page AI answers and switches it on there.",
    steps: ["Sign in to the Claude Console. It is separate from a Claude subscription, with its own billing.", "Make a workspace named Groundroot, add credit, and set a monthly spend limit for it.", "An admin also has to allow web search in the Console's privacy settings.", "Under API keys, make a key for that workspace, copy it, and paste it below."],
    links: [{ title: "Open API keys", url: "https://platform.claude.com/settings/keys" }, { title: "See what it costs", url: "https://platform.claude.com/docs/en/about-claude/pricing" }],
    trouble: [{ title: "Is this the same as asking the app?", text: "Not quite. The API gives the model's own answer after a web search. The app may use another model, and what it knows about the person asking.", links: [] }],
  },
  perplexity: {
    label: "Perplexity API key", heading: "Make a key, then paste it", submit: "Connect", isFile: false, letIn: null,
    how: "Groundroot asks Perplexity's model your buyers' questions once a month, through its paid API. Connecting alone asks nothing: an owner sees the likely cost on the page AI answers and switches it on there.",
    steps: ["Sign in to Perplexity's API platform and add credit.", "Make an API group named Groundroot, and make a key in it.", "Copy the key and paste it below."],
    links: [{ title: "Open the API platform", url: "https://console.perplexity.ai" }, { title: "See what it costs", url: "https://docs.perplexity.ai/docs/getting-started/pricing" }],
    trouble: [{ title: "Is this the same as asking the app?", text: "Not quite. The API gives the model's own answer after a web search. The app may use another model, and what it knows about the person asking.", links: [] }],
  },
};

/** `sharedBy` is the title of another Google tool, if one is connected with a key. */
export function keyWay(kind: ToolKind, tool: string, sharedBy: string | null = null): Way {
  const help = KEYS[kind];
  if (!help) throw new Error(`${kind} can be connected with a key, but ways.ts has no steps for it`);
  const { how, sharing, ...rest } = help;
  return { route: "direct", title: help === SHEET ? `Read a Google Sheet for ${tool}` : `Connect ${tool} with a key`, how, needsKey: { copy: null, address: null, clientId: null, ...rest, shared: sharing && sharedBy ? { tool: sharedBy, ...sharing } : null } };
}
