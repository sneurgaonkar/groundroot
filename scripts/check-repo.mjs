// Checks the rules a machine can check without running the app: the project
// files exist, the license is untouched, workflows are safe for forks, links
// work, no two environments share anything, and the database and folder rules
// in CLAUDE.md hold. Uses Node only, with no packages to install.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogSections } from "./changelog.mjs";
import { isPlaceholder, parseJsonc } from "./config.mjs";
import { MODULE_FILES } from "./generate.mjs";

const LICENSE_SHA256 =
  "47cca3f486ac16c622d163ddae63671c4dc1d6e75988a9c8151d45cf353a2fdd";

export const REQUIRED_FILES = [
  "LICENSE",
  "README.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "SUPPORT.md",
  "CLAUDE.md",
  "AGENTS.md",
  "CHANGELOG.md",
  "THIRD_PARTY_NOTICES.md",
  "docs/plan.md",
  "docs/install.md",
  "docs/upgrade.md",
  "docs/restore.md",
  "docs/privacy.md",
  "docs/threat-model.md",
  "docs/runbook.md",
  "package.json",
  "wrangler.jsonc",
  "test/removed-columns.json",
  ".github/pull_request_template.md",
  ".github/ISSUE_TEMPLATE/bug.yml",
  ".github/ISSUE_TEMPLATE/feature.yml",
  ".github/ISSUE_TEMPLATE/new-connector.yml",
  ".github/ISSUE_TEMPLATE/new-module.yml",
  ".github/workflows/ci.yml",
  ".github/workflows/branch-rules.yml",
  ".github/workflows/codeql.yml",
  ".github/workflows/deploy-staging.yml",
  ".github/workflows/deploy-production.yml",
  ".github/workflows/update-from-release.yml",
];

// Settings that name something in Cloudflare that belongs to one environment.
const RESOURCE_KEYS = {
  database_name: "database name", database_id: "database ID", preview_database_id: "database ID",
  bucket_name: "bucket", preview_bucket_name: "bucket",
  queue: "queue", dead_letter_queue: "queue",
  id: "ID", preview_id: "ID", namespace_id: "namespace", index_name: "search index", dataset: "dataset",
};
// Wrangler doesn't pass these on to a named environment, so each must be repeated there.
const NOT_INHERITED = [
  "vars", "d1_databases", "r2_buckets", "queues", "workflows", "kv_namespaces", "durable_objects", "vectorize",
  "hyperdrive", "ai", "browser", "images", "services", "analytics_engine_datasets", "send_email", "secrets_store_secrets", "ratelimits",
];
// We connect to each tool ourselves. The name of the service that early
// versions used is still a value in the "sources" table, so these two lines
// must know it, and no other line may.
const RETIRED = /corsair/i;
const RETIRED_LINES = {
  "src/db/schema.ts": 'route: text("route", { enum: ["corsair", "direct", "csv", "sample"] }).notNull(),',
  "src/connectors/settings.ts": 'export const RETIRED_ROUTE = "corsair" satisfies SourceRow["route"];',
};

