// The recipes people can pick: ours, ours in an owner's words, and ones an
// owner added. An owner's text sits in module_settings, next to the edited
// instruction of each module, under "recipe:" and the recipe's name.
import { eq, exists, like, sql } from "drizzle-orm";
import type { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import type { recipeView } from "../core/api/write.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings } from "../db/schema.ts";
import { recordError } from "../ops/errors.ts";
import { type Recipe, readRecipe, writeRecipe } from "../recipes/format.ts";
import { RECIPES } from "../recipes/index.ts";

defineErrors({
  recipe_taken: { status: 409, what: "There is already a recipe with this title.", next: "Give yours another title, or change the one that is there." },
  recipes_full: { status: 409, what: "You already have 50 recipes of your own, which is the most we keep.", next: "Delete one you don't use, then add this one again." },
  recipe_unreadable: { status: 500, what: "A recipe that someone changed can't be read by this version.", next: "Open Write as an owner and put back the original, or add the recipe again." },
});

export type RecipeView = z.output<typeof recipeView>;
type By = { actorId: string; ipHash: string };
const PREFIX = "recipe:";
const OWN = "own-";
const MOST_OWN = 50;

export async function listRecipes(db: Db): Promise<RecipeView[]> {
  const rows = await db.select({ id: moduleSettings.id, recipe: moduleSettings.recipe }).from(moduleSettings).where(like(moduleSettings.id, `${PREFIX}%`)).orderBy(moduleSettings.id);
  const theirs = new Map<string, Recipe>();
  for (const row of rows) {
    const read = readRecipe(row.recipe ?? "");
    if ("recipe" in read) theirs.set(row.id.slice(PREFIX.length), read.recipe);
    else await recordError(db, "recipe_unreadable", "module:write");
  }
  return [
    ...[...RECIPES].map(([name, recipe]): RecipeView => { const changed = theirs.get(name); return { name, origin: changed ? "changed" : "ours", recipe: changed ?? recipe }; }),
    ...[...theirs].filter(([name]) => name.startsWith(OWN)).map(([name, recipe]): RecipeView => ({ name, origin: "own", recipe })),
  ];
}

export async function findRecipe(db: Db, name: string): Promise<RecipeView> {
  const found = (await listRecipes(db)).find((item) => item.name === name);
  if (!found) throw new AppError("not_found");
  return found;
}

export async function saveRecipe(db: Db, { actorId, ipHash }: By, name: string, recipe: Recipe, add: boolean): Promise<RecipeView> {
  const own = name.startsWith(OWN);
  if (!RECIPES.has(name) && !own) throw new AppError("not_found");
  const row = { id: PREFIX + name, enabled: true, recipe: writeRecipe(recipe) };
  const known = db.select({ id: moduleSettings.id }).from(moduleSettings).where(eq(moduleSettings.id, row.id));
  const [now] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, row.id));
  const view: RecipeView = { name, origin: own ? "own" : "changed", recipe };
  if (now?.recipe === row.recipe) return view; // The same request again.
  await changeIf(db, {
    no_access: isOwner(db, actorId),
    // A change to one that someone has deleted meanwhile must not bring it back unseen.
    ...(add ? { recipe_taken: sql`not ${exists(known)}`, recipes_full: sql`(select count(*) from ${moduleSettings} where ${like(moduleSettings.id, `${PREFIX}${OWN}%`)}) < ${MOST_OWN}` } : own ? { not_found: exists(known) } : {}),
  }, [
    db.insert(moduleSettings).values(row).onConflictDoUpdate({ target: moduleSettings.id, set: { recipe: row.recipe, updatedAt: new Date() } }),
    auditInsert(db, { actorId, action: "recipe.save", targetKind: "recipe", targetId: name, result: "ok", ipHash }),
  ]);
  return view;
}

/** Asking twice changes nothing more and leaves one line in the activity log. */
export async function resetRecipe(db: Db, { actorId, ipHash }: By, name: string): Promise<void> {
  const row = eq(moduleSettings.id, PREFIX + name);
  const [there] = await db.select({ id: moduleSettings.id }).from(moduleSettings).where(row);
  if (!there) return;
  await changeIf(db, { no_access: isOwner(db, actorId) }, [
    db.delete(moduleSettings).where(row),
    auditInsert(db, { actorId, action: "recipe.reset", targetKind: "recipe", targetId: name, result: "ok", ipHash }),
  ]);
}
