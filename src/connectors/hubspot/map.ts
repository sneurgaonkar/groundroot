// HubSpot's records as ours. Both routes use this, so changing the route keeps
// every value the same.
import { z } from "zod";
import { localDay } from "../../core/dates.ts";
import { channelFrom, channelOf } from "../channels.ts";
import { minorUnits } from "../money.ts";
import { countryName, instantText, shortOrUnknown, shortText } from "../records.ts";
import type { DealChange } from "../types.ts";

export const COMPANY_FIELDS = ["name", "domain", "numberofemployees", "industry", "hubspot_owner_id", "country"];
export const CONTACT_FIELDS = [
  "firstname", "lastname", "email", "associatedcompanyid", "createdate",
  // The day sales accepted the contact. The first is older and being retired:
  // https://developers.hubspot.com/changelog/upcoming-sunset-of-pipeline-legacy-stage-calculated-properties-for-contacts-and-deals
  // An account can have either or both, so the earliest one counts.
  "hs_lifecyclestage_salesqualifiedlead_date", "hs_v2_date_entered_salesqualifiedlead",
  "hs_analytics_source", "hs_analytics_source_data_1", "hs_analytics_source_data_2", "hs_object_source",
  // A merged contact gets a new ID, and this lists every ID it had before.
  "hs_merged_object_ids",
  "jobtitle", "hubspot_owner_id", "hs_email_optout",
];
export const DEAL_FIELDS = [
  "dealname", "dealstage", "pipeline", "hubspot_owner_id", "amount", "deal_currency_code", "createdate", "closedate", "hs_is_closed", "hs_is_closed_won",
  "hs_analytics_source", "hs_analytics_source_data_1", "hs_analytics_source_data_2", "closed_lost_reason", "closed_won_reason",
];
/** HubSpot keeps the buying role on the contact, and not on its link to a deal. */
export const ROLE_FIELD = "hs_buying_role";
const HISTORY = { dealstage: "stage", amount: "amount", closedate: "close_date", hubspot_owner_id: "owner" } as const;
export const DEAL_HISTORY = Object.keys(HISTORY) as (keyof typeof HISTORY)[];

/** HubSpot's own stages, as its exported files name them. An account can rename them. */
const STAGES: Record<string, string> = {
  appointmentscheduled: "Appointment scheduled", qualifiedtobuy: "Qualified to buy", presentationscheduled: "Presentation scheduled",
  decisionmakerboughtin: "Decision maker bought-in", contractsent: "Contract sent", closedwon: "Closed won", closedlost: "Closed lost",
};

const value = z.union([z.string(), z.number(), z.boolean()]).nullish();
const linked = z.object({ results: z.array(z.object({ id: z.union([z.string(), z.number()]).transform(String), type: z.string().optional() })), paging: z.object({ next: z.unknown().optional() }).nullish() });
const raw = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  createdAt: value,
  properties: z.record(z.string(), value),
  propertiesWithHistory: z.record(z.string(), z.array(z.object({ value, timestamp: value }))).nullish(),
  associations: z.object({ companies: linked.optional(), contacts: linked.optional() }).nullish(),
});

export type DealContext = {
  /** For a deal without a currency of its own, which is every deal in an account that uses only one. */
  currency: string;
  timeZone: string;
  /** Stage names by ID. */
  stages: ReadonlyMap<string, string>;
};
/** The contacts of a deal, by ID. */
const contactsOf = (item: z.output<typeof raw>): string[] => [...new Set(item.associations?.contacts?.results.map(({ id }) => id) ?? [])];
/** Everyone who belongs to one of these deals. */
export const peopleIn = (items: readonly unknown[]): string[] => [...new Set(items.flatMap((item) => { const one = raw.safeParse(item); return one.success ? contactsOf(one.data) : []; }))].filter((id) => /^\d{1,30}$/.test(id));
/** The buying roles of a contact, such as "Decision maker, Budget holder". */
export function roleOf(item: unknown): [id: string, role: string] | null {
  const one = raw.safeParse(item), text = one.success ? shortText(one.data.properties[ROLE_FIELD]) : null;
  return one.success && text ? [one.data.id, text.split(";").filter(Boolean).map((role) => readable(role.trim())).join(", ")] : null;
}

