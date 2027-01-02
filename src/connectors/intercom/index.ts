// Reads support tickets from Intercom: how many, how old and about what.
// Intercom has no way to leave out what people wrote, so its answers hold it.
// The shapes below don't name a single field with text in it, and everything
// that they don't name is gone before a record is made.
//
// Conversations: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/searchconversations
// Tickets: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets/searchtickets
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { domainFrom } from "../csv/convert.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { isKnownTopic, isUrgentWord, topicWord, type TicketState } from "../tickets.ts";
import { TICKET_ID, ticketRecord, type Connector, type ConnectionSettings, type Page, type TicketRecord } from "../types.ts";
import { INTERCOM_HOSTS, readIntercomKey } from "./key.ts";

const VERSION = "2.19";
const DAY = 86_400;
/** Closed ones from the last year. Open ones always. */
const DAYS_BACK = 365;
/** A ticket names its company only by an ID, and each of these is one more question. */
const PER_PAGE = { conversations: 150, tickets: 50 } as const;
/** Conversations that a customer began, or that began when they wrote to a bot. What your team sends out to many isn't a ticket. */
const FROM_CUSTOMERS = ["customer_initiated", "operator_initiated"];

const text = z.string().nullish(), seconds = z.number().int().positive(), id = z.union([z.string(), z.number()]).transform(String);
const named = z.array(z.object({ name: text }));
const company = z.object({ name: text, website: text });
type Company = z.output<typeof company>;
const conversation = z.object({
  id, created_at: seconds, open: z.boolean().nullish(), state: text, priority: text, waiting_since: z.number().nullish(),
  company: company.nullish(), topics: z.object({ topics: named.nullish() }).nullish(), tags: z.object({ tags: named.nullish() }).nullish(),
  source: z.object({ delivered_as: text }).nullish(), ticket: z.object({ id }).nullish(), statistics: z.object({ last_close_at: z.number().nullish() }).nullish(),
});
const ticket = z.object({
  id, created_at: seconds, open: z.boolean().nullish(), category: text, company_id: id.nullish(), priority: text,
  ticket_state: z.union([z.string(), z.object({ category: text }).transform(({ category }) => category ?? "")]).nullish(), ticket_type: z.object({ name: text }).nullish(),
});
const next = z.object({ next: z.object({ starting_after: z.string().min(1).max(1_000).nullish() }).nullish() }).nullish();
const LISTS = { conversations: z.object({ conversations: z.array(z.unknown()), pages: next }), tickets: z.object({ tickets: z.array(z.unknown()), pages: next }) };
type Kind = keyof typeof LISTS;

/** First what is open, then what was closed. Conversations before tickets. */
const PARTS = [["conversations", true], ["conversations", false], ["tickets", true], ["tickets", false]] as const satisfies readonly (readonly [Kind, boolean])[];
const place = z.strictObject({ part: z.number().int().min(0).max(PARTS.length - 1), since: seconds, after: z.string().max(1_000).nullable() });

function intercomApi({ key }: ConnectionSettings) {
  const companies = new Map<string, Company | null>();
  async function ask(method: "GET" | "POST", path: string, body?: object): Promise<{ status: number; body: unknown }> {
    const { token, region } = readIntercomKey(key);
    const answer = await send("intercom", `${INTERCOM_HOSTS[region]}${path}`, { method, key: token, intercomVersion: VERSION, ...(body && { body }) });
    if (answer.status === 200 || answer.status === 404) return answer;
    throwIfBusy(answer.status, answer.waitSeconds);
    if (answer.status === 401) throw new AppError("intercom_key_wrong");
    if (answer.status === 403) throw new AppError("intercom_rights");
    throw new AppError("tool_refused");
  }
  async function search(kind: Kind, open: boolean, since: number, after: string | null, size: number): Promise<{ items: unknown[]; next: string | null }> {
    const { status, body } = await ask("POST", `/${kind}/search`, {
      query: { operator: "AND", value: [{ field: "open", operator: "=", value: open }, ...(open ? [] : [{ field: "updated_at", operator: ">", value: since }])] },
      pagination: { per_page: size, ...(after !== null && { starting_after: after }) }, sort: { field: "created_at", order: "ascending" },
    });
    if (status === 404) throw new AppError("tool_refused");
    const answer = expectShape<{ conversations?: unknown[]; tickets?: unknown[]; pages?: z.output<typeof next> }>(LISTS[kind], body);
    return { items: answer[kind] ?? [], next: answer.pages?.next?.starting_after ?? null };
  }
  return {
    search,
    /** null for one that is gone. Asked once for each. */
    company: async (one: string): Promise<Company | null> => {
      if (!companies.has(one)) {
        const { status, body } = await ask("GET", `/companies/${encodeURIComponent(one)}`);
        companies.set(one, status === 404 ? null : expectShape(company, body));
      }
      return companies.get(one)!;
    },
    /** Each right is used once, so that a missing one shows now and not at night. */
    check: async (): Promise<void> => {
      const now = Math.floor(Date.now() / 1000);
      await search("conversations", true, now, null, 1);
      await search("tickets", true, now, null, 1);
      await ask("GET", "/companies?page=1&per_page=1");
    },
  };
}

