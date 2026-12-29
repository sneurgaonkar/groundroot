// Checks the rules that hold before there is any app code: the project files
// exist, the license is untouched, workflows are safe for forks, and links
// between files work. Uses Node only, with no packages to install.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
  "docs/plan.md",
  ".github/pull_request_template.md",
  ".github/ISSUE_TEMPLATE/bug.yml",
  ".github/ISSUE_TEMPLATE/feature.yml",
  ".github/ISSUE_TEMPLATE/new-connector.yml",
  ".github/ISSUE_TEMPLATE/new-module.yml",
  ".github/workflows/ci.yml",
  ".github/workflows/branch-rules.yml",
];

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
  return problems;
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

function listFiles(root, folder = root) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git" || entry.name === "node_modules") return [];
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
  }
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
