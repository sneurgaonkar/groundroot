import { afterEach, describe, expect, test, vi } from "vitest";
import { SHEET_FIELDS, type Service } from "./allowed.ts";
import { send } from "./send.ts";
import { CHANNEL_NOTICE } from "./slack-channels/notice.ts";
import { cardOf } from "./teams/index.ts";
import { answerWith, json, OUTLOOK_LINK, OUTLOOK_PERSONAL, SLACK_ADDRESS, TEAMS_ADDRESS } from "./test-helpers.ts";

afterEach(() => void vi.restoreAllMocks());

const SITE = "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aharborlane.example";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/maya%40harborlane.example";
const HUB = "https://api.hubapi.com/crm/objects/2026-09";
const LINKS = "https://api.hubapi.com/crm/associations/2026-09";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";
const ADS = "https://googleads.googleapis.com/v26";
const BQ = "https://bigquery.googleapis.com/bigquery/v2/projects/made-up-project";
const SHEET = "https://sheets.googleapis.com/v4/spreadsheets/1MadeUpSheetForTests0001", ONE_TAB = "majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE";
const ZOOM = "https://api.zoom.us/v2", ZOOM_FILE = "https://us02web.zoom.us/rec/meeting/transcript/download/made-up", NOTE = "https://public-api.granola.ai/v1/notes/not_00000000000001";
const SF = "https://harborlane.my.salesforce.com/services";
const ATTIO = "https://api.attio.com/v2";
const PD = "https://harborlane.pipedrive.com/api";
const ZD = "https://harborlane.zendesk.com", ZD_LIST = "page%5Bsize%5D=100";
const IC = "https://api.intercom.io";
const STRIPE = "https://api.stripe.com/v1";
const ONE = "0d1e2f3a-0000-4000-8000-000000000001";
const asking = (question: string, path = "query") => `${SF}/data/v68.0/${path}?${new URLSearchParams({ q: question })}`;
/** What each tool offers that changes, creates or deletes something, or that shows more than we need. */
const REFUSED: Record<Exclude<Service, "example">, string[]> = {
  hubspot: [
    ...["companies", "contacts", "deals"].flatMap((object) => [`POST ${HUB}/${object}`, `PATCH ${HUB}/${object}/1`, `DELETE ${HUB}/${object}/1`, `PUT ${HUB}/${object}/1/associations/deals/2`, ...["create", "update", "upsert", "archive"].map((what) => `POST ${HUB}/${object}/batch/${what}`), `POST ${HUB}/${object}/merge`, `POST ${HUB}/${object}/gdpr-delete`]),
    ...["emails", "calls", "meetings", "notes", "tasks"].flatMap((kind) => [
      `GET ${HUB}/${kind}`, `GET ${HUB}/${kind}/1`, `POST ${HUB}/${kind}`, `PATCH ${HUB}/${kind}/1`, `DELETE ${HUB}/${kind}/1`, ...[...(kind === "tasks" ? ["read"] : []), "create", "update", "archive"].map((what) => `POST ${HUB}/${kind}/batch/${what}`),
      ...["create", "archive", "associate/default", "labels/archive"].map((what) => `POST ${LINKS}/${kind}/deals/batch/${what}`), `POST ${LINKS}/${kind}/tickets/batch/read`, `POST ${LINKS}/deals/${kind}/batch/read`,
    ]),
    "GET https://api.hubapi.com/crm/owners/2026-09/1", "POST https://api.hubapi.com/crm/owners/2026-09", ...["POST", "PATCH", "PUT", "DELETE"].flatMap((method) => [`${method} https://api.hubapi.com/marketing/v3/forms`, `${method} https://api.hubapi.com/marketing/v3/forms/1`]),
    "GET https://api.hubapi.com/form-integrations/v1/submissions/forms/1",
    `GET ${HUB}/tickets`, "POST https://api.hubapi.com/crm/pipelines/2026-09/deals", "POST https://api.hubapi.com/marketing/v3/emails", "DELETE https://api.hubapi.com/crm/pipelines/2026-09/deals/1",
  ],
  salesforce: [
    ...["Account", "Contact", "Lead", "Opportunity", "Task"].flatMap((object) => [`POST ${SF}/data/v68.0/sobjects/${object}`, `GET ${SF}/data/v68.0/sobjects/${object}`, `GET ${SF}/data/v68.0/sobjects/${object}/001Kx0000000001`, ...["PATCH", "DELETE"].map((method) => `${method} ${SF}/data/v68.0/sobjects/${object}/001Kx0000000001`)]),
    ...["composite", "composite/batch", "composite/tree/Lead", "jobs/ingest", "jobs/query", "process/rules", "actions/standard/emailSimple", "graphql", "query"].map((path) => `POST ${SF}/data/v68.0/${path}`),
    ...["search?q=x", "limits", "sobjects", "sobjects/User/describe", "tooling/query?q=SELECT+Id+FROM+ApexClass", "query/01gMADEUP-2000", "analytics/reports", "query", "queryAll"].map((path) => `GET ${SF}/data/v68.0/${path}`),
    `POST ${SF}/Soap/u/68.0`, `GET ${SF}/oauth2/token`, `POST ${SF}/oauth2/revoke`, `GET ${SF}/oauth2/userinfo`, `POST ${SF}/apexrest/x`, `POST ${SF}/oauth2/token?grant_type=password`, `GET ${SF}/data/v60.0/query?q=SELECT+Id+FROM+Lead+ORDER+BY+Id+LIMIT+1`,
    // Questions that bring text that people wrote, leave a trace, or are more than one.
    ...["SELECT Id, Description FROM Task ORDER BY Id LIMIT 1", "SELECT Id, TextBody FROM EmailMessage ORDER BY Id LIMIT 1", "SELECT Id, HtmlBody FROM EmailMessage ORDER BY Id LIMIT 1", "SELECT Id, Headers FROM EmailMessage ORDER BY Id LIMIT 1", "SELECT Id FROM Lead WHERE Description = 'x' ORDER BY Id LIMIT 1", "SELECT FIELDS(ALL) FROM Lead ORDER BY Id LIMIT 1",
      "SELECT Id FROM Lead ORDER BY Id LIMIT 1 FOR VIEW", "SELECT Id FROM Lead WHERE Name = 'x' FOR REFERENCE", "SELECT Id FROM Lead WHERE Name = 'x' UPDATE TRACKING", "SELECT Id FROM Case ORDER BY Id LIMIT 1", "SELECT Id FROM ContentNote ORDER BY Id LIMIT 1", "SELECT Id FROM Attachment ORDER BY Id LIMIT 1",
      "SELECT Id, (SELECT Id FROM Contacts) FROM Account ORDER BY Id LIMIT 1", "SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Case)", "SELECT Id, Owner.Email FROM Account ORDER BY Id LIMIT 1", "DELETE FROM Lead", "select Id from Lead", "SELECT Id FROM Lead\n"].map((question) => `GET ${asking(question)}`),
    `GET ${asking("SELECT Id FROM Lead ORDER BY Id LIMIT 1")}&q=x`, `GET ${asking("SELECT Id FROM Lead ORDER BY Id LIMIT 1")}&explain=x`, `GET ${SF}/data/v68.0/sobjects/Lead/describe?x=1`,
  ],
  attio: [
    ...["companies", "people", "deals", "users", "workspaces"].flatMap((object) => [`POST ${ATTIO}/objects/${object}/records`, `PUT ${ATTIO}/objects/${object}/records`, `GET ${ATTIO}/objects/${object}/records/${ONE}`, ...["PUT", "PATCH", "DELETE"].map((method) => `${method} ${ATTIO}/objects/${object}/records/${ONE}`), `POST ${ATTIO}/objects/${object}/attributes`, `PATCH ${ATTIO}/objects/${object}/attributes/name`, `GET ${ATTIO}/objects/${object}/records/${ONE}/entries`]),
    `POST ${ATTIO}/objects`, `PATCH ${ATTIO}/objects/deals`, `GET ${ATTIO}/objects/deals`, `POST ${ATTIO}/objects/users/records/query`, `POST ${ATTIO}/objects/records/search`, `GET ${ATTIO}/objects/companies/records/query`, `POST ${ATTIO}/objects/deals/attributes/stage/statuses`, `PATCH ${ATTIO}/objects/deals/attributes/stage/statuses/${ONE}`,
    `GET ${ATTIO}/objects/people/records/${ONE}/attributes/name/values`, `GET ${ATTIO}/objects/deals/records/${ONE}/attributes/name/values`, `GET ${ATTIO}/objects/deals/records/x/attributes/stage/values`, `POST ${ATTIO}/objects/deals/records/${ONE}/attributes/stage/values`,
    ...["tasks", "notes", "comments", "webhooks", "lists", "meetings"].map((what) => `POST ${ATTIO}/${what}`), ...["notes", "threads", "webhooks", "lists", "emails", `tasks/${ONE}`, `meetings/${ONE}`, `meetings/${ONE}/call_recordings`, `workspace_members/${ONE}`].map((what) => `GET ${ATTIO}/${what}`), `PATCH ${ATTIO}/tasks/${ONE}`, `DELETE ${ATTIO}/tasks/${ONE}`, `POST ${ATTIO}/lists/${ONE}/entries/query`,
    `GET ${ATTIO}/activities/phone_calls/records/${ONE}`, `POST ${ATTIO}/activities/phone_calls/records`, `POST ${ATTIO}/activities/emails/records/query`, "GET https://app.attio.com/v2/self", "POST https://app.attio.com/oauth/token", `POST ${ATTIO}/objects/people/records/query?limit=1`, `GET ${ATTIO}/tasks?limit=1&limit=2`, `GET ${ATTIO}/tasks?linked_object=people`,
  ],
  pipedrive: [
    ...["organizations", "persons", "deals", "activities", "pipelines", "stages", "dealFields", "personFields"].flatMap((what) => [...["POST", "PUT", "PATCH", "DELETE"].map((method) => `${method} ${PD}/v2/${what}`), ...["GET", "PUT", "PATCH", "DELETE"].map((method) => `${method} ${PD}/v2/${what}/1`), `POST ${PD}/v1/${what}`, `GET ${PD}/v1/${what}`]),
    ...["notes", "files", "leads", "webhooks", "mailbox/mailThreads", "deals/1/flow", "deals/1/mailMessages", "deals/1/files", "deals/x/changelog", "deals/0/changelog", "deals/1/changelog/", "persons/1/changelog", "organizations/1/changelog", "recents", "users/1", "users/1/permissions", "users/find", "userConnections", "goals/find", "exports"].map((what) => `GET ${PD}/v1/${what}`),
    `POST ${PD}/v1/deals/1/changelog`, `PUT ${PD}/v1/users/1`, `POST ${PD}/v1/users`, `PUT ${PD}/v1/deals/1/merge`, `DELETE ${PD}/v1/users/me`, `GET ${PD}/v2/deals/search?term=x`, `GET ${PD}/v2/persons?sort_by=id&sort_direction=desc`, `GET ${PD}/v2/persons?sort_by=add_time`, `GET ${PD}/v2/activityFields/outcome`, `GET ${PD}/v2/itemSearch`, `GET ${PD}/v2/deals/1/products`, "GET https://harborlane.pipedrive.com/v1/users/me", "GET https://api.pipedrive.com/v1/users/me", "GET https://api.pipedrive.com/api/v1/users/me", "POST https://oauth.pipedrive.com/oauth/token",
    ...["api_token=made-up", "api_token=made-up&limit=1", "limit=1&limit=2", "limit=0", "limit=1000", "sort_by=name", "sort_direction=desc", "sort_by=add_time", "sort_by=add_time&sort_direction=desc", "sort_by=update_time&sort_direction=desc", "filter_id=1", "include_fields=attendees", "done=false", "ids=1,x", "ids=", "updated_since=yesterday", "custom_fields=a%26b", "cursor=a%20b", "constructor=1", "LIMIT=1"].map((question) => `GET ${PD}/v2/deals?${question}`),
  ],
  stripe: [
    ...["customers", "subscriptions", "invoices", "products", "prices"].flatMap((what) => [`POST ${STRIPE}/${what}`, ...["GET", "POST", "DELETE"].filter((method) => what !== "prices" || method !== "GET").map((method) => `${method} ${STRIPE}/${what}/made_up1`), `GET ${STRIPE}/${what}/search?query=x`]),
    ...["charges", "payment_intents", "payment_methods", "payouts", "balance", "balance_transactions", "refunds", "transfers", "accounts", "account", "tokens", "sources", "setup_intents", "invoiceitems", "subscription_items", "credit_notes", "disputes", "events", "files", "webhook_endpoints", "coupons", "discounts", "checkout/sessions", "customers/cus_1/payment_methods", "customers/cus_1/cards", "customers/cus_1/sources", "invoices/in_1/lines", "invoices/in_1/pay"].flatMap((what) => [`GET ${STRIPE}/${what}`, `POST ${STRIPE}/${what}`]),
    "GET https://api.stripe.com/v2/core/accounts", "GET https://files.stripe.com/v1/files", "GET https://connect.stripe.com/oauth/authorize", "POST https://connect.stripe.com/oauth/token", "GET https://dashboard.stripe.com/v1/customers",
    // What would open up a card, a payment or someone's record.
    ...["data.default_payment_method", "data.latest_invoice", "data.latest_invoice.payments", "data.customer.default_source", "data.customer.sources", "data.discounts", "data.items.data.price.product", "customer", "data"].map((what) => `GET ${STRIPE}/subscriptions?expand[]=${what}`),
    ...["data.customer", "data.lines", "data.charge", "data.payments", "data.default_payment_method"].map((what) => `GET ${STRIPE}/invoices?expand[]=${what}`), `GET ${STRIPE}/customers?expand[]=data.sources`, `GET ${STRIPE}/customers?email=x`, `GET ${STRIPE}/customers?limit=100`, `GET ${STRIPE}/prices/price_1?expand[]=product`,
    ...["limit=0", "limit=101", "limit=1&limit=2", "status=active", "customer=cus_1", "starting_after=", "starting_after=a%2Fb", "ending_before=sub_1", "expand=data.customer", "expand[]=data.customer&expand[]=data.customer", "expand[0]=data.customer", "x=1", "created[gte]=1"].map((more) => `GET ${STRIPE}/subscriptions?${more}`),
    ...["created[gte]=x", "created[lte]=1700000000", "created=1700000000", "collection_method=x", "status=paid"].map((more) => `GET ${STRIPE}/invoices?${more}`), `GET ${STRIPE}/products?ids[]=a%20b`, `GET ${STRIPE}/products?${Array.from({ length: 101 }, (_, i) => `ids[]=prod_${i}`).join("&")}`, `GET ${STRIPE}/prices/price_1/../../charges`, `GET ${STRIPE}/%63harges`, `GET https://API.stripe.com/v1/invoices`, `GET https://api.stripe.com:443/v1/invoices`,
  ],
  google_sign_in: ["GET https://oauth2.googleapis.com/token", "POST https://oauth2.googleapis.com/revoke", "POST https://accounts.google.com/o/oauth2/token"],
  google_analytics: [
    `POST ${ADMIN}/properties`, `PATCH ${ADMIN}/properties/1`, `DELETE ${ADMIN}/properties/1`, `POST ${ADMIN}/accounts:provisionAccountTicket`, `POST ${ADMIN}/properties/1/customDimensions`, `POST ${ADMIN}/properties/1/keyEvents`, `DELETE ${ADMIN}/properties/1/dataStreams/1`, `GET ${ADMIN}/properties/1/dataStreams/1/measurementProtocolSecrets`,
    `POST ${DATA}/properties/1/audienceExports`, `POST ${DATA}/properties/1:runRealtimeReport`, `POST ${DATA}/properties/x:runReport`, "POST https://www.google-analytics.com/mp/collect",
  ],
  search_console: [`PUT ${SITE}`, `DELETE ${SITE}`, `PUT ${SITE}/sitemaps/x`, `DELETE ${SITE}/sitemaps/x`, `GET ${SITE}/sitemaps`, "POST https://indexing.googleapis.com/v3/urlNotifications:publish", "GET https://www.googleapis.com/drive/v3/files"],
  google_calendar: [
    ...["POST", "PUT", "PATCH", "DELETE"].flatMap((method) => [`${method} ${CALENDAR}/events`, `${method} ${CALENDAR}/events/1`]), `POST ${CALENDAR}/events/quickAdd`, `POST ${CALENDAR}/events/import`, `POST ${CALENDAR}/events/watch`, `POST ${CALENDAR}/events/1/move`, `POST ${CALENDAR}/clear`,
    `GET ${CALENDAR}/events/1`, `GET ${CALENDAR}/events/1/instances`, `GET ${CALENDAR}/acl`, `POST ${CALENDAR}/acl`, `GET ${CALENDAR}`, "GET https://www.googleapis.com/calendar/v3/users/me/calendarList", "POST https://www.googleapis.com/calendar/v3/users/me/calendarList", "GET https://www.googleapis.com/calendar/v3/users/me/settings", "POST https://www.googleapis.com/calendar/v3/freeBusy", "POST https://www.googleapis.com/calendar/v3/calendars",
  ],
  google_ads: [
    ...["campaigns", "adGroups", "campaignBudgets", "adGroupAds", "customerUserAccesses", "googleAds"].map((what) => `POST ${ADS}/customers/1/${what}:mutate`), `POST ${ADS}/customers/1:mutate`, `POST ${ADS}/customers/1:createCustomerClient`, `POST ${ADS}/customers/1:uploadClickConversions`, `POST ${ADS}/customers/1/googleAds:searchStream`,
    `POST ${ADS}/customers/x/googleAds:search`, `GET ${ADS}/customers/1/googleAds:search`, `POST ${ADS}/customers/1/offlineUserDataJobs:create`, `DELETE ${ADS}/customers/1`,
  ],
  fireflies: ["GET https://api.fireflies.ai/graphql", "DELETE https://api.fireflies.ai/graphql", "POST https://api.fireflies.ai/upload", "POST https://app.fireflies.ai/graphql"],
  fathom: ["POST https://api.fathom.ai/external/v1/webhooks", "DELETE https://api.fathom.ai/external/v1/webhooks/1", "POST https://api.fathom.ai/external/v1/meetings", "GET https://api.fathom.ai/external/v1/teams", "GET https://api.fathom.ai/external/v1/team_members", "GET https://api.fathom.ai/external/v1/recordings/1/transcript"],
  zoom: [
    ...["users/me/recordings", "meetings/1/recordings", "meetings/1/recordings/settings", "meetings/1/meeting_summary", "meetings/1", "users", "users/me/meetings", "report/meetings/1/participants", "past_meetings/1", "past_meetings/a%2Fb/c/participants", "meetings/../users/transcript", "meetings/%2e%2e/transcript", "phone/recordings", "chat/users/me/messages"].map((path) => `GET ${ZOOM}/${path}`),
    ...["POST", "PATCH", "PUT", "DELETE"].flatMap((method) => [`${method} ${ZOOM}/meetings/1`, `${method} ${ZOOM}/meetings/1/transcript`, `${method} ${ZOOM}/meetings/1/meeting_summary`, `${method} ${ZOOM}/users/me/meetings`, `${method} ${ZOOM_FILE}`]),
    "GET https://zoom.us/oauth/token", "POST https://zoom.us/oauth/revoke", "POST https://api.zoom.us/oauth/token", "GET https://zoom.us/oauth/authorize",
    // A video lies next door.
    ...["rec/download/made-up", "rec/play/made-up", "rec/share/made-up", "rec/meeting/transcript/download/", "rec/meeting/transcript/download/a/b", "rec/meeting/transcript/download/%2e%2e", "rec/meeting/transcript/../../download/x", "///rec/meeting/transcript/download/x"].map((path) => `GET https://us02web.zoom.us/${path}`),
    "GET https://US02web.zoom.us/rec/meeting/transcript/download/x", "GET https://us02web.zoom.us:443/rec/meeting/transcript/download/x", "GET https://a.b.zoom.us/rec/meeting/transcript/download/x", "GET https://notzoom.us/rec/meeting/transcript/download/x", "GET https://zoom.us./rec/meeting/transcript/download/x",
  ],
  granola: [
    ...["POST", "PATCH", "PUT", "DELETE"].flatMap((method) => [`${method} https://public-api.granola.ai/v1/notes`, `${method} ${NOTE}`, `${method} ${NOTE}/transcript`]),
    "GET https://public-api.granola.ai/v1/notes/other", `GET ${NOTE}/attachments`, "GET https://public-api.granola.ai/v1/webhooks", "POST https://public-api.granola.ai/v1/webhooks", "GET https://public-api.granola.ai/v1/folders", "GET https://api.granola.ai/v1/notes",
  ],
  posthog: [
    ...["https://us.posthog.com", "https://eu.posthog.com"].flatMap((host) => [`GET ${host}/api/projects/1/query/`, `DELETE ${host}/api/projects/1/query/1/`, `POST ${host}/api/projects/1/query/1/log`, `GET ${host}/api/projects/1/persons/`, `GET ${host}/api/projects/1/insights/`, `POST ${host}/api/projects/1/insights/`, `PATCH ${host}/api/projects/1/persons/1/`, `POST ${host}/api/projects/@current/query/`, `GET ${host}/api/users/@me/`]),
    "POST https://app.posthog.com/api/projects/1/query/", "POST https://us.i.posthog.com/capture/", "POST https://posthog.harborlane.example/api/projects/1/query/",
  ],
  bigquery: [
    `POST ${BQ}/jobs`, `POST ${BQ}/datasets`, `GET ${BQ}/datasets`, `GET ${BQ}/datasets/d/tables`, `GET ${BQ}/datasets/d/tables/t/data`, `GET ${BQ}/datasets/d/tables/t/getIamPolicy`, ...["PATCH", "PUT", "DELETE"].map((method) => `${method} ${BQ}/datasets/d/tables/t`), `POST ${BQ}/datasets/d/tables`,
    `POST ${BQ}/datasets/d/tables/t/insertAll`, `DELETE ${BQ}/datasets/d`, `POST ${BQ}/jobs/j/cancel`, `GET ${BQ}/jobs`, "GET https://bigquery.googleapis.com/bigquery/v2/projects", `POST https://bigquery.googleapis.com/upload/bigquery/v2/projects/made-up-project/jobs`, `GET ${BQ}/datasets/d/tables/t%2Fdata`,
  ],
  google_sheets: [
    "POST https://sheets.googleapis.com/v4/spreadsheets", `POST ${SHEET}:batchUpdate`, `POST ${SHEET}/values:batchUpdate`, `POST ${SHEET}/values:batchClear`, `PUT ${SHEET}/values/'Spend'?valueInputOption=RAW`, `POST ${SHEET}/values/'Spend':append?valueInputOption=RAW`, `POST ${SHEET}/values/'Spend':clear`, `POST ${SHEET}/sheets/0:copyTo`, `DELETE ${SHEET}`,
    SHEET, `${SHEET}?includeGridData=true`, `${SHEET}?fields=${encodeURIComponent(SHEET_FIELDS)}&includeGridData=true`, `${SHEET}?fields=sheets.data`, `${SHEET}?fields=${encodeURIComponent(SHEET_FIELDS)}&ranges=A1`, `${SHEET}/values:batchGet?ranges='Spend'`, `${SHEET}/developerMetadata/1`,
    ...["Spend", "'Spend", "A1:B2", "'Spend'!A1:B2", "'Spend'!1:500", "'Spend','Notes'", "'Spend'x'"].map((range) => `${SHEET}/values/${encodeURIComponent(range)}?${ONE_TAB}`), `${SHEET}/values/'Spend'`, `${SHEET}/values/'Spend'?${ONE_TAB}&x=1`, `${SHEET}/values/'Spend'?majorDimension=ROWS&valueRenderOption=FORMULA`, `${SHEET}/values/%E0%A4%A?${ONE_TAB}`,
    "https://www.googleapis.com/drive/v3/files", "https://docs.google.com/spreadsheets/d/1MadeUpSheetForTests0001/export?format=csv",
  ].map((line) => (/^[A-Z]+ /.test(line) ? line : `GET ${line}`)),
  slack_channels: [
    ...["chat.update", "chat.delete", "conversations.join", "conversations.invite", "conversations.create", "conversations.open", "files.upload", "reactions.add", "users.profile.set"].map((method) => `POST https://slack.com/api/${method}`),
    ...["conversations.list", "users.list", "search.messages", "conversations.replies", "conversations.members", "files.list"].map((method) => `GET https://slack.com/api/${method}`),
    ...["im", "mpim", "public_channel,private_channel,im", "public_channel"].map((types) => `GET https://slack.com/api/users.conversations?types=${types}`), "GET https://slack.com/api/users.conversations", "GET https://slack.com/api/users.conversations?types=public_channel,private_channel&types=im",
    "GET https://slack.com/api/conversations.history", "GET https://slack.com/api/conversations.history?channel=D0PRIVATE1", "GET https://slack.com/api/conversations.history?channel=C0PRODUCT1&channel=D0PRIVATE1", "POST https://slack.com/api/chat.postMessage",
  ],
  slack_notes: [
    ...["chat.update", "chat.delete", "chat.postEphemeral", "chat.scheduleMessage", "conversations.join", "conversations.invite", "conversations.inviteShared", "conversations.create", "files.upload", "reactions.add", "users.profile.set", "users.conversations", "users.lookupByEmail"].map((method) => `POST https://slack.com/api/${method}`),
    // The token may read channels for the other connection. What sends notes may not.
    ...["conversations.history?channel=C0PRODUCT1", "conversations.list", "conversations.members?channel=C0PRODUCT1", "users.list", "users.info?user=U0OWNER001", "search.messages", "conversations.open", "chat.postMessage", "auth.test"].map((method) => `GET https://slack.com/api/${method}`),
    ...["", "?types=im", "?types=public_channel,private_channel,im", "?types=public_channel,private_channel&types=im"].map((more) => `GET https://slack.com/api/users.conversations${more}`),
    ...["", "?email=", "?email=everyone", "?email=a@quillmere.example&email=b@quillmere.example", "?email=a@quillmere.example&token=x", "?user=U0OWNER001"].map((more) => `GET https://slack.com/api/users.lookupByEmail${more}`),
    "POST https://slack.com/api/conversations.open", "POST https://slack.com/api/chat.postMessage", "POST https://slack.com/api/auth.test?x=1", "POST https://slack.com.evil.example/api/chat.postMessage",
  ],
  slack: ["POST https://slack.com/api/chat.postMessage", "GET https://slack.com/api/conversations.list", "POST https://hooks.slack.com/triggers/T0/1/x", "POST https://hooks.slack.com/workflows/T0/A0/1/x", `GET ${SLACK_ADDRESS}`, `DELETE ${SLACK_ADDRESS}`],
  teams: [
    `GET ${TEAMS_ADDRESS}`, `DELETE ${TEAMS_ADDRESS}`, `PATCH ${TEAMS_ADDRESS}`, `POST ${TEAMS_ADDRESS.split("?")[0]}`, `POST ${TEAMS_ADDRESS}&x=1`, `POST ${TEAMS_ADDRESS}&sig=again`, `POST ${TEAMS_ADDRESS.replace("manual%2Frun", "manual%2Fread")}`, `POST ${TEAMS_ADDRESS.replace(/&sig=.*/, "")}`, `POST ${TEAMS_ADDRESS.replace("/triggers/manual/paths/invoke", "")}`, `POST ${TEAMS_ADDRESS.replace("/triggers/manual/paths/invoke", "/triggers/manual/listCallbackUrl")}`,
    `POST ${TEAMS_ADDRESS.replace("environment.api.powerplatform.com", "environment.api.powerplatform.com.")}`, `POST ${TEAMS_ADDRESS.replace("environment.api.powerplatform.com", "environment.api.powerplatform.com.evil.example")}`, `POST ${TEAMS_ADDRESS.replace("environment.api.powerplatform.com", "environment.api.evilpowerplatform.com")}`, `POST ${TEAMS_ADDRESS.replace(".environment", "-environment")}`, `POST ${TEAMS_ADDRESS.replace(":443", ":444")}`, `POST ${TEAMS_ADDRESS.replace("https://", "https://me@")}`,
    "POST https://prod-01.westus.logic.azure.com/workflows/1/triggers/manual/paths/invoke", "POST https://harborlane.webhook.office.com/webhookb2/1/IncomingWebhook/2/3", "GET https://graph.microsoft.com/v1.0/teams", "POST https://graph.microsoft.com/v1.0/teams/1/channels/1/messages", "POST https://api.powerplatform.com/powerautomate/environments/1/cloudFlows",
  ],
  outlook_calendar: [
    ...["POST", "PUT", "PATCH", "DELETE", "PROPFIND", "REPORT"].map((method) => `${method} ${OUTLOOK_LINK}`),
    ...[OUTLOOK_LINK, OUTLOOK_PERSONAL].flatMap((link) => {
      const host = new URL(link).host;
      return [
        link.replace(host, `${host}.planted.example`), link.replace(host, `${host}.`), link.replace(host, `planted-${host}`), link.replace(host, host.replace("outlook.", "outlook-")), link.replace(host, host.replace("outlook", "outlook.planted")), link.replace(host, `${host}:8443`),
        link.replace("https://", "http://"), link.replace("https://", "webcal://"), link.replace("https://", "https://me@"), link.replace("https://", "https://me:word@"), link.replace("https://", "https://planted.example/"), link.replace(host, `planted.example%2f${host}`),
        link.replace("calendar.ics", "calendar.html"), link.replace("calendar.ics", "calendar%2eics"), `${link}?x=1`, `${link}#x`, `${link}/`, `${link}/more`, link.replace("calendar.ics", "../calendar.ics"), link.replace("calendar.ics", "%2e%2e/calendar.ics"), link.replace("/owa/", "/owa//"), link.replace("/owa/calendar/", "/owa/service.svc/"), link.replace("calendar.ics", "x.ics"),
      ];
    }).map((link) => `GET ${link}`),
    `GET ${OUTLOOK_LINK.replace("@harborlane.example", "@harborlane.example%2f..")}`, `GET ${OUTLOOK_LINK.replace("@harborlane.example", "")}`, `GET ${OUTLOOK_LINK.replace(/[0-9a-f]{40}/, "short")}`,
    "GET https://outlook.office365.com/owa/calendar/maya@harborlane.example/Calendar/calendar.ics", "GET https://outlook.office.com/api/v2.0/me/events", "GET https://graph.microsoft.com/v1.0/me/calendarView", "GET https://graph.microsoft.com/v1.0/users", "POST https://login.microsoftonline.com/common/oauth2/v2.0/token",
  ],
  zendesk: [
    ...["tickets", "organizations", "users", "ticket_fields", "macros", "webhooks"].flatMap((what) => [`POST ${ZD}/api/v2/${what}`, ...["GET", "PUT", "PATCH", "DELETE"].map((method) => `${method} ${ZD}/api/v2/${what}/1`), `POST ${ZD}/api/v2/${what}/create_many`, `PUT ${ZD}/api/v2/${what}/update_many?ids=1`, `DELETE ${ZD}/api/v2/${what}/destroy_many?ids=1`]),
    // What shows conversations, people and files, and the exports that Zendesk closes.
    ...["tickets/1/comments", "tickets/1/audits", "tickets/show_many?ids=1", "ticket_audits", "incremental/tickets/cursor?start_time=1", "incremental/tickets?start_time=1", "search?query=x", "search/export?query=x", "users?page%5Bsize%5D=1", "users/me", "requests", "attachments/1", "satisfaction_ratings", "suspended_tickets", "deleted_tickets", "organizations", "oauth/tokens", "oauth/clients", "views/1/tickets"].map((path) => `GET ${ZD}/api/v2/${path}`),
    ...["", "?", "?include=metric_sets,users", "?include=comments", `?${ZD_LIST}&include=users`, "?page%5Bsize%5D=101", "?page%5Bsize%5D=0", "?page=2", `?${ZD_LIST}&${ZD_LIST}`, `?${ZD_LIST}&external_id=x`, `?${ZD_LIST}&page%5Bafter%5D=a%20b`, `?${ZD_LIST}&constructor=1`].map((question) => `GET ${ZD}/api/v2/tickets${question}`),
    ...["?ids=", "?ids=1,x", "?external_ids=1", "?ids=1&include=users"].map((question) => `GET ${ZD}/api/v2/organizations/show_many${question}`), `GET ${ZD}/api/v2/ticket_fields?${ZD_LIST}&include=metric_sets`,
    `GET ${ZD}/oauth/tokens`, `DELETE ${ZD}/oauth/tokens`, `POST ${ZD}/oauth/tokens?x=1`, `GET ${ZD}/oauth/authorizations/new`, `GET ${ZD}/access/jwt`,
    ...["support", "www", "api", "developer", "apps", "a.b", "HarborLane", "harborlane%2e", ""].map((name) => `GET https://${name}.zendesk.com/api/v2/tickets?${ZD_LIST}`), `GET https://zendesk.com/api/v2/tickets?${ZD_LIST}`, `GET https://harborlane.zendesk.co/api/v2/tickets?${ZD_LIST}`,
  ],
  intercom: [
    // One conversation or one ticket brings every message in it, and the lists without a question bring all.
    ...["conversations", "tickets"].flatMap((what) => [`GET ${IC}/${what}`, `POST ${IC}/${what}`, `GET ${IC}/${what}/1`, `PUT ${IC}/${what}/1`, `DELETE ${IC}/${what}/1`, `POST ${IC}/${what}/1/reply`, `GET ${IC}/${what}/search`, `POST ${IC}/${what}/search?x=1`, `POST ${IC}/${what}/1/tags`]),
    ...["conversations/1/parts", "conversations/1/convert", "companies", "companies/list", "companies/scroll", "messages", "notes", "contacts", "contacts/search", "events", "articles", "export/content/data", "ticket_types", "tags"].map((path) => `POST ${IC}/${path}`),
    ...["companies", "companies?page=1&per_page=60", "companies?page=2&per_page=1", "companies?page=1&per_page=1&x=1", "companies/1/contacts", "companies/1/notes", "companies/1?x=1", "companies/a%2Fb", "contacts", "contacts/1", "me", "admins", "tags", "articles", "data_attributes", "ticket_types", "download/content/data/1"].map((path) => `GET ${IC}/${path}`),
    ...["PUT", "PATCH", "DELETE"].map((method) => `${method} ${IC}/companies/1`), "POST https://api.us.intercom.io/conversations/search", "POST https://app.intercom.com/conversations/search", "POST https://API.intercom.io/conversations/search", "POST https://api.intercom.io:443/conversations/search",
  ],
  openai: ["GET https://api.openai.com/v1/responses/1", "DELETE https://api.openai.com/v1/models/x", "POST https://api.openai.com/v1/files", "POST https://api.openai.com/v1/chat/completions", "GET https://api.openai.com/v1/files", "POST https://api.openai.com/v1/models"],
  anthropic: ["POST https://api.anthropic.com/v1/messages/batches", "GET https://api.anthropic.com/v1/files", "POST https://api.anthropic.com/v1/files", "GET https://api.anthropic.com/v1/organizations/users"],
  perplexity: ["POST https://api.perplexity.ai/chat/completions", "POST https://api.perplexity.ai/v1/async/sonar", "POST https://api.perplexity.ai/v1/models"],
};
const RIGHT: Record<keyof typeof REFUSED, string> = { hubspot: `GET ${HUB}/deals`, salesforce: `GET ${SF}/data/v68.0/sobjects/Lead/describe`, attio: `POST ${ATTIO}/objects/people/records/query`, pipedrive: `GET ${PD}/v2/deals`, intercom: `POST ${IC}/conversations/search`, zendesk: `POST ${ZD}/oauth/tokens`, stripe: `GET ${STRIPE}/subscriptions`, google_sign_in: "POST https://oauth2.googleapis.com/token", google_analytics: `POST ${DATA}/properties/1:runReport`, search_console: `POST ${SITE}/searchAnalytics/query`, google_calendar: `GET ${CALENDAR}/events`, google_ads: `POST ${ADS}/customers/1/googleAds:search`, posthog: "POST https://us.posthog.com/api/projects/1/query/", bigquery: `GET ${BQ}/datasets/d/tables/t`, google_sheets: `GET ${SHEET}/values/'Spend'?${ONE_TAB}`, fireflies: "POST https://api.fireflies.ai/graphql", fathom: "GET https://api.fathom.ai/external/v1/meetings", zoom: `GET ${ZOOM_FILE}`, granola: `GET ${NOTE}`, slack_notes: "GET https://slack.com/api/users.lookupByEmail?email=dana@quillmere.example", slack: `POST ${SLACK_ADDRESS}`, teams: `POST ${TEAMS_ADDRESS}`, outlook_calendar: `GET ${OUTLOOK_LINK}`, slack_channels: "GET https://slack.com/api/conversations.history?channel=C0PRODUCT1", openai: "POST https://api.openai.com/v1/responses", anthropic: "POST https://api.anthropic.com/v1/messages", perplexity: "POST https://api.perplexity.ai/v1/agent" };
const SELECT = { query: { kind: "HogQLQuery", query: "SELECT 1" } };
const OPEN_ONES = { query: { operator: "AND", value: [{ field: "open", operator: "=", value: true }] }, pagination: { per_page: 150 }, sort: { field: "created_at", order: "ascending" } };
const SIGN_IN = { grant_type: "client_credentials", client_id: "made-up", client_secret: "made-up", scope: "tickets:read organizations:read" };
const ASKED = { limit: 200, offset: 0, sorts: [{ attribute: "created_at", direction: "asc" }] };
const services = Object.keys(REFUSED) as (keyof typeof REFUSED)[];

