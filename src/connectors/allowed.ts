// Every request that a connector may send, and nothing else can leave. All of
// them read or ask for a token that can, except those that post to the team's own chat: Groundroot's notes
// to Slack and to Microsoft Teams, the one fixed notice in Slack that a
// channel is read from now on, and a note to a channel or a teammate there.
//
// At the end is a second list, for the copy to the company's own BigQuery. It
// is no service of the first one, so a connector can't reach it, and the copy
// can't reach what connectors may ask.
import { z } from "zod";
import { COPIED, COPY_LABEL, COPY_NOTE, COPY_PLACES, DATASET, fieldsOf, HISTORY_DAYS } from "../copy-out/tables.ts";
import { AppError } from "../core/errors.ts";
import { CHANNEL_ID, CHANNEL_NOTICE, DIRECT_ID, PERSON_ID } from "./slack-channels/notice.ts";
import { PUBLISHED } from "./outlook/link.ts";
import { isSigned, teamsCard, WORKFLOW } from "./teams/card.ts";
import { MOST_BYTES } from "./warehouse/limits.ts";

type Rule = readonly [method: "GET" | "POST", address: RegExp];

/**
 * Each company's Salesforce has an address of its own, such as harborlane.my.salesforce.com. So this is a pattern and not a
 * name: one part that the company picked, for a test copy the kind of copy, and then always the same end.
 * https://help.salesforce.com/s/articleView?id=xcloud.domain_name_url_formats.htm
 */
const SALESFORCE_NAME = String.raw`[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?:sandbox|develop|scratch|demo|trailblaze|free|patch))?\.my\.salesforce\.com`;
export const SALESFORCE_HOST = new RegExp(`^${SALESFORCE_NAME}$`);
const salesforce = (path: string) => new RegExp(`^https://${SALESFORCE_NAME}${path}$`);

/**
 * Each company's Pipedrive has an address of its own too: one part that it picked, and always the same end. The names that
 * belong to Pipedrive itself are left out.
 * https://pipedrive.readme.io/docs/how-to-get-the-company-domain
 */
const PIPEDRIVE_NAME = String.raw`(?!(?:api|app|oauth|www|developers|support|marketplace|login|status|cdn)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pipedrive\.com`;
export const PIPEDRIVE_HOST = new RegExp(`^${PIPEDRIVE_NAME}$`);
const pipedrive = (path: string) => new RegExp(`^https://${PIPEDRIVE_NAME}/api${path}$`);

/**
 * Each company's Zendesk has an address of its own as well: one part that it picked, and always the same end.
 * https://developer.zendesk.com/api-reference/introduction/requests/
 */
const ZENDESK_NAME = String.raw`(?!(?:api|app|apps|www|developer|developers|support|help|marketplace|status|static|assets|cdn|login)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com`;
export const ZENDESK_HOST = new RegExp(`^${ZENDESK_NAME}$`);
const zendesk = (path: string) => new RegExp(`^https://${ZENDESK_NAME}${path}$`);
/** The rights that a token for Zendesk may ask for. Each one reads. The last is for the names of the choices in a drop-down. */
export const ZENDESK_RIGHTS = "tickets:read organizations:read", ZENDESK_FIELDS = "account_settings:read";

const UUID_TEXT = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const attio = (path: string) => new RegExp(`^https://api\\.attio\\.com/v2${path}$`);

/**
 * Zoom answers with the address of each transcript, on one of its own hosts. Only this one path passes: a video lies at another.
 * The address has to be written just as it is read, without capitals, a port or codes that are tidied away on the way.
 * https://developers.zoom.us/docs/api/meetings/ ("Get a meeting transcript")
 */
const ZOOM_TRANSCRIPT = /^https:\/\/(?:[a-z0-9-]{1,63}\.)?zoom\.us\/{1,2}rec\/meeting\/transcript\/download\/[\w.~%=+-]{1,2000}$/;
export function isZoomTranscript(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url !== null && !url.hash && ZOOM_TRANSCRIPT.test(address.split("?")[0]!) && address.split("?")[0] === url.origin + url.pathname;
}
/** The ID of a meeting, with the three signs it can hold written in code once or twice. */
const zoom = (path: string) => new RegExp(`^https://api\\.zoom\\.us/v2/${path.replace("ID", "(?:[\\w-]|%(?:25)?(?:2F|2B|3D)){1,300}")}$`);

const intercom = (path: string) => new RegExp(`^https://api\\.(?:eu\\.|au\\.)?intercom\\.io/${path}$`);

const stripe = (path: string) => new RegExp(`^https://api\\.stripe\\.com/v1/${path}$`);

