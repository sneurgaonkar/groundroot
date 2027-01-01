import { eq } from "drizzle-orm";
import { newestId } from "../brain/facts.ts";
import type { Returns } from "../core/contract.ts";
import type { Db } from "../db/index.ts";
import { facts } from "../db/schema.ts";
import { FOLLOWUP_KEY, onlySample, readFollowupRules } from "../metrics/index.ts";
import { showOwners } from "./people.ts";

/** Who is who in the CRM, and after how many days something counts. */
export async function readSetup({ env, db }: { env: Env; db: Db }): Promise<Returns<"followupSetup">> {
  const [people, rules, [newest]] = await Promise.all([onlySample(db).then((sample) => showOwners({ env, db }, sample)), readFollowupRules({ db }), db.select({ id: facts.id }).from(facts).where(eq(facts.id, newestId(FOLLOWUP_KEY)))]);
  return { ...people, ...rules, ruleFact: newest?.id ?? null };
}
