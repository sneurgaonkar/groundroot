// Intercom for tests, as its documentation describes it, with text in every
// place where the real one has some. Every customer is made up.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";
import { tidyIntercomKey } from "./key.ts";

export const settings: ConnectionSettings = { key: tidyIntercomKey("made-up-access-token-000", "https://app.intercom.com/a/inbox/abc") };
export const at = (day: string): number => Date.parse(`${day}T15:00:00Z`) / 1000;

export type Item = Record<string, unknown> & { id: string; open: boolean };
export type World = { conversations: Item[]; tickets: Item[]; companies: Record<string, object>; said: string };
const person = (said: string) => ({ type: "user", id: "p1", name: said, email: said });

/** `said` stands in every field that holds words. */
export const conversation = (id: string, said: string, more: object = {}): Item => ({
  type: "conversation", id, created_at: at("2027-02-01"), updated_at: at("2027-02-02"), open: true, state: "open", priority: "none", waiting_since: at("2027-02-01"), title: said, company: null,
  source: { type: "email", id: "s1", delivered_as: "customer_initiated", subject: said, body: `<p>${said}</p>`, author: person(said), attachments: [{ name: said }], url: said },
  contacts: { contacts: [person(said)] }, custom_attributes: { Summary: said }, conversation_rating: { remark: said }, ai_agent: { rating_remark: said }, conversation_parts: { conversation_parts: [{ body: said, author: person(said) }] },
  topics: { topics: [] }, tags: { tags: [] }, ticket: null, statistics: { last_close_at: null }, ...more,
});
export const ticket = (id: string, said: string, more: object = {}): Item => ({
  type: "ticket", id, ticket_id: id, category: "Customer", created_at: at("2027-02-03"), updated_at: at("2027-02-03"), open: true, ticket_state: { type: "ticket_state", category: "submitted", internal_label: said, external_label: said },
  ticket_type: { id: "1", name: "Billing", description: said }, ticket_attributes: { _default_title_: said, _default_description_: said }, contacts: { contacts: [person(said)] }, ticket_parts: { ticket_parts: [{ body: said, author: person(said) }] }, ...more,
});

export type Options = { size?: number; instead?: (sent: Sent) => Response | null };
export const onIntercom = ({ conversations, tickets, companies, said }: World, { size = 2, instead }: Options = {}): Sent[] => answerWith((sent) => {
  const other = instead?.(sent);
  if (other) return other;
  const { path, body } = sent, kind = path.slice(1).split("/")[0] as "conversations" | "tickets" | "companies";
  if (kind === "companies") {
    const one = path.split("/")[2];
    if (!one) return json({ type: "list", data: Object.values(companies) });
    return companies[one] ? json({ id: one, custom_attributes: { Note: said }, ...companies[one] }) : json({ errors: [{ code: "company_not_found", message: said }] }, 404);
  }
  const [open, since] = body.query.value, all = { conversations, tickets }[kind].filter((item) => item.open === open.value && (!since || (item.updated_at as number) > since.value));
  const start = Number(body.pagination.starting_after ?? 0), most = Math.min(size, body.pagination.per_page), end = start + most;
  return json({ type: `${kind}.list`, [kind]: all.slice(start, end), total_count: all.length, pages: { type: "pages", ...(end < all.length && { next: { starting_after: String(end) } }) } });
});
