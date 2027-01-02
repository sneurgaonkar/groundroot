// Asks Pipedrive, and turns every refusal into one of our own errors. A token
// there can do all that its user can, so what keeps this from changing anything
// is the list in allowed.ts: a few addresses, and only GET.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { MissingRight, TryAgain, type ConnectionSettings } from "../types.ts";
import type { Field, PipedriveObject } from "./fields.ts";
import { readPipedriveKey } from "./key.ts";

/** Pipedrive has no such thing in this company. */
export class NotThere extends Error {
  constructor() {
    super("not_there");
    this.name = "NotThere";
  }
}

const number = z.number().nullish(), text = z.string().nullish();
const row = z.looseObject({ id: z.number().int().positive(), is_deleted: z.boolean().nullish() });
/** Only what is named in map.ts is looked at. The rest is dropped with the answer. */
export type Row = z.output<typeof row>;
const me = z.object({ data: z.object({ company_domain: text }) });
const user = z.object({ id: z.number().int().positive(), name: text, email: text, active_flag: z.boolean().nullish(), is_deleted: z.boolean().nullish() });
export type User = z.output<typeof user>;
const pipeline = z.object({ id: z.number().int().positive(), name: text, order_nr: number, is_deleted: z.boolean().nullish() });
export type Pipeline = z.output<typeof pipeline>;
const stage = pipeline.extend({ pipeline_id: z.number().int().positive() });
export type Stage = z.output<typeof stage>;
/** `note`, `public_description` and `attendees` hold what people wrote and who was invited, so they aren't even named here. */
const activity = z.object({
  id: z.number().int().positive(), is_deleted: z.boolean().nullish(), subject: text, type: text, owner_id: number, add_time: text, due_date: text, due_time: text, done: z.boolean().nullish(), marked_as_done_time: text,
  deal_id: number, person_id: number, org_id: number, outcome: number, participants: z.array(z.object({ person_id: number, primary: z.boolean().nullish() })).nullish(),
});
export type Activity = z.output<typeof activity>;
const field = z.object({ field_name: z.string(), field_code: z.string(), field_type: z.string(), is_custom_field: z.boolean(), options: z.array(z.object({ id: z.union([z.string(), z.number(), z.boolean()]).optional(), label: z.string().optional() })).nullish() });
const change = z.object({ field_key: z.string(), old_value: z.union([z.string(), z.number()]).nullish(), new_value: z.union([z.string(), z.number()]).nullish(), time: z.string() });
export type Change = z.output<typeof change>;
const participants = z.object({
  data: z.array(z.object({ person_id: z.union([z.number(), z.object({ value: z.number() }).transform(({ value }) => value)]) })).nullable(),
  additional_data: z.object({ pagination: z.object({ more_items_in_collection: z.boolean().nullish() }).nullish() }).nullish(),
});
const list = <T extends z.ZodType>(of: T) => z.object({ data: z.array(of).nullable(), additional_data: z.object({ next_cursor: text }).nullish() });

/** The most that one answer may hold. */
const MOST = 500;
/** The smallest plan allows 20 requests in two seconds. This stays under it, with room for other apps. */
const PAUSE_MS = 130;
export type PageOf<T> = { rows: T[]; next: string | null };
export type Listed = "organizations" | "persons" | "deals" | "deals/archived" | "activities";
type Params = Record<string, string | number | boolean | null | undefined>;
export type PipedriveApi = ReturnType<typeof pipedriveApi>;

