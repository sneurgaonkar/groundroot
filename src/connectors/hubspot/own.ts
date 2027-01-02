// The fields that a company made in HubSpot itself, for an owner to pick from.
import { z } from "zod";
import { expectShape } from "../records.ts";
import type { FieldType, PickedField } from "../sync-rules.ts";

const property = z.object({
  name: z.string(), label: z.string(), type: z.string(), fieldType: z.string(), hidden: z.boolean().nullish(), calculated: z.boolean().nullish(), dataSensitivity: z.string().nullish(), referencedObjectType: z.string().nullish(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).nullish(),
});
const list = z.object({ results: z.array(property) });
const record = z.object({ properties: z.record(z.string(), z.unknown()) });

const TYPES: Record<string, FieldType> = { string: "text", phone_number: "text", enumeration: "choice", number: "number", bool: "yesno", date: "date", datetime: "date" };
/** `read`: what Groundroot reads anyway. What HubSpot works out itself, hides or marks as sensitive isn't offered. */
export const ownFields = (answer: unknown, read: readonly string[]): (PickedField & { holdsContact: boolean })[] => expectShape(list, answer).results.flatMap((one) => {
  const type = one.fieldType === "booleancheckbox" ? "yesno" : TYPES[one.type];
  const fits = type && !one.hidden && !(one.calculated && one.name.startsWith("hs_")) && (one.dataSensitivity ?? "non_sensitive") === "non_sensitive" && !one.referencedObjectType && !["html", "file"].includes(one.fieldType) && !read.includes(one.name);
  return fits ? [{ name: one.name, label: one.label, type, holdsContact: one.fieldType === "phonenumber" || one.type === "phone_number" }] : [];
});
/** For each list field, the words that people see behind the names that a record holds. */
export const wordsBehind = (answer: unknown): Map<string, ReadonlyMap<string, string>> =>
  new Map(expectShape(list, answer).results.map(({ name, options }) => [name, new Map((options ?? []).map(({ value, label }) => [value, label]))]));

/** undefined if the field isn't there. In a list field that takes several, they stand with a semicolon between them. */
export function rawOf(item: unknown, { name, type }: PickedField, words?: ReadonlyMap<string, string>): unknown {
  const parsed = record.safeParse(item);
  if (!parsed.success || !Object.hasOwn(parsed.data.properties, name)) return undefined;
  const value = parsed.data.properties[name] ?? null;
  return type === "choice" && typeof value === "string" ? value.split(";").filter(Boolean).map((one) => words?.get(one) ?? one).join(", ") : value;
}