const QUESTION = {
  openai: { model: "m", input: "Which tool?", tools: [{ type: "web_search" }], max_tool_calls: 2, max_output_tokens: 3_000, store: false },
  anthropic: { model: "m", max_tokens: 3_000, messages: [{ role: "user", content: "Which tool?" }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }] },
  perplexity: { effort: "fast", input: "Which tool?", tools: [{ type: "web_search" }], max_output_tokens: 3_000, store: false },
};
const attempt = (service: Service, line: string) => {
  const [method, address] = line.split(" ") as [string, string];
  return send(service, address, { method: method as "GET", key: "made-up", ...(address.endsWith("/graphql") && { body: { query: "query One { transcripts(limit: 1) { id } }" } }), ...(address.endsWith("/query/") && { body: SELECT }), ...(service === "teams" && method === "POST" && { body: cardOf("Hello") }), ...(service === "attio" && method === "POST" && { body: ASKED }), ...(service === "intercom" && method === "POST" && { body: OPEN_ONES }), ...(service === "zendesk" && method === "POST" && { body: SIGN_IN }), ...(service in QUESTION && method === "POST" && { body: QUESTION[service as keyof typeof QUESTION] }) }).then(() => null, (error: unknown) => (error as { code: string }).code);
};

describe("what may leave", () => {
  test.each(services)("%s: every write, and every other question, is refused, and nothing is sent", async (service) => {
    const sent = answerWith(() => json({}));
    for (const line of REFUSED[service]) expect(await attempt(service, line), line).toBe("tool_action_refused");
    expect(sent).toEqual([]);
  });

  test.each(services)("%s: its key goes to its own address and nowhere that only looks like it", async (service) => {
    const sent = answerWith(() => json({}));
    expect(await attempt(service, RIGHT[service])).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.init).toMatchObject({ redirect: "manual", signal: expect.any(AbortSignal) });
    const [method, address] = RIGHT[service].split(" ") as [string, string];
    const { host, pathname } = new URL(address);
    const lookalikes = [
      address.replace("https:", "http:"), `https://${host}.evil.example${pathname}`, `https://evil.example/${host}${pathname}`, `https://${host}@evil.example${pathname}`, `https://me:pass@${host}${pathname}`,
      `https://${host}:8443${pathname}`, `https://evil.example/?${address}`, `https://evil.example/#${address}`, `${address}#x`, `${address}/`, `${address}/../../x`, `//${host}${pathname}`, `https://${host}\\@evil.example${pathname}`, address.replace(host, host.replace(".", "x")), "", "nonsense",
    ];
    for (const other of lookalikes) expect(await attempt(service, `${method} ${other}`), other).toBe("tool_action_refused");
    // One tool's key can't go to another tool either.
    for (const other of services.filter((one) => one !== service)) expect(await attempt(other, RIGHT[service]), other).toBe("tool_action_refused");
    for (const unknown of ["constructor", "__proto__", "other"]) expect(await attempt(unknown as Service, RIGHT[service])).toBe("tool_action_refused");
    expect(sent).toHaveLength(1);
  });
});

