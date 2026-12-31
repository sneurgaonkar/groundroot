// Every request that a connector may send, and nothing else can leave. All of
// them read, except two that post to Slack: Groundroot's own notes, and the one
// fixed notice that a channel is read from now on.
import { AppError } from "../core/errors.ts";
import { CHANNEL_ID, CHANNEL_NOTICE } from "./slack-channels/notice.ts";
import { MOST_BYTES } from "./warehouse/limits.ts";

type Rule = readonly [method: "GET" | "POST", address: RegExp];

/** The whole address before the question mark has to match, so a key only goes where it belongs. */
const ALLOWED = {
  hubspot: [
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(companies|contacts|deals)$/],
    // A search reads. It is a POST only because the question is long.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(companies|contacts|deals)\/search$/],
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/pipelines\/2026-09\/deals$/],
    ["GET", /^https:\/\/api\.hubapi\.com\/crm\/owners\/2026-09$/],
    // HubSpot has no dated version for forms yet.
    ["GET", /^https:\/\/api\.hubapi\.com\/marketing\/v3\/forms$/],
    // Only a search, whose question names each field. What an email or a note says is never among them.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(emails|calls|meetings|notes|tasks)\/search$/],
    // What was written, for the kinds that an owner turned on. It names each record, so an email without a deal is never asked for. There is no such thing for tasks.
    ["POST", /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/(emails|calls|meetings|notes)\/batch\/read$/],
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
  /** Only questions about one account, and the list of accounts. Changes go to other addresses there, which all end in ":mutate" or the like. */
  google_ads: [
    ["GET", /^https:\/\/googleads\.googleapis\.com\/v26\/customers:listAccessibleCustomers$/],
    ["POST", /^https:\/\/googleads\.googleapis\.com\/v26\/customers\/\d{1,20}\/googleAds:search$/],
  ],
  // One address for every question, so what is asked is checked too: see readsOnly.
  fireflies: [["POST", /^https:\/\/api\.fireflies\.ai\/graphql$/]],
  fathom: [["GET", /^https:\/\/api\.fathom\.ai\/external\/v1\/meetings$/]],
  slack: [["POST", /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]{3,30}\/[A-Z0-9]{3,30}\/[A-Za-z0-9]{10,60}$/]],
  // What is asked, and what the one post says, are checked too: see onlyChannels.
  slack_channels: [
    ["GET", /^https:\/\/slack\.com\/api\/(users\.conversations|conversations\.history|users\.info)$/],
    ["POST", /^https:\/\/slack\.com\/api\/(auth\.test|chat\.postMessage)$/],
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

/** Asked right before every request leaves. Returns the address exactly as it was checked. */
export function checkAllowed(service: Service, method: string, address: string, body?: unknown): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  const rules: readonly Rule[] = Object.hasOwn(ALLOWED, service) ? ALLOWED[service] : [];
  const fits = url && !url.username && !url.password && !url.hash && rules.some(([verb, rule]) => verb === method && rule.test(url.origin + url.pathname));
  if (!fits || (service === "fireflies" && !readsOnly(body)) || (service === "slack_channels" && !onlyChannels(url, body)) || (service === "posthog" && !onlySelects(body)) || (service === "bigquery" && method === "POST" && !onlyColumns(body))
    || (method === "POST" && Object.hasOwn(FIELDS, service) && !onlyAsks(service, body))) throw new AppError("tool_action_refused");
  return url.href;
}
