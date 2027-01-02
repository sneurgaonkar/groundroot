// What each tool is, how it can be connected and what it brings. Plain facts
// only: nothing here talks to the outside. The wording is what the owner reads.
import { ACTIVITY_KINDS, TEXT_KINDS, type ActivityKind, type ObjectName, type RouteName, type TableObject, type TextKind, type ToolKind } from "./types.ts";

export type Column = { name: string; label: string; help: string; required: boolean; /** Headings other tools use for it, lower case. */ also: readonly string[]; /** What to do if no column holds it, behind "Pick the column that holds this." */ ifMissing?: string; /** Set if one answer may stand for the whole file: the answers to offer. */ perFile?: readonly string[] };
export type Upload = { object: TableObject; title: string; columns: readonly Column[] };
export type Tool = {
  kind: ToolKind;
  title: string;
  description: string;
  /** What appears in Groundroot once it is connected. */
  brings: string;
  /** Best first. */
  routes: readonly RouteName[];
  /** What a sync reads, in this order. Contacts and deals point to companies, and deals to stages and owners, so those come first. */
  objects: readonly ObjectName[];
  /** What the owner picks once the key works. Uploads never ask. */
  choice: { title: string; help: string; asksBrandWords: boolean; what: "website" | "account" | "calendars" | "channels" | "steps" | "tables" | "model" } | null;
  uploads: readonly Upload[];
  /**
   * For daily numbers: how many days before today the newest day normally is. late.ts judges by it. Left out: a gap
   * says nothing. An ad platform sends no row while every campaign is paused, so it may only have one if its connector adds zeros.
   */
  daysBehind?: number;
  /** It can also tell when someone wrote, called or met, if an owner picks that. */
  activity?: readonly ActivityKind[];
  /** Its meetings don't say whether the guest came. */
  silentMeetings?: true;
  /** The kinds whose text can be copied too. */
  texts?: readonly TextKind[];
  /** Its key is for a Google Sheet that is read each night in place of a file, by the same rules. */
  sheet?: true;
};

const column = (name: string, label: string, help: string, also: string[] = [], required = false): Column => ({ name, label, help, required, also });
const need = (name: string, label: string, help: string, also: string[] = []): Column => column(name, label, help, also, true);

