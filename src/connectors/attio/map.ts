// Attio's records as ours. Every value there is a list, because an attribute can
// hold several, and each one says since when it has been so.
import { instantOf, localDay } from "../../core/dates.ts";
import { channelOf } from "../channels.ts";
import { domainFrom } from "../csv/convert.ts";
import { stageOutcome } from "../csv/values.ts";
import { minorUnits } from "../money.ts";
import { countryName, dayText, instantText, shortText } from "../records.ts";
import type { PickedField } from "../sync-rules.ts";
import type { DealChange } from "../types.ts";
import type { AttioRecord, Member, Status, Value } from "./call.ts";
import type { Attribute, FieldOf } from "./fields.ts";
import { isRecordId } from "./ids.ts";

/** Attio has no pipelines. All stages of its deals belong to one. */
export const PIPELINE = "deals";
export type Workspace = { currency: string; timeZone: string };
type Fields<O extends "companies" | "people" | "deals"> = Record<FieldOf<O>, Attribute | null>;
type Inner = Record<string, unknown> | undefined;

export const refOf = (item: unknown): string | null => { const id = (item as AttioRecord).id.record_id; return isRecordId(id) ? id : null; };
export const first = ({ values }: AttioRecord, slug: string | undefined): Value | undefined => (slug ? values[slug]?.[0] : undefined);
/** The words in a text, a select or a status. */
const wordsOf = (value: Value | undefined): string | null => shortText(value?.value ?? (value?.option as Inner)?.title ?? (value?.status as Inner)?.title);
/** For a field that an owner picked. All answers, if there are several. null where it is empty, and undefined where there is no such attribute. */
export function rawOf(item: unknown, { name, type }: PickedField, all: readonly Attribute[]): unknown {
  if (!all.some(({ slug }) => slug === name)) return undefined;
  const values = (item as AttioRecord).values[name] ?? [];
  if (type === "choice" || type === "text") return values.map(wordsOf).filter(Boolean).join(", ") || null;
  return values[0]?.value ?? values[0]?.currency_value ?? null;
}
const linked = (value: Value | undefined): string | null => (isRecordId(value?.target_record_id) ? value.target_record_id : null);
const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text);
/** A day without a time starts at midnight where the company is, as in a file. */
const momentOf = (value: Value | undefined, zone: string): string | null => { const text = shortText(value?.value); return text && isDay(text) ? instantOf(text, "00:00", zone).toISOString() : instantText(text); };
const dayOf = (value: Value | undefined, zone: string): string | null => {
  const text = shortText(value?.value);
  return !text || isDay(text) || Number.isNaN(Date.parse(text)) ? text : localDay(new Date(text), zone);
};
/** The colleague in an actor. Attio itself, an app or a token is none. */
export const memberIn = (value: Value | undefined): string | null => (value?.referenced_actor_type === "workspace-member" ? shortText(value.referenced_actor_id) : null);

/** Where the company has no region of its own, the country of its address. */
const countryOf = (one: AttioRecord): string | null => countryName(shortText(first(one, "primary_location")?.country_code));

export function toCompany(item: unknown, fields: Fields<"companies">, zone: string): object {
  const one = item as AttioRecord;
  const name = first(one, "name")?.value, domain = domainFrom(shortText(first(one, "domains")?.domain) ?? ""), employees = first(one, fields.employees?.slug)?.value;
  return {
    externalId: refOf(one), name: name == null || name === "" ? domain ?? "Unnamed company" : typeof name === "string" ? shortText(name) : name, domain,
    // Not worth losing a company over.
    employees: Number.isSafeInteger(employees) && Number(employees) >= 0 ? employees : null, segment: wordsOf(first(one, fields.segment?.slug)),
    ownerExternalId: memberIn(first(one, fields.owner?.slug)), region: wordsOf(first(one, fields.region?.slug)) ?? countryOf(one),
    contractStartsOn: dayText(dayOf(first(one, fields.contractStart?.slug), zone)), renewsOn: dayText(dayOf(first(one, fields.renewal?.slug), zone)),
  };
}

export function toContact(item: unknown, fields: Fields<"people">, zone: string): object {
  const one = item as AttioRecord;
  return {
    externalId: refOf(one), name: shortText(first(one, "name")?.full_name), email: shortText(first(one, "email_addresses")?.email_address)?.toLowerCase() ?? null, companyExternalId: linked(first(one, "company")),
    createdAt: instantText(one.created_at), qualifiedAt: momentOf(first(one, fields.qualified?.slug), zone),
    source: channelOf(wordsOf(first(one, fields.source?.slug))), campaign: wordsOf(first(one, fields.campaign?.slug)),
    // Attio adds everyone it finds in a connected mailbox or calendar by itself. They wrote to someone, which doesn't make them a new lead.
    createdByImport: first(one, "created_by")?.referenced_actor_type === "system", mergedFrom: [],
    jobTitle: shortText(first(one, "job_title")?.value), ownerExternalId: memberIn(first(one, fields.owner?.slug)),
    // Without a field for it, Attio can't tell. Then whatever a file said before stays.
    optedOut: fields.optedOut ? first(one, fields.optedOut.slug)?.value === true : undefined,
  };
}

