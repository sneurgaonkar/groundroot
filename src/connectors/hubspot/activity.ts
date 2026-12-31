// Emails, calls, meetings, notes and tasks: only that they took place, never
// what was written or said. HubSpot sends the fields that a request names, so
// a field that isn't in KINDS never leaves HubSpot. The text is a separate
// decision, in issue #47.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { collect, expectShape, instantText, shortText } from "../records.ts";
import { ACTIVITY_KINDS, activityRecord, type ActivityKind, type ActivityObject, type ActivityRecord, type Page, type Reads } from "../types.ts";
import { refOf } from "./map.ts";
import type { HubspotApi, HubspotObject } from "./read.ts";

export type ActivityPath = "emails" | "calls" | "meetings" | "notes" | "tasks";
type Properties = Record<string, string | number | boolean | null | undefined>;
type Kind = { path: ActivityPath; fields: readonly string[]; say(p: Properties): Pick<ActivityRecord, "direction" | "outcome" | "subject"> };

const COMMON = ["hs_timestamp", "hubspot_owner_id"];
/** HubSpot's own outcomes of a call have fixed IDs: https://developers.hubspot.com/docs/api-reference/latest/crm/activities/calls/guide */
const CALL_OUTCOMES: Record<string, string> = {
  "9d9162e7-6cf3-4944-bf63-4dff82258764": "Busy", "f240bbac-87c9-4f6e-bf70-924b57d47db7": "Connected", "a4c4c377-d246-4b32-a13b-75a56a4cd0ff": "Left live message",
  "b2cf5968-551e-4856-9783-52b3da59a7d0": "Left voicemail", "73a0d17f-1163-4015-bdd5-ec830791da20": "No answer", "17b47fee-58de-441e-a44c-c6300d46f273": "Wrong number",
};
/** "NO_SHOW" as "No show". */
const readable = (value: unknown): string | null => {
  const words = shortText(value)?.toLowerCase().replaceAll("_", " ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
};

const KINDS: Record<ActivityKind, Kind> = {
  email: {
    path: "emails", fields: ["hs_email_direction", "hs_email_subject"],
    say: (p) => ({ direction: p.hs_email_direction === "INCOMING_EMAIL" ? "in" : p.hs_email_direction ? "out" : null, outcome: null, subject: shortText(p.hs_email_subject) }),
  },
  call: {
    path: "calls", fields: ["hs_call_direction", "hs_call_disposition", "hs_call_title"],
    say: (p) => ({
      direction: p.hs_call_direction === "INBOUND" ? "in" : p.hs_call_direction === "OUTBOUND" ? "out" : null,
      // An outcome that the account made itself has only an ID here.
      outcome: p.hs_call_disposition ? CALL_OUTCOMES[String(p.hs_call_disposition)] ?? "Other" : null, subject: shortText(p.hs_call_title),
    }),
  },
  meeting: { path: "meetings", fields: ["hs_meeting_title", "hs_meeting_outcome"], say: (p) => ({ direction: null, outcome: readable(p.hs_meeting_outcome), subject: shortText(p.hs_meeting_title) }) },
  // A note has no title, only its text.
  note: { path: "notes", fields: [], say: () => ({ direction: null, outcome: null, subject: null }) },
  task: { path: "tasks", fields: ["hs_task_subject", "hs_task_status"], say: (p) => ({ direction: null, outcome: readable(p.hs_task_status), subject: shortText(p.hs_task_subject) }) },
};

/** The most that HubSpot gives in one search. */
const PAGE = 200;
const TO = ["companies", "deals", "contacts"] as const satisfies readonly HubspotObject[];
const id = z.union([z.string(), z.number()]).transform(String);
const found = z.object({ results: z.array(z.object({ id: z.string().regex(/^\d{1,30}$/), properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).nullish()) })) });
const linked = z.object({ results: z.array(z.object({ from: z.object({ id }), to: z.array(z.object({ toObjectId: id, associationTypes: z.array(z.object({ label: z.string().nullish() })).nullish() })) })),
  errors: z.array(z.object({ subCategory: z.string().nullish() })).nullish() });
/** HubSpot calls it an error, with status 207, when an activity belongs to no record of a kind. Most belong to no deal. */
const NO_LINKS = "crm.associations.NO_ASSOCIATIONS_FOUND";

/** The records each activity belongs to, the main one first. */
async function linksOf(api: HubspotApi, path: ActivityPath, to: HubspotObject, ids: readonly string[]): Promise<Map<string, string[]>> {
  const { results, errors } = expectShape(linked, await api.links(path, to, ids));
  // Any other error would leave out links that exist.
  if (errors?.some(({ subCategory }) => subCategory !== NO_LINKS)) throw new AppError("tool_bad_answer");
  const isMain = (one: (typeof results)[number]["to"][number]) => (one.associationTypes ?? []).some(({ label }) => label === "Primary");
  return new Map(results.map((one) => [one.from.id, one.to.toSorted((a, b) => Number(isMain(b)) - Number(isMain(a))).map(({ toObjectId }) => toObjectId)]));
}

/**
 * A search gives at most 10,000 records. So it always asks for the next ones by
 * their ID, which only grows, and not for the next page. That also makes a
 * place in the middle work again days later.
 */
async function readPage(api: HubspotApi, kind: ActivityKind, { position, from, since }: Reads[`${ActivityObject}.page`]["params"]): Promise<Page<ActivityRecord>> {
  const { path, fields, say } = KINDS[kind];
  const above = (propertyName: string, operator: "GT" | "GTE", value: string) => ({ propertyName, operator, value });
  const { results } = expectShape(found, await api.activity(path, {
    filterGroups: [{ filters: [
      above("hs_timestamp", "GTE", String(Date.parse(from))),
      ...(since ? [above("hs_lastmodifieddate", "GTE", String(Date.parse(since)))] : []),
      ...(position ? [above("hs_object_id", "GT", position)] : []),
    ] }],
    sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }], properties: [...COMMON, ...fields], limit: PAGE,
  }));
  const ids = results.map((one) => one.id);
  // In any other order, some would be left out, or it would never end.
  if (ids.some((one, i) => BigInt(one) <= BigInt(i > 0 ? ids[i - 1]! : position ?? "0"))) throw new AppError("tool_bad_answer");
  const [companies, deals, contacts] = ids.length > 0 ? await Promise.all(TO.map((to) => linksOf(api, path, to, ids))) : [];
  const { records, skipped } = collect(results, activityRecord, (item) => {
    const { id: ref, properties: p } = item as (typeof results)[number];
    return {
      // Two kinds could use the same number.
      externalId: `${kind}:${ref}`, kind, ...say(p), happenedAt: instantText(p.hs_timestamp), ownerExternalId: shortText(p.hubspot_owner_id),
      companyExternalId: companies?.get(ref)?.[0] ?? null, dealExternalId: deals?.get(ref)?.[0] ?? null, contactExternalIds: contacts?.get(ref) ?? [],
    };
  }, refOf);
  return { records, skipped, next: ids.length === PAGE ? ids.at(-1)! : null };
}

type ActivityReads = { [A in `${ActivityObject}.page`]: (params: Reads[A]["params"]) => Promise<Page<ActivityRecord>> };
export const activityReads = (api: HubspotApi): ActivityReads =>
  Object.fromEntries(ACTIVITY_KINDS.map((kind) => [`activity_${kind}.page`, (params: Reads[`${ActivityObject}.page`]["params"]) => readPage(api, kind, params)])) as ActivityReads;
