import { eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { MODULE } from "./store.ts";

/** The AI's instruction. The owner's edited copy wins over the one that ships. */
export async function loadRecipe(db: Db): Promise<string> {
  const [own] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, MODULE)).limit(1);
  return own?.recipe ?? modules.find((module) => module.manifest.name === MODULE)!.recipe;
}
