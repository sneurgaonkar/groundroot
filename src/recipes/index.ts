// The recipes that ship with the app, read once. scripts/generate.mjs finds the files and stops the build if one is wrong.
import { type Recipe, readRecipe } from "./format.ts";
import { recipeFiles } from "./index.gen.ts";

export const RECIPES: ReadonlyMap<string, Recipe> = new Map(Object.entries(recipeFiles).map(([name, file]) => {
  const read = readRecipe(file);
  if ("problems" in read) throw new Error(`src/recipes/${name}.md: ${read.problems.join(" ")}`);
  return [name, read.recipe];
}));
