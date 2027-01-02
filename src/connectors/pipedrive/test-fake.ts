// Only for tests: a made-up Pipedrive that answers the questions we ask. Anything
// else it refuses, as the real one would.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";

/** Put together here, so that nothing in the code looks like a real token. */
export const TOKEN = "made0up1".repeat(5);
export const HOST = "harborlane.pipedrive.com";
export const settings: ConnectionSettings = { key: JSON.stringify({ host: HOST, token: TOKEN }) };

type Obj = Record<string, unknown>;
export type Row = { id: number } & Obj;
/** `past`: what the list of changes says about a deal, in any order. */
export type DealRow = Row & { past?: Obj[]; /** The IDs of everyone on it. */ participants?: number[] };
export type Field = { code: string; name: string; type: string; custom?: boolean; options?: { id: number; label: string }[] };
export type World = { organizations: Row[]; persons: Row[]; deals: DealRow[]; archived: DealRow[]; activities: Row[]; users: Row[]; pipelines: Row[]; stages: Row[]; fields: { organizations: Field[]; persons: Field[]; deals: Field[]; activities: Field[] } };

export const AT = "2026-12-01T15:00:00Z";
/** The older part of Pipedrive leaves the zone out. */
export const old = (at: string): string => at.replace("T", " ").replace("Z", "");
export const change = (field_key: string, old_value: string | null, new_value: string | null, at: string) => ({ field_key, old_value, new_value, actor_user_id: 1, time: old(at), change_source: "app", change_source_user_agent: "PLANTED browser", is_bulk_update_flag: false });

/** Stands for the 40 letters and digits that Pipedrive calls a custom field. */
export const code = (n: number): string => String(n).padStart(4, "f").repeat(10);
export const SOURCES = ["Organic search", "Paid search", "Referral", "Email marketing"];
const options = SOURCES.map((label, i) => ({ id: 41 + i, label }));
export const sourceId = (label: string): number => options.find((one) => one.label === label)!.id;
export const OUTCOMES = ["Connected", "No answer", "Completed", "Rescheduled", "No-show", "Cancelled"];
export const STANDARD: World["fields"] = {
  organizations: [{ code: "name", name: "Name", type: "varchar" }, { code: "industry", name: "Industry", type: "enum", options: [{ id: 7, label: "Software" }, { id: 8, label: "Services" }] }],
  persons: [{ code: "name", name: "Name", type: "varchar" }], deals: [{ code: "title", name: "Title", type: "varchar" }],
  activities: [{ code: "subject", name: "Subject", type: "varchar" }, { code: "outcome", name: "Outcome", type: "enum", options: OUTCOMES.map((label, i) => ({ id: i + 1, label })) }],
};
/** Everything that Groundroot looks for. */
export const WITH_ALL: World["fields"] = {
  organizations: STANDARD.organizations, activities: STANDARD.activities,
  persons: [...STANDARD.persons, { code: code(1), name: "Lead source", type: "enum", custom: true, options }, { code: code(2), name: "Qualified on", type: "date", custom: true }, { code: code(3), name: "Campaign", type: "varchar", custom: true }],
  deals: [...STANDARD.deals, { code: code(4), name: "Deal source", type: "enum", custom: true, options }],
};
export const PIPELINES: Row[] = [{ id: 1, name: "Sales", order_nr: 0, is_deleted: false }];
export const STAGES: Row[] = [{ id: 11, name: "Lead in", order_nr: 1, pipeline_id: 1, is_deleted: false }, { id: 12, name: "Proposal", order_nr: 2, pipeline_id: 1, is_deleted: false }];
export const USERS: Row[] = [{ id: 1, name: "Maya Lind", email: "maya@harborlane.example", active_flag: true, is_deleted: false }, { id: 2, name: "Jonas Reed", email: "jonas@harborlane.example", active_flag: false, is_deleted: false }];
export const world = (own: Partial<World> = {}): World => ({ organizations: [], persons: [], deals: [], archived: [], activities: [], users: USERS, pipelines: PIPELINES, stages: STAGES, fields: WITH_ALL, ...own });

export type Options = { wrongToken?: boolean; /** The fields that come only if they are named. `marketing_status` belongs to a product of its own. */ extras?: string[]; /** What the user may not see, as the end of a path. */ hidden?: string[]; /** The company that the token belongs to. */ company?: string; /** Instead of an answer to anything but the question whose token this is. */ instead?: (sent: Sent) => Response | Promise<Response> | undefined };
export const refusal = (status: number): Response => json({ success: false, error: "Made up", error_info: "Made up", data: null, additional_data: null }, status);
/** What comes from the guard in front of Pipedrive after too many requests. */
export const guard = (): Response => new Response("<html>This error is produced by Cloudflare</html>", { status: 403, headers: { "content-type": "text/html" } });

