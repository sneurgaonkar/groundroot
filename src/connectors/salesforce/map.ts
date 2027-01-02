// Salesforce's records as ours.
import { instantOf } from "../../core/dates.ts";
import { channelOf } from "../channels.ts";
import { domainFrom } from "../csv/convert.ts";
import { minorUnits } from "../money.ts";
import { countryName, instantText, shortOrUnknown, shortText } from "../records.ts";
import type { DealChange } from "../types.ts";
import type { Row } from "./call.ts";
import { RECORD_ID, shortId } from "./ids.ts";

export type Workspace = { currency: string; timeZone: string };
/** Salesforce has no pipelines of its own. All stages belong to one. */
export const PIPELINE = "opportunities";

/** An ID as we keep it. null for anything that isn't one. */
export const link = (value: unknown): string | null => (typeof value === "string" && RECORD_ID.test(value) ? shortId(value) : null);
export const refOf = (item: unknown): string | null => link((item as Row).Id);
/** An owner, or undefined if it wasn't asked for. A lead can also wait in a queue, which is nobody. */
const ownerOf = (value: unknown): string | null | undefined => (value === undefined ? undefined : link(value));
const day = (value: unknown): string | null => shortText(value);
/** A day without a time starts at midnight where the company is, as in a file. */
export const startOf = (value: unknown, zone: string): string | null => {
  const text = shortText(value);
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? instantOf(text, "00:00", zone).toISOString() : text;
};

export function toCompany(item: unknown): object | null {
  const { Id, Name, Website, NumberOfEmployees: employees, Industry } = item as Row;
  if (Name != null && typeof Name !== "string") return null;
  const domain = domainFrom(shortText(Website) ?? "");
  return {
    externalId: link(Id), name: shortText(Name) ?? domain ?? "Unnamed company", domain,
    // Not worth losing a company over.
    employees: Number.isSafeInteger(employees) && Number(employees) >= 0 ? employees : null, segment: shortText(Industry),
    ownerExternalId: ownerOf((item as Row).OwnerId), region: (item as Row).BillingCountry === undefined ? undefined : countryName(shortText((item as Row).BillingCountry)),
  };
}

/** `leads` are the ones that became this contact, and `merged` the IDs of all records that went into it. */
export function toContact(item: unknown, zone: string, leads: readonly Row[] = [], merged: readonly string[] = []): object {
  const { Id, Name, Email, AccountId, CreatedDate, LeadSource } = item as Row;
  const first = leads.toSorted((a, b) => String(a.CreatedDate).localeCompare(String(b.CreatedDate)));
  const earliest = (dates: (string | null)[]) => dates.filter((one) => one !== null).sort()[0] ?? null;
  return {
    externalId: link(Id), name: shortText(Name), email: shortText(Email)?.toLowerCase() ?? null, companyExternalId: link(AccountId),
    // Someone is new on the day they first showed up, and not on the day sales took them over.
    createdAt: earliest([instantText(CreatedDate), ...leads.map((lead) => instantText(lead.CreatedDate))]),
    qualifiedAt: earliest(leads.map((lead) => startOf(lead.ConvertedDate, zone))),
    source: channelOf(shortText(first.find((lead) => shortText(lead.LeadSource))?.LeadSource) ?? shortText(LeadSource)), campaign: null,
    // Salesforce doesn't say whether someone came in with a list.
    createdByImport: false, mergedFrom: [...new Set(merged.map(shortId))],
    jobTitle: shortOrUnknown((item as Row).Title), ownerExternalId: ownerOf((item as Row).OwnerId), optedOut: (item as Row).HasOptedOutOfEmail === undefined ? undefined : (item as Row).HasOptedOutOfEmail === true,
  };
}

