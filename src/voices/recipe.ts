import { eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";

/** What the AI is told about picking quotes. The owner's edited copy wins over the one that ships. */
export async function voicesRecipe(db: Db): Promise<string> {
  const [own] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, "voices")).limit(1);
  if (own?.recipe != null) return own.recipe;
  // Loaded only now: the list imports every job, and the voices job imports this file.
  const { modules } = await import("../modules/index.gen.ts");
  return modules.find((module) => module.manifest.name === "voices")!.recipe;
}
