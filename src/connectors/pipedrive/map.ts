// Pipedrive's records as ours. A deal there is won or lost from any stage, and
// stays in it. Groundroot counts a deal as won when it reaches a stage for that.
// So each pipeline gets two more stages here, Won and Lost, after its last one.
import { instantOf } from "../../core/dates.ts";
import { channelOf } from "../channels.ts";
import { domainFrom } from "../csv/convert.ts";
import { minorUnits } from "../money.ts";
import { dayText, instantText, shortOrUnknown, shortText } from "../records.ts";
import type { PickedField } from "../sync-rules.ts";
import type { DealChange } from "../types.ts";
import type { Change, Pipeline, Row, Stage, User } from "./call.ts";
import type { Field, Found } from "./fields.ts";
import { idText } from "./ids.ts";

export type Workspace = { currency: string; timeZone: string };
export const refOf = (item: unknown): string | null => idText((item as Row).id);

/** Pipedrive writes its times in UTC, and the older part of it doesn't say so. */
export const utc = (value: unknown): string | null => {
  const text = shortText(value);
  return instantText(text && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(text) ? `${text.replace(" ", "T")}Z` : text);
};
const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text);
/** A day without a time starts at midnight where the company is, as in a file. */
export const startOf = (value: unknown, zone: string): string | null => { const text = shortText(value); return text && isDay(text) ? instantOf(text, "00:00", zone).toISOString() : text; };

/** What a custom field holds. A list field holds numbers, and the words belong to the field. */
function ownValue(row: Row, field: Field | null): string | null {
  const value = field && (row.custom_fields as Record<string, unknown> | null | undefined)?.[field.slug];
  const one: unknown = Array.isArray(value) ? value[0] : value;
  return shortText(field?.options.get(String(one)) ?? (field && field.options.size > 0 ? null : one));
}

/** For a field that an owner picked. All answers, if there are several. null where it is empty, and undefined where there is no such field. */
export function rawOf(item: unknown, { name }: PickedField, all: readonly Field[]): unknown {
  const field = all.find((one) => one.custom && one.slug === name);
  if (!field) return undefined;
  const value = ((item as Row).custom_fields as Record<string, unknown> | null | undefined)?.[name] ?? null;
  if (field.options.size === 0) return value;
  return (Array.isArray(value) ? value : [value]).flatMap((one) => field.options.get(String(one)) ?? []).join(", ") || null;
}

export function toCompany(item: unknown, fields: Found<"organizations">, industry: Field | null): object {
  const row = item as Row, domain = domainFrom(shortText(row.website) ?? ownValue(row, fields.website) ?? ""), employees = row.employee_count;
  return {
    externalId: refOf(row), name: row.name == null || row.name === "" ? domain ?? "Unnamed company" : typeof row.name === "string" ? shortText(row.name) : row.name, domain,
    // Not worth losing a company over.
    employees: Number.isSafeInteger(employees) && Number(employees) >= 0 ? employees : null,
    segment: ownValue(row, fields.segment) ?? shortText(industry?.options.get(String(row.industry))),
    ownerExternalId: idText(row.owner_id), region: ownValue(row, fields.region) ?? shortText((row.address as { country?: unknown } | null | undefined)?.country),
    contractStartsOn: dayText(ownValue(row, fields.contractStart)), renewsOn: dayText(ownValue(row, fields.renewal)),
  };
}

export function toContact(item: unknown, fields: Found<"persons">, zone: string): object {
  const row = item as Row, emails = Array.isArray(row.emails) ? row.emails as { value?: unknown; primary?: unknown }[] : [];
  return {
    externalId: refOf(row), name: shortText(row.name), email: shortText((emails.find((one) => one.primary === true) ?? emails[0])?.value)?.toLowerCase() ?? null, companyExternalId: idText(row.org_id),
    createdAt: utc(row.add_time), qualifiedAt: startOf(ownValue(row, fields.qualified), zone), source: channelOf(ownValue(row, fields.source)), campaign: ownValue(row, fields.campaign),
    createdByImport: false, mergedFrom: [],
    // Both come only to some companies: the first with contact sync, the second with Campaigns.
    jobTitle: shortOrUnknown(row.job_title), ownerExternalId: idText(row.owner_id), optedOut: row.marketing_status === undefined ? undefined : row.marketing_status === "unsubscribed",
  };
}

