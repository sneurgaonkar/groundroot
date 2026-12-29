// The approved facts, and the only ways to change them.
import type { Db } from "../db/index.ts";
import type { FACT_TYPES, facts, Json } from "../db/schema.ts";
import { AppError } from "../core/errors.ts";

export type Fact = typeof facts.$inferSelect;
export type FactType = (typeof FACT_TYPES)[number];
export type FactSource = { kind: "person" | "website" | "document" | "call" | "import"; ref: string; quote?: string };

/** Approved facts, newest version only. `questioned` is true while an open decision is about it. */
export async function readFacts(_db: Db, _filter: { types?: readonly FactType[]; keys?: readonly string[]; search?: string }): Promise<(Fact & { questioned: boolean })[]> {
  throw new AppError("not_found");
}
/**
 * Adds a draft. It is the only thing code or AI may do: there is no option, here
 * or below, to add an approved fact. Approval needs a signed-in person.
 */
export async function proposeFact(_db: Db, _draft: { key: string; type: FactType; statement: string; value?: Json; sources: FactSource[] }): Promise<string> {
  throw new AppError("not_found");
}
/** Opens a question for a person, once per `about`, however often it is noticed. */
export async function openDecision(_db: Db, _decision: { kind: string; about: string; question: string; optionA: Json; optionB: Json; evidence: Json }): Promise<void> {
  throw new AppError("not_found");
}
