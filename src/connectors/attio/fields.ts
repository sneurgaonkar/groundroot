// In Attio each company makes its own attributes. Some of what Groundroot counts
// has no fixed place there, so these are the names it looks for, best first. The
// guide lists them too. What isn't found is named on the Connections page.
import type { FieldType, PickedField } from "../sync-rules.ts";
import { named, type Own, type Wanted } from "../own-fields.ts";

const WORDS = ["select", "text", "status"], DAYS = ["date", "timestamp"], SOMEONE = ["actor-reference"];

export const WANTED = {
  companies: {
    segment: { names: ["segment", "industry", "categories"], types: WORDS },
    employees: { names: ["employees", "number of employees", "employee count"], types: ["number"] },
    owner: { names: ["owner", "account owner", "company owner", "account manager"], types: SOMEONE },
    region: { names: ["region", "territory", "sales region"], types: WORDS },
    contractStart: { names: ["contract start", "contract start date", "contract starts on", "customer since"], types: DAYS },
    renewal: { names: ["renewal date", "renewal", "renews on", "contract end", "contract end date"], types: DAYS },
  },
  people: {
    source: { names: ["lead source", "source", "original source"], types: WORDS },
    qualified: { names: ["qualified on", "qualified date", "date qualified", "qualified at"], types: DAYS },
    campaign: { names: ["campaign", "utm campaign"], types: WORDS },
    owner: { names: ["owner", "contact owner", "person owner"], types: SOMEONE },
    optedOut: { names: ["opted out", "email opt out", "opted out of email", "unsubscribed", "do not email"], types: ["checkbox"] },
  },
  deals: {
    closeDate: { names: ["close date", "expected close date", "estimated close date", "target close date"], types: DAYS },
    source: { names: ["deal source", "lead source", "source", "original source"], types: WORDS },
    lostReason: { names: ["lost reason", "loss reason", "closed lost reason", "reason lost", "close reason"], types: WORDS },
    wonReason: { names: ["won reason", "win reason", "closed won reason", "reason won", "close reason"], types: WORDS },
  },
} as const satisfies Record<string, Record<string, Wanted>>;
/** What an owner can pick for filters and lists. An address, a phone number, a person or a link to a record isn't offered. */
const TYPES: Record<string, FieldType> = { text: "text", select: "choice", status: "choice", number: "number", rating: "number", currency: "number", checkbox: "yesno", date: "date", timestamp: "date" };
const READ_ANYWAY = ["name", "record_id", "created_at", "stage", "value"];
export const ownFields = (all: readonly Attribute[]): PickedField[] => all.flatMap(({ slug, title, type }) => (TYPES[type] && !READ_ANYWAY.includes(slug) ? [{ name: slug, label: title || slug, type: TYPES[type] }] : []));
export type AttioObject = keyof typeof WANTED;
export type FieldOf<O extends AttioObject> = keyof (typeof WANTED)[O];

export type Attribute = Own & { id: string };
/** Which of the company's own attributes holds what. null for what it doesn't have. */
export const findFields = <O extends AttioObject>(object: O, all: readonly Attribute[]) => named(WANTED[object], all) as Record<FieldOf<O>, Attribute | null>;