type Ended = "open" | "won" | "lost" | "closed";
/** Attio doesn't say which stages are the end. Their names do, such as "Won" and "Lost". */
export function endings(stages: readonly Status[]): Map<string, Ended> {
  const found = new Map(stages.map(({ id, title }): [string, Ended] => [id.status_id, stageOutcome(title) ?? "closed"]));
  const celebrated = stages.filter((one) => one.celebration_enabled === true);
  // If no name says so, the one stage that Attio celebrates is the one that is won.
  if (![...found.values()].includes("won") && celebrated.length === 1) found.set(celebrated[0]!.id.status_id, "won");
  return found;
}
const flags = (ended: Ended) => ({ isOpen: ended === "open", isWon: ended === "won" });

export function toPipeline(stages: readonly Status[]): object {
  const ends = endings(stages);
  return {
    externalId: PIPELINE, name: "Deals", position: 0, isActive: true,
    stages: stages.map(({ id: { status_id: id }, title, is_archived: gone }, position) => ({ externalId: id, name: shortText(title) ?? "Unnamed stage", position, ...flags(ends.get(id)!), isActive: !gone })),
  };
}

export const toOwner = (item: unknown): object => {
  const { id, first_name, last_name, email_address, access_level } = item as Member;
  return { externalId: id.workspace_member_id, name: shortText([first_name, last_name].filter(Boolean).join(" ")), email: shortText(email_address), isActive: access_level !== "suspended" };
};

/** Less than this after a deal was made, a value belongs to how it was made. And two values this close follow each other without a gap. */
export const AT_ONCE_MS = 2_000;
export const startedAt = (value: Value | undefined): string | null => instantText(value?.active_from);
const SHOW = {
  stage: ({ status }: Value) => ({ value: shortText((status as Inner)?.title), ref: shortText(((status as Inner)?.id as Inner)?.status_id) }),
  amount: (value: Value, { currency }: Workspace) => ({ value: moneyOf(value, currency)?.toString() ?? null }),
  close_date: (value: Value, { timeZone }: Workspace) => ({ value: dayOf(value, timeZone) }),
  // Whoever saves the deal looks up the name.
  owner: (value: Value) => ({ value: null, ref: memberIn(value) }),
} satisfies Record<DealChange["field"], (value: Value, about: Workspace) => Pick<DealChange, "value" | "ref">>;
const currencyOf = (value: Value | undefined, usual: string): string => shortText(value?.currency_code)?.toUpperCase() ?? usual;
function moneyOf(value: Value | undefined, usual: string): number | string | null {
  const amount = value?.currency_value;
  return amount == null ? null : minorUnits(String(amount), currencyOf(value, usual)) ?? "not an amount";
}

/** All that one attribute has been, as steps. When someone empties it, no new value follows the old one. */
export function toChanges(field: DealChange["field"], values: readonly Value[], about: Workspace): DealChange[] {
  return values.flatMap((value, i): DealChange[] => {
    const until = instantText(value.active_until), next = startedAt(values[i + 1]);
    const emptied = until !== null && field !== "stage" && (next === null || Date.parse(next) - Date.parse(until) > AT_ONCE_MS);
    return [{ field, ...SHOW[field](value, about), happenedAt: startedAt(value) ?? "" }, ...(emptied ? [{ field, value: null, happenedAt: until }] : [])];
  });
}

export function toDeal(item: unknown, fields: Fields<"deals">, ends: ReadonlyMap<string, Ended>, about: Workspace, history: DealChange[]): object {
  const one = item as AttioRecord;
  const value = first(one, "value"), stage = first(one, "stage"), { value: title, ref: stageId = null } = stage ? SHOW.stage(stage) : { value: null };
  const ended = flags(ends.get(stageId ?? "") ?? stageOutcome(title ?? "") ?? "closed");
  const createdAt = instantText(one.created_at), close = first(one, fields.closeDate?.slug), reached = startedAt(stage);
  // A deal that was closed from its first moment came in with a list, and only its close date knows when that was.
  const cameClosed = reached !== null && createdAt !== null && Date.parse(reached) - Date.parse(createdAt) <= AT_ONCE_MS;
  return {
    externalId: refOf(one), name: shortText(first(one, "name")?.value) ?? "Unnamed deal", companyExternalId: linked(first(one, "associated_company")),
    ownerRef: null, ownerExternalId: memberIn(first(one, "owner")), stage: title, stageExternalId: stageId, pipelineExternalId: PIPELINE,
    amount: moneyOf(value, about.currency), currency: currencyOf(value, about.currency), createdAt,
    closedAt: ended.isOpen ? null : (cameClosed ? momentOf(close, about.timeZone) : null) ?? reached, closeDate: dayOf(close, about.timeZone),
    source: channelOf(wordsOf(first(one, fields.source?.slug))), ...ended,
    closeReason: ended.isOpen ? null : wordsOf(first(one, (ended.isWon ? fields.wonReason : fields.lostReason)?.slug)),
    // Attio has no buying roles.
    people: one.values.associated_people && [...new Set(one.values.associated_people.flatMap((value) => linked(value) ?? []))].map((contactExternalId) => ({ contactExternalId, role: null })),
    history: history.toSorted((a, b) => Date.parse(a.happenedAt) - Date.parse(b.happenedAt)),
  };
}
