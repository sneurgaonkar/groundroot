// Zendesk for tests, as its documentation describes it, with text in every
// place where the real one has some. Every customer is made up.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";
import { tidyZendeskKey } from "./key.ts";

export const SECRET = "made-up-client-secret-000";
export const settings: ConnectionSettings = { key: tidyZendeskKey(SECRET, "https://harborlane.zendesk.com/agent/dashboard", "groundroot") };
export const TOPIC = 77, NOTE = 78;

/** `said` stands in every field that holds words. `topic` is the choice in the drop-down. */
export const ticket = (id: number, said: string, { topic = null, ...more }: { topic?: string | null } & Record<string, unknown> = {}): object => ({
  id, url: said, created_at: "2027-02-01T15:00:00Z", updated_at: "2027-02-02T15:00:00Z", subject: said, raw_subject: said, description: said, status: "open", priority: "normal", type: null, recipient: said, organization_id: null,
  via: { channel: "email", source: { from: { address: said, name: said } } }, tags: said.toLowerCase().split(" "), satisfaction_rating: { score: "bad", comment: said }, collaborators: [{ name: said, email: said }],
  custom_fields: [{ id: NOTE, value: said }, { id: TOPIC, value: topic }], fields: [{ id: NOTE, value: said }], ...more,
});
export const organization = (id: number, name: string, domains: string[], said: string): object => ({ id, name, domain_names: domains, details: said, notes: said, tags: [said], organization_fields: { note: said } });
const choices = [["billing", "Billing"], ["billing_refund", "Billing::Refunds"], ["shift_swaps", "Shift swaps"], ["long", "Something that is broken here::And more of it"]].map(([value, name]) => ({ value, name }));
export const dropDown = (title: string, more: object = {}): object => ({ id: TOPIC, type: "tagger", title, active: true, custom_field_options: choices, ...more });

export type World = { tickets: object[]; organizations: object[]; fields: object[]; solved?: Record<number, string> };
export type Options = { size?: number; scopes?: string; instead?: (sent: Sent) => Response | null };
export const onZendesk = (world: World, { size = 2, scopes = "tickets:read organizations:read account_settings:read", instead }: Options = {}): Sent[] => answerWith((sent) => {
  const other = instead?.(sent);
  if (other) return other;
  const { path, body, url } = sent, ask = url.searchParams;
  if (path === "/oauth/tokens") return body.scope.split(" ").every((one: string) => scopes.split(" ").includes(one)) ? json({ access_token: "made-up-token", token_type: "bearer", scope: body.scope, expires_in: 1_800 }, 201) : json({ error: "invalid_scope", error_description: "The scope isn't allowed." }, 400);
  if (path === "/api/v2/organizations/show_many") return json({ organizations: world.organizations.filter((one) => ask.get("ids")!.split(",").includes(String((one as { id: number }).id))) });
  const fields = path === "/api/v2/ticket_fields", all = fields ? world.fields : world.tickets;
  const start = Number(ask.get("page[after]") ?? 0), end = start + Math.min(size, Number(ask.get("page[size]"))), part = all.slice(start, end);
  return json({
    [fields ? "ticket_fields" : "tickets"]: part, meta: { has_more: end < all.length, after_cursor: String(end) },
    ...(ask.get("include") === "metric_sets" && { metric_sets: part.flatMap((one) => { const { id } = one as { id: number }, at = world.solved?.[id]; return at ? [{ ticket_id: id, solved_at: at }] : []; }) }),
  });
});