export function fakePipedrive(data: World, { wrongToken = false, hidden = [], extras = ["participants_count"], company = "harborlane", instead }: Options = {}): (sent: Sent) => Response | Promise<Response> {
  return async (sent) => {
    const { method, path, url, headers } = sent, asked = url.searchParams;
    if (url.host !== HOST || method !== "GET") return refusal(404);
    if (wrongToken || headers.get("x-api-token") !== TOKEN) return refusal(401);
    const [, what = ""] = /^\/api\/(.+)$/.exec(path) ?? [];
    if (what === "v1/users/me") return json({ success: true, data: { id: 1, name: "PLANTED", company_id: 5, company_domain: company, is_admin: 0 } });
    const own = await instead?.(sent);
    if (own) return own;
    if (hidden.some((end) => what.endsWith(end))) return refusal(403);
    if (what === "v1/users") return json({ success: true, data: data.users });
    /** A cursor in Pipedrive is a code that says nothing. */
    const reply = (rows: readonly Obj[]) => {
      const at = Number(atob(asked.get("cursor") ?? "") || 0), limit = Number(asked.get("limit") ?? 100), next = at + limit;
      return json({ success: true, data: rows.slice(at, next), additional_data: { next_cursor: next < rows.length ? btoa(String(next)) : null } });
    };
    const listed = { "v2/organizations": data.organizations, "v2/persons": data.persons, "v2/deals": data.deals, "v2/deals/archived": data.archived, "v2/activities": data.activities, "v2/pipelines": data.pipelines, "v2/stages": data.stages }[what];
    if (listed) {
      const ids = asked.get("ids")?.split(","), since = asked.get("updated_since"), wanted = asked.get("custom_fields")?.split(",");
      const rows = listed.filter((row) => (!ids || ids.includes(String(row.id))) && (!since || Date.parse(String(row.update_time ?? row.add_time)) >= Date.parse(since)) && (!asked.has("done") || row.done === true)).toSorted((a, b) => (asked.get("sort_by") === "add_time" ? Date.parse(String(b.add_time)) - Date.parse(String(a.add_time)) : a.id - b.id));
      const extra = asked.get("include_fields");
      // Where a company doesn't have a field, naming it is refused.
      if (extra && !extras.includes(extra)) return refusal(400);
      return reply(rows.map(({ past: _past, participants, marketing_status, ...row }) => ({ ...row, ...(what === "v2/activities" && { participants }), ...(extra === "participants_count" && { participants_count: (participants as number[] | undefined)?.length ?? (row.person_id ? 1 : 0) }), ...(extra === "marketing_status" && { marketing_status }), custom_fields: Object.fromEntries(Object.entries((row.custom_fields ?? {}) as Obj).filter(([name]) => !wanted || wanted.includes(name))) })));
    }
    const fields = { "v2/organizationFields": data.fields.organizations, "v2/personFields": data.fields.persons, "v2/dealFields": data.fields.deals, "v2/activityFields": data.fields.activities }[what];
    if (fields) return reply(fields.map((one) => ({ field_name: one.name, field_code: one.code, field_type: one.type, is_custom_field: one.custom ?? false, is_optional_response_field: false, options: one.options ?? null, subfields: null })));
    const { participants } = [...data.deals, ...data.archived].find((one) => what === `v1/deals/${one.id}/participants`) ?? {};
    if (participants) return json({ success: true, data: participants.map((value, i) => ({ id: i + 1, person_id: { value, name: "PLANTED name", email: [] } })), additional_data: { pagination: { start: 0, limit: 500, more_items_in_collection: false } } });
    const deal = [...data.deals, ...data.archived].find((one) => what === `v1/deals/${one.id}/changelog`);
    return deal ? reply(deal.past ?? []) : refusal(404);
  };
}
export const onPipedrive = (data: World, options?: Options): Sent[] => answerWith(fakePipedrive(data, options));
/** For which deals the past was asked for. */
export const pastsAsked = (sent: readonly Sent[]): number[] => sent.flatMap(({ path }) => Number(/\/deals\/(\d+)\/changelog$/.exec(path)?.[1] ?? 0) || []);
