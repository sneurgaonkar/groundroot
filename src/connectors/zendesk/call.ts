// Asks Zendesk, with a token for an OAuth client that the company made itself.
// Zendesk has no way to leave out what people wrote, so its answers hold it. The
// shapes below don't name a single field with text in it, and everything that
// they don't name is gone before anything else sees it.
//
// The token: https://developer.zendesk.com/api-reference/ticketing/oauth/grant_type_tokens/
// Tickets: https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/
//
// The incremental exports would be quicker, but Zendesk closes them to programs
// that it doesn't count as a company's own, and names this list in their place:
// https://support.zendesk.com/hc/en-us/articles/11275429993498
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { ZENDESK_FIELDS, ZENDESK_RIGHTS } from "../allowed.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import type { ConnectionSettings } from "../types.ts";
import { readZendeskKey } from "./key.ts";

const text = z.string().nullish(), id = z.number().int().positive();
const token = z.object({ access_token: z.string().min(1).max(8_000) });
const refusal = z.object({ error: z.string() });
const meta = z.object({ has_more: z.boolean().nullish(), after_cursor: text }).nullish();
const solved = z.object({ solved_at: text });
/** `value` can be something that someone typed. It is only ever looked up among the choices of one drop-down. */
const ticket = z.object({
  id, created_at: text, updated_at: text, status: text, priority: text, type: text, organization_id: z.number().nullish(),
  custom_fields: z.array(z.object({ id: z.number(), value: z.unknown() })).nullish(), metric_set: solved.nullish(),
});
export type Ticket = z.output<typeof ticket>;
const tickets = z.object({ tickets: z.array(z.unknown()), metric_sets: z.array(solved.extend({ ticket_id: z.number() })).nullish(), meta });
const organization = z.object({ id, name: text, domain_names: z.array(z.string()).nullish() });
export type Organization = z.output<typeof organization>;
const fields = z.object({ ticket_fields: z.array(z.object({ id, type: z.string(), title: text, active: z.boolean().nullish(), custom_field_options: z.array(z.object({ name: text, value: text })).nullish() })), meta });

/** What the drop-down for the topic is called, the surest name first. */
const TOPIC_FIELDS = ["topic", "category", "ticket category", "contact reason", "reason for contact", "issue type", "request type", "inquiry type", "type of issue", "type of request", "product area", "reason", "intent"];
export type TopicField = { id: number; names: Map<string, string> };
const PER_PAGE = 100;
const MOST_FIELD_PAGES = 20;

/** null where a cursor is missing or the list ends. */
const nextOf = (found: z.output<typeof meta>): string | null => (found?.has_more ? found.after_cursor || null : null);
function refuse({ status, waitSeconds }: Answer): never {
  throwIfBusy(status, waitSeconds);
  // A company that changed its name has a new address, and the old one only points there.
  if (status === 404 || (status >= 300 && status < 400)) throw new AppError("zendesk_address_wrong");
  if (status === 401) throw new AppError("zendesk_key_wrong");
  if (status === 403) throw new AppError("zendesk_rights");
  throw new AppError("tool_refused");
}

