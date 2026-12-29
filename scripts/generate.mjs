// Finds every folder in src/modules and writes the list the app loads. Folders
// that start with "_" are templates. Adding a module needs no other change.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MODULE_FILES = ["module.json", "job.ts", "recipe.md", "output.ts", "Screen.tsx"];

export function generateModuleList(folder) {
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`src/modules/${name}: use small letters, digits and "-" in a module's folder name.`);
    const missing = MODULE_FILES.filter((file) => !existsSync(join(folder, name, file)));
    if (missing.length > 0) throw new Error(`src/modules/${name} is missing ${missing.join(", ")}. See docs/write-a-module.md.`);
    const manifest = JSON.parse(readFileSync(join(folder, name, "module.json"), "utf8"));
    if (manifest.name !== name) throw new Error(`src/modules/${name}/module.json: "name" must be "${name}".`);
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = join(dirname(fileURLToPath(import.meta.url)), "../src/modules");
  const target = join(folder, "index.gen.ts");
  const text = generateModuleList(folder);
  // Writing only on a change keeps the dev server from reloading forever.
  if (!existsSync(target) || readFileSync(target, "utf8") !== text) writeFileSync(target, text);
}