test("Zendesk is asked for a token that reads tickets and organizations, and for no other", async () => {
  const sent = answerWith(() => json({}));
  const ask = (more: object) => send("zendesk", `${ZD}/oauth/tokens`, { method: "POST", body: { ...SIGN_IN, ...more } }).then(() => null, (error: { code: string }) => error.code);
  expect(await ask({})).toBeNull();
  expect(await ask({ scope: `${SIGN_IN.scope} account_settings:read` })).toBeNull();
  for (const other of [{ scope: "read" }, { scope: "read write" }, { scope: `${SIGN_IN.scope} tickets:write` }, { scope: "" }, { grant_type: "password" }, { username: "x" }, { expires_in: 172_800 }]) expect(await ask(other), JSON.stringify(other)).toBe("tool_action_refused");
  for (const good of [`${ZD}/api/v2/tickets?${ZD_LIST}&page%5Bafter%5D=eyJvIjoi&include=metric_sets`, `${ZD}/api/v2/ticket_fields?${ZD_LIST}`, `${ZD}/api/v2/organizations/show_many?ids=1%2C22`]) await send("zendesk", good, { method: "GET", key: "made-up" });
  expect(sent).toHaveLength(5);
});

test("Intercom is asked for what is open or changed lately, and never for a word that someone wrote", async () => {
  const sent = answerWith(() => json({}));
  const ask = (body: object, where = "api.eu.intercom.io/tickets") => send("intercom", `https://${where}/search`, { method: "POST", key: "made-up", body, intercomVersion: "2.19" }).then(() => null, (error: { code: string }) => error.code);
  const closed = [{ field: "open", operator: "=", value: false }, { field: "updated_at", operator: ">", value: 1_700_000_000 }], where = (...value: object[]) => ({ ...OPEN_ONES, query: { operator: "AND", value } });
  expect(await ask(OPEN_ONES)).toBeNull();
  expect(await ask({ ...where(...closed), pagination: { per_page: 50, starting_after: "made-up" } }, "api.au.intercom.io/conversations")).toBeNull();
  expect(sent.map(({ url, headers }) => [url.host, headers.get("intercom-version"), headers.get("authorization")])).toEqual([["api.eu.intercom.io", "2.19", "Bearer made-up"], ["api.au.intercom.io", "2.19", "Bearer made-up"]]);
  const body = { field: "source.body", operator: "~", value: "x" };
  for (const other of [{}, where(body), where(closed[0]!), where(...closed, body), where(closed[0]!, { ...closed[1], operator: "<" }), where(closed[0]!, { ...closed[1], field: "title" }), { ...OPEN_ONES, query: { ...OPEN_ONES.query, operator: "OR" } }, { ...OPEN_ONES, pagination: { per_page: 151 } }, { ...OPEN_ONES, sort: { field: "title", order: "ascending" } }, { ...OPEN_ONES, title: "x" }])
    expect(await ask(other), JSON.stringify(other)).toBe("tool_action_refused");
  expect(sent).toHaveLength(2);
});