const HUBSPOT_ROLES = /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/contacts\/batch\/read$/;
const rolesQuestion = z.strictObject({ properties: z.tuple([z.literal("hs_buying_role")]), inputs: z.array(z.strictObject({ id: z.string().regex(/^\d{1,30}$/) })).min(1).max(100) });

/**
 * What the name of a field looks like in each CRM. An owner can pick fields of their own, and a name from outside goes
 * into an address. So each has to be one plain word, and Salesforce's own places for what people wrote stay closed.
 */
export const OWN_FIELD = {
  hubspot: /^[a-z][a-z0-9_]{0,99}$/, salesforce: /^(?!\w*(?:Description|Body)$)(?!(?:FOR|UPDATE|USING|WITH|Headers|Comments|SELECT|FROM|WHERE|ORDER|LIMIT)$)[A-Za-z]\w{0,79}$/i,
  attio: /^[a-z0-9][a-z0-9_-]{0,99}$/, pipedrive: /^\w{1,100}$/,
} as const;
/** A list of records names its fields one by one. What HubSpot marks as sensitive comes only to whoever asks for it with a word of its own, which isn't here. */
const HUBSPOT_PARAMS = ["limit", "after", "properties", "propertiesWithHistory", "associations", "archived"];
function onlyAsksHubspot({ pathname, searchParams }: URL): boolean {
  if (pathname.startsWith("/crm/properties/")) return searchParams.size === 0;
  if (!/^\/crm\/objects\/2026-09\/(?:companies|contacts|deals)$/.test(pathname)) return true;
  return [...searchParams].every(([name, value], i, all) => HUBSPOT_PARAMS.includes(name) && all.findIndex(([other]) => other === name) === i
    && (!name.startsWith("properties") || value === "" || value.split(",").every((one) => OWN_FIELD.hubspot.test(one))));
}