const noId = (inSalesforce: string) => `If your file has none, add it where you export and upload the new file, or a second upload would double everything. In a Salesforce report, press Edit, add the column ${inSalesforce}, and export again.`;
const CRM_UPLOADS: readonly Upload[] = [
  { object: "companies", title: "Companies", columns: [
    { ...need("externalId", "Record ID", "The company's ID in your CRM. It lets a second upload update the same company.", ["record id", "company id", "id", "account id"]), ifMissing: noId("Account ID") },
    need("name", "Company name", "", ["company name", "name", "account name", "company"]),
    column("domain", "Website domain", "Such as harborlane.example. It links calls and meetings to the company.", ["company domain name", "domain", "website", "website url"]),
    column("employees", "Number of employees", "", ["number of employees", "employees"]),
    column("segment", "Segment", "However you group companies, such as Small or Enterprise.", ["segment", "industry", "type"]),
    column("ownerName", "Owner", "Who looks after the company.", ["company owner", "account owner", "owner", "organization owner"]),
    column("region", "Region", "A region, a territory or a country.", ["region", "territory", "sales region", "country/region", "country", "billing country"]),
    column("contractStartsOn", "Contract start", "", ["contract start", "contract start date", "customer since"]),
    column("renewsOn", "Renewal date", "The day the contract ends or renews.", ["renewal date", "renews on", "renewal", "contract end", "contract end date"]),
  ] },
  { object: "contacts", title: "Contacts", columns: [
    { ...need("externalId", "Record ID", "The contact's ID in your CRM.", ["record id", "contact id", "id", "lead id"]), ifMissing: noId("Contact ID") },
    column("name", "Full name", "", ["name", "full name"]),
    column("firstName", "First name", "Use this and Last name if there is no full name.", ["first name"]),
    column("lastName", "Last name", "", ["last name"]),
    column("email", "Email", "", ["email", "email address"]),
    column("companyExternalId", "Company record ID", "The ID of the contact's company in the companies file.", ["associated company ids (primary)", "associated company ids", "primary associated company id", "company id", "account id", "associated company id"]),
    need("createdAt", "Created on", "", ["create date", "created date", "created at", "created on", "created"]),
    column("qualifiedAt", "Qualified on", "The day sales accepted the contact.", ["became a sales qualified lead date", "date entered \"sales qualified lead (lifecycle stage pipeline)\"", "qualified date", "qualified on"]),
    column("source", "Source", "Where the contact came from, such as LinkedIn.", ["original source", "original traffic source", "lead source", "source"]),
    column("sourceDetail", "Source detail", "The network of a paid social contact, such as LinkedIn. HubSpot calls it a drill-down.", ["original traffic source drill-down 1", "original source drill-down 1"]),
    column("campaign", "Campaign", "", ["campaign", "first touch converting campaign"]),
    column("createdByImport", "Added by an import", "Yes or no. Imported contacts don't count as new leads.", ["imported", "record source"]),
    column("jobTitle", "Job title", "", ["job title", "title"]),
    column("ownerName", "Owner", "Who looks after the contact.", ["contact owner", "owner", "lead owner", "person owner"]),
    column("optedOut", "Doesn't want emails", "Yes or no, or Unsubscribed.", ["unsubscribed from all email", "email opt out", "opted out", "opted out of email", "unsubscribed", "marketing status"]),
  ] },
  { object: "deals", title: "Deals", columns: [
    { ...need("externalId", "Record ID", "The deal's ID in your CRM.", ["record id", "deal id", "id", "opportunity id"]), ifMissing: noId("Opportunity ID") },
    need("name", "Deal name", "", ["deal name", "name", "opportunity name"]),
    column("companyExternalId", "Company record ID", "The ID of the deal's company in the companies file.", ["associated company ids (primary)", "associated company ids", "primary associated company id", "company id", "account id", "associated company id"]),
    column("ownerRef", "Owner", "Who works on the deal.", ["deal owner", "owner", "opportunity owner"]),
    need("stage", "Stage", "", ["deal stage", "stage"]),
    column("amount", "Amount", "Such as 12400 or $12,400.00.", ["amount", "value"]),
    column("currency", "Currency", "A three-letter code. Left out, it is the workspace's currency.", ["currency", "deal currency code", "amount currency", "opportunity currency"]),
    need("createdAt", "Created on", "", ["create date", "created date", "created at", "created on", "created"]),
    column("closeDate", "Close date", "The expected or actual close date.", ["close date"]),
    column("source", "Source", "", ["original source type", "original traffic source", "lead source", "deal source", "source"]),
    column("sourceDetail", "Source detail", "The network of a paid social deal, such as LinkedIn. HubSpot calls it a drill-down.", ["original traffic source drill-down 1", "original source drill-down 1"]),
    column("isWon", "Won", "Yes or no. Left out, it is read from the stage, such as Closed won.", ["is closed won", "is won", "won"]),
    column("isClosed", "Closed", "Yes or no. Left out, it is read from the stage.", ["is deal closed?", "is closed", "closed"]),
    column("closeReason", "Why it was lost or won", "The reason that your CRM keeps for a closed deal.", ["closed lost reason", "lost reason", "loss reason", "close reason", "reason lost"]),
    column("wonReason", "Why it was won", "Only if your file has a column of its own for it.", ["closed won reason", "won reason", "win reason"]),
    column("contactExternalIds", "Contact record IDs", "The people on the deal, by their IDs in the contacts file, with a semicolon between them.", ["associated contact ids", "associated contact ids (primary)", "contact ids", "contact id", "primary contact id"]),
  ] },
];

/** The names of the columns are the ones that support tools use. What a customer wrote has no column here, on purpose. */
const TICKET_UPLOADS: readonly Upload[] = [{ object: "tickets", title: "Support tickets", columns: [
  need("externalId", "Ticket ID", "The ticket's number in your support tool. It lets a newer file update the same ticket.", ["ticket id", "id", "ticket number", "ticket #", "conversation id", "record id", "case number"]),
  need("openedAt", "Opened on", "", ["opened on", "opened at", "opened", "requested", "created at", "created", "created on", "create date", "created date", "date created", "created date/time", "conversation created at"]),
  need("state", "Status", "Such as Open, Pending or Solved.", ["status", "ticket status", "state", "conversation state"]),
  column("closedAt", "Closed on", "", ["closed on", "closed at", "closed", "close date", "closed date", "date closed", "solved", "solved at", "solved on", "resolved at", "resolved on"]),
  column("priority", "Priority", "Only Urgent and Critical count as urgent.", ["priority", "ticket priority", "urgency", "severity"]),
  column("topic", "Topic", "A category such as Billing. Only short words that come again count. Never pick a subject.", ["topic", "category", "ticket category", "type", "ticket type", "issue type", "request type", "contact reason"]),
  column("domain", "Company's website", "One of the next three finds the company. This one is the surest.", ["company domain", "company domain name", "domain", "website", "organization domain", "company website"]),
  column("email", "Customer's email", "Only the part behind the @ is used.", ["email", "email address", "requester email", "customer email", "contact email", "user email"]),
  column("companyName", "Company name", "It has to be written as in your CRM.", ["company", "company name", "organization", "organization name", "associated company", "associated company (primary)", "account name", "requester organization"]),
] }];