export const toOwner = (item: unknown): object => {
  const { id, name, email, active_flag, is_deleted } = item as User;
  return { externalId: idText(id), name: shortText(name), email: shortText(email), isActive: active_flag !== false && is_deleted !== true };
};

const WON = { name: "Won", isOpen: false, isWon: true }, LOST = { name: "Lost", isOpen: false, isWon: false };
const endId = (status: "won" | "lost", pipeline: string) => `${status}:${pipeline}`;

export function toPipeline(item: unknown, stages: readonly Stage[]): object {
  const { id, name, order_nr, is_deleted } = item as Pipeline;
  const own = stages.filter((one) => one.pipeline_id === id).toSorted((a, b) => (a.order_nr ?? 0) - (b.order_nr ?? 0) || a.id - b.id);
  return {
    externalId: idText(id), name: shortText(name) ?? "Unnamed pipeline", position: order_nr ?? 0, isActive: is_deleted !== true,
    stages: [
      ...own.map((one, position) => ({ externalId: idText(one.id), name: nameOf(one), position, isOpen: true, isWon: false, isActive: one.is_deleted !== true })),
      { externalId: endId("won", String(id)), ...WON, position: own.length, isActive: true }, { externalId: endId("lost", String(id)), ...LOST, position: own.length + 1, isActive: true },
    ],
  };
}
const nameOf = (stage: Stage | undefined): string => shortText(stage?.name) ?? "Unnamed stage";

const money = (value: unknown, currency: string): number | string | null => (value == null || value === "" ? null : minorUnits(String(value), currency) ?? "not an amount");
const statusOf = (value: unknown): "open" | "won" | "lost" => (value === "won" || value === "lost" ? value : "open");

/** What each field of ours is called in the list of changes. The owner had another name there before. */
const KEYS = { stage: ["stage_id"], status: ["status"], amount: ["value"], close_date: ["expected_close_date"], owner: ["owner_id", "user_id"] } as const;
type Kind = keyof typeof KEYS;
type Step = { at: string; value: string | null };

/** One field from the day the deal was made until now. The first change also says what was there before it. */
function stepsOf(kind: Kind, now: unknown, createdAt: string, past: readonly Change[]): Step[] {
  const own = past.filter((one) => (KEYS[kind] as readonly string[]).includes(one.field_key)).map((one) => ({ from: shortText(one.old_value), to: shortText(one.new_value), at: utc(one.time) ?? "" }))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const first = own[0];
  const start = first ? first.from : shortText(now);
  // Pipedrive also lists what a deal was made with. That is the start itself, and no change after it.
  const withStart = first && start === null && Date.parse(first.at) <= Date.parse(createdAt) + 2_000;
  return [...(withStart ? [] : [{ at: createdAt, value: start }]), ...own.map(({ at, to }, i) => ({ at: withStart && i === 0 ? createdAt : at, value: to }))];
}

