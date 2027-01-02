// Reads support tickets from Zendesk: how many, how old and about what. What a
// customer wrote is dropped in call.ts, before anything here sees it.
import { domainFrom } from "../csv/convert.ts";
import { reader } from "../reader.ts";
import { collect, instantText } from "../records.ts";
import { stateOf } from "../status.ts";
import { isUrgentWord, stateFrom, topicWord } from "../tickets.ts";
import { ticketRecord, type Connector, type ConnectionSettings, type Page, type TicketRecord } from "../types.ts";
import { zendeskApi, type Organization, type Ticket, type TopicField } from "./call.ts";

const DAY = 86_400_000;
/** Zendesk itself puts a closed ticket away after 120 days. Solved ones that lie longer are left out here. */
const DAYS_BACK = 120;
/** Zendesk's own four types. They say little, and are there if your team has no drop-down for the topic. */
const TYPES = { question: "Question", incident: "Incident", problem: "Problem", task: "Task" } as const;

/** The name of a choice that an admin made. One inside another is written "Billing::Refunds". */
function topicOf({ custom_fields, type }: Ticket, field: TopicField | null): string | null {
  const value = field && custom_fields?.find((one) => one.id === field.id)?.value, name = typeof value === "string" ? field!.names.get(value) : undefined;
  if (name) return topicWord(name.replaceAll("::", ": ")) ?? topicWord(name.split("::")[0]!);
  return TYPES[type as keyof typeof TYPES] ?? null;
}
function toRecord(one: Ticket, company: Organization | null | undefined, field: TopicField | null): object {
  const state = stateFrom(one.status ?? "");
  return {
    externalId: String(one.id), openedAt: instantText(one.created_at), closedAt: state === "closed" ? instantText(one.metric_set?.solved_at) : null, state, isUrgent: isUrgentWord(one.priority ?? ""), topic: topicOf(one, field),
    domain: (company?.domain_names ?? []).map(domainFrom).find(Boolean) ?? null, companyName: company?.name?.trim().slice(0, 200) || null,
  } satisfies Record<keyof TicketRecord, unknown>;
}

export function zendeskConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const api = zendeskApi(settings);
  return {
    connect: () => api.check(),
    status: () => stateOf(() => api.check()),
    read: reader({
      "tickets.page": async ({ position }): Promise<Page<TicketRecord>> => {
        const { all, next } = await api.tickets(position), since = Date.now() - DAYS_BACK * DAY;
        const wanted = all.filter((one) => one === null || (one.status !== "deleted" && (stateFrom(one.status ?? "") !== "closed" || !(Date.parse(one.updated_at ?? "") < since))));
        const field = wanted.length > 0 ? await api.topic() : null, companies = await api.organizations(wanted.flatMap((one) => one?.organization_id ?? []));
        const { records, skipped } = collect(wanted.map((one) => one && { id: String(one.id), record: toRecord(one, companies.get(one.organization_id ?? 0), field) }), ticketRecord,
          (one) => (one as { record: object } | null)?.record ?? null, (one) => (one as { id: string } | null)?.id ?? null);
        return { records, skipped, next };
      },
      count: async () => null,
    }),
    // Only Zendesk can end a client. The access note tells the owner where.
    disconnect: async () => {},
  };
}
