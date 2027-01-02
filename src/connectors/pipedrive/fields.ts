// Some of what Groundroot counts has no fixed place in Pipedrive. A company makes
// custom fields for it, so these are the names it looks for, best first. The
// guide lists them too. What isn't found is named on the Connections page.
import type { FieldType, PickedField } from "../sync-rules.ts";
import { named, type Own } from "../own-fields.ts";

const WORDS = ["enum", "set", "varchar", "varchar_auto", "varchar_options", "text"], DAYS = ["date"];
export const WANTED = {
  organizations: {
    segment: { names: ["segment", "customer segment"], types: WORDS },
    website: { names: ["website", "domain", "web site"], types: ["varchar", "varchar_auto", "text"] },
    region: { names: ["region", "territory", "sales region"], types: WORDS },
    contractStart: { names: ["contract start", "contract start date", "contract starts on", "customer since"], types: DAYS },
    renewal: { names: ["renewal date", "renewal", "renews on", "contract end", "contract end date"], types: DAYS },
  },
  persons: {
    source: { names: ["lead source", "source", "original source"], types: WORDS },
    qualified: { names: ["qualified on", "qualified date", "date qualified", "qualified at"], types: DAYS },
    campaign: { names: ["campaign", "utm campaign"], types: WORDS },
  },
  deals: {
    source: { names: ["deal source", "lead source", "source", "original source"], types: WORDS },
    // Pipedrive has a place of its own for why a deal was lost, and none for why it was won.
    wonReason: { names: ["won reason", "win reason", "closed won reason", "reason won"], types: WORDS },
  },
} as const;
/** What an owner can pick. A person, an address, a phone number or a sum with a currency isn't offered. */
const TYPES: Record<string, FieldType> = { varchar: "text", varchar_auto: "text", varchar_options: "text", text: "text", enum: "choice", set: "choice", double: "number", int: "number", date: "date" };
export const ownFields = (all: readonly Field[]): PickedField[] => all.flatMap(({ slug, title, type, custom }) => (custom && TYPES[type] ? [{ name: slug, label: title || slug, type: TYPES[type] }] : []));
export type PipedriveObject = keyof typeof WANTED;

/** `options`: the words behind the numbers that a list field holds. */
export type Field = Own & { custom: boolean; options: ReadonlyMap<string, string> };
export type Found<O extends PipedriveObject> = Record<keyof (typeof WANTED)[O], Field | null>;
/** Which of the company's custom fields holds what. null for what it doesn't have. */
export const findFields = <O extends PipedriveObject>(object: O, all: readonly Field[]): Found<O> => named(WANTED[object], all.filter(({ custom }) => custom)) as Found<O>;
/** A field that every Pipedrive has. */
export const standard = (all: readonly Field[], slug: string): Field | null => all.find((one) => !one.custom && one.slug === slug) ?? null;