export function refOf(item: unknown): string | null {
  const id = z.object({ id: z.union([z.string(), z.number()]).transform(String) }).safeParse(item);
  return id.success && /^[\w-]{1,64}$/.test(id.data.id) ? id.data.id : null;
}

export function toCompany(item: unknown): object | null {
  const parsed = raw.safeParse(item);
  if (!parsed.success) return null;
  const p = parsed.data.properties;
  const employees = Number(shortText(p.numberofemployees) ?? NaN);
  const domain = shortText(p.domain);
  return {
    externalId: parsed.data.id, name: shortText(p.name) ?? domain ?? "Unnamed company", domain,
    // Not worth losing a company over.
    employees: Number.isSafeInteger(employees) && employees >= 0 ? employees : null,
    segment: readable(shortText(p.industry)), ownerExternalId: shortOrUnknown(p.hubspot_owner_id),
    region: p.country === undefined ? undefined : countryName(shortText(p.country)),
  };
}

export function toContact(item: unknown): object | null {
  const parsed = raw.safeParse(item);
  if (!parsed.success) return null;
  const { id, createdAt, properties: p } = parsed.data;
  const qualified = [instantText(p.hs_lifecyclestage_salesqualifiedlead_date), instantText(p.hs_v2_date_entered_salesqualifiedlead)].filter((date) => date !== null);
  return {
    externalId: id, name: shortText([p.firstname, p.lastname].filter(Boolean).join(" ")), email: shortText(p.email), companyExternalId: shortText(p.associatedcompanyid),
    createdAt: instantText(p.createdate ?? createdAt), qualifiedAt: qualified.sort()[0] ?? null,
    ...sourceOf(p), createdByImport: p.hs_object_source === "IMPORT" || isImport(p),
    mergedFrom: String(p.hs_merged_object_ids ?? "").split(";").map((old) => old.trim()).filter((old) => /^\d{1,64}$/.test(old) && old !== id),
    jobTitle: shortOrUnknown(p.jobtitle), ownerExternalId: shortOrUnknown(p.hubspot_owner_id), optedOut: p.hs_email_optout === undefined ? undefined : isTrue(p.hs_email_optout),
  };
}