export function pipedriveApi({ key }: ConnectionSettings) {
  let free = 0;
  async function ask(path: string, params: Params = {}): Promise<unknown> {
    const { host, token } = readPipedriveKey(key);
    const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value == null ? [] : [[name, String(value)]])));
    // In a header. Pipedrive would also take the token in the address, where it would end up in logs.
    const { status, body, waitSeconds } = await send("pipedrive", `https://${host}/api/${path}${query.size > 0 ? `?${query}` : ""}`, { method: "GET", key: token, keyHeader: "x-api-token" });
    if (status === 200) return body;
    throwIfBusy(status, waitSeconds);
    // A company that changed its name has a new address, and the old one only points there.
    if (status >= 300 && status < 400) throw new AppError("pipedrive_other_address");
    if (status === 401) throw new AppError("pipedrive_key_wrong");
    if (status === 402) throw new AppError("pipedrive_closed");
    // After too many requests, a page comes from the guard in front of Pipedrive. It says nothing about rights.
    if (status === 403 && body === undefined) throw new TryAgain("tool_slow_down", waitSeconds);
    if (status === 403) throw new MissingRight();
    if (status === 404 || status === 410) throw new NotThere();
    throw new AppError("tool_refused");
  }
  /** Questions for one deal go out one after another, with a pause, because there can be many. */
  async function pause(): Promise<void> {
    const wait = free - Date.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    free = Date.now() + PAUSE_MS;
  }
  /** With one field that only some companies have. Pipedrive refuses the whole question where it isn't there, so then it is asked without. */
  async function withExtra<T>(name: string | null, work: (params: Params) => Promise<T>): Promise<T> {
    if (name === null) return work({});
    try {
      return await work({ include_fields: name });
    } catch (error) {
      if (!(error instanceof MissingRight) && !(error instanceof AppError && error.code === "tool_refused")) throw error;
      return work({});
    }
  }
  async function part<T extends z.ZodType>(of: T, path: string, params: Params): Promise<PageOf<z.output<T>>> {
    const { data, additional_data } = expectShape(list(of), await ask(path, params));
    return { rows: data ?? [], next: additional_data?.next_cursor || null };
  }
  async function whole<T extends z.ZodType>(of: T, path: string, params: Params = {}): Promise<z.output<T>[]> {
    const all: z.output<T>[] = [];
    let cursor: string | null = null;
    for (let pages = 0; ; pages++) {
      // Nobody has so many stages, or changes of one deal. So something is wrong with the answer.
      if (pages === 40) throw new AppError("tool_bad_answer");
      const page: PageOf<z.output<T>> = await part(of, path, { limit: MOST, ...params, cursor });
      all.push(...page.rows);
      if (page.next === null) return all;
      if (page.next === cursor) throw new AppError("tool_bad_answer");
      cursor = page.next;
    }
  }
  /** Pipedrive takes up to 15 names. With more, or with none, it sends every custom field, and the others are dropped. */
  const named = (own: readonly (Field | null)[]): string | null => { const codes = [...new Set(own.flatMap((one) => one?.slug ?? []))]; return codes.length > 0 && codes.length <= 15 ? codes.join(",") : null; };
  const FIELDS_OF: Record<PipedriveObject | "activities", string> = { activities: "activityFields", organizations: "organizationFields", persons: "personFields", deals: "dealFields" };
  return {
    /** Whose token this is, and that it belongs to the company whose address was given. */
    check: async (): Promise<void> => {
      const { data } = expectShape(me, await ask("v1/users/me"));
      if (data.company_domain && `${data.company_domain.toLowerCase()}.pipedrive.com` !== readPipedriveKey(key).host) throw new AppError("pipedrive_other_address");
    },
    users: async (): Promise<User[]> => expectShape(z.object({ data: z.array(user).nullable() }), await ask("v1/users")).data ?? [],
    pipelines: () => whole(pipeline, "v2/pipelines"),
    stages: () => whole(stage, "v2/stages"),
    fields: async (object: PipedriveObject | "activities"): Promise<Field[]> => (await whole(field, `v2/${FIELDS_OF[object]}`))
      .map((one) => ({ slug: one.field_code, title: one.field_name, type: one.field_type, custom: one.is_custom_field, options: new Map((one.options ?? []).flatMap(({ id, label }) => (id === undefined || !label ? [] : [[String(id), label] as const]))) })),
    /** `own`: the custom fields to send along. Without any, Pipedrive sends all of them, and they are dropped. */
    records: (object: Exclude<Listed, "activities">, limit: number, cursor: string | null, own: readonly (Field | null)[] = []): Promise<PageOf<Row>> =>
      withExtra(object === "organizations" ? null : object === "persons" ? "marketing_status" : "participants_count", (extra) => part(row, `v2/${object}`, { limit, cursor, sort_by: "id", sort_direction: "asc", custom_fields: named(own), ...extra })),
    /** The newest first. Pipedrive can't leave out the others, so whoever reads this stops where they begin. */
    newPeople: (limit: number, cursor: string | null, own: readonly (Field | null)[]): Promise<PageOf<Row>> =>
      withExtra("marketing_status", (extra) => part(row, "v2/persons", { limit, cursor, sort_by: "add_time", sort_direction: "desc", custom_fields: named(own), ...extra })),
    named: async (object: "organizations" | "persons" | "deals", ids: readonly string[]): Promise<Row[]> => (await part(row, `v2/${object}`, { ids: ids.join(","), limit: ids.length })).rows,
    activities: (limit: number, cursor: string | null, { since, doneOnly }: { since: string | null; doneOnly: boolean }): Promise<PageOf<Activity>> =>
      part(activity, "v2/activities", { limit, cursor, sort_by: "id", sort_direction: "asc", updated_since: since && `${new Date(since).toISOString().slice(0, 19)}Z`, done: doneOnly || null }),
    /** Everyone on one deal. null if the deal is gone by now. */
    participants: async (deal: string): Promise<{ ids: number[]; more: boolean } | null> => {
      await pause();
      const answer = await ask(`v1/deals/${deal}/participants`, { limit: MOST }).catch((error: unknown) => { if (error instanceof NotThere) return null; throw error; });
      if (answer === null) return null;
      const { data, additional_data } = expectShape(participants, answer);
      return { ids: (data ?? []).map((one) => one.person_id), more: additional_data?.pagination?.more_items_in_collection === true };
    },
    /** Every change of one deal's fields. */
    past: async (deal: string): Promise<Change[]> => {
      await pause();
      return whole(change, `v1/deals/${deal}/changelog`);
    },
  };
}
