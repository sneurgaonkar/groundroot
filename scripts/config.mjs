// Reads wrangler.jsonc. Small on purpose: the repo check runs before any
// package is installed, so it can't use one to read JSON with comments.
import { readFileSync } from "node:fs";

export const SOURCE_REPO = "sneurgaonkar/groundroot";

/** The IDs in the source repo. They point at nothing and must never be deployed. */
export const isPlaceholder = (id) => !id || /^0{8}-0{4}-0{4}-0{4}-0{9}/.test(id);

export function parseJsonc(text) {
  const strings = /"(?:\\.|[^"\\])*"/.source;
  const plain = text
    .replace(new RegExp(`(${strings})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, "g"), (_, string) => string ?? "")
    .replace(new RegExp(`(${strings})|,(?=\\s*[}\\]])`, "g"), (_, string) => string ?? "");
  return JSON.parse(plain);
}

export const readConfig = (path) => parseJsonc(readFileSync(path, "utf8"));

/** The settings one environment runs with. Without a name, that is the top level. */
export function section(config, environment) {
  if (!environment) return config;
  const found = config.env?.[environment];
  if (!found) throw new Error(`wrangler.jsonc has no environment named "${environment}".`);
  return found;
}