/** The stage and the state of a deal as one: where it is while it is open, and then Won or Lost. */
function stageSteps(row: Row, createdAt: string, past: readonly Change[], stages: ReadonlyMap<string, Stage>): DealChange[] {
  const moves = stepsOf("stage", row.stage_id, createdAt, past), states = stepsOf("status", row.status, createdAt, past);
  const atTime = (steps: readonly Step[], at: string) => steps.findLast((one) => Date.parse(one.at) <= Date.parse(at))?.value ?? null;
  const moments = [...new Set([...moves, ...states].map((one) => one.at))].toSorted((a, b) => Date.parse(a) - Date.parse(b));
  const all = moments.map((happenedAt): DealChange => {
    const stage = atTime(moves, happenedAt);
    return { field: "stage", ...stageOf(stage, atTime(states, happenedAt), row, stages), happenedAt };
  });
  // To move a deal that was lost isn't to lose it again.
  return all.filter((one, i) => i === 0 || one.ref !== all[i - 1]!.ref || one.value !== all[i - 1]!.value);
}
function stageOf(id: string | null, status: unknown, row: Row, stages: ReadonlyMap<string, Stage>): { value: string; ref: string | null } {
  const ended = statusOf(status), stage = stages.get(id ?? "");
  if (ended === "open") return { value: nameOf(stage), ref: idText(id) };
  return { value: (ended === "won" ? WON : LOST).name, ref: endId(ended, String(stage?.pipeline_id ?? row.pipeline_id)) };
}

/** All that is known of a deal's past. Without `past`, it has been as it is now since it was made. */
export function toHistory(row: Row, past: readonly Change[], stages: ReadonlyMap<string, Stage>, about: Workspace): DealChange[] {
  const createdAt = utc(row.add_time);
  if (createdAt === null) return [];
  const currency = currencyOf(row, about);
  const steps = (kind: "amount" | "close_date" | "owner", make: (value: string | null) => Pick<DealChange, "value" | "ref">, now: unknown): DealChange[] =>
    stepsOf(kind, now, createdAt, past).map(({ at, value }) => ({ field: kind, ...make(value), happenedAt: at }));
  return [
    ...stageSteps(row, createdAt, past, stages),
    ...steps("amount", (value) => ({ value: money(value, currency)?.toString() ?? null }), row.value),
    ...steps("close_date", (value) => ({ value: value?.slice(0, 10) ?? null }), row.expected_close_date),
    // Whoever saves the deal looks up the name.
    ...steps("owner", (value) => ({ value: null, ref: idText(value) }), row.owner_id),
  ];
}
const currencyOf = (row: Row, { currency }: Workspace): string => shortText(row.currency)?.toUpperCase() ?? currency;
/** Where the deal is now, by the ID that its stage has with us. */
export const stageNow = (row: Row, stages: ReadonlyMap<string, Stage>) => stageOf(idText(row.stage_id), row.status, row, stages);

/** The people on a deal. `more`: there are others that we don't know of. */
export type People = { ids: string[]; more: boolean };

export function toDeal(item: unknown, fields: Found<"deals">, channel: Field | null, stages: ReadonlyMap<string, Stage>, about: Workspace, history: DealChange[], people: People | undefined): object {
  const row = item as Row, status = statusOf(row.status), { value: stage, ref } = stageNow(row, stages), currency = currencyOf(row, about);
  const ended = utc(status === "won" ? row.won_time : row.lost_time) ?? utc(row.close_time) ?? history.findLast((one) => one.field === "stage")?.happenedAt ?? null;
  return {
    externalId: refOf(row), name: shortText(row.title) ?? "Unnamed deal", companyExternalId: idText(row.org_id), ownerRef: null, ownerExternalId: idText(row.owner_id),
    stage, stageExternalId: ref, pipelineExternalId: idText(row.pipeline_id), amount: money(row.value, currency), currency, createdAt: utc(row.add_time),
    closedAt: status === "open" ? null : ended, closeDate: shortText(row.expected_close_date)?.slice(0, 10) ?? null,
    source: channelOf(ownValue(row, fields.source) ?? shortText(channel?.options.get(String(row.channel)))), isOpen: status === "open", isWon: status === "won",
    closeReason: status === "lost" ? shortText(row.lost_reason) : status === "won" ? ownValue(row, fields.wonReason) : null,
    // Pipedrive has no buying roles.
    ...(people && { people: people.ids.map((contactExternalId) => ({ contactExternalId, role: null })), morePeople: people.more }),
    history: history.toSorted((a, b) => Date.parse(a.happenedAt) - Date.parse(b.happenedAt)),
  };
}
