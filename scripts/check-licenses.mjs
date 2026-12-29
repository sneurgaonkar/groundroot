// Checks every package's license. What ships is read from the two real
// bundles, not guessed from package.json: packages such as better-auth pull in
// tools that never reach the app, and Wrangler adds packages nobody listed.
//   node scripts/check-licenses.mjs           checks, and fails if the notices are out of date
//   node scripts/check-licenses.mjs --write   writes THIRD_PARTY_NOTICES.md
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SHIPS = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0"]);

// Tools used only to build or test may also use these. Each package is named,
// so a new one gets looked at by a person. "*" covers a package's builds for
// each kind of computer.
const TOOL_EXCEPTIONS = {
  "@axe-core/playwright": "MPL-2.0",
  "axe-core": "MPL-2.0",
  "lightningcss": "MPL-2.0",
  "lightningcss-*": "MPL-2.0",
  "@speed-highlight/core": "CC0-1.0",
  "tslib": "0BSD",
  // The image library inside Wrangler's local runtime. It never leaves the laptop.
  "@img/sharp-libvips-*": "LGPL-3.0-or-later",
  "@img/sharp-wasm32": "Apache-2.0 AND LGPL-3.0-or-later AND MIT",
  "@img/sharp-win32-*": "Apache-2.0 AND LGPL-3.0-or-later",
};

/** "MIT OR X" needs one allowed license, "MIT AND X" needs all. */
export function isAllowed(expression, allowed = SHIPS) {
  if (typeof expression !== "string" || !expression) return false;
  const plain = expression.replace(/^\((.*)\)$/, "$1");
  if (/[()]/.test(plain)) return false; // Nested ones are rare. A person should read them.
  return plain.split(/\s+OR\s+/).some((option) => option.split(/\s+AND\s+/).every((license) => allowed.has(license.trim())));
}

function exceptionFor(name) {
  if (Object.hasOwn(TOOL_EXCEPTIONS, name)) return TOOL_EXCEPTIONS[name];
  const pattern = Object.keys(TOOL_EXCEPTIONS).find((key) => key.endsWith("*") && name.startsWith(key.slice(0, -1)));
  return pattern && TOOL_EXCEPTIONS[pattern];
}

/** Each package: { name, version, license }. `shipped` holds the names of those in the bundles. */
export function checkLicenses(packages, shipped) {
  const problems = [];
  const known = new Set(packages.map(({ name }) => name));
  for (const name of shipped) if (!known.has(name)) problems.push(`${name} is in the app but not in package-lock.json.`);
  for (const { name, version, license } of packages) {
    if (isAllowed(license)) continue;
    const label = `${name} ${version} (${license || "no license named"})`;
    if (shipped.has(name)) problems.push(`${label} ships in the app. Only MIT, ISC, BSD and Apache-2.0 packages may.`);
    else if (!license || exceptionFor(name) !== license) problems.push(`${label} isn't on the list of allowed build tools in scripts/check-licenses.mjs.`);
  }
  return problems;
}

export function packagesFromLock(lock, root) {
  return Object.entries(lock.packages).filter(([path]) => path !== "").map(([path, entry]) => {
    const manifest = join(root, path, "package.json");
    const installed = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
    return {
      path,
      name: path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length),
      version: entry.version,
      // The installed copy is what ships, so it wins over the lock file.
      license: typeof installed.license === "string" ? installed.license : entry.license,
    };
  });
}

/** "…/node_modules/a/node_modules/@b/c/index.js" gives "node_modules/a/node_modules/@b/c". */
export function packagePath(file) {
  const clean = file.replaceAll("\\", "/").replace(/^\0/, "").split("?")[0];
  const start = clean.indexOf("node_modules/");
  const match = clean.slice(start).match(/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+/);
  return start === -1 || !match ? null : match[0].slice(0, -1);
}

async function bundledFiles(root) {
  const { build } = await import("vite");
  const files = [];
  await build({
    configFile: join(root, "vite.config.ts"),
    root: join(root, "src/web"),
    logLevel: "error",
    plugins: [{ name: "list-files", generateBundle() { files.push(...this.getModuleIds()); } }],
  });
  const out = mkdtempSync(join(tmpdir(), "groundroot-bundle-"));
  try {
    execFileSync(process.execPath, [join(root, "node_modules/wrangler/bin/wrangler.js"), "deploy", "--dry-run", "--env", "", "--outdir", out, "--metafile"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    files.push(...Object.keys(JSON.parse(readFileSync(join(out, "bundle-meta.json"), "utf8")).inputs));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  return files;
}

function licenseText(root, { path, name, license }) {
  const folder = join(root, path);
  const files = readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice)(\.|-|$)/i.test(file)).sort();
  if (files.length > 0) return files.map((file) => readFileSync(join(folder, file), "utf8").replaceAll("\r\n", "\n").trim()).join("\n\n");
  if (license.split(/\s+OR\s+/).includes("Apache-2.0")) return "The package comes without a license file and names Apache-2.0. The full text is at the end of this page.";
  throw new Error(`${name} has no license file. Find its copyright line before it ships.`);
}

export function writeNotices(root, packages) {
  const parts = packages.map((item) => `## ${item.name} ${item.version}\n\nLicense: ${item.license}\n\n\`\`\`\`text\n${licenseText(root, item)}\n\`\`\`\``);
  const apache = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "licenses/Apache-2.0.txt"), "utf8").trim();
  return [
    "# Third-party notices",
    "Groundroot contains code from the packages below. Each keeps its own license. This page is made by `npm run notices`. Don't edit it by hand.",
    ...parts,
    `## Apache License 2.0, full text\n\n\`\`\`\`text\n${apache}\n\`\`\`\``,
  ].join("\n\n") + "\n";
}

export function noticesProblem(path, expected) {
  const current = existsSync(path) ? readFileSync(path, "utf8").replaceAll("\r\n", "\n") : "";
  return current === expected ? null : "THIRD_PARTY_NOTICES.md is out of date. Run npm run notices and commit the result.";
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const packages = packagesFromLock(JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")), root);
  const paths = new Set((await bundledFiles(root)).map(packagePath).filter(Boolean));
  const shipped = packages.filter(({ path }) => paths.has(path));
  const unlisted = [...paths].filter((path) => !packages.some((item) => item.path === path));
  const problems = checkLicenses(packages.filter((item) => !paths.has(item.path)), new Set());
  problems.push(...checkLicenses(shipped, new Set([...shipped.map(({ name }) => name), ...unlisted])));
  if (problems.length === 0) {
    const notices = writeNotices(root, shipped.sort((a, b) => a.path.localeCompare(b.path, "en")));
    const target = join(root, "THIRD_PARTY_NOTICES.md");
    if (process.argv.includes("--write")) writeFileSync(target, notices);
    const stale = noticesProblem(target, notices);
    if (stale) problems.push(stale);
  }
  for (const problem of problems) console.error(`- ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
  else console.log(`Licenses are fine: ${shipped.length} packages ship, ${packages.length - shipped.length} are only used to build or test.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