/** The whole address before the question mark has to match, so a key only goes where it belongs. */
const ALLOWED = {
  hubspot: [
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(companies|contacts|deals)$/],
    // A search reads. It is a POST only because the question is long.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(companies|contacts|deals)\/search$/],
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/pipelines\/2026-09\/deals$/],
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/owners\/2026-09$/],
    // The names of the fields that companies and deals have, for an owner to pick from. No record is in the answer.
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/properties\/2026-09\/(companies|deals)$/],
    // HubSpot has no dated version for forms yet.
    ["GET", /^https:\/\/api\.hubapi\.com\/marketing\/v3\/forms$/],
    // Only a search, whose question names each field. What an email or a note says is never among them.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(emails|calls|meetings|notes|tasks)\/search$/],
    // What was written, for the kinds that an owner turned on. It names each record, so an email without a deal is never asked for. There is no such thing for tasks.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(emails|calls|meetings|notes)\/batch\/read$/],
    // The buying role of contacts on a deal, and nothing else: see onlyRoles.
    ["POST", HUBSPOT_ROLES],
    // Which records these belong to. "batch/read" only reads.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/associations\/2026-09\/(emails|calls|meetings|notes|tasks)\/(companies|deals|contacts)\/batch\/read$/],
  ],
  /** Swaps a signed request for a token that lasts an hour. */
  google_sign_in: [["POST", /^https:\/\/oauth2\.googleapis\.com\/token$/]],
  google_analytics: [
    ["GET", /^https:\/\/analyticsadmin\.googleapis\.com\/v1beta\/accountSummaries$/],
    ["GET", /^https:\/\/analyticsdata\.googleapis\.com\/v1beta\/properties\/0\/metadata$/],
    ["POST", /^https:\/\/analyticsdata\.googleapis\.com\/v1beta\/properties\/\d{1,20}:runReport$/],
  ],
  search_console: [
    // Looks up what Google knows about one page. "inspect" reads: asking Google to read a page again is another service, and not on this list.
    ["POST", /^https:\/\/searchconsole\.googleapis\.com\/v1\/urlInspection\/index:inspect$/],
    ["GET", /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites$/],
    ["POST", /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/[^/]{1,2000}\/searchAnalytics\/query$/],
  ],
  /** Only the list of events of one calendar. */
  google_calendar: [["GET", /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/[^/]{1,300}\/events$/]],
  /** One published calendar. The long code in its address is the key. */
  outlook_calendar: PUBLISHED.map((form): Rule => ["GET", form]),
  /** Only questions about one account, and the list of accounts. Changes go to other addresses there, which all end in ":mutate" or the like. */
  google_ads: [
    ["GET", /^https:\/\/googleads\.googleapis\.com\/v26\/customers:listAccessibleCustomers$/],
    ["POST", /^https:\/\/googleads\.googleapis\.com\/v26\/customers\/\d{1,20}\/googleAds:search$/],
  ],
  // The names of a spreadsheet's tabs, and the cells of one tab. What is asked is checked too: see onlyOneTab.
  google_sheets: [["GET", /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/[\w-]{20,100}$/], ["GET", /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/[\w-]{20,100}\/values\/[^/]{1,2000}$/]],
  // The one post swaps the app's key for a token that lasts a while. What is asked with it is checked too: see onlyAsksSalesforce.
  salesforce: [
    ["POST", salesforce("/services/oauth2/token")],
    ["GET", salesforce(String.raw`/services/data/v68\.0/(?:query|queryAll)`)],
    ["GET", salesforce(String.raw`/services/data/v68\.0/sobjects/(?:Account|Contact|Lead|Opportunity)/describe`)],
  ],
  // Attio asks for lists of records with a POST. New records go to almost the same address, so the whole path counts, and the question too: see onlyAsksAttio.
  attio: [
    ["GET", attio("/(?:self|objects|workspace_members|tasks|meetings)")],
    ["GET", attio("/objects/(?:companies|people|deals)/attributes")],
    ["GET", attio("/objects/deals/attributes/stage/statuses")],
    ["GET", attio(`/objects/deals/records/${UUID_TEXT}/attributes/(?:stage|value|owner|${UUID_TEXT})/values`)],
    ["POST", attio("/objects/(?:companies|people|deals)/records/query")],
    ["POST", attio("/activities/phone_calls/records/query")],
  ],
  // The token can do all that its user can, so this list is what keeps it from changing anything. What a question may name is checked too: see onlyAsksPipedrive.
  pipedrive: [
    ["GET", pipedrive("/v1/users(?:/me)?")],
    ["GET", pipedrive("/v2/(?:organizations|persons|deals|deals/archived|activities|pipelines|stages|organizationFields|personFields|dealFields|activityFields)")],
    ["GET", pipedrive(String.raw`/v1/deals/[1-9]\d{0,15}/(?:changelog|participants)`)],
  ],
  // Lists of what customers pay for, and one price. Nothing that leads to a card, a bank account, a payment or an invoice's lines. What a question may name is checked too: see onlyAsksStripe.
  stripe: [["GET", stripe("(?:customers|subscriptions|invoices|products|prices)")], ["GET", stripe(String.raw`prices/\w{1,200}`)]],
  // One address for every question, so what is asked is checked too: see readsOnly.
  fireflies: [["POST", /^https:\/\/api\.fireflies\.ai\/graphql$/]],
  fathom: [["GET", /^https:\/\/api\.fathom\.ai\/external\/v1\/meetings$/]],
  // The one post swaps the app's key for a token. Nothing here lists recordings or opens a summary.
  zoom: [
    ["POST", /^https:\/\/zoom\.us\/oauth\/token$/],
    ["GET", zoom("meetings/meeting_summaries")],
    ["GET", zoom("meetings/ID/transcript")],
    ["GET", zoom("past_meetings/ID/participants")],
    ["GET", ZOOM_TRANSCRIPT],
  ],
  // Two searches, which are a POST only because the question is long, and companies. No conversation is ever opened by itself. What is asked is checked too: see onlyAsksIntercom.
  intercom: [
    ["POST", intercom("(?:conversations|tickets)/search")],
    ["GET", intercom(String.raw`companies(?:/[\w-]{1,100})?`)],
  ],
  // The one post swaps the client's secret for a token that can only read. Nothing here opens a ticket's comments, a person or a file. What is asked is checked too: see onlyAsksZendesk.
  zendesk: [
    ["POST", zendesk("/oauth/tokens")],
    ["GET", zendesk("/api/v2/(?:tickets|ticket_fields|organizations/show_many)")],
  ],
  // The list of notes, one note, and the lines of a long one.
  granola: [["GET", /^https:\/\/public-api\.granola\.ai\/v1\/notes(?:\/not_[A-Za-z0-9]{14}(?:\/transcript)?)?$/]],
  slack: [["POST", /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]{3,30}\/[A-Z0-9]{3,30}\/[A-Za-z0-9]{10,60}$/]],
  // What follows the question mark, and the form of the card, are checked too: see onlyACard.
  teams: [["POST", WORKFLOW]],
  // What is asked, and what the one post says, are checked too: see onlyChannels.
  slack_channels: [
    ["GET", /^https:\/\/slack\.com\/api\/(users\.conversations|conversations\.history|users\.info)$/],
    ["POST", /^https:\/\/slack\.com\/api\/(auth\.test|chat\.postMessage)$/],
  ],
  // The same token, for a note to a channel or to one person. It can't read a message. What each may hold is checked too: see onlyNotes.
  slack_notes: [
    ["GET", /^https:\/\/slack\.com\/api\/(users\.conversations|users\.lookupByEmail)$/],
    ["POST", /^https:\/\/slack\.com\/api\/(auth\.test|conversations\.open|chat\.postMessage)$/],
  ],
  // One address for every question, so what is asked is checked too: see onlySelects.
  posthog: [["POST", /^https:\/\/(us|eu)\.posthog\.com\/api\/projects\/\d{1,12}\/query\/$/]],
  // The columns of one table, one question, and more of its answer. What is asked is checked too: see onlyColumns.
  bigquery: [
    ["GET", /^https:\/\/bigquery\.googleapis\.com\/bigquery\/v2\/projects\/[a-z][a-z0-9-]{4,29}\/datasets\/\w{1,300}\/tables\/[\w-]{1,300}$/],
    ["POST", /^https:\/\/bigquery\.googleapis\.com\/bigquery\/v2\/projects\/[a-z][a-z0-9-]{4,29}\/queries$/],
    ["GET", /^https:\/\/bigquery\.googleapis\.com\/bigquery\/v2\/projects\/[a-z][a-z0-9-]{4,29}\/queries\/[\w-]{1,1024}$/],
  ],
  // Each may list its models and answer one question. What a question may hold is checked too: see onlyAsks.
  openai: [["GET", /^https:\/\/api\.openai\.com\/v1\/models$/], ["POST", /^https:\/\/api\.openai\.com\/v1\/responses$/]],
  anthropic: [["GET", /^https:\/\/api\.anthropic\.com\/v1\/models$/], ["POST", /^https:\/\/api\.anthropic\.com\/v1\/messages$/]],
  perplexity: [["GET", /^https:\/\/api\.perplexity\.ai\/v1\/models$/], ["POST", /^https:\/\/api\.perplexity\.ai\/v1\/agent$/]],
  /** For the connector in _template. No real address can end in ".example". */
  example: [["GET", /^https:\/\/api\.crm\.example\/v1\/companies$/]],
} as const satisfies Record<string, readonly Rule[]>;
export type Service = keyof typeof ALLOWED;