/** Topics are set up by your team. Anyone can type a tag, so only tags on our own list count. */
const firstTopic = (topics: readonly (string | null | undefined)[], tags: readonly (string | null | undefined)[] = []): string | null => {
  const words = (all: typeof topics) => all.flatMap((name) => topicWord(name ?? "") ?? []);
  return words(topics)[0] ?? words(tags).find(isKnownTopic) ?? null;
};
const iso = (at: number | null | undefined): string | null => (at ? new Date(at * 1000).toISOString() : null);
const from = (one: Company | null | undefined) => ({ domain: domainFrom(one?.website?.trim() ?? ""), companyName: one?.name?.trim().slice(0, 200) || null });

function fromConversation(one: z.output<typeof conversation>): TicketRecord {
  const isClosed = one.state === "closed" || (one.open === false && one.state !== "snoozed");
  const state: TicketState = isClosed ? "closed" : one.state === "snoozed" || !one.waiting_since ? "waiting" : "open";
  return {
    externalId: one.id, openedAt: iso(one.created_at)!, closedAt: isClosed ? iso(one.statistics?.last_close_at) : null, state, isUrgent: isUrgentWord(one.priority ?? ""),
    topic: firstTopic(one.topics?.topics?.map(({ name }) => name) ?? [], one.tags?.tags?.map(({ name }) => name)), ...from(one.company),
  };
}
async function fromTicket(one: z.output<typeof ticket>, companyOf: (id: string) => Promise<Company | null>): Promise<TicketRecord> {
  const isClosed = one.open === false || one.ticket_state === "resolved";
  return {
    externalId: one.id, openedAt: iso(one.created_at)!, closedAt: null, state: isClosed ? "closed" : one.ticket_state === "waiting_on_customer" ? "waiting" : "open",
    isUrgent: isUrgentWord(one.priority ?? ""), topic: firstTopic([one.ticket_type?.name]), ...from(one.company_id ? await companyOf(one.company_id) : null),
  };
}

const UNREADABLE = {};
export function intercomConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const api = intercomApi(settings);
  return {
    connect: () => api.check(),
    status: () => stateOf(() => api.check()),
    read: reader({
      "tickets.page": async ({ position }): Promise<Page<TicketRecord>> => {
        // Whole days, so that the same night always asks the same.
        const here = position === null ? { part: 0, since: Math.floor(Date.now() / 1000 / DAY - DAYS_BACK) * DAY, after: null } : expectShape(place, JSON.parse(position));
        const [kind, open] = PARTS[here.part]!;
        const found = await api.search(kind, open, here.since, here.after, PER_PAGE[kind]);
        // The same place again would go round forever.
        if (found.next !== null && found.next === here.after) throw new AppError("tool_bad_answer");
        const made: object[] = [];
        for (const item of found.items) {
          if (kind === "conversations") {
            const { data } = conversation.safeParse(item);
            // One that became a ticket comes again among the tickets.
            if (data && (data.ticket || !FROM_CUSTOMERS.includes(data.source?.delivered_as ?? ""))) continue;
            made.push(data ? fromConversation(data) : UNREADABLE);
          } else {
            const { data } = ticket.safeParse(item);
            // The others are notes among your own team about a customer's ticket.
            if (data?.category && data.category.toLowerCase() !== "customer") continue;
            made.push(data ? await fromTicket(data, api.company) : UNREADABLE);
          }
        }
        const { records, skipped } = collect(made, ticketRecord, (one) => one as object, (one) => TICKET_ID.exec((one as Partial<TicketRecord>).externalId ?? "")?.[0] ?? null);
        const then = found.next !== null ? { ...here, after: found.next } : here.part + 1 < PARTS.length ? { ...here, part: here.part + 1, after: null } : null;
        return { records, skipped, next: then && JSON.stringify(then) };
      },
      count: async () => null,
    }),
    // Only Intercom can end a token. The access note tells the owner where.
    disconnect: async () => {},
  };
}
