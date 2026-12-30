// Finds every folder in src/modules and writes the list the app loads. Folders
// that start with "_" are templates. Adding a module needs no other change.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function readIfThere(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = join(dirname(fileURLToPath(import.meta.url)), "../src/modules");
  const target = join(folder, "index.gen.ts");
  try {
    const text = generateModuleList(folder);
    // Writing only on a change keeps the dev server from reloading forever.
    if (readIfThere(target) !== text) writeFileSync(target, text);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