/** `people` are the contacts on it, or null if the user may not see them. `history` has one row for each change of the stage, the amount or the close date, with all three as they were then. `owners` has one for each change of owner that Salesforce still has. */
export function toDeal(item: unknown, { currency: usual, timeZone }: Workspace, history: readonly Row[], owners: readonly Row[], people: readonly Row[] | null, now: Date): object {
  const { Id, Name, AccountId, OwnerId, StageName, Amount, CurrencyIsoCode, CreatedDate, CloseDate, LeadSource, IsClosed, IsWon } = item as Row;
  const currency = shortText(CurrencyIsoCode)?.toUpperCase() ?? usual;
  const money = (value: unknown) => (value == null ? null : minorUnits(String(value), currency) ?? "not an amount");
  const stage = shortText(StageName), createdAt = instantText(CreatedDate);
  const isWon = IsWon === true, isClosed = isWon || IsClosed === true;
  return {
    externalId: link(Id), name: shortText(Name) ?? "Unnamed deal", companyExternalId: link(AccountId),
    // Whoever saves the deal looks up the name.
    ownerRef: null, ownerExternalId: link(OwnerId), stage, stageExternalId: stage, pipelineExternalId: PIPELINE, amount: money(Amount), currency, createdAt,
    // Salesforce counts a closed deal on its close date, and so do its own reports.
    closedAt: isClosed ? startOf(CloseDate, timeZone) : null, closeDate: day(CloseDate), source: channelOf(shortText(LeadSource)), isOpen: !isClosed, isWon,
    // Salesforce writes the first row when a deal is made. Without one, a change shows by comparing with the last sync.
    history: history.length === 0 ? null : [...changesOf(history, money), ...ownersOf(owners, createdAt, now)].sort((a, b) => Date.parse(a.happenedAt) - Date.parse(b.happenedAt)),
    ownerHistory: owners.length > 0,
    ...(people && { people: rolesOf(people) }),
  };
}

/** Someone can stand there twice, each time with another role. */
function rolesOf(rows: readonly Row[]): { contactExternalId: string; role: string | null }[] {
  const found = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = link(row.ContactId), role = shortText(row.Role);
    if (id) found.set(id, new Set([...(found.get(id) ?? []), ...(role ? [role] : [])]));
  }
  return [...found].map(([contactExternalId, roles]) => ({ contactExternalId, role: [...roles].join(", ").slice(0, 500) || null }));
}

const inOrder = (rows: readonly Row[]): Row[] => rows.toSorted((a, b) => Date.parse(String(instantText(a.CreatedDate))) - Date.parse(String(instantText(b.CreatedDate))) || String(a.Id).localeCompare(String(b.Id)));

function changesOf(rows: readonly Row[], money: (value: unknown) => number | string | null): DealChange[] {
  const before = new Map<string, string | null>();
  return inOrder(rows).flatMap((row) => {
    const happenedAt = instantText(row.CreatedDate) ?? "";
    const stage = shortText(row.StageName);
    return ([["stage", stage], ["amount", money(row.Amount)?.toString() ?? null], ["close_date", day(row.CloseDate)]] as const).flatMap(([field, value]): DealChange[] => {
      if (before.has(field) && before.get(field) === value) return [];
      before.set(field, value);
      return [{ field, value, happenedAt, ...(field === "stage" && { ref: stage }) }];
    });
  });
}

/** Salesforce keeps changes of a field for at least 18 months. */
const KEPT_MS = 540 * 86_400_000;
function ownersOf(rows: readonly Row[], createdAt: string | null, now: Date): DealChange[] {
  const all = inOrder(rows);
  const change = (ref: string | null, at: unknown): DealChange => ({ field: "owner", value: null, ref, happenedAt: instantText(at) ?? "" });
  const first = all[0];
  // Of an older deal, earlier changes may be gone, so the first one we know isn't the first owner.
  const wholeStory = first && createdAt && now.getTime() - Date.parse(createdAt) < KEPT_MS;
  return [...(wholeStory ? [change(link(first.OldValue), createdAt)] : []), ...all.map((row) => change(link(row.NewValue), row.CreatedDate))];
}

export const toOwner = (item: unknown): object => {
  const { Id, Name, Email, IsActive } = item as Row;
  return { externalId: link(Id), name: shortText(Name), email: shortText(Email), isActive: IsActive === true };
};

/** All stages as one pipeline. One that is no longer offered stays, because old deals show it. */
export function toPipeline(rows: readonly Row[]): object {
  const stages = new Map<string, object>();
  // If an old stage and one in use share a name, the one in use counts.
  for (const row of rows.toSorted((a, b) => Number(a.IsActive === true) - Number(b.IsActive === true))) {
    const externalId = shortText(row.ApiName) ?? shortText(row.MasterLabel);
    if (!externalId) continue;
    const isWon = row.IsWon === true;
    stages.set(externalId, { externalId, name: shortText(row.MasterLabel) ?? externalId, position: Number.isInteger(row.SortOrder) ? row.SortOrder : 0, isOpen: !isWon && row.IsClosed !== true, isWon, isActive: row.IsActive === true });
  }
  return { externalId: PIPELINE, name: "Opportunities", position: 0, isActive: true, stages: [...stages.values()] };
}
