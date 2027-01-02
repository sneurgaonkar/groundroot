// What an owner chose about how a tool syncs, as it is saved with the
// connection (sources.sync_rules_json). Names of fields and no customer's data.
import { z } from "zod";
import { counting } from "../metrics/left-out.ts";
import { AppError } from "../core/errors.ts";
import { localDay } from "../core/dates.ts";
import { OWN_FIELD } from "./allowed.ts";
import { dayText, shortText } from "./records.ts";

export const PICKING_CRMS = ["hubspot", "salesforce", "attio", "pipedrive"] as const;
export type PickingCrm = (typeof PICKING_CRMS)[number];
export const isPickingCrm = (kind: string): kind is PickingCrm => (PICKING_CRMS as readonly string[]).includes(kind);

/** The records that can have fields of the company's own here. */
export const FIELD_OBJECTS = ["companies", "deals"] as const;
export type FieldObject = (typeof FIELD_OBJECTS)[number];
export const FIELD_TYPES = ["text", "choice", "number", "yesno", "date"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const MOST_EXTRA = 20;
/** Longer text is cut. These are for filters and lists, and not for notes. */
const LONGEST = 200;

/** What a picked field can be for, and what it has to hold for that. */
export const PURPOSES = {
  companies: { region: ["text", "choice"], contractStart: ["date"], renewal: ["date"] },
  deals: { lostReason: ["text", "choice"], wonReason: ["text", "choice"] },
} as const satisfies Record<FieldObject, Record<string, readonly FieldType[]>>;

/** The strict form of a name for each tool is in allowed.ts, and is asked again right before a request leaves. */
const field = z.object({ name: z.string().regex(/^[A-Za-z0-9][\w-]{0,99}$/), label: z.string().min(1).max(200), type: z.enum(FIELD_TYPES) });
export type PickedField = z.output<typeof field>;
/** Left out: Groundroot looks for a field that is called so. null: an owner wants none. */
const purpose = field.nullable().optional();

export const syncRules = z.object({
  /** Changes with each save, so that a sync which began before can tell. */
  rev: z.string().max(60).optional(),
  companies: z.object({ region: purpose, contractStart: purpose, renewal: purpose }).optional(),
  deals: z.object({ lostReason: purpose, wonReason: purpose }).optional(),
  /** Left out: nobody ever picked any. Empty: they were taken away again. */
  extra: z.object({ companies: z.array(field), deals: z.array(field) }).refine((all) => all.companies.length + all.deals.length <= MOST_EXTRA).optional(),
  /** What counts. It is read by SQL too, see metrics/left-out.ts. Left out: everything does. */
  counts: counting.optional(),
});
export type SyncRules = z.output<typeof syncRules>;

/** What is saved was checked before. If it can't be read all the same, syncing by other rules than the owner's would be wrong. */
export function readSyncRules(saved: unknown): SyncRules {
  if (saved == null) return {};
  const found = syncRules.safeParse(saved);
  if (!found.success) throw new AppError("sync_rules_unreadable");
  return found.data;
}

const purposesOf = (object: FieldObject, rules: SyncRules): [string, PickedField | null | undefined][] => Object.entries(rules[object] ?? {});
/** Every field of these records that has to be asked for, each once. */
export const pickedFields = (object: FieldObject, rules: SyncRules): PickedField[] =>
  [...new Map([...purposesOf(object, rules).flatMap(([, one]) => one ?? []), ...(rules.extra?.[object] ?? [])].map((one) => [one.name, one])).values()];

/** One value as we keep it: short, and of the type that the owner saw. Anything else counts as empty. */
function valueAs({ type }: PickedField, value: unknown, zone: string): string | number | boolean | null {
  if (value == null || value === "") return null;
  if (type === "yesno") return value === true || value === "true" ? true : value === false || value === "false" ? false : null;
  if (type === "number") { const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN; return Number.isFinite(number) ? number : null; }
  const text = shortText(value)?.slice(0, LONGEST) ?? null;
  if (type !== "date" || text === null) return text;
  // A moment is the day it was where the company is. A day alone stays the day it is.
  const at = /[T ]\d{2}:/.test(text) ? Date.parse(text) : /^\d{11,}$/.test(text) ? Number(text) : NaN;
  return dayText(Number.isNaN(at) ? text : localDay(new Date(at), zone));
}

/**
 * The record with what the owner picked. `raw` gives the tool's own value: null if it is empty there, and undefined if
 * the field isn't there at all or may not be seen. Then a date, a region or a reason that we have stays.
 */
export function withPicked<T extends object>(object: FieldObject, rules: SyncRules, made: T | null, raw: (field: PickedField) => unknown, zone: string): T | null {
  if (!made) return null;
  const read = (one: PickedField | null | undefined) => { const value = one && raw(one); return one == null ? one : value === undefined ? undefined : valueAs(one, value, zone); };
  const more: Record<string, unknown> = {};
  // A picked field that is gone says nothing about the record. So what is saved stays, and nothing else takes its place.
  const set = (name: string, one: PickedField | null | undefined) => { if (one !== undefined) more[name] = read(one); };
  if (object === "companies") {
    set("region", rules.companies?.region);
    set("contractStartsOn", rules.companies?.contractStart);
    set("renewsOn", rules.companies?.renewal);
  } else {
    const { isOpen, isWon } = made as { isOpen?: boolean; isWon?: boolean };
    if (!isOpen) set("closeReason", isWon ? rules.deals?.wonReason : rules.deals?.lostReason);
  }
  if (rules.extra) {
    const values = rules.extra[object].flatMap((one) => { const value = read(one); return value == null ? [] : [[one.name, value] as const]; });
    more.extra = values.length > 0 ? Object.fromEntries(values) : null;
  }
  return { ...made, ...more };
}

/** What a sync notes when a picked field is gone at the tool, or may not be seen any more. */
export const pickedLack = (object: FieldObject, rules: SyncRules, has: (name: string) => boolean): string[] =>
  (pickedFields(object, rules).some(({ name }) => !has(name)) ? [`picked_${object}`] : []);

// --- What an owner can pick from ---

export type OfferedField = PickedField & { /** What it looks like it holds, by its name. */ warning: "personal" | "secret" | null };
const SECRET = /\b(?:pass ?words?|pass ?codes?|passwd|pwd|secrets?|tokens?|api ?keys?|credentials?|pins?|pin ?codes?|log ?ins?|private key|access codes?|security (?:codes?|questions?|answers?)|cvc|cvv)\b/;
const PERSONAL = /\b(?:e ?mails?|phones?|telephones?|mobiles?|cells?|fax|whatsapp|address|street|birth\w*|dob|age|gender|sex|pronouns?|race|ethnic\w*|nationality|religio\w*|health\w*|medical|disabilit\w*|diagnos\w*|allerg\w*|dietary|salary|salaries|income|wages?|ssn|social security|national id|id numbers?|passport|driver s? ?licen[cs]e|licen[cs]e number|tax id|iban|swift|bank\w*|account number|credit card|card number|routing number|first name|last name|full name|contact name|person|spouse|children|family|home|personal|private|linked ?in|twitter|facebook|instagram|ip address|criminal|union|politic\w*|notes?|comments?|descriptions?)\b/;
/** "Contact_Email__c" and "contactEmail" read as "contact email". */
const words = (text: string) => text.replaceAll(/([a-z])([A-Z])/g, "$1 $2").replaceAll(/[^A-Za-z]+/g, " ").toLowerCase().trim();
export function warningFor({ name, label }: { name: string; label: string }, holdsContact = false): OfferedField["warning"] {
  const text = `${words(name)} ${words(label)}`;
  return SECRET.test(text) ? "secret" : holdsContact || PERSONAL.test(text) ? "personal" : null;
}

/** What of a tool's own list can be picked, by label. A name that we wouldn't put in a request isn't offered. */
export const offered = (kind: PickingCrm, all: readonly (PickedField & { holdsContact?: boolean })[]): OfferedField[] =>
  [...new Map(all.filter(({ name }) => OWN_FIELD[kind].test(name)).map(({ name, label, type, holdsContact }): [string, OfferedField] => {
    const shown = shortText(label)?.slice(0, LONGEST) ?? name;
    return [name, { name, label: shown, type, warning: warningFor({ name, label: shown }, holdsContact) }];
  })).values()].sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