/** `roles`: the buying role of each contact that has one. */
export function toDeal(item: unknown, context: DealContext, roles: ReadonlyMap<string, string> = new Map()): object | null {
  const parsed = raw.safeParse(item);
  if (!parsed.success) return null;
  const { id, createdAt, properties: p, propertiesWithHistory, associations } = parsed.data;
  const currency = shortText(p.deal_currency_code)?.toUpperCase() ?? context.currency;
  const money = (text: string | null) => (text === null ? null : minorUnits(text, currency) ?? "not an amount");
  const day = (text: string | null) => {
    const at = instantText(text);
    // HubSpot saves a moment. The day people see there is the local one.
    return at && !Number.isNaN(Date.parse(at)) ? localDay(new Date(at), context.timeZone) : at;
  };
  const stageName = (stage: string | null) => stage && (context.stages.get(stage) ?? STAGES[stage] ?? stage);
  const show = { dealstage: stageName, amount: (text: string | null) => money(text)?.toString() ?? null, closedate: day,
    // HubSpot gives only the ID here. Whoever saves the deal looks up the name.
    hubspot_owner_id: () => null };

  const stage = shortText(p.dealstage);
  const isWon = p.hs_is_closed_won == null ? stage === "closedwon" : isTrue(p.hs_is_closed_won);
  const isClosed = isWon || (p.hs_is_closed == null ? stage === "closedlost" : isTrue(p.hs_is_closed));
  const companies = associations?.companies?.results ?? [];
  const history = propertiesWithHistory && DEAL_HISTORY.flatMap((name) =>
    (propertiesWithHistory[name] ?? []).map((entry) => ({ field: HISTORY[name], value: show[name](shortText(entry.value)), happenedAt: instantText(entry.timestamp) ?? "", ...((name === "dealstage" || name === "hubspot_owner_id") && { ref: shortText(entry.value) }) }) satisfies DealChange));
  return {
    externalId: id, name: shortText(p.dealname) ?? "Unnamed deal",
    // "deal_to_company" is the main company. Others are extra links.
    companyExternalId: (companies.find((company) => company.type === "deal_to_company") ?? companies[0])?.id ?? null,
    // An ID in place of the owner's name would look like a new owner on every change of route.
    ownerRef: null, ownerExternalId: shortText(p.hubspot_owner_id), stage: stageName(stage), stageExternalId: stage, pipelineExternalId: shortText(p.pipeline), amount: money(shortText(p.amount)), currency,
    createdAt: instantText(p.createdate ?? createdAt), closedAt: isClosed ? instantText(p.closedate) : null, closeDate: day(shortText(p.closedate)),
    source: sourceOf(p).source, isOpen: !isClosed, isWon,
    closeReason: isClosed ? shortOrUnknown(isWon ? p.closed_won_reason : p.closed_lost_reason) : null,
    people: contactsOf(parsed.data).map((contactExternalId) => ({ contactExternalId, role: roles.get(contactExternalId) ?? null })), ...(associations?.contacts?.paging?.next != null && { morePeople: true }),
    history: history ? history.sort((a, b) => (a.happenedAt < b.happenedAt ? -1 : a.happenedAt > b.happenedAt ? 1 : 0)) : null,
  };
}

const plain = (stage: string) => stage.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
/**
 * Whether two stage values from different routes can be the same stage. Only
 * for the first sync after a change of route: "Closed Won" and "closedwon" are
 * one stage, and a bare number is a stage whose name wasn't known then.
 */
export const sameStage = (before: string, after: string): boolean =>
  plain(before) === plain(after) || /^\d+$/.test(before) !== /^\d+$/.test(after);

const isTrue = (flag: unknown) => flag === true || flag === "true";
type Properties = z.output<typeof raw>["properties"];
const isImport = (p: Properties) => p.hs_analytics_source === "OFFLINE" && p.hs_analytics_source_data_1 === "IMPORT";

/** The words HubSpot shows for each source, and which of its two details holds the campaign. */
const SOURCES: Record<string, { label: string; campaign: 1 | 2 | null }> = {
  ORGANIC_SEARCH: { label: "Organic search", campaign: null }, PAID_SEARCH: { label: "Paid search", campaign: 1 }, EMAIL_MARKETING: { label: "Email marketing", campaign: 1 },
  SOCIAL_MEDIA: { label: "Organic social", campaign: 2 }, PAID_SOCIAL: { label: "Paid social", campaign: 2 }, REFERRALS: { label: "Referrals", campaign: null },
  AI_REFERRALS: { label: "AI referrals", campaign: 2 }, OTHER_CAMPAIGNS: { label: "Other campaigns", campaign: 1 }, DIRECT_TRAFFIC: { label: "Direct traffic", campaign: null },
  OFFLINE: { label: "Offline sources", campaign: null },
};

function sourceOf(p: Properties): { source: string | null; campaign: string | null } {
  const name = shortText(p.hs_analytics_source);
  if (!name) return { source: null, campaign: null };
  if (isImport(p)) return { source: channelOf("Import"), campaign: null };
  const known = SOURCES[name];
  return { source: channelFrom(known?.label ?? name, shortText(p.hs_analytics_source_data_1)), campaign: known?.campaign ? shortText(p[`hs_analytics_source_data_${known.campaign}`]) : null };
}

/** "COMPUTER_SOFTWARE" is how HubSpot saves "Computer software". */
function readable(text: string | null): string | null {
  if (!text || !/^[A-Z0-9_]+$/.test(text)) return text;
  const words = text.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