export function zendeskApi({ key }: ConnectionSettings) {
  let current: Promise<string> | null = null, topic: Promise<TopicField | null> | null = null;
  const organizations = new Map<number, Organization | null>();

  async function getToken(): Promise<string> {
    const { host, id: client_id, secret: client_secret } = readZendeskKey(key);
    // The right for the names of the drop-downs is only for the topic. A client that wasn't given it does without.
    for (const scope of [`${ZENDESK_RIGHTS} ${ZENDESK_FIELDS}`, ZENDESK_RIGHTS]) {
      const answer = await send("zendesk", `https://${host}/oauth/tokens`, { method: "POST", body: { grant_type: "client_credentials", client_id, client_secret, scope } });
      if (answer.status === 200 || answer.status === 201) return expectShape(token, answer.body).access_token;
      const why = refusal.safeParse(answer.body).data?.error;
      if (answer.status === 400 && why === "invalid_scope") continue;
      if (answer.status === 400 || answer.status === 403) throw new AppError("zendesk_key_wrong");
      refuse(answer);
    }
    throw new AppError("zendesk_rights");
  }
  async function get(path: string, params: Record<string, string | number | null>): Promise<Answer> {
    const { host } = readZendeskKey(key);
    const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value === null ? [] : [[name, String(value)]])));
    for (let again = false; ; again = true) {
      const mine = (current ??= getToken());
      let value: string;
      try {
        value = await mine;
      } catch (error) {
        if (current === mine) current = null; // One that failed isn't kept.
        throw error;
      }
      const answer = await send("zendesk", `https://${host}/api/v2/${path}?${query}`, { method: "GET", key: value });
      if (answer.status !== 401 || again) return answer;
      // A token lasts half an hour.
      if (current === mine) current = null;
    }
  }
  async function findTopic(): Promise<TopicField | null> {
    const found: z.output<typeof fields>["ticket_fields"] = [];
    let after: string | null = null;
    for (let n = 0; n < MOST_FIELD_PAGES; n++) {
      const answer = await get("ticket_fields", { "page[size]": PER_PAGE, "page[after]": after });
      if (answer.status === 403) return null;
      if (answer.status !== 200) return refuse(answer);
      const page = expectShape(fields, answer.body);
      found.push(...page.ticket_fields.filter((one) => one.type === "tagger" && one.active !== false));
      after = nextOf(page.meta);
      if (after === null) break;
    }
    const placeOf = (one: (typeof found)[number]) => TOPIC_FIELDS.indexOf(one.title?.trim().toLowerCase() ?? "");
    const best = found.filter((one) => placeOf(one) >= 0).sort((a, b) => placeOf(a) - placeOf(b))[0];
    return best ? { id: best.id, names: new Map((best.custom_field_options ?? []).flatMap(({ name, value }) => (name && value ? [[value, name] as const] : []))) } : null;
  }
  async function askOrganizations(ids: readonly number[]): Promise<void> {
    const answer = await get("organizations/show_many", { ids: ids.join(",") });
    if (answer.status !== 200) refuse(answer);
    const { organizations: all } = expectShape(z.object({ organizations: z.array(organization) }), answer.body);
    for (const one of ids) organizations.set(one, all.find((other) => other.id === one) ?? null);
  }

  return {
    /** Each right is used once, so that a missing one shows now and not at night. */
    check: async (): Promise<void> => {
      const answer = await get("tickets", { "page[size]": 1 });
      if (answer.status !== 200) refuse(answer);
      expectShape(tickets, answer.body);
      await askOrganizations([1]);
    },
    /** The topic's drop-down, or null if there is none or it may not be read. */
    topic: (): Promise<TopicField | null> => (topic ??= findTopic()),
    /** Zendesk leaves out tickets that were closed for 120 days. null stands for one that isn't in the form we know. */
    tickets: async (after: string | null): Promise<{ all: (Ticket | null)[]; next: string | null }> => {
      const answer = await get("tickets", { "page[size]": PER_PAGE, "page[after]": after, include: "metric_sets" });
      if (answer.status !== 200) return refuse(answer);
      const page = expectShape(tickets, answer.body), ends = new Map((page.metric_sets ?? []).map((one) => [one.ticket_id, one]));
      const next = nextOf(page.meta);
      if (next !== null && next === after) throw new AppError("tool_bad_answer");
      return { all: page.tickets.map((one) => { const { data } = ticket.safeParse(one); return data ? { ...data, metric_set: data.metric_set ?? ends.get(data.id) } : null; }), next };
    },
    /** Each is asked for once, up to 100 together. null for one that is gone. */
    organizations: async (ids: readonly number[]): Promise<ReadonlyMap<number, Organization | null>> => {
      const fresh = [...new Set(ids)].filter((one) => !organizations.has(one));
      for (let i = 0; i < fresh.length; i += PER_PAGE) await askOrganizations(fresh.slice(i, i + PER_PAGE));
      return organizations;
    },
  };
}