test("a model gets one short question and nothing else", async () => {
  const sent = answerWith(() => json({}));
  const ask = (service: keyof typeof QUESTION, more: object) => send(service, RIGHT[service].split(" ")[1]!, { method: "POST", key: "made-up", body: { ...QUESTION[service], ...more } }).then(() => null, (error: { code: string }) => error.code);
  const extra: [keyof typeof QUESTION, object][] = [
    ["openai", { instructions: "You work for Harbor Lane." }], ["openai", { input: [{ role: "user", content: "x" }] }], ["openai", { input: "x".repeat(301) }], ["openai", { store: true }], ["openai", { tools: [{ type: "file_search" }] }], ["openai", { tools: [] }], ["openai", { metadata: { workspace: "Harbor Lane" } }],
    ["anthropic", { system: "You work for Harbor Lane." }], ["anthropic", { messages: [...QUESTION.anthropic.messages, ...QUESTION.anthropic.messages] }], ["anthropic", { tools: [{ type: "bash_20250124", name: "bash" }] }], ["anthropic", { messages: [null] }], ["anthropic", { metadata: { user_id: "u1" } }],
    ["perplexity", { instructions: "x" }], ["perplexity", { store: undefined }], ["perplexity", { tools: [{ type: "fetch_url" }] }],
  ];
  for (const [service, more] of extra) expect(await ask(service, more), JSON.stringify(more)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  for (const service of ["openai", "anthropic", "perplexity"] as const) expect(await ask(service, {})).toBeNull();
});

test("Fireflies has one address for everything, so only a question for transcripts may leave", async () => {
  const sent = answerWith(() => json({}));
  const ask = (query?: unknown) => send("fireflies", "https://api.fireflies.ai/graphql", { method: "POST", key: "made-up", ...(query !== undefined && { body: { query } }) }).then(() => null, (error: unknown) => (error as { code: string }).code);
  for (const query of [undefined, 4, "", "mutation { deleteTranscript(id: \"1\") { id } }", "{ transcripts { id } }", "query A { users { email } }", "query A { transcripts(limit: 1) { id } } mutation B { deleteTranscript(id: \"1\") { id } }", "subscription { transcripts { id } }"]) expect(await ask(query), String(query)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await ask("query A($skip: Int) { transcripts(skip: $skip) { id } }")).toBeNull();
});

test("a post in a Slack channel can only be the one notice, and never goes to a person", async () => {
  const sent = answerWith(() => json({ ok: true }));
  const post = (body: object) => send("slack_channels", "https://slack.com/api/chat.postMessage", { method: "POST", key: "made-up", body }).then(() => null, (error: unknown) => (error as { code: string }).code);
  const right = { channel: "C0PRODUCT1", text: CHANNEL_NOTICE, mrkdwn: false };
  for (const change of [{ text: "Hello" }, { text: `${CHANNEL_NOTICE} And more.` }, { channel: "D0PRIVATE1" }, { channel: "U0SOMEONE1" }, { channel: "#general" }, { blocks: [] }, { thread_ts: "1" }, { username: "Someone" }, { text: undefined }]) expect(await post({ ...right, ...change }), JSON.stringify(change)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await post(right)).toBeNull();
});

test("a note by the Slack app goes to one channel or one person, as plain text that mentions nobody", async () => {
  const sent = answerWith(() => json({ ok: true }));
  const ask = (method: string, body: object) => send("slack_notes", `https://slack.com/api/${method}`, { method: "POST", key: "made-up", body }).then(() => null, (error: unknown) => (error as { code: string }).code);
  const right = { channel: "C0PRODUCT1", text: "A deal went quiet.", mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false };
  for (const change of [
    { channel: "#general" }, { channel: "U0SOMEONE1" }, { channel: "C0PRODUCT1,C0OTHER001" }, { channel: undefined }, { text: "Hello <!channel>" }, { text: "Hello <@U0SOMEONE1>" }, { text: "" }, { text: undefined }, { text: "x".repeat(15_001) },
    { mrkdwn: true }, { mrkdwn: undefined }, { link_names: true }, { unfurl_links: true }, { blocks: [] }, { attachments: [] }, { thread_ts: "1" }, { username: "Someone" }, { icon_url: "https://evil.example/x.png" }, { as_user: true }, { reply_broadcast: false },
  ]) expect(await ask("chat.postMessage", { ...right, ...change }), JSON.stringify(change).slice(0, 80)).toBe("tool_action_refused");
  // Never a group, and never a conversation that is there already.
  for (const body of [{}, { users: "U0SOMEONE1,U0SOMEONE2" }, { users: ["U0SOMEONE1"] }, { users: "dana@quillmere.example" }, { channel: "G0GROUP001" }, { users: "U0SOMEONE1", channel: "G0GROUP001" }, { users: "U0SOMEONE1", return_im: true }]) expect(await ask("conversations.open", body), JSON.stringify(body)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect([await ask("chat.postMessage", right), await ask("chat.postMessage", { ...right, channel: "D0PRIVATE1" }), await ask("conversations.open", { users: "U0SOMEONE1" })]).toEqual([null, null, null]);
});

test("a note to Teams can only be text and links in one card", async () => {
  const sent = answerWith(() => new Response(null, { status: 202 }));
  const post = (body: unknown) => send("teams", TEAMS_ADDRESS, { method: "POST", body: body as object }).then(() => null, (error: { code: string }) => error.code);
  const right = cardOf("Look here: https://hub.example/m/brain");
  const changed = (change: (card: any) => void) => { const copy = structuredClone(right); change(copy); return copy; };
  const inside = (card: any) => card.attachments[0].content;
  for (const wrong of [
    undefined, {}, { text: "Hello" }, { ...right, text: "Hello" }, changed((card) => card.attachments.push(card.attachments[0])), changed((card) => { inside(card).actions = [{ type: "Action.Http", method: "POST", url: "https://evil.example" }]; }),
    changed((card) => { inside(card).body = [{ type: "TextBlock", text: "**Hello**" }]; }), changed((card) => { inside(card).body.push({ type: "Image", url: "https://evil.example/x.png" }); }), changed((card) => { inside(card).msteams = { entities: [{ type: "mention" }] }; }),
    changed((card) => { inside(card).body[0].inlines[1].selectAction.url = "http://evil.example"; }), changed((card) => { inside(card).body[0].inlines[1].selectAction.type = "Action.Submit"; }), changed((card) => { inside(card).body = []; }),
  ]) expect(await post(wrong), JSON.stringify(wrong)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await post(right)).toBeNull();
  // The signature leaves exactly as it was copied.
  expect(sent[0]!.url.search).toBe(new URL(TEAMS_ADDRESS).search);
});

test("PostHog gets one question that reads, and nothing beside it", async () => {
  const sent = answerWith(() => json({}));
  const ask = (body?: object) => send("posthog", "https://eu.posthog.com/api/projects/1/query/", { method: "POST", key: "made-up", ...(body && { body }) }).then(() => null, (error: unknown) => (error as { code: string }).code);
  const kind = "HogQLQuery";
  for (const body of [undefined, {}, { query: "SELECT 1" }, { query: { kind: "PersonsNode", query: "SELECT 1" } }, { query: { kind, query: "DROP TABLE events" } }, { query: { kind, query: "SELECT 1; DROP TABLE events" } }, { query: { kind, query: "SELECT 1", values: {} } }, { ...SELECT, refresh: "async" }]) expect(await ask(body), JSON.stringify(body)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await ask(SELECT)).toBeNull();
});

test("Attio gets a question for a list, and nothing that could be a record", async () => {
  const sent = answerWith(() => json({}));
  const ask = (body?: object, method: "GET" | "POST" = "POST", path = "/objects/deals/records/query") => send("attio", `${ATTIO}${path}`, { method, key: "made-up", ...(body && { body }) }).then(() => null, (error: unknown) => (error as { code: string }).code);
  for (const change of [
    { data: { values: { name: "x" } } }, { values: {} }, { limit: 501 }, { limit: 0 }, { limit: undefined }, { offset: -1 }, { sorts: [] }, { sorts: undefined }, { sorts: [{ attribute: "name", direction: "asc" }] }, { sorts: [...ASKED.sorts, ...ASKED.sorts] }, { sorts: [{ ...ASKED.sorts[0], field: "x" }] },
    { filter: {} }, { filter: { name: "x" } }, { filter: { created_at: { $gte: "yesterday" } } }, { filter: { created_at: { $gte: "2027-01-01T00:00:00Z", $lt: "2027-02-01T00:00:00Z" } } }, { filter: { record_id: { $in: [] } } }, { filter: { record_id: { $in: ["x"] } } }, { filter: { record_id: { $in: [`${ONE}\n`] } } }, { filter: { $or: [] } }, { filter: { record_id: { $in: Array.from({ length: 101 }, () => ONE) } } },
  ]) expect(await ask({ ...ASKED, ...change }), JSON.stringify(change)).toBe("tool_action_refused");
  expect(await ask()).toBe("tool_action_refused");
  expect(await ask(ASKED, "GET", "/objects")).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  for (const filter of [undefined, { created_at: { $gte: "2027-01-01T00:00:00.000Z" } }, { record_id: { $in: [ONE] } }]) expect(await ask({ ...ASKED, ...(filter && { filter }) })).toBeNull();
  for (const path of [`/objects/deals/records/${ONE}/attributes/stage/values?show_historic=true&limit=1000&offset=0`, `/objects/deals/records/${ONE}/attributes/${ONE}/values`, "/self", "/meetings?limit=200&cursor=x"]) expect(await ask(undefined, "GET", path)).toBeNull();
});

test("BigQuery gets named columns of one whole table, with a limit on the cost, and no other SQL", async () => {
  const sent = answerWith(() => json({}));
  const ask = (body?: object) => send("bigquery", `${BQ}/queries`, { method: "POST", key: "made-up", ...(body && { body }) }).then(() => null, (error: unknown) => (error as { code: string }).code);
  const right = { query: "SELECT `id`, `name` FROM `made-up-project.sales.deals`", useLegacySql: false, maximumBytesBilled: "10737418240" };
  const queries = ["SELECT * FROM `made-up-project.sales.deals`", "SELECT `id` FROM `made-up-project.sales.*`", "SELECT `id` FROM `made-up-project.sales.deals` JOIN `made-up-project.hr.pay`", "SELECT `id` FROM `made-up-project.sales.deals`; DROP TABLE `a`", "SELECT `id`, (SELECT 1) FROM `made-up-project.sales.deals`",
    "DELETE FROM `made-up-project.sales.deals` WHERE true", "EXPORT DATA OPTIONS() AS SELECT `id` FROM `made-up-project.sales.deals`", "SELECT `id` FROM `made-up-project.sales.INFORMATION_SCHEMA.TABLES`", "SELECT `id` FROM `made-up-project.sales.deals`\n"];
  for (const change of [...queries.map((query) => ({ query })), { useLegacySql: true }, { useLegacySql: undefined }, { maximumBytesBilled: undefined }, { maximumBytesBilled: "99999999999999" }, { destinationTable: {} }, { createSession: true }, { labels: {} }]) expect(await ask({ ...right, ...change }), JSON.stringify(change)).toBe("tool_action_refused");
  expect(await ask()).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await ask(right)).toBeNull();
});

test("HubSpot gives the buying role of named contacts, and nothing else of them, by that question", async () => {
  const sent = answerWith(() => json({ results: [] }));
  const ask = (body: object, more = "") => send("hubspot", `${HUB}/contacts/batch/read${more}`, { method: "POST", key: "made-up", body }).then(() => null, (error: unknown) => (error as { code: string }).code);
  const inputs = [{ id: "71" }], properties = ["hs_buying_role"];
  for (const body of [{}, { properties }, { inputs }, { properties: ["email"], inputs }, { properties: [...properties, "email"], inputs }, { properties, propertiesWithHistory: ["email"], inputs }, { properties, inputs: [{ id: "a@b.example" }] }, { properties, inputs: [{ id: "71", properties: { email: "x" } }] }, { properties, inputs, idProperty: "email" }, { properties, inputs: [] }, { properties, inputs: Array(101).fill({ id: "1" }) }]) expect(await ask(body), JSON.stringify(body).slice(0, 80)).toBe("tool_action_refused");
  expect(sent).toEqual([]);
  expect(await ask({ properties, inputs })).toBeNull();
});

describe("Pipedrive, where every company has an address of its own", () => {
  const ME = "/api/v1/users/me";
  const attemptAt = (host: string) => send("pipedrive", `https://${host}${ME}`, { method: "GET", key: "made-up", keyHeader: "x-api-token" }).then(() => null, (error: { code: string }) => error.code);

  test.each(["harborlane", "h", "harbor-lane-2", "apis", "api-harborlane", "4lanes", `${"a".repeat(63)}`])("%s.pipedrive.com is one, and the token goes in a header", async (name) => {
    const sent = answerWith(() => json({}));
    expect(await attemptAt(`${name}.pipedrive.com`)).toBeNull();
    expect(sent[0]!.url.href).toBe(`https://${name}.pipedrive.com${ME}`);
    expect([sent[0]!.headers.get("x-api-token"), sent[0]!.headers.get("authorization")]).toEqual(["made-up", null]);
  });

  test.each([
    ["another ending", ["harborlane.pipedrive.com.evil.example", "harborlane.pipedrive.co", "harborlane.pipedrive.community", "harborlane-pipedrive.com", "harborlanepipedrive.com", "harborlane.pipedrive.com-evil.example", "evilpipedrive.com", "harborlane.evil.pipedrive.com", "harborlane.pipedrive.evil.example"]],
    ["an address at Pipedrive that is no company's own", ["pipedrive.com", "www.pipedrive.com", "app.pipedrive.com", "api.pipedrive.com", "oauth.pipedrive.com", "developers.pipedrive.com", "support.pipedrive.com", "marketplace.pipedrive.com", ".pipedrive.com", "-harborlane.pipedrive.com", "harborlane-.pipedrive.com", "harbor_lane.pipedrive.com", `${"a".repeat(64)}.pipedrive.com`]],
    ["a name or a password in it", ["harborlane.pipedrive.com@evil.example", "me@harborlane.pipedrive.com", "me:pass@harborlane.pipedrive.com", "evil.example@harborlane.pipedrive.com", "@harborlane.pipedrive.com", ":@harborlane.pipedrive.com"]],
    ["a port", ["harborlane.pipedrive.com:8443", "harborlane.pipedrive.com:443", "harborlane.pipedrive.com:", "harborlane.pipedrive.com:80"]],
    ["a dot that is written in another way", ["harborlane%2epipedrive.com", "harborlane.pipedrive%2Ecom", "harborlane。pipedrive.com", "harborlane．pipedrive.com", "evil.example%2f.pipedrive.com", "evil.example%00.pipedrive.com", "harborlane%252epipedrive.com"]],
    ["letters that only look the same", ["h\u0430rborlane.pipedrive.com", "harborlane.pip\u0435drive.com", "\uff48arborlane.pipedrive.com"]],
    ["capitals", ["HarborLane.pipedrive.com", "harborlane.PIPEDRIVE.com"]],
    ["a dot at the end", ["harborlane.pipedrive.com.", "harborlane.pipedrive.com.."]],
    ["a path or a question in front", ["evil.example/harborlane.pipedrive.com", "evil.example?harborlane.pipedrive.com", "evil.example#harborlane.pipedrive.com", "evil.example\\harborlane.pipedrive.com", "evil.example\\@harborlane.pipedrive.com", "harborlane.pipedrive.com/..", "harborlane.pipedrive.com/%2e%2e/x/..", "harborlane.\tpipedrive.com", " harborlane.pipedrive.com"]],
  ])("%s is refused, and nothing is sent", async (_trick, hosts) => {
    const sent = answerWith(() => json({}));
    // The token would leave with this request.
    for (const host of hosts) expect(await attemptAt(host), host).toBe("tool_action_refused");
    expect(sent).toEqual([]);
  });

  test("a question may say how many, in which order and from where on, and carries nothing else", async () => {
    const sent = answerWith(() => json({}));
    const ask = (path: string, more: object = {}) => send("pipedrive", `${PD}${path}`, { method: "GET", key: "made-up", ...more }).then(() => null, (error: unknown) => (error as { code: string }).code);
    expect(await ask("/v2/deals", { body: { title: "x" } })).toBe("tool_action_refused");
    expect(sent).toEqual([]);
    for (const path of ["/v2/deals?limit=50&sort_by=id&sort_direction=asc&custom_fields=ab12,cd34&cursor=eyJ0aW1l%3D%3D", "/v2/persons?ids=1,22&limit=2", "/v2/activities?limit=500&updated_since=2027-01-01T00%3A00%3A00Z&done=true", "/v1/deals/12/changelog?limit=500", "/v1/deals/12/participants?limit=500", "/v2/deals?include_fields=participants_count", "/v2/persons?include_fields=marketing_status", "/v1/users"]) expect(await ask(path), path).toBeNull();
  });
});

describe("Salesforce, where every company has an address of its own", () => {
  const TOKEN = "/services/oauth2/token";
  const attemptAt = (host: string) => send("salesforce", `https://${host}${TOKEN}`, { method: "POST", form: { grant_type: "client_credentials", client_id: "made-up", client_secret: "made-up" } }).then(() => null, (error: { code: string }) => error.code);

  test.each(["harborlane", "h", "harbor-lane-2", "harborlane--uat.sandbox", "harborlane-dev-ed.develop", "harborlane.scratch", "harborlane.trailblaze", `${"a".repeat(63)}`])("%s.my.salesforce.com is one", async (name) => {
    const sent = answerWith(() => json({}));
    expect(await attemptAt(`${name}.my.salesforce.com`)).toBeNull();
    expect(sent[0]!.url.href).toBe(`https://${name}.my.salesforce.com${TOKEN}`);
  });

  test.each([
    ["another ending", ["harborlane.my.salesforce.com.evil.example", "harborlane.my.salesforce.co", "harborlane.my.salesforce.community", "harborlane.my-salesforce.com", "harborlane.mysalesforce.com", "harborlane.my.salesforce.com-evil.example", "evilsalesforce.com", "harborlane.evil.my.salesforce.com", "a.b.sandbox.my.salesforce.com"]],
    ["an address at Salesforce that is no company's own", ["login.salesforce.com", "test.salesforce.com", "my.salesforce.com", "salesforce.com", ".my.salesforce.com", "harborlane.lightning.force.com", "harborlane.my.site.com", "harborlane.my.salesforce-setup.com", "-harborlane.my.salesforce.com", "harborlane-.my.salesforce.com", `${"a".repeat(64)}.my.salesforce.com`]],
    ["a name or a password in it", ["harborlane.my.salesforce.com@evil.example", "me@harborlane.my.salesforce.com", "me:pass@harborlane.my.salesforce.com", "evil.example@harborlane.my.salesforce.com", "@harborlane.my.salesforce.com", ":@harborlane.my.salesforce.com"]],
    ["a port", ["harborlane.my.salesforce.com:8443", "harborlane.my.salesforce.com:443", "harborlane.my.salesforce.com:", "harborlane.my.salesforce.com:80"]],
    ["a dot that is written in another way", ["harborlane%2emy.salesforce.com", "harborlane.my%2Esalesforce.com", "harborlane。my.salesforce.com", "harborlane．my.salesforce.com", "evil.example%2f.my.salesforce.com", "evil.example%00.my.salesforce.com", "harborlane%252emy.salesforce.com"]],
    ["letters that only look the same", ["hаrborlane.my.salesforce.com", "harborlane.my.sаlesforce.com", "ｈarborlane.my.salesforce.com"]],
    ["capitals", ["HarborLane.my.salesforce.com", "harborlane.my.SALESFORCE.com"]],
    ["a dot at the end", ["harborlane.my.salesforce.com.", "harborlane.my.salesforce.com.."]],
    ["a path or a question in front", ["evil.example/harborlane.my.salesforce.com", "evil.example?harborlane.my.salesforce.com", "evil.example#harborlane.my.salesforce.com", "evil.example\\harborlane.my.salesforce.com", "evil.example\\@harborlane.my.salesforce.com", "harborlane.my.salesforce.com/..", "harborlane.my.salesforce.com/%2e%2e/x/..", "harborlane.\tmy.salesforce.com", " harborlane.my.salesforce.com"]],
  ])("%s is refused, and nothing is sent", async (_trick, hosts) => {
    const sent = answerWith(() => json({}));
    // The key itself would leave with this request.
    for (const host of hosts) expect(await attemptAt(host), host).toBe("tool_action_refused");
    expect(sent).toEqual([]);
  });

  test("the questions we ask may leave", async () => {
    answerWith(() => json({}));
    for (const question of ["SELECT COUNT() FROM Lead WHERE IsConverted = false", "SELECT Id, Name FROM Account WHERE Id > '001Kx0000000001AAA' ORDER BY Id LIMIT 200", "SELECT Id FROM Task WHERE TaskSubtype = 'Call' AND (ActivityDate >= 2027-01-01 OR CreatedDate >= 2027-01-01T00:00:00Z) ORDER BY Id LIMIT 200"]) {
      for (const path of ["query", "queryAll"]) expect(await attempt("salesforce", `GET ${asking(question, path)}`), question).toBeNull();
    }
  });
});

test("a field that an owner picked is one plain word of its own record, and nothing sensitive is asked for", async () => {
  const sent = answerWith(() => json({}));
  const fine: [Service, string][] = [["hubspot", `${HUB}/companies?limit=100&properties=name,my_region`], ["hubspot", "https://api.hubapi.com/crm/properties/2026-09/deals"], ["salesforce", asking("SELECT Id, My_Region__c FROM Account ORDER BY Id LIMIT 9")], ["salesforce", asking("SELECT Id, Acme2__Why__c FROM Opportunity ORDER BY Id LIMIT 9")]];
  for (const [service, address] of fine) expect(await attempt(service, `GET ${address}`), address).toBeNull();
  const no: [Service, string][] = [
    ...["properties=name,my%20region", "properties=Name", "properties=a&properties=b", "dataSensitivity=sensitive", "properties=a%26x"].map((query): [Service, string] => ["hubspot", `${HUB}/companies?${query}`]),
    ["hubspot", "https://api.hubapi.com/crm/properties/2026-09/companies?dataSensitivity=sensitive"], ["hubspot", "https://api.hubapi.com/crm/properties/2026-09/contacts"], ["hubspot", "https://api.hubapi.com/crm/properties/2026-09/deals/groups"],
    ...["Id, Body__c FROM Lead", "Id, Region__c FROM Contact", "Id, Notes__c FROM Task", "Id, Owner__r.Email FROM Account", "Id, _x FROM Account", "Id, TextBody FROM Account"].map((question): [Service, string] => ["salesforce", asking(`SELECT ${question} ORDER BY Id LIMIT 9`)]),
  ];
  for (const [service, address] of no) expect(await attempt(service, `GET ${address}`), address).toBe("tool_action_refused");
  for (const method of ["POST", "PATCH", "DELETE"]) expect(await attempt("hubspot", `${method} https://api.hubapi.com/crm/properties/2026-09/deals`)).toBe("tool_action_refused");
  expect(sent).toHaveLength(fine.length);
});