/** GraphQL reads and writes at the same address. Only a question for transcripts may leave, never a change. */
const readsOnly = (body: unknown): boolean => {
  const query = (body as { query?: unknown } | undefined)?.query;
  return typeof query === "string" && /^query \w+(?:\([^)]*\))? \{\s*transcripts\(/.test(query) && !/\b(?:mutation|subscription)\b/i.test(query);
};

/** Lists only channels, reads only channels, and posts nothing but the notice. A direct message is refused by its ID, whatever the token would allow. */
function onlyChannels({ pathname, searchParams }: URL, body: unknown): boolean {
  switch (pathname) {
    case "/api/users.conversations": return searchParams.getAll("types").join("|") === "public_channel,private_channel";
    case "/api/conversations.history": return searchParams.getAll("channel").length === 1 && CHANNEL_ID.test(searchParams.get("channel")!);
    case "/api/chat.postMessage": {
      const { channel, text, ...rest } = (body ?? {}) as Record<string, unknown>;
      return typeof channel === "string" && CHANNEL_ID.test(channel) && text === CHANNEL_NOTICE && Object.values(rest).every((value) => value === false);
    }
    default: return true;
  }
}

/** One person's private message and no group. Plain text, in which Slack finds no link, name or mention of its own. */
const MESSAGE_TO_ONE = z.strictObject({ users: z.string().regex(PERSON_ID) });
const MESSAGE = z.strictObject({
  channel: z.string().refine((id) => CHANNEL_ID.test(id) || DIRECT_ID.test(id)), text: z.string().min(1).max(15_000).regex(/^[^<>]*$/),
  mrkdwn: z.literal(false), link_names: z.literal(false), unfurl_links: z.literal(false), unfurl_media: z.literal(false),
});
function onlyNotes({ pathname, search, searchParams }: URL, body: unknown): boolean {
  switch (pathname) {
    case "/api/users.conversations": return searchParams.getAll("types").join("|") === "public_channel,private_channel";
    case "/api/users.lookupByEmail": return [...searchParams.keys()].join() === "email" && /^[^\s@]+@[\w.-]+$/.test(searchParams.get("email")!);
    case "/api/auth.test": return search === "" && Object.keys(body ?? {}).length === 0;
    case "/api/conversations.open": return search === "" && MESSAGE_TO_ONE.safeParse(body).success;
    default: return search === "" && MESSAGE.safeParse(body).success;
  }
}

/** Of a whole spreadsheet only its name and its tabs, and never a cell. Cells only of one tab that is named in full: all of it, or its first rows. */
export const SHEET_FIELDS = "properties.title,sheets.properties(sheetId,title,sheetType,gridProperties.rowCount)";
function onlyOneTab({ pathname, searchParams }: URL): boolean {
  const range = pathname.split("/values/")[1];
  const asked = [...searchParams].map(([name, value]) => `${name}=${value}`).join("&");
  if (range === undefined) return asked === `fields=${SHEET_FIELDS}`;
  return asked === "majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE" && /^'(?:[^']|'')+'(?:!1:\d{1,2})?$/.test(decoded(range));
}
/** Empty for an address that is written wrong. */
function decoded(text: string): string {
  try { return decodeURIComponent(text); } catch { return ""; }
}
/** Named fields of one kind of record. No list inside a list, no field of something else, and no end but the order by ID. */
const SALESFORCE_QUESTION = /^SELECT (?:COUNT\(\)|[A-Za-z]\w*(?:, [A-Za-z]\w*)*) FROM (?:Account|Contact|Lead|Opportunity|OpportunityHistory|OpportunityFieldHistory|OpportunityStage|User|Task|Event|TaskRelation|EventRelation|EmailMessage|EmailMessageRelation|OpportunityContactRole)(?: WHERE [\w .:,()'=<>!-]+)?(?: ORDER BY Id LIMIT \d{1,4})?$/;
/** "FOR VIEW" and "UPDATE TRACKING" would note something in Salesforce. The others are where it keeps what people wrote. */
const SALESFORCE_NEVER = /\b(?:FOR|UPDATE|USING|WITH|\w*Description|\w*Body|Headers|Comments)\b/i;
/** A field of the company's own, which has a number or a line in its name, only of the two kinds of records for which an owner can pick some. */
const ownFieldsFit = (question: string): boolean => {
  const [, fields = "", from = ""] = /^SELECT (.+?) FROM (\w+)/.exec(question) ?? [];
  return fields.split(", ").every((name) => !/[\d_]/.test(name) || (["Account", "Opportunity"].includes(from) && OWN_FIELD.salesforce.test(name)));
};
function onlyAsksSalesforce(address: string, url: URL): boolean {
  // The address has to be written just as it is read, without capitals, codes for letters or a port that are tidied away on the way.
  if (address.split("?")[0] !== url.origin + url.pathname) return false;
  if (!/\/query(?:All)?$/.test(url.pathname)) return !address.includes("?");
  const question = [...url.searchParams];
  return question.length === 1 && question[0]![0] === "q" && SALESFORCE_QUESTION.test(question[0]![1]) && !/\bSELECT\b.*\bSELECT\b/i.test(question[0]![1]) && !SALESFORCE_NEVER.test(question[0]![1]) && ownFieldsFit(question[0]![1]);
}

/** How many, from where on, the oldest first, and at most one plain condition. Values for a record have no place in it. */
const ATTIO_QUESTION = z.strictObject({
  limit: z.number().int().min(1).max(500), offset: z.number().int().min(0),
  sorts: z.tuple([z.strictObject({ attribute: z.literal("created_at"), direction: z.literal("asc") })]),
  filter: z.union([
    z.strictObject({ created_at: z.strictObject({ $gte: z.iso.datetime() }) }),
    z.strictObject({ record_id: z.strictObject({ $in: z.array(z.string().regex(new RegExp(`^${UUID_TEXT}$`))).min(1).max(100) }) }),
  ]).optional(),
});
const ATTIO_PARAMS = ["limit", "offset", "sort", "cursor", "show_archived", "show_historic", "ends_from", "starts_before", "timezone"];
function onlyAsksAttio(method: string, address: string, url: URL, body: unknown): boolean {
  if (address.split("?")[0] !== url.origin + url.pathname) return false;
  if (method === "POST") return !address.includes("?") && ATTIO_QUESTION.safeParse(body).success;
  return body === undefined && [...url.searchParams.keys()].every((name, i, all) => ATTIO_PARAMS.includes(name) && all.indexOf(name) === i);
}

/** How many, in which order, and from where on. The token isn't among them, because an address ends up in logs. */
const PIPEDRIVE_PARAMS: Record<string, RegExp> = {
  limit: /^[1-9]\d{0,2}$/, cursor: /^[\w+/=.~:-]{1,1000}$/, sort_by: /^(?:id|add_time)$/, sort_direction: /^(?:asc|desc)$/, updated_since: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, done: /^true$/,
  ids: /^[1-9]\d{0,15}(?:,[1-9]\d{0,15}){0,99}$/, custom_fields: /^\w{1,100}(?:,\w{1,100}){0,14}$/,
  include_fields: /^(?:participants_count|marketing_status)$/,
};
function onlyAsksPipedrive(address: string, url: URL, body: unknown): boolean {
  if (address.split("?")[0] !== url.origin + url.pathname) return false;
  const order = [url.searchParams.get("sort_by") ?? "id", url.searchParams.get("sort_direction") ?? "asc"].join(" ");
  // In the order they were made, or for people the newest first.
  if (order !== "id asc" && !(order === "add_time desc" && url.pathname.endsWith("/v2/persons"))) return false;
  return body === undefined && [...url.searchParams].every(([name, value], i, all) => Object.hasOwn(PIPEDRIVE_PARAMS, name) && PIPEDRIVE_PARAMS[name]!.test(value) && all.findIndex(([other]) => other === name) === i);
}

/** Open ones, or closed ones that changed since a day. No word can be searched for, because what people wrote is none of our business. */
const INTERCOM_QUESTION = z.strictObject({
  query: z.strictObject({ operator: z.literal("AND"), value: z.union([
    z.tuple([z.strictObject({ field: z.literal("open"), operator: z.literal("="), value: z.literal(true) })]),
    z.tuple([z.strictObject({ field: z.literal("open"), operator: z.literal("="), value: z.literal(false) }), z.strictObject({ field: z.literal("updated_at"), operator: z.literal(">"), value: z.number().int().positive() })]),
  ]) }),
  pagination: z.strictObject({ per_page: z.number().int().min(1).max(150), starting_after: z.string().min(1).max(1_000).optional() }),
  sort: z.strictObject({ field: z.literal("created_at"), order: z.literal("ascending") }),
});
function onlyAsksIntercom(method: string, address: string, url: URL, body: unknown): boolean {
  if (address.split("?")[0] !== url.origin + url.pathname) return false;
  if (method === "POST") return !address.includes("?") && INTERCOM_QUESTION.safeParse(body).success;
  // Of the list only its start, to see that companies may be read.
  return body === undefined && url.search === (url.pathname === "/companies" ? "?page=1&per_page=1" : "");
}

const ZENDESK_SIGN_IN = z.strictObject({ grant_type: z.literal("client_credentials"), client_id: z.string().min(1).max(200), client_secret: z.string().min(1).max(300), scope: z.enum([ZENDESK_RIGHTS, `${ZENDESK_RIGHTS} ${ZENDESK_FIELDS}`]) });
const ZENDESK_LIST = { "page[size]": /^(?:[1-9]\d?|100)$/, "page[after]": /^[\w+/=.~:-]{1,1000}$/ };
/** No words to search for, and nothing sent along but the times of a ticket: "comments", "users" and the like would bring text and names. */
const ZENDESK_PARAMS: Record<string, Record<string, RegExp>> = {
  tickets: { ...ZENDESK_LIST, include: /^metric_sets$/ }, ticket_fields: ZENDESK_LIST, "organizations/show_many": { ids: /^[1-9]\d{0,19}(?:,[1-9]\d{0,19}){0,99}$/ },
};
function onlyAsksZendesk(method: string, address: string, url: URL, body: unknown): boolean {
  if (address.split("?")[0] !== url.origin + url.pathname) return false;
  if (method === "POST") return !address.includes("?") && ZENDESK_SIGN_IN.safeParse(body).success;
  const known = ZENDESK_PARAMS[url.pathname.replace("/api/v2/", "")] ?? {};
  return body === undefined && url.searchParams.size > 0 && [...url.searchParams].every(([name, value], i, all) => Object.hasOwn(known, name) && known[name]!.test(value) && all.findIndex(([other]) => other === name) === i);
}

/**
 * What may be asked of each list. Stripe sends a whole record for every ID it is told to open up ("expand"), so only the
 * ones named here pass: never a payment method, a charge or a payment. Without "expand", an answer holds only their IDs.
 * https://docs.stripe.com/expand
 */
const STRIPE_PAGE = { limit: /^(?:[1-9]\d?|100)$/, starting_after: /^\w{1,200}$/ };
const STRIPE_LISTS: Record<string, Record<string, RegExp>> = {
  customers: { limit: /^1$/ }, prices: { limit: /^1$/ },
  subscriptions: { ...STRIPE_PAGE, status: /^all$/, "expand[]": /^data\.(?:customer|discounts\.source\.coupon)$/ },
  invoices: { ...STRIPE_PAGE, "created[gte]": /^\d{9,11}$/ },
  products: { limit: STRIPE_PAGE.limit, "ids[]": /^\w{1,200}$/ },
};
const STRIPE_PRICE = { "expand[]": /^(?:tiers|currency_options)$/ };
function onlyAsksStripe(address: string, url: URL, body: unknown): boolean {
  if (body !== undefined || address.split("?")[0] !== url.origin + url.pathname) return false;
  const [, , list = "", one] = url.pathname.split("/"), may: Record<string, RegExp> = one === undefined ? STRIPE_LISTS[list] ?? {} : STRIPE_PRICE;
  const asked = [...url.searchParams];
  // Only the ones with [] may come more than once, and then never the same twice.
  return asked.filter(([name]) => name === "ids[]").length <= 100 && asked.every(([name, value], i) =>
    Object.hasOwn(may, name) && may[name]!.test(value) && asked.findIndex(([other, same]) => other === name && (same === value || !name.endsWith("[]"))) === i);
}

/** One question that reads, and nothing beside it. PostHog's own language can't change anything, and the key only has the right to ask. */
const onlySelects = (body: unknown): boolean => {
  const { query, ...rest } = (body ?? {}) as { query?: Record<string, unknown> };
  return Object.keys(rest).length === 0 && Object.keys(query ?? {}).join() === "kind,query" && query!.kind === "HogQLQuery" && typeof query!.query === "string" && /^SELECT [^;]+$/.test(query!.query);
};

const QUESTION_KEYS = ["query", "useLegacySql", "maximumBytesBilled", "maxResults", "timeoutMs", "formatOptions"];
/** Named columns of one whole table, with a limit on what it may cost. No other SQL can leave. Which table is checked in warehouse/tables.ts. */
const onlyColumns = (body: unknown): boolean => {
  const asked = (body ?? {}) as Record<string, unknown>;
  return Object.keys(asked).every((name) => QUESTION_KEYS.includes(name)) && asked.useLegacySql === false && asked.maximumBytesBilled === String(MOST_BYTES)
    && typeof asked.query === "string" && /^SELECT `\w+`(?:, `\w+`)* FROM `[a-z][a-z0-9-]{4,29}\.\w+\.[\w-]+`$/.test(asked.query);
};

/** A model gets one question, its limits and the search of the web. No other field, no other tool, and the provider isn't to keep it where it can be told so. */
const FIELDS: Partial<Record<Service, readonly string[]>> = {
  openai: ["model", "input", "tools", "max_tool_calls", "max_output_tokens", "store"], anthropic: ["model", "max_tokens", "messages", "tools"], perplexity: ["effort", "input", "tools", "max_output_tokens", "store"],
};
const MOST_ASKED = 300;
function onlyAsks(service: Service, body: unknown): boolean {
  const { input, messages, tools, store, ...rest } = (body ?? {}) as Record<string, any>;
  const question = service === "anthropic" ? (messages?.length === 1 && messages[0] && Object.keys(messages[0]).length === 2 && messages[0].role === "user" ? messages[0].content : null) : input;
  return Object.keys(body ?? {}).every((field) => FIELDS[service]!.includes(field)) && typeof question === "string" && question.length <= MOST_ASKED
    && tools?.length === 1 && /^web_search(_\d{8})?$/.test(tools[0].type) && Object.values(rest).every((value) => ["string", "number"].includes(typeof value)) && (service === "anthropic" || store === false);
}

/** Plain text and links in one card, at the signed address of one workflow. */
const onlyACard = (url: URL, body: unknown): boolean => isSigned(url) && teamsCard.safeParse(body).success;

/** Asked right before every request leaves. Returns the address exactly as it was checked. */
export function checkAllowed(service: Service, method: string, address: string, body?: unknown): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  const rules: readonly Rule[] = Object.hasOwn(ALLOWED, service) ? ALLOWED[service] : [];
  const fits = url && !url.username && !url.password && !url.hash && rules.some(([verb, rule]) => verb === method && rule.test(url.origin + url.pathname));
  if (!fits || (service === "fireflies" && !readsOnly(body)) || (service === "slack_channels" && !onlyChannels(url, body)) || (service === "slack_notes" && !onlyNotes(url, body)) || (service === "teams" && !onlyACard(url, body)) || (service === "outlook_calendar" && url.search !== "") || (service === "google_sheets" && !onlyOneTab(url)) || (service === "salesforce" && !onlyAsksSalesforce(address, url)) || (service === "intercom" && !onlyAsksIntercom(method, address, url, body)) || (service === "zendesk" && !onlyAsksZendesk(method, address, url, body)) || (service === "hubspot" && !onlyAsksHubspot(url)) || (service === "hubspot" && HUBSPOT_ROLES.test(url.origin + url.pathname) && !rolesQuestion.safeParse(body).success) || (service === "attio" && !onlyAsksAttio(method, address, url, body)) || (service === "pipedrive" && !onlyAsksPipedrive(address, url, body)) || (service === "stripe" && !onlyAsksStripe(address, url, body)) || (service === "zoom" && address.includes("/rec/") && !isZoomTranscript(address)) || (service === "posthog" && !onlySelects(body)) || (service === "bigquery" && method === "POST" && !onlyColumns(body))
    || (method === "POST" && Object.hasOwn(FIELDS, service) && !onlyAsks(service, body))) throw new AppError("tool_action_refused");
  return url.href;
}

// --- Copying out ---

/** Where the copy goes: one dataset, with this install's mark. */
export type CopyTarget = { project: string; dataset: string; mark: string };
export type CopyAsk = { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; /** Which bytes of an upload these are. Only for PUT. */ range?: string };

const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const MARK = /^[a-z0-9_]{1,63}$/;
const RANGE = /^bytes (?:\d{1,15}-\d{1,15}|\*)\/(?:\d{1,15}|\*)$/;
/** Google answers a started upload with one of these two hosts. */
const UPLOAD_HOSTS = ["https://bigquery.googleapis.com", "https://www.googleapis.com"];

/** Only the marked dataset, with the shortest history Google allows, and nobody let in but the project's owners and our own account. */
const newDataset = ({ project, dataset, mark }: CopyTarget) => z.strictObject({
  datasetReference: z.strictObject({ projectId: z.literal(project), datasetId: z.literal(dataset) }),
  location: z.enum(COPY_PLACES), description: z.literal(COPY_NOTE), labels: z.strictObject({ [COPY_LABEL]: z.literal(mark) }), maxTimeTravelHours: z.literal(String(HISTORY_DAYS * 24)),
  access: z.tuple([
    z.strictObject({ role: z.literal("OWNER"), specialGroup: z.literal("projectOwners") }),
    z.strictObject({ role: z.literal("OWNER"), userByEmail: z.string().endsWith(`@${project}.iam.gserviceaccount.com`) }),
  ]),
});
/** Only replacing one table on our list with an upload, and with exactly the columns on that list. The mark makes Google itself refuse a table that isn't ours. */
const loadJob = ({ project, dataset, mark }: CopyTarget) => z.strictObject({
  jobReference: z.strictObject({ projectId: z.literal(project), jobId: z.string().regex(/^groundroot_[a-z0-9_]{1,200}$/), location: z.enum(COPY_PLACES) }),
  configuration: z.strictObject({ load: z.strictObject({
    destinationTable: z.strictObject({ projectId: z.literal(project), datasetId: z.literal(dataset), tableId: z.enum(Object.keys(COPIED) as [string, ...string[]]) }),
    sourceFormat: z.literal("NEWLINE_DELIMITED_JSON"), encoding: z.literal("UTF-8"), createDisposition: z.literal("CREATE_IF_NEEDED"), writeDisposition: z.literal("WRITE_TRUNCATE"),
    schema: z.strictObject({ fields: z.array(z.strictObject({ name: z.string(), type: z.string() })) }),
    destinationTableProperties: z.strictObject({ labels: z.strictObject({ [COPY_LABEL]: z.literal(mark) }) }),
  }).refine(({ destinationTable: { tableId }, schema: { fields } }) => JSON.stringify(fields.map(({ name, type }) => ({ name, type }))) === JSON.stringify(fieldsOf(tableId))) }),
});

/** Asked right before every request of the copy leaves. Returns the address exactly as it was checked. */
export function checkCopy(target: CopyTarget, address: string, { method, body, range }: CopyAsk): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  const { project, dataset, mark } = target;
  if (!url || url.username || url.password || url.hash || !PROJECT.test(project) || !DATASET.test(dataset) || !MARK.test(mark)) throw new AppError("tool_action_refused");
  const home = `https://bigquery.googleapis.com/bigquery/v2/projects/${project}`;
  const place = url.origin + url.pathname;
  const bare = url.search === "";
  /** Nothing but these after the question mark, each at most once. */
  const only = (...names: string[]) => [...url.searchParams.keys()].every((name, i, all) => names.includes(name) && all.indexOf(name) === i);
  const upload = `/upload/bigquery/v2/projects/${project}/jobs`;
  const known = place.startsWith(`${home}/datasets/${dataset}/tables/`) && Object.hasOwn(COPIED, place.slice(`${home}/datasets/${dataset}/tables/`.length));
  const fits = {
    GET: () => (place === `${home}/datasets/${dataset}` && bare) || (place === `${home}/datasets/${dataset}/tables` && only("maxResults", "pageToken"))
      || (place.startsWith(`${home}/jobs/`) && /^groundroot_[a-z0-9_]{1,200}$/.test(place.slice(`${home}/jobs/`.length)) && only("location")),
    POST: () => (place === `${home}/datasets` && bare && newDataset(target).safeParse(body).success)
      || (place === `https://bigquery.googleapis.com${upload}` && url.search === "?uploadType=resumable" && loadJob(target).safeParse(body).success),
    PUT: () => UPLOAD_HOSTS.includes(url.origin) && url.pathname === upload && url.searchParams.getAll("uploadType").join("|") === "resumable" && url.searchParams.getAll("upload_id").length === 1 && url.searchParams.get("upload_id") !== "" && range !== undefined && RANGE.test(range),
    DELETE: () => known && bare,
  }[method]();
  if (!fits || (method !== "POST" && body !== undefined) || (method !== "PUT" && range !== undefined)) throw new AppError("tool_action_refused");
  return url.href;
}
