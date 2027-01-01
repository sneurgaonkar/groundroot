// In Attio each company makes its own attributes. Some of what Groundroot counts
// has no fixed place there, so these are the names it looks for, best first. The
// guide lists them too. What isn't found is named on the Connections page.
import { named, type Own, type Wanted } from "../own-fields.ts";

const WORDS = ["select", "text", "status"], DAYS = ["date", "timestamp"];

export const WANTED = {
  companies: {
    segment: { names: ["segment", "industry", "categories"], types: WORDS },
    employees: { names: ["employees", "number of employees", "employee count"], types: ["number"] },
  },
  people: {
    source: { names: ["lead source", "source", "original source"], types: WORDS },
    qualified: { names: ["qualified on", "qualified date", "date qualified", "qualified at"], types: DAYS },
    campaign: { names: ["campaign", "utm campaign"], types: WORDS },
  },
  deals: {
    closeDate: { names: ["close date", "expected close date", "estimated close date", "target close date"], types: DAYS },
    source: { names: ["deal source", "lead source", "source", "original source"], types: WORDS },
  },
} as const satisfies Record<string, Record<string, Wanted>>;
export type AttioObject = keyof typeof WANTED;
export type FieldOf<O extends AttioObject> = keyof (typeof WANTED)[O];

export type Attribute = Own & { id: string };
/** Which of the company's own attributes holds what. null for what it doesn't have. */
export const findFields = <O extends AttioObject>(object: O, all: readonly Attribute[]) => named(WANTED[object], all) as Record<FieldOf<O>, Attribute | null>;