const TICKETS_BRING = "How many tickets a company has open, since when, and what they are about. Never what someone wrote, not even a subject.";

/** For a CRM's own file these are called Record ID. A billing tool names them otherwise. */
const NO_BILLING_ID = "If your file has none, look for it among the columns that your billing tool can add to an export. Without it, a second upload would double everything.";
const CUSTOMER = need("customerRef", "Customer ID", "The customer's ID in your billing tool. It keeps one customer's invoices and subscriptions together.", ["customer id", "customer", "customer.id", "account id", "account code", "customer number"]);
const CUSTOMER_EMAIL = column("email", "Customer email", "It finds the company by the part after the @. The address itself isn't kept.", ["customer email", "email", "billing email", "customer.email", "email address"]);
const CURRENCY = column("currency", "Currency", "A three-letter code. Left out, it is the workspace's currency.", ["currency", "currency code"]);
const DAY = need("day", "Day", "", ["date", "day", "start date (in utc)", "reporting starts"]);

const MAIL_TOOLS = ["ActiveCampaign", "Brevo", "HubSpot", "Kit", "Klaviyo", "Mailchimp", "MailerLite"];

const STEPS: Tool["choice"] = { title: "Your steps, and who doesn't count", help: "Say what a signup and real use are, name the setup steps in between, and leave out your own team and testers.", asksBrandWords: false, what: "steps" };

const ANSWERS = "Once a month, its answers to your buyers' questions: who is named, which pages it cites, and what it says about you. Nothing is asked until an owner has seen the likely cost and switched it on.";
const MODEL: Tool["choice"] = { title: "Which model?", help: "These are the models your key can use, newest first. Pick one that is made for text and can search the web. Small ones cost much less, and large ones are closer to what people pay for.", asksBrandWords: false, what: "model" };

