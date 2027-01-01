// Names a release: tag "v<version>" and a GitHub release with its notes.
//   node scripts/release.mjs --check   before a merge to main: is this version ready and new?
//   node scripts/release.mjs           after the merge, and after the live test if there is a production: tag this exact commit
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogSections } from "./changelog.mjs";

/** `tagged` is the commit that already has this version's tag, or null. */
export function planRelease({ version, changelog, commit, tagged }) {
  const section = changelogSections(changelog).find((item) => item.version === version);
  if (!section?.notes) throw new Error(`CHANGELOG.md has no notes for ${version}. Add them under a heading such as "## ${version} - 2027-03-01".`);
  if (!section.released) throw new Error(`CHANGELOG.md still calls ${version} unreleased. Put the date in its heading, such as "## ${version} - 2027-03-01".`);
  if (tagged && tagged !== commit) throw new Error(`Version ${version} is already out, at commit ${tagged.slice(0, 7)}. A tag never moves. Raise the version in package.json, package-lock.json and CHANGELOG.md.`);
  // Before 1.0 everything is an alpha. GitHub then shows the label "Pre-release", and the title says it too.
  const isAlpha = version.startsWith("0.");
  return { tag: `v${version}`, title: `Groundroot ${version}${isAlpha ? " (alpha)" : ""}`, isAlpha, notes: section.notes, isTagged: Boolean(tagged) };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const run = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: "utf8" }).trim();
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  if (lock.version !== version) throw new Error("package.json and package-lock.json name different versions. Run npm install and commit both.");
  const commit = process.env.GITHUB_SHA ?? run("git", "rev-parse", "HEAD");
  const tagged = run("git", "ls-remote", "origin", `refs/tags/v${version}`).split(/\s/)[0] || null;
  const { tag, title, isAlpha, notes, isTagged } = planRelease({ version, changelog: readFileSync(join(root, "CHANGELOG.md"), "utf8"), commit, tagged });
  if (process.argv.includes("--check")) {
    console.log(`Version ${version} has its notes and isn't out yet.`);
    return;
  }
  // GitHub refuses to make a tag that exists, so this can't move one either.
  if (!isTagged) run("gh", "api", "--method", "POST", `repos/${process.env.GITHUB_REPOSITORY}/git/refs`, "-f", `ref=refs/tags/${tag}`, "-f", `sha=${commit}`);
  const releases = JSON.parse(run("gh", "release", "list", "--limit", "1000", "--json", "tagName"));
  if (!releases.some(({ tagName }) => tagName === tag)) run("gh", "release", "create", tag, "--verify-tag", "--title", title, ...(isAlpha ? ["--prerelease"] : []), "--notes", notes);
  console.log(`${tag} names commit ${commit.slice(0, 7)}, and its release page is up.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
