// Reads the approved facts straight from the table. Tests use it so that they
// check Ask alone. The evals use it only while the Brain's own readFacts isn't
// there, and the report says so.
import { eq } from "drizzle-orm";
import type { Doors } from "../src/ask/lookups.ts";
import { facts } from "../src/db/schema.ts";

export const readFactsPlainly: Doors["readFacts"] = async (db, { types }) =>
  (await db.select().from(facts).where(eq(facts.status, "approved"))).filter((fact) => !types || types.includes(fact.type)).map((fact) => ({ ...fact, questioned: false }));