export function checkWorkflow(name, text) {
  const problems = [];
  const lines = text.split(/\r?\n/).map((line) => line.replace(/(^|\s)#.*$/, ""));
  for (const line of lines) {
    if (/\b(pull_request_target|workflow_run)\b/.test(line)) {
      problems.push(`${name}: pull_request_target and workflow_run can give outside code access to secrets. Use pull_request.`);
    }
    const uses = line.match(/^\s*(?:-\s*)?uses:\s*["']?([^"'\s]+)/);
    if (uses && !uses[1].startsWith("./") && !/@[0-9a-f]{40}$/.test(uses[1])) {
      problems.push(`${name}: "${uses[1]}" must be locked to a full commit ID.`);
    }
    if (name.endsWith("/ci.yml") && /\$\{\{.*\bsecrets\b|^\s*secrets\s*:/.test(line)) {
      problems.push(`${name}: CI must run without secrets, so that it works for forks.`);
    }
  }
  if (name.endsWith("/ci.yml")) problems.push(...checkRequiredJob(name, lines));
  return problems;
}

/** GitHub's branch rules wait for one job, "ci". So it must wait for all the others. */
function checkRequiredJob(name, lines) {
  const jobs = lines.slice(lines.indexOf("jobs:")).flatMap((line) => line.match(/^  ([\w-]+):\s*$/)?.[1] ?? []);
  const needs = lines.map((line) => line.match(/^    needs: \[(.*)\]\s*$/)).find(Boolean)?.[1].split(/,\s*/) ?? [];
  if (!jobs.includes("ci")) return [`${name}: the job "ci" is missing. GitHub's branch rules need it by that name.`];
  return jobs.filter((job) => job !== "ci" && !needs.includes(job)).map((job) => `${name}: the job "ci" must also wait for "${job}".`);
}

export function findBrokenLinks(root, file, text) {
  const problems = [];
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
  for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) continue;
    const path = resolve(root, dirname(file), decodeURIComponent(target.split("#")[0]));
    if (!existsSync(path)) problems.push(`${file}: the link to "${target}" goes nowhere.`);
  }
  return problems;
}

function resources(settings) {
  const found = [];
  const add = (kind, value) => found.push({ kind, value });
  const walk = (value) => {
    for (const [key, item] of Object.entries(value)) {
      if (item && typeof item === "object") walk(item);
      else if (typeof item === "string" && Object.hasOwn(RESOURCE_KEYS, key)) add(RESOURCE_KEYS[key], item);
    }
  };
  const { env: _env, vars: _vars, workflows = [], name, ...rest } = settings;
  walk(rest);
  if (name) add("Worker name", name);
  for (const workflow of workflows) add("workflow", workflow.name);
  return found;
}

function bindingNames(settings, key) {
  const value = settings[key];
  if (value === undefined) return [];
  if (key === "vars") return Object.keys(value);
  const names = [];
  const walk = (item) => {
    if (!item || typeof item !== "object") return;
    if (typeof item.binding === "string") names.push(item.binding);
    else if (typeof item.name === "string") names.push(item.name);
    Object.values(item).forEach(walk);
  };
  walk(value);
  if (key === "queues") names.push(...(value.consumers ?? []).map((_, i) => `queue consumer ${i + 1}`));
  return names;
}

export function checkConfig(config) {
  const problems = [];
  const environments = [["the top level", config], ...Object.entries(config.env ?? {})];
  if (!config.env?.staging) problems.push("wrangler.jsonc: env.staging is missing.");
  const owners = new Map();
  for (const [name, settings] of environments) {
    if (!settings.name) problems.push(`wrangler.jsonc: ${name} needs its own "name".`);
    for (const { kind, value } of resources(settings)) {
      const key = `${kind} ${value}`;
      const owner = owners.get(key);
      if (owner && owner !== name) problems.push(`wrangler.jsonc: ${owner} and ${name} share the ${kind} "${value}". Give each environment its own.`);
      owners.set(key, name);
    }
    for (const database of settings.d1_databases ?? []) {
      if (!isPlaceholder(database.database_id)) problems.push(`wrangler.jsonc: ${name} holds a real database ID for ${database.binding}. Put the placeholder back. The deploy script finds the real one.`);
    }
    for (const key of NOT_INHERITED) {
      const here = new Set(bindingNames(settings, key));
      for (const binding of bindingNames(config, key)) {
        if (!here.has(binding)) problems.push(`wrangler.jsonc: "${binding}" is in ${key} at the top level but not in ${name}. Wrangler doesn't pass it on.`);
      }
    }
  }
  return problems;
}

export function checkMigration(file, text) {
  const problems = [];
  const sql = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  if (!file.startsWith("migrations-search/") && /\bcreate\s+virtual\s+table\b/i.test(sql)) {
    problems.push(`${file}: search tables can't be backed up with the main database. Put them in migrations-search.`);
  }
  // Split at ";", the BEGIN of a trigger is never at the start of a statement.
  if (sql.split(";").some((statement) => /^\s*(begin|commit|rollback|savepoint|release)\b/i.test(statement))) {
    problems.push(`${file}: D1 refuses transactions. Leave out BEGIN and COMMIT.`);
  }
  return problems;
}

export function checkRetiredName(file, text) {
  return text.split(/\r?\n/).flatMap((line, i) => {
    if (!RETIRED.test(line) || line.trim() === RETIRED_LINES[file]) return [];
    return [`${file}:${i + 1}: names the connection service of early versions. Connect to the tool itself, or use RETIRED_ROUTE from src/connectors/settings.ts.`];
  });
}

/** Something may be removed only two releases after the last one that used it. */
export function checkRemovals(removed, changelog, version) {
  const releases = changelogSections(changelog).map((section) => section.version);
  const now = releases.indexOf(version);
  return removed.flatMap(({ table, column, lastUsedIn }) => {
    const what = column ? `${table}.${column}` : table;
    const last = releases.indexOf(lastUsedIn);
    if (last === -1) return [`test/removed-columns.json: "${lastUsedIn}", the last release that used ${what}, isn't in CHANGELOG.md.`];
    if (last - now < 2) return [`test/removed-columns.json: ${what} was last used in ${lastUsedIn}. Wait two releases before removing it.`];
    return [];
  });
}

export function checkModules(root) {
  const folder = join(root, "src/modules");
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap(({ name }) =>
    MODULE_FILES.filter((file) => !existsSync(join(folder, name, file))).map((file) => `src/modules/${name}: ${file} is missing. Every module has the same five files.`));
}

function listFiles(root, folder = root) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if ([".git", ".wrangler", "node_modules", "dist"].includes(entry.name)) return [];
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return listFiles(root, path);
    return [relative(root, path).replaceAll("\\", "/")];
  });
}

export function checkRepo(root) {
  const problems = REQUIRED_FILES.filter((file) => !existsSync(join(root, file)))
    .map((file) => `${file} is missing.`);
  const read = (file) => readFileSync(join(root, file), "utf8");

  if (existsSync(join(root, "LICENSE"))) {
    // Windows may check files out with CRLF line endings. That isn't an edit.
    const text = read("LICENSE").replaceAll("\r\n", "\n");
    if (createHash("sha256").update(text).digest("hex") !== LICENSE_SHA256) {
      problems.push("LICENSE was changed. Put the original back.");
    }
  }
  for (const file of listFiles(root)) {
    if (/^\.github\/workflows\/.+\.ya?ml$/.test(file)) {
      problems.push(...checkWorkflow(file, read(file)));
    }
    if (file.endsWith(".md")) problems.push(...findBrokenLinks(root, file, read(file)));
    if (/^migrations(-search)?\/.+\.sql$/.test(file)) problems.push(...checkMigration(file, read(file)));
    if (/^(src|sample|test)\/|^(package(-lock)?\.json|wrangler\.jsonc)$/.test(file)) problems.push(...checkRetiredName(file, read(file)));
  }
  const has = (file) => existsSync(join(root, file));
  if (has("wrangler.jsonc")) problems.push(...checkConfig(parseJsonc(read("wrangler.jsonc"))));
  if (has("test/removed-columns.json") && has("CHANGELOG.md") && has("package.json")) {
    problems.push(...checkRemovals(JSON.parse(read("test/removed-columns.json")), read("CHANGELOG.md"), JSON.parse(read("package.json")).version));
  }
  problems.push(...checkModules(root));
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkRepo(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  for (const problem of problems) console.error(`- ${problem}`);
  if (problems.length > 0) {
    console.error(`\nThe repo check found ${problems.length} problem(s). Fix them and run it again.`);
    process.exitCode = 1;
  } else {
    console.log("The repo check passed.");
  }
}
