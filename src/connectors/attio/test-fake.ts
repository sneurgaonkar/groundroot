// Only for tests: a made-up Attio that answers the questions we ask. Anything
// else it refuses, as the real one would.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";

/** Put together here, so that nothing in the code looks like a real key. */
export const TOKEN = "made0up1".repeat(8);
export const settings: ConnectionSettings = { key: TOKEN };
export const READS = ["record_permission:read", "object_configuration:read", "user_management:read", "meeting:read", "task:read", "activity_configuration:read", "activity_record:read"];

/** A made-up ID. `kind` keeps the IDs of different things apart. */
export const id = (kind: string, n: number): string => `${kind.padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KIND = { companies: "c0", people: "e0", deals: "d0", members: "a0", stages: "50", attributes: "f0" } as const;
export const idOf = (kind: keyof typeof KIND, n: number): string => id(KIND[kind], n);

type Obj = Record<string, unknown>;
export type Row = { id: string; created_at: string; values: Record<string, Obj[]>; /** What an attribute of a deal has been, oldest first. The last one is what it is now. */ past?: Record<string, Obj[]> };
export type Attribute = { slug: string; title?: string; type: string; archived?: boolean };
export type World = { companies: Row[]; people: Row[]; deals: Row[]; calls: Row[]; members: Obj[]; stages: { n: number; title: string; archived?: boolean; celebrates?: boolean }[]; tasks: Obj[]; meetings: Obj[]; attributes: { companies: Attribute[]; people: Attribute[]; deals: Attribute[] } };

// --- Values, in Attio's own form ---
const since = (at: string) => ({ active_from: at.replace(/(?:\.\d+)?Z$/, ".123000000Z"), active_until: null, created_by_actor: { type: "system", id: null } });
export const AT = "2026-12-01T15:00:00.123000000Z";
export const text = (value: string, at = AT) => ({ ...since(at), attribute_type: "text", value });
export const day = (value: string, at = AT) => ({ ...since(at), attribute_type: "date", value });
export const select = (title: string, at = AT) => ({ ...since(at), attribute_type: "select", option: { id: { option_id: id("09", 1) }, title, is_archived: false } });
export const money = (value: number, at = AT, code = "USD") => ({ ...since(at), attribute_type: "currency", currency_value: value, currency_code: code });
export const stageAt = (n: number, title: string, at = AT) => ({ ...since(at), attribute_type: "status", status: { id: { status_id: idOf("stages", n) }, title, is_archived: false, celebration_enabled: false } });
export const member = (n: number, at = AT) => ({ ...since(at), attribute_type: "actor-reference", referenced_actor_type: "workspace-member", referenced_actor_id: idOf("members", n) });
export const country = (code: string) => ({ ...since(AT), attribute_type: "location", line_1: "PLANTED street", locality: "Lyon", region: null, postcode: null, country_code: code });
export const box = (value: boolean) => ({ ...since(AT), attribute_type: "checkbox", value });
export const byAttio = { ...since(AT), attribute_type: "actor-reference", referenced_actor_type: "system", referenced_actor_id: null };
export const to = (object: "companies" | "people" | "deals", n: number, at = AT) => ({ ...since(at), attribute_type: "record-reference", target_object: object, target_record_id: idOf(object, n) });
export const mail = (address: string) => ({ ...since(AT), attribute_type: "email-address", email_address: address, original_email_address: address });
export const person = (name: string) => ({ ...since(AT), attribute_type: "personal-name", first_name: name.split(" ")[0], last_name: name.split(" ")[1], full_name: name });
export const site = (domain: string) => ({ ...since(AT), attribute_type: "domain", domain, root_domain: domain });

export const STANDARD: World["attributes"] = {
  companies: [{ slug: "name", type: "text" }, { slug: "domains", type: "domain" }, { slug: "categories", type: "select" }],
  people: [{ slug: "name", type: "personal-name" }, { slug: "email_addresses", type: "email-address" }, { slug: "company", type: "record-reference" }, { slug: "created_by", type: "actor-reference" }],
  deals: [{ slug: "name", type: "text" }, { slug: "stage", type: "status" }, { slug: "value", type: "currency" }, { slug: "owner", type: "actor-reference" }, { slug: "associated_company", type: "record-reference" }],
};
/** Everything that Groundroot looks for. */
export const WITH_ALL: World["attributes"] = {
  companies: [...STANDARD.companies, { slug: "industry", type: "select" }, { slug: "employees", type: "number" }, { slug: "account_owner", type: "actor-reference" }, { slug: "territory", type: "select" }, { slug: "contract_start", type: "date" }, { slug: "renewal_date", type: "date" }],
  people: [...STANDARD.people, { slug: "lead_source", type: "select" }, { slug: "qualified_on", type: "date" }, { slug: "campaign", type: "text" }, { slug: "owner", type: "actor-reference" }, { slug: "opted_out", type: "checkbox" }],
  deals: [...STANDARD.deals, { slug: "close_date", type: "date" }, { slug: "source", type: "select" }, { slug: "lost_reason", type: "select" }, { slug: "win_reason", type: "text" }],
};
export const STAGES = [{ n: 1, title: "Lead" }, { n: 2, title: "In Progress" }, { n: 3, title: "Won 🎉", celebrates: true }, { n: 4, title: "Lost" }];
export const world = (own: Partial<World> = {}): World => ({ companies: [], people: [], deals: [], calls: [], members: [], stages: STAGES, tasks: [], meetings: [], attributes: WITH_ALL, ...own });
/** The place of an attribute, as an ID. */
export const attributeId = ({ attributes }: World, object: keyof World["attributes"], slug: string): string => idOf("attributes", 1 + attributes[object].findIndex((one) => one.slug === slug));

export type Options = { /** null: a token that was deleted. */ scopes?: string[] | null; dealsOff?: boolean; /** Instead of an answer to anything but the question which token this is. */ instead?: (sent: Sent) => Response | Promise<Response> | undefined };
export const refusal = (status: number, code = "made_up"): Response => json({ status_code: status, type: status === 403 ? "auth_error" : "invalid_request_error", code, message: "Made up" }, status);
const until = (all: readonly Obj[]): Obj[] => all.map((one, i) => ({ ...one, active_until: one.active_until ?? all[i + 1]?.active_from ?? null }));

export function fakeAttio(data: World, { scopes = READS, dealsOff = false, instead }: Options = {}): (sent: Sent) => Response | Promise<Response> {
  const may = (...needed: string[]) => needed.every((one) => scopes?.some((scope) => scope === `${one}:read` || scope === `${one}:read-write`));
  return async (sent) => {
    const { method, path, url, body } = sent, reply = (rows: unknown, more: object = {}) => json({ data: rows, ...more }), number = (name: string, usual: number) => Number(url.searchParams.get(name) ?? usual);
    const known = sent.headers.get("authorization") === `Bearer ${TOKEN}` && scopes !== null;
    if (path === "/v2/self") return json(known ? { active: true, scope: scopes.join(" "), token_type: "Bearer", workspace_id: id("0", 1), workspace_slug: "harbor-lane", token_level: "workspace" } : { active: false });
    if (!known) return refusal(401, "unauthorized");
    const own = await instead?.(sent);
    if (own) return own;
    if (path === "/v2/workspace_members") return may("user_management") ? reply(data.members) : refusal(403);
    if (path === "/v2/tasks") return may("task") ? reply(data.tasks.slice(number("offset", 0), number("offset", 0) + number("limit", 500))) : refusal(403);
    if (path === "/v2/meetings") {
      if (!may("meeting")) return refusal(403);
      const at = Number(url.searchParams.get("cursor")?.replace("cursor-", "") ?? 0), [from, before] = ["ends_from", "starts_before"].map((name) => Date.parse(url.searchParams.get(name)!)) as [number, number];
      const startOf = (one: Obj) => { const { datetime, date } = one.start as Record<string, string>; return Date.parse(datetime ?? date!); };
      const found = data.meetings.filter((one) => startOf(one) >= from && startOf(one) < before);
      return reply(found.slice(at, at + 2), { pagination: { next_cursor: at + 2 < found.length ? `cursor-${at + 2}` : null } });
    }
    const calls = path === "/v2/activities/phone_calls/records/query";
    if (calls && !may("activity_configuration", "activity_record")) return refusal(403);
    if (!may("object_configuration")) return refusal(403);
    if (path === "/v2/objects") return reply(["people", "companies", ...(dealsOff ? [] : ["deals"])].map((api_slug) => ({ api_slug, singular_noun: api_slug })));
    const object = calls ? "calls" : /^\/v2\/objects\/(companies|people|deals)\//.exec(path)?.[1] as "companies" | "people" | "deals" | undefined;
    if (!object || (object === "deals" && dealsOff)) return refusal(404, "not_found");
    if (object !== "calls" && path.endsWith("/attributes")) return reply(data.attributes[object].map(({ slug, title, type, archived = false }) => ({ id: { attribute_id: attributeId(data, object, slug) }, api_slug: slug, title: title ?? slug, type, is_archived: archived })));
    if (path.endsWith("/attributes/stage/statuses")) return reply(data.stages.map(({ n, title, archived = false, celebrates = false }) => ({ id: { status_id: idOf("stages", n) }, title, is_archived: archived, celebration_enabled: celebrates })));
    if (!may("record_permission")) return refusal(403);
    const now = (row: Row): Row["values"] => ({ ...row.values, ...Object.fromEntries(Object.entries(row.past ?? {}).map(([slug, all]) => [slug, until(all).slice(-1).filter((one) => one.active_until === null)])) });
    if (method === "POST") {
      const ids = body.filter?.record_id?.$in as string[] | undefined, from = body.filter?.created_at?.$gte as string | undefined;
      const rows = data[object].filter((row) => (!ids || ids.includes(row.id)) && (!from || Date.parse(row.created_at) >= Date.parse(from))).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      return reply(rows.slice(body.offset, body.offset + body.limit).map((row) => ({ id: { record_id: row.id }, created_at: row.created_at, web_url: "https://app.attio.com/harbor-lane", values: now(row) })));
    }
    const [, record, attribute] = /\/records\/([^/]+)\/attributes\/([^/]+)\/values$/.exec(path) ?? [];
    const row = data.deals.find((one) => one.id === record), slug = data.attributes.deals.find((one) => [one.slug, attributeId(data, "deals", one.slug)].includes(attribute!))?.slug;
    return row && slug ? reply(until(row.past?.[slug] ?? row.values[slug] ?? [])) : refusal(404, "not_found");
  };
}
export const onAttio = (data: World, options?: Options): Sent[] => answerWith(fakeAttio(data, options));
/** How often the past of a deal was asked for. */
export const pastsAsked = (sent: readonly Sent[]): string[] => sent.flatMap(({ path }) => /\/attributes\/([^/]+)\/values$/.exec(path)?.[1] ?? []);