export const TOOLS: Record<ToolKind, Tool> = {
  hubspot: {
    kind: "hubspot", title: "HubSpot", description: "Your CRM: companies, contacts and deals.",
    brings: "Leads, qualified leads, pipeline, won revenue and the history of every deal.",
    routes: ["direct", "csv"], objects: ["pipelines", "owners", "companies", "contacts", "deals", "forms"], choice: null, uploads: CRM_UPLOADS, activity: ACTIVITY_KINDS, texts: TEXT_KINDS,
  },
  salesforce: {
    kind: "salesforce", title: "Salesforce", description: "Your CRM: accounts, contacts, leads and opportunities.",
    brings: "Leads, qualified leads, pipeline, won revenue and the history of every opportunity.",
    routes: ["direct", "csv"], objects: ["pipelines", "owners", "companies", "contacts", "deals"], choice: null, uploads: CRM_UPLOADS, activity: ["email", "call", "meeting", "task"],
    silentMeetings: true, // A standard event has no field for how it ended.
  },
  attio: {
    kind: "attio", title: "Attio", description: "Your CRM: companies, people and deals.",
    brings: "Leads, qualified leads, pipeline, won revenue and the history of every deal.",
    routes: ["direct", "csv"], objects: ["pipelines", "owners", "companies", "contacts", "deals"], choice: null, uploads: CRM_UPLOADS, activity: ["call", "meeting", "task"],
    silentMeetings: true, // It says who accepted, and not who came.
  },
  pipedrive: {
    kind: "pipedrive", title: "Pipedrive", description: "Your CRM: organizations, people and deals.",
    brings: "Leads, qualified leads, pipeline, won revenue and the history of every deal.",
    routes: ["direct", "csv"], objects: ["pipelines", "owners", "companies", "contacts", "deals"], choice: null, uploads: CRM_UPLOADS, activity: ["call", "meeting", "task"],
  },
  google_analytics: {
    kind: "google_analytics", title: "Google Analytics", description: "Visits to your website, and what people did there.",
    brings: "Visits and key actions by channel, one total a day.",
    routes: ["direct", "csv"], objects: ["days"], daysBehind: 2, // yesterday can take another day: https://support.google.com/analytics/answer/11198161
    choice: { title: "Which website?", help: "Pick the Google Analytics property for your main website.", asksBrandWords: false, what: "website" },
    uploads: [{ object: "days", title: "Daily visits", columns: [
      DAY, need("channel", "Channel", "Such as Organic search or Email.", ["session default channel group", "session primary channel group (default channel group)", "default channel group", "channel"]),
      need("sessions", "Visits", "", ["sessions", "visits"]), column("keyEvents", "Key actions", "", ["key events", "conversions"]),
    ] }],
  },
  search_console: {
    kind: "search_console", title: "Google Search Console", description: "How people find you in Google search.",
    brings: "Search clicks and views, the pages and searches they came from, and which of your pages Google knows.",
    routes: ["direct", "csv"], objects: ["days", "searches"], daysBehind: 3, // https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data
    choice: { title: "Which website?", help: "Pick your main website. Then check the names that people search for when they already know you, such as your company and products.", asksBrandWords: true, what: "website" },
    uploads: [{ object: "days", title: "Daily searches", columns: [
      DAY, need("clicks", "Clicks", "", ["clicks"]), column("impressions", "Views in search", "", ["impressions"]),
      column("brand", "Search with your name in it", "Yes or no. Left out, the row counts as not split.", ["brand", "branded"]),
    ] }],
  },
  google_calendar: {
    kind: "google_calendar", title: "Google Calendar", description: "Who your team meets, and when.",
    brings: "Meetings with people from outside, matched to your companies, and a short brief the evening before.",
    routes: ["direct", "csv"], objects: ["meetings"],
    choice: { title: "Whose calendars?", help: "Each person shares their own calendar with the address below. Then you add their calendar here.", asksBrandWords: false, what: "calendars" },
    // An .ics file has a fixed form, so there are no columns to match. See ics/routes.ts.
    uploads: [{ object: "meetings", title: "Calendar", columns: [] }],
  },
  outlook_calendar: {
    kind: "outlook_calendar", title: "Outlook calendar", description: "Who your team meets, and when, if your team uses Outlook.",
    brings: "Meetings with people from outside, matched to your companies, and a short brief the evening before.",
    routes: ["direct", "csv"], objects: ["meetings"], choice: null,
    uploads: [{ object: "meetings", title: "Calendar", columns: [] }],
  },
  google_ads: {
    kind: "google_ads", title: "Google Ads", description: "What you spend on Google Ads, and what Google says it brought.",
    brings: "Spend, clicks and conversions by campaign, keyword, search term and landing page, one total a day.",
    // No daysBehind: no row comes while every campaign is paused, and that is nothing to worry about.
    routes: ["direct"], objects: ["days"],
    choice: { title: "Which ad account?", help: "Pick the account your ads run in. Its numbers then come from here, and the ones for Google Ads in a file are left out.", asksBrandWords: false, what: "account" },
    uploads: [],
  },
  ad_spend: {
    kind: "ad_spend", title: "Ad spend", description: "What you spend on ads, from any ad platform.",
    brings: "Spend, clicks and leads by platform and campaign.",
    routes: ["csv", "direct"], sheet: true, objects: ["days"], choice: null,
    uploads: [{ object: "days", title: "Daily ad spend", columns: [
      DAY, { ...need("platform", "Platform", "Such as LinkedIn Ads or Google Ads.", ["platform", "source", "network"]), perFile: ["Google Ads", "LinkedIn Ads", "Meta Ads", "Microsoft Ads"] },
      need("campaign", "Campaign", "", ["campaign", "campaign name"]), need("spend", "Spend", "Such as 184 or $184.00.", ["spend", "cost", "total spent", "amount spent"]),
      column("lastDay", "Last day of the row", "Only Meta Ads has it. A row that covers more than one day is turned away.", ["reporting ends"]),
      column("currency", "Currency", "A three-letter code. Left out, it is the workspace's currency.", ["currency", "currency code"]), column("clicks", "Clicks", "", ["clicks", "link clicks", "clicks (all)"]),
      column("leads", "Leads the platform counts", "Such as Conversions in Google Ads, or Leads in Meta Ads. It is shown beside the leads in your CRM, and never added to them.", ["leads", "conversions"]),
      column("status", "Campaign status", "Such as Enabled or Paused. It tells the weekly review when a campaign was switched on or off.", ["campaign status", "campaign state", "campaign delivery", "status"]),
      column("budget", "Campaign budget", "Such as 300 or $300.00. It tells the weekly review when a budget changed.", ["campaign budget", "campaign daily budget", "budget", "daily budget"]),
    ] }],
  },
  email_files: {
    kind: "email_files", title: "Email results", description: "What came of the emails you sent, from any email tool.",
    brings: "Sent, delivered, bounced, clicks, replies and unsubscribes for each email.",
    routes: ["csv"], objects: ["days"], choice: null,
    // Headings from the makers' own help pages where they name them. docs/connect-files.md says which.
    uploads: [{ object: "days", title: "Emails you sent", columns: [
      need("day", "Day it was sent", "", ["message send date time", "broadcast send date", "send date of broadcast", "sent date", "send date", "date sent", "time sent", "date"]),
      { ...need("platform", "Email tool", "Such as Mailchimp or HubSpot.", ["email tool", "tool", "platform"]), perFile: MAIL_TOOLS },
      need("campaign", "Name of the email", "The name that it has in your tool. With the same name as in your links, its leads stand beside it.", ["campaign name", "broadcast name", "email name", "campaign", "name", "campaign subject", "subject line"]),
      need("sent", "Sent", "How many people it went to.", ["total recipients", "emails sent", "sent", "# sends", "sends", "total sent", "recipients", "number of recipients"]),
      column("delivered", "Delivered", "How many arrived. Left out, it is sent less bounced. Every rate is worked out from it.", ["total deliveries", "emails delivered", "successful deliveries", "deliveries", "delivered"]),
      column("bounced", "Bounced", "How many didn't arrive.", ["total bounced", "bounced", "bounces", "# bounces", "total bounces"]),
      column("clicks", "People who clicked", "Each person once. Don't pick a column that counts every click.", ["unique clicks", "clicked", "clicks", "# clicks", "number of clicks"]),
      column("replies", "People who replied", "", ["unique replies", "replied", "replies"]),
      column("unsubscribes", "Unsubscribed", "", ["unique unsubscribes", "unsubscribed", "unsubscribes", "# unsubscribes", "total unsubscribes"]),
      column("complaints", "Marked as spam", "", ["total spam complaints", "spam complaints", "complaints", "abuse reports", "spam reports"]),
      column("opens", "People who opened", "Shown small, because mail programs open emails by themselves.", ["unique opens", "opened", "opens", "# opens", "number of opens"]),
      column("channel", "Sent as", "Only if your tool sends text messages too. Rows that aren't email are left out.", ["send channel"]),
    ] }],
  },
  stripe: {
    kind: "stripe", title: "Stripe", description: "What your customers pay for, and what you billed them.",
    brings: "Revenue that comes in each month, what is new, grown, shrunk and lost, and whether won deals were billed.",
    routes: ["direct"], objects: ["subscriptions", "invoices"], choice: null, uploads: [],
  },
  billing_files: {
    kind: "billing_files", title: "Another billing tool", description: "Subscriptions and invoices from any other billing tool that can save them as a file.",
    brings: "Revenue that comes in each month, what is new, grown, shrunk and lost, and whether won deals were billed.",
    routes: ["csv"], objects: ["subscriptions", "invoices"], choice: null,
    // Headings from the exports of Stripe, Chargebee and Recurly, and what people call them by hand. docs/connect-files.md says what each means.
    uploads: [
      { object: "subscriptions", title: "Subscriptions", columns: [
        { ...need("externalId", "Subscription ID", "It lets a newer file update the same subscription.", ["subscription id", "subscription.id", "id", "uuid"]), ifMissing: NO_BILLING_ID },
        { ...CUSTOMER, ifMissing: NO_BILLING_ID }, CUSTOMER_EMAIL,
        column("product", "Product", "", ["product", "plan", "product name", "plan name", "plan id"]),
        column("status", "Status", "Such as Active, Trial, Past due, Paused or Canceled. Left out, a subscription counts as active until its end.", ["status", "subscription status", "state"]),
        need("amount", "Amount", "What the customer pays each time, without tax. For all seats together.", ["amount", "plan amount", "total amount", "price"]),
        { ...need("every", "Billed every", "How often the customer pays this amount.", ["interval", "billing period", "billing interval", "billed every", "frequency"]), perFile: ["Month", "Quarter", "Year"] },
        CURRENCY,
        need("startedOn", "Started on", "", ["start date (utc)", "start date", "started on", "started at", "subscription start", "activated at", "created (utc)"]),
        column("renewsOn", "Renews on", "", ["current period end (utc)", "current period end", "renews on", "renewal date", "next billing date", "next billing at"]),
        column("endedOn", "Ended on", "The day it ended, or will end.", ["ended at (utc)", "ended at", "ended on", "end date", "cancelled at", "canceled at", "expires at"]),
      ] },
      { object: "invoices", title: "Invoices", columns: [
        { ...need("externalId", "Invoice ID", "It lets a newer file update the same invoice.", ["invoice id", "id", "invoice number", "number"]), ifMissing: NO_BILLING_ID },
        { ...CUSTOMER, ifMissing: NO_BILLING_ID }, CUSTOMER_EMAIL,
        need("billedOn", "Invoice date", "", ["date (utc)", "invoice date", "date", "issued on", "issue date", "created (utc)"]),
        need("billed", "Amount without tax", "A column with tax in it would make every number too high.", ["subtotal", "amount without tax", "net amount", "net", "total excluding tax"]),
        column("paid", "Paid amount", "Left out, an invoice whose status is Paid counts as paid in full.", ["amount paid", "paid amount", "paid"]),
        column("status", "Status", "Such as Paid, Open, Draft or Void. Drafts and void invoices are left out.", ["status", "invoice status", "state"]), CURRENCY,
      ] },
    ],
  },
  other_crm: {
    kind: "other_crm", title: "Another CRM", description: "Any other CRM that can save its records as a file.",
    brings: "Leads, qualified leads, pipeline and won revenue. Deal history builds up from your first upload on.",
    routes: ["csv", "direct"], sheet: true, objects: ["companies", "contacts", "deals"], choice: null, uploads: CRM_UPLOADS,
  },
  seo_files: {
    kind: "seo_files", title: "Links and rankings", description: "What an SEO tool knows about your website, from a file.",
    brings: "How many other websites link to each of your pages, and your places in search if Search Console isn't connected.",
    routes: ["csv", "direct"], sheet: true, objects: ["searches", "links"], choice: null,
    uploads: [
      { object: "links", title: "Links to your pages", columns: [
        need("page", "Page", "The full address of your page.", ["target page", "target url", "target", "page", "url", "page url", "top linked pages"]),
        need("sites", "Websites that link to it", "How many different websites, not how many links.", ["linking sites", "referring domains", "domains", "ref. domains", "linking domains", "linking root domains"]),
      ] },
      { object: "searches", title: "Rankings", columns: [
        column("day", "Day or week", "Left out, the file counts for the last whole week.", ["date", "day", "week"]),
        column("page", "Page", "The full address of your page. The file needs a page, a search or both.", ["page", "url", "landing page", "address", "top pages", "ranking url", "current url"]),
        column("query", "Search", "What people type in.", ["query", "keyword", "search", "search term", "top queries"]),
        need("position", "Place in the results", "Such as 4 or 11.5.", ["position", "average position", "avg. position", "rank", "current position", "avg position"]),
        column("clicks", "Clicks", "", ["clicks"]), column("impressions", "Views in search", "", ["impressions"]),
        column("brand", "Search with your name in it", "Yes or no. Left out, the row counts as one without.", ["brand", "branded"]),
      ] },
    ],
  },
  fireflies: {
    kind: "fireflies", title: "Fireflies", description: "Transcripts of the calls that Fireflies records.",
    brings: "What customers say on calls, in their own words.",
    routes: ["direct"], objects: ["calls"], choice: null, uploads: [],
  },
  fathom: {
    kind: "fathom", title: "Fathom", description: "Transcripts of the calls that Fathom records.",
    brings: "What customers say on calls, in their own words.",
    routes: ["direct"], objects: ["calls"], choice: null, uploads: [],
  },
  zoom: {
    kind: "zoom", title: "Zoom", description: "Transcripts that Zoom writes of your meetings.",
    brings: "What customers say on calls, in their own words.",
    routes: ["direct"], objects: ["calls"], choice: null, uploads: [],
  },
  granola: {
    kind: "granola", title: "Granola", description: "Transcripts of the meetings that your team takes notes of in Granola.",
    brings: "What customers say on calls, in their own words.",
    routes: ["direct"], objects: ["calls"], choice: null, uploads: [],
  },
  // It holds what people upload on the Voices page. Connections shows it only once there is something, so that it can be deleted.
  call_files: {
    kind: "call_files", title: "Uploaded calls", description: "Transcript files that your team uploaded on the Voices page.",
    brings: "What customers say on calls, in their own words.",
    routes: [], objects: [], choice: null, uploads: [],
  },
  intercom: {
    kind: "intercom", title: "Intercom", description: "Your support: conversations and tickets, by company.",
    brings: TICKETS_BRING, routes: ["direct", "csv"], objects: ["tickets"], choice: null, uploads: TICKET_UPLOADS,
  },
  zendesk: {
    kind: "zendesk", title: "Zendesk", description: "Your support: tickets, by company.",
    brings: TICKETS_BRING, routes: ["direct", "csv"], objects: ["tickets"], choice: null, uploads: TICKET_UPLOADS,
  },
  ticket_files: {
    kind: "ticket_files", title: "Another support tool", description: "Support tickets from any tool that can save them as a file.",
    brings: TICKETS_BRING,
    routes: ["csv"], objects: ["tickets"], choice: null, uploads: TICKET_UPLOADS,
  },
  slack: {
    kind: "slack", title: "Slack", description: "Where Groundroot tells you that something needs a look.",
    brings: "A note when a sync fails or a backup is missed, and one when it is fixed.",
    routes: ["direct"], objects: [], choice: null, uploads: [],
  },
  teams: {
    kind: "teams", title: "Microsoft Teams", description: "Where Groundroot tells you that something needs a look, if your team uses Teams.",
    brings: "A note when a sync fails or a backup is missed, and one when it is fixed.",
    routes: ["direct"], objects: [], choice: null, uploads: [],
  },
  slack_channels: {
    kind: "slack_channels", title: "Slack channels", description: "What your team says about the product in channels you pick, and notes to a channel or a person.",
    brings: "Single sentences about your features and buyers' questions, for the nightly look at what may have changed in the Brain.",
    routes: ["direct"], objects: ["messages"],
    choice: { title: "Which channels?", help: "Pick the channels where your team talks about the product or about customers. Only channels that you invited the app to are listed.", asksBrandWords: false, what: "channels" },
    uploads: [],
  },
  posthog: {
    kind: "posthog", title: "PostHog", description: "Who signs up for your product, how far they get, and what is used.",
    brings: "For a product that people can start by themselves: signups, each setup step, who is stuck and who came back. If you want, also how often each event happens on each day.",
    routes: ["direct"], objects: ["signups", "events"], choice: STEPS, uploads: [], daysBehind: 1,
  },
  other_product: {
    kind: "other_product", title: "Another product tool", description: "Signups from any other tool that can save them as a file.",
    brings: "For a product that people can start by themselves: signups, each setup step, who is stuck and who came back.",
    routes: ["csv", "direct"], sheet: true, objects: ["signups"], choice: STEPS,
    uploads: [{ object: "signups", title: "Signups", columns: [
      need("externalId", "Person ID", "The person's ID in your product. It lets a newer file update the same person.", ["person id", "user id", "distinct id", "distinct_id", "user_id", "id", "account id"]),
      column("email", "Email", "It finds their company and contact, and leaves out your own team. Only a one-way fingerprint is kept.", ["email", "email address"]),
      need("signedUpAt", "Signed up on", "", ["signed up on", "signed up at", "sign up date", "signup date", "created at", "created", "created on"]),
      ...Array.from({ length: 6 }, (_, i) => column(`s${i + 1}`, `Setup step ${i + 1} on`, i === 0 ? "The day they first did your first setup step. Leave out the ones you don't have." : "", [`step ${i + 1}`])),
      column("use", "First real use on", "The day they first got real use out of the product.", ["first use", "first used", "activated at", "activated on"]),
      column("lastSeenAt", "Last used on", "The last day they used the product.", ["last seen", "last seen at", "last active", "last used"]),
    ] }],
  },
  bigquery: {
    kind: "bigquery", title: "Google BigQuery", description: "A few tables of your own data warehouse. You don't need one to use Groundroot.",
    brings: "Companies, contacts and deals, read each night from the tables that you allow.",
    // The columns of a table are matched like those of a file, but no file can be uploaded here.
    routes: ["direct"], objects: ["companies", "contacts", "deals"], uploads: CRM_UPLOADS,
    choice: { title: "Which tables?", help: "Only the tables you name here can be read. Everything else in your warehouse is refused.", asksBrandWords: false, what: "tables" },
  },
  openai: {
    kind: "openai", title: "OpenAI", description: "The company behind ChatGPT. Its model is asked what your buyers ask.",
    brings: ANSWERS, routes: ["direct"], objects: [], choice: MODEL, uploads: [],
  },
  anthropic: {
    kind: "anthropic", title: "Anthropic", description: "The company behind Claude. Its model is asked what your buyers ask.",
    brings: ANSWERS, routes: ["direct"], objects: [], choice: MODEL, uploads: [],
  },
  perplexity: {
    kind: "perplexity", title: "Perplexity", description: "An assistant that answers from the web. It is asked what your buyers ask.",
    brings: ANSWERS, routes: ["direct"], objects: [], choice: null, uploads: [],
  },
};

