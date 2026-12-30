// Finds every folder in src/modules and every recipe in src/recipes, and writes
// the lists the app loads. Names that start with "_" are templates. Adding a
// module or a recipe needs no other change.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MODULE_FILES = ["module.json", "job.ts", "recipe.md", "output.ts", "Screen.tsx"];

// The same lists as src/core/module.ts and src/db/schema.ts, checked by the test.
export const DATA_KINDS = ["companies", "leads", "deals", "daily_metrics", "calls", "meetings", "campaigns", "facts"];
export const ROLES = ["owner", "editor", "reader"];
export const MENU_GROUPS = ["main", "work", "setup"];
const LONGEST_NOTE = 30;

/** Says what is wrong with a module.json, in words that say how to fix it. */
export function checkManifest(manifest, name) {
  const isText = (value) => typeof value === "string" && value.trim() !== "";
  const { menu = {} } = manifest;
  const isMenu = typeof menu === "object" && menu !== null && !Array.isArray(menu) && Object.keys(menu).every((key) => ["group", "note"].includes(key));
  const only = (list, value) => Array.isArray(value) && value.every((item) => list.includes(item));
  return [
    manifest.name !== name && `"name" must be "${name}", the same as its folder.`,
    !isText(manifest.title) && `"title" must be the page's name.`,
    !isText(manifest.description) && `"description" must be one sentence.`,
    ![1, 2, 3, 4].includes(manifest.release) && `"release" must be 1, 2, 3 or 4.`,
    !(only(ROLES, manifest.roles) && manifest.roles.length > 0) && `"roles" must list at least one of: ${ROLES.join(", ")}.`,
    !only(DATA_KINDS, manifest.needs) && `"needs" may only list: ${DATA_KINDS.join(", ")}. Use [] if it needs nothing.`,
    manifest.showsWith !== undefined && !(only(DATA_KINDS, manifest.showsWith) && manifest.showsWith.length > 0) && `"showsWith" may only list: ${DATA_KINDS.join(", ")}. Leave it out if the page doesn't wait for data.`,
    typeof manifest.enabledByDefault !== "boolean" && `"enabledByDefault" must be true or false.`,
    typeof manifest.order !== "number" && `"order" must be a number. Smaller ones come first in the menu.`,
    !isMenu && `"menu" may only have "group" and "note". Leave it out if the page needs neither.`,
    isMenu && menu.group !== undefined && !MENU_GROUPS.includes(menu.group) && `"group" in "menu" must be one of: ${MENU_GROUPS.join(", ")}. Without it, the page is in "main".`,
    isMenu && menu.note !== undefined && !(isText(menu.note) && menu.note.length <= LONGEST_NOTE) && `"note" in "menu" must be ${LONGEST_NOTE} characters or fewer.`,
  ].filter(Boolean);
}

function readManifest(file, name) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`src/modules/${name}/module.json isn't valid JSON: ${error.message}`);
  }
  const problems = checkManifest(manifest, name);
  if (problems.length > 0) throw new Error(`src/modules/${name}/module.json:\n- ${problems.join("\n- ")}`);
}

export function generateModuleList(folder) {
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`src/modules/${name}: use small letters, digits and "-" in a module's folder name.`);
    const missing = MODULE_FILES.filter((file) => !existsSync(join(folder, name, file)));
    if (missing.length > 0) throw new Error(`src/modules/${name} is missing ${missing.join(", ")}. See docs/write-a-module.md.`);
    readManifest(join(folder, name, "module.json"), name);
  }
  const imports = names.map((name, i) => [
    `import manifest${i} from "./${name}/module.json";`,
    `import { job as job${i} } from "./${name}/job.ts";`,
    `import { output as output${i} } from "./${name}/output.ts";`,
  ].join("\n"));
  const items = names.map((name, i) =>
    `  { manifest: manifest${i} as ModuleManifest, job: job${i} as ModuleJob<unknown>, output: output${i}, recipe: ${JSON.stringify(readFileSync(join(folder, name, "recipe.md"), "utf8"))} },`);
  return [
    "// Made by scripts/generate.mjs. Don't edit.",
    `import type { LoadedModule${names.length ? ", ModuleJob, ModuleManifest" : ""} } from "../core/module.ts";`,
    ...imports,
    "",
    "export const modules: LoadedModule[] = [",
    ...items,
    "];",
    "",
  ].join("\n");
}

/** The words of every recipe. What is in them is checked by checkRecipes(). */
export function generateRecipeList(folder) {
  const files = readdirSync(folder).filter((file) => file.endsWith(".md") && !file.startsWith("_")).sort();
  for (const file of files) if (!/^[a-z][a-z0-9-]*\.md$/.test(file)) throw new Error(`src/recipes/${file}: use small letters, digits and "-" in a recipe's file name.`);
  const items = files.map((file) => `  ${JSON.stringify(file.slice(0, -3))}: ${JSON.stringify(readFileSync(join(folder, file), "utf8"))},`);
  return ["// Made by scripts/generate.mjs. Don't edit.", "export const recipeFiles: Record<string, string> = {", ...items, "};", ""].join("\n");
}

// The app's own check, src/recipes/format.ts, on the list that was just made. It is TypeScript, which Node 22 reads only with a flag.
const CHECK = `
const [format, list] = process.argv.slice(1);
const { readRecipe } = await import(format);
const { recipeFiles } = await import(list);
for (const [name, file] of Object.entries(recipeFiles)) {
  const read = readRecipe(file);
  if ("problems" in read) { console.error("src/recipes/" + name + ".md:\\n- " + read.problems.join("\\n- ")); process.exitCode = 1; }
}`;
export function checkRecipes(folder) {
  const { status, stderr } = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--input-type=module", "-e", CHECK, ...["format.ts", "index.gen.ts"].map((file) => pathToFileURL(join(folder, file)).href)], { encoding: "utf8" });
  if (status !== 0) throw new Error(`${stderr.trim()}\nSee docs/write-a-recipe.md.`);
}

function readIfThere(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = join(dirname(fileURLToPath(import.meta.url)), "../src");
  // Writing only on a change keeps the dev server from reloading forever.
  const write = (target, text) => { if (readIfThere(target) !== text) writeFileSync(target, text); };
  try {
    write(join(source, "modules/index.gen.ts"), generateModuleList(join(source, "modules")));
    const recipes = join(source, "recipes");
    write(join(recipes, "index.gen.ts"), generateRecipeList(recipes));
    checkRecipes(recipes);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
