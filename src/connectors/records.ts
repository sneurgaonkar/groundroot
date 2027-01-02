// Turns one tool's answer into our records. A record that can't be used is
// left out and named, and never stops the others.
import type { z } from "zod";
import { AppError } from "../core/errors.ts";
import { callRecord, type CallRecord, type Skipped } from "./types.ts";

/** What the owner reads for each field that can be wrong. Never the value itself. */
const LABELS: Record<string, string> = {
  externalId: "ID", name: "name", domain: "website domain", employees: "number of employees", segment: "segment", email: "email address",
  companyExternalId: "company", createdAt: "created date", qualifiedAt: "qualified date", source: "source", campaign: "campaign", ownerRef: "owner",
  stage: "stage", amount: "amount", currency: "currency", closedAt: "closed date", closeDate: "close date", history: "history", day: "day", value: "number",
  ownerExternalId: "owner", ownerName: "owner", region: "region", contractStartsOn: "contract start", renewsOn: "renewal date", jobTitle: "job title", optedOut: "opt-out", closeReason: "reason", people: "contacts", extra: "own fields",
  title: "title", startedAt: "start time", minutes: "length", happenedAt: "time", subject: "title", outcome: "outcome", stages: "stages", openedAt: "opened date", state: "status", topic: "topic", guests: "guest list", lines: "transcript",
  customerRef: "customer", status: "status", monthlyAmount: "amount for each month", startedOn: "start date", endedOn: "end date", month: "date", billed: "amount", paid: "paid amount",
};

/** The records that fit `schema`, and a note for each one that doesn't. `make` returns null for something that isn't a record at all. */
export function collect<T>(items: readonly unknown[], schema: z.ZodType<T>, make: (item: unknown) => object | null, refOf: (item: unknown) => string | null): { records: T[]; skipped: Skipped[] } {
  const records: T[] = [];
  const skipped: Skipped[] = [];
  items.forEach((item, index) => {
    const made = make(item);
    const result = made && schema.safeParse(made);
    if (result?.success) return void records.push(result.data);
    const field = result?.error.issues[0]?.path[0];
    const label = typeof field === "string" ? LABELS[field] : undefined;
    skipped.push({ ref: refOf(item) ?? `row ${index + 1}`, why: label ? `Its ${label} is missing or can't be read.` : "It isn't in a form we can read." });
  });
  return { records, skipped };
}

export const NO_TRANSCRIPT_YET = "It has no transcript yet. The next syncs look again for five days.";
/** Calls, apart from the ones whose words aren't there yet. Those are named, and a later sync looks again. */
export function collectCalls(items: readonly unknown[], make: (item: unknown) => object | null, refOf: (item: unknown) => string | null, isReady: (item: unknown) => boolean): { records: CallRecord[]; skipped: Skipped[] } {
  const { records, skipped } = collect(items.filter(isReady), callRecord, make, refOf);
  const early = items.filter((item) => !isReady(item)).map((item) => ({ ref: refOf(item) ?? "A call", why: NO_TRANSCRIPT_YET }));
  return { records, skipped: [...skipped, ...early] };
}

/** Checks the outer shape of an answer. */
export function expectShape<T>(schema: z.ZodType<T>, answer: unknown): T {
  const result = schema.safeParse(answer);
  if (!result.success) throw new AppError("tool_bad_answer");
  return result.data;
}

/** Trimmed text of at most 500 characters. null for an empty value. */
export const shortText = (value: unknown): string | null =>
  (typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, 500) : "") || null;

/** A time as ISO text. A value that isn't a time stays as it is, so that the record's own check refuses it. */
export function instantText(value: unknown): string | null {
  const text = shortText(value);
  if (!text) return null;
  const time = new Date(/^\d{11,}$/.test(text) ? Number(text) : text);
  return Number.isNaN(time.getTime()) ? text : time.toISOString();
}

/** The same, and undefined for a field that isn't in the answer at all, so that what is saved of it stays. */
export const shortOrUnknown = (value: unknown): string | null | undefined => (value === undefined ? undefined : shortText(value));

/** A day such as 2027-03-01, or null. What isn't one is left out, because no record is worth losing over it. */
export function dayText(value: unknown): string | null {
  const text = shortText(value)?.slice(0, 10) ?? null;
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) ? text : null;
}

const COUNTRIES = new Intl.DisplayNames("en-US", { type: "region", fallback: "none" });
/** The name of a country that a tool gives as two letters. Anything else stays as it is. */
export const countryName = (text: string | null): string | null => (text && /^[A-Z]{2}$/.test(text) ? COUNTRIES.of(text) ?? text : text);