export const ACTIVITY_WORDS: Record<ActivityKind, string> = { email: "Emails", call: "Calls", meeting: "Meetings", note: "Notes", task: "Tasks" };

/** False for Slack, uploaded calls and AI models: nothing is copied from them. */
export const syncs = (kind: string): boolean => Object.hasOwn(TOOLS, kind) && TOOLS[kind as ToolKind].objects.length > 0;

/** Does a Google Sheet stand in for the file here? */
export const readsSheet = ({ kind, route }: { kind: string; route: string }): boolean => route === "direct" && Object.hasOwn(TOOLS, kind) && TOOLS[kind as ToolKind].sheet === true;

/**
 * The daily numbers, with the same names from every route. `sessions` and
 * `key_events` have the dimension `channel`. `search_clicks` and
 * `search_impressions` have `brand`: "yes", "no" or "unknown". `ad_spend` is in
 * minor units (cents) and has `campaign` and `currency`. `ad_clicks` and
 * `ad_leads`, which is what the platform itself counts as a lead, have `campaign`.
 *
 * The next ones split the same visits another way, so they have names of their
 * own and are never added to `sessions`: `page_sessions` and `page_key_events`
 * have `page`, `device_sessions` has `device`. The same goes for ads: `ad_keyword_*` has
 * `keyword`, `ad_term_*` has `search` and `ad_page_*` has `page`, and they are
 * never added to `ad_spend`, `ad_clicks` or `ad_leads`. `visitors_7_days` and
 * `visitors_28_days` count different people over the days that end on that day.
 * They are never added up over days. `signups_28_days` is a product tool's own
 * count of new people over the 28 days that end on that day. `event_count` says how
 * often each `event` of a product happened, and `event_people` how many different
 * people did it on that day, which can't be added up over days either.
 *
 * `ai_sessions` and `ai_key_events` are the visits of the channel "AI
 * assistants" by `assistant`, and `ai_page_sessions` and `ai_page_key_events`
 * by `page`. Every day on which that channel stands on its own has a row of
 * `ai_sessions`, even if it is zero. Before the first one, those visits are
 * still in the channel the analytics tool gave them.
 *
 * `email_*` is what came of an email, by `campaign`, which is its name. All of
 * it is on the day the email was sent, whenever someone clicked. Each person
 * counts once for an email, so clicks are people and not every click.
 */
export const DAY_METRICS = [
  "sessions", "key_events", "search_clicks", "search_impressions", "ad_spend", "ad_clicks", "ad_leads",
  "page_sessions", "page_key_events", "device_sessions", "visitors_7_days", "visitors_28_days",
  "ad_keyword_spend", "ad_keyword_clicks", "ad_keyword_leads", "ad_term_spend", "ad_term_clicks", "ad_term_leads", "ad_page_spend", "ad_page_clicks", "ad_page_leads",
  "ai_sessions", "ai_key_events", "ai_page_sessions", "ai_page_key_events", "event_count", "event_people",
  "email_sent", "email_delivered", "email_bounced", "email_clicks", "email_replies", "email_unsubscribes", "email_complaints", "email_opens",
] as const;
/** The part of a day that belongs to none of the named pages or devices. */
export const REST = "All others";

export { CHANNELS, type Channel } from "./channel-names.ts";
