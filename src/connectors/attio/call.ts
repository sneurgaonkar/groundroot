// Asks Attio, and turns every refusal into one of our own errors. Attio's lists
// of records are questions sent as a POST. allowed.ts lets only that one form of
// question through, so nothing can be written this way.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { MissingRight, type ConnectionSettings } from "../types.ts";
import type { Attribute, AttioObject } from "./fields.ts";

const API = "https://api.attio.com/v2";

/** Attio has no such thing in this account, such as deals while they are switched off. */
export class NotThere extends Error {
  constructor() {
    super("not_there");
    this.name = "NotThere";
  }
}

const value = z.record(z.string(), z.unknown());
export type Value = z.output<typeof value>;
const record = z.looseObject({ id: z.looseObject({ record_id: z.string().min(1).max(100) }), created_at: z.iso.datetime(), values: z.record(z.string(), z.array(value)) });
export type AttioRecord = z.output<typeof record>;
const list = <T extends z.ZodType>(of: T) => z.object({ data: z.array(of) });
const status = z.object({ id: z.object({ status_id: z.string() }), title: z.string(), is_archived: z.boolean(), celebration_enabled: z.boolean().optional() });
export type Status = z.output<typeof status>;
const member = z.object({ id: z.object({ workspace_member_id: z.string() }), first_name: z.string().nullish(), last_name: z.string().nullish(), email_address: z.string().nullish(), access_level: z.string() });
export type Member = z.output<typeof member>;
const link = z.object({ object_slug: z.string().optional(), target_object_id: z.string().optional(), record_id: z.string().optional(), target_record_id: z.string().optional() });
export type Link = z.output<typeof link>;
const actor = z.object({ referenced_actor_type: z.string(), referenced_actor_id: z.string().nullish() });
/** `content_plaintext` is what someone wrote, so it isn't even named here. */
const task = z.object({ id: z.object({ task_id: z.string() }), deadline_at: z.string().nullish(), is_completed: z.boolean(), completed_at: z.string().nullish(), linked_records: z.array(link), assignees: z.array(actor), created_at: z.string() });
export type Task = z.output<typeof task>;
const time = z.object({ datetime: z.string().nullish(), date: z.string().nullish() });
const meeting = z.object({ id: z.object({ meeting_id: z.string() }), title: z.string().nullish(), start: time, participants: z.array(z.object({ is_organizer: z.boolean(), email_address: z.string().nullish() })), linked_records: z.array(link) });
export type Meeting = z.output<typeof meeting>;
const self = z.looseObject({ active: z.boolean(), scope: z.string().optional() });

/** What a question may hold. allowed.ts checks the same again, right before it leaves. */
export type Question = { limit: number; offset: number; sorts: [{ attribute: "created_at"; direction: "asc" }]; filter?: { created_at: { $gte: string } } | { record_id: { $in: string[] } } };

export type AttioApi = ReturnType<typeof attioApi>;

export function attioApi({ key }: ConnectionSettings) {
  async function ask(path: string, body?: object): Promise<unknown> {
    if (!key) throw new AppError("attio_key_wrong");
    const { status: code, body: answer, waitSeconds } = await send("attio", `${API}${path}`, { method: body ? "POST" : "GET", key, ...(body && { body }) });
    if (code === 200) return answer;
    throwIfBusy(code, waitSeconds);
    if (code === 401) throw new AppError("attio_key_wrong");
    if (code === 403) throw new MissingRight();
    if (code === 404) throw new NotThere();
    throw new AppError("tool_refused");
  }
  const query = (params: Record<string, string | number | boolean>) => `?${new URLSearchParams(Object.entries(params).map(([name, one]) => [name, String(one)]))}`;
  return {
    /** The scopes of the token, such as "record_permission:read". */
    scopes: async (): Promise<string[]> => {
      const { active, scope = "" } = expectShape(self, await ask("/self"));
      // Attio says this of a token that was deleted or never existed.
      if (!active) throw new AppError("attio_key_wrong");
      return scope.split(/\s+/).filter(Boolean);
    },
    objects: async (): Promise<string[]> => expectShape(list(z.object({ api_slug: z.string() })), await ask("/objects")).data.map((one) => one.api_slug),
    attributes: async (object: AttioObject): Promise<Attribute[]> => expectShape(list(z.object({ id: z.object({ attribute_id: z.string() }), title: z.string(), api_slug: z.string(), type: z.string(), is_archived: z.boolean().nullish() })), await ask(`/objects/${object}/attributes${query({ limit: 500 })}`))
      .data.filter((one) => !one.is_archived).map(({ id, title, api_slug: slug, type }) => ({ id: id.attribute_id, title, slug, type })),
    /** In the order that people see. Also the ones no longer in use, because old deals show them. */
    stages: async (): Promise<Status[]> => expectShape(list(status), await ask(`/objects/deals/attributes/stage/statuses${query({ show_archived: true })}`)).data,
    records: async (object: AttioObject | "phone_calls", question: Question): Promise<AttioRecord[]> => expectShape(list(record), await ask(object === "phone_calls" ? "/activities/phone_calls/records/query" : `/objects/${object}/records/query`, question)).data,
    /** Everything that one attribute of one deal has ever been, oldest first. */
    past: async (deal: string, attribute: string): Promise<Value[]> => {
      const all: Value[] = [];
      for (let offset = 0; ; offset += 1_000) {
        const { data } = expectShape(list(value), await ask(`/objects/deals/records/${deal}/attributes/${attribute}/values${query({ show_historic: true, limit: 1_000, offset })}`));
        all.push(...data);
        if (data.length < 1_000) return all;
        if (offset >= 9_000) throw new AppError("tool_bad_answer");
      }
    },
    members: async (): Promise<Member[]> => expectShape(list(member), await ask("/workspace_members")).data,
    tasks: async (limit: number, offset: number): Promise<Task[]> => expectShape(list(task), await ask(`/tasks${query({ limit, offset, sort: "created_at:asc" })}`)).data,
    meetings: async (params: { from: string; to: string; timezone: string; cursor: string | null }): Promise<{ data: Meeting[]; next: string | null }> => {
      const { data, pagination } = expectShape(z.object({ data: z.array(meeting), pagination: z.object({ next_cursor: z.string().nullable() }) }), await ask(`/meetings${query({ limit: 200, sort: "start_asc", ends_from: params.from, starts_before: params.to, timezone: params.timezone, ...(params.cursor && { cursor: params.cursor }) })}`));
      return { data, next: pagination.next_cursor };
    },
  };
}

/** What the token has to allow, and the message for each that is missing. */
const NEEDED = { record_permission: "attio_needs_records", object_configuration: "attio_needs_objects" } as const;

/** Throws if the token can't read what Groundroot needs, and says which box it is. */
export function checkScopes(scopes: readonly string[]): void {
  for (const [name, code] of Object.entries(NEEDED)) if (!scopes.some((one) => one === `${name}:read` || one === `${name}:read-write`)) throw new AppError(code);
}
