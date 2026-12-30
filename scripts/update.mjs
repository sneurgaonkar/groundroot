// Brings the newest release into someone's own copy of Groundroot, as a pull
// request they can read first. It runs in their GitHub, from the workflow
// update-from-release.yml.
//
// The Deploy button makes a copy with a history of its own, so Git can't merge.
// Instead, this takes the files of the release as they are and keeps what
// belongs to the installer: their settings in wrangler.jsonc, and files we
// never had. GitHub doesn't let a workflow change workflow files, so those stay
// as they are and the pull request names the ones that differ.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogSections, compareVersions } from "./changelog.mjs";
import { SOURCE_REPO, parseJsonc } from "./config.mjs";
import { UPDATE_BRANCH } from "./deploy.mjs";

const CONFIG = "wrangler.jsonc";
const isWorkflow = (file) => file.startsWith(".github/workflows/");

export class UpdateError extends Error {}

export function newestTag(tags) {
  return tags.filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag)).sort((a, b) => compareVersions(b.slice(1), a.slice(1)))[0] ?? null;
}

// What an installer may have set for their own Worker. The rest is the app's.
const OWNER_SETTINGS = ["account_id", "workers_dev", "preview_urls", "route", "routes", "logpush", "placement", "limits"];
const LISTS = {
  d1_databases: ["database_name", "database_id", "jurisdiction"],
  r2_buckets: ["bucket_name", "jurisdiction"],
  workflows: ["name"],
  vectorize: ["index_name"],
};

/** The new release's settings, with this install's names, IDs and variables. */
export function mergeConfig(theirs, release) {
  const merged = structuredClone(release);
  const renamed = theirs.name !== release.name;
  // A new database or bucket gets the Worker's own name in it. The release's
  // name could already belong to another Groundroot in the same account.
  const own = (name) => (renamed && name.startsWith(`${release.name}-`) ? theirs.name + name.slice(release.name.length) : name);
  merged.name = theirs.name;
  for (const key of OWNER_SETTINGS) if (key in theirs) merged[key] = theirs[key];
  if (theirs.vars) merged.vars = { ...release.vars, ...theirs.vars };

  for (const [key, identity] of Object.entries(LISTS)) {
    const mine = theirs[key] ?? [];
    if (!merged[key] && mine.length === 0) continue;
    merged[key] = (merged[key] ?? []).map((item) => {
      const match = mine.find(({ binding }) => binding === item.binding);
      const kept = Object.fromEntries(identity.filter((field) => match && field in match).map((field) => [field, match[field]]));
      return match ? { ...item, ...kept } : { ...item, [identity[0]]: own(item[identity[0]]) };
    });
    merged[key].push(...mine.filter(({ binding }) => !merged[key].some((item) => item.binding === binding)));
  }

  if (merged.queues) {
    const names = new Map();
    for (const { binding, queue } of release.queues.producers ?? []) {
      names.set(queue, theirs.queues?.producers?.find((item) => item.binding === binding)?.queue ?? own(queue));
    }
    const nameOf = (queue) => names.get(queue) ?? own(queue);
    merged.queues.producers = (release.queues.producers ?? []).map((item) => ({ ...item, queue: nameOf(item.queue) }));
    merged.queues.consumers = (release.queues.consumers ?? []).map((item) => {
      const queue = nameOf(item.queue);
      const failed = theirs.queues?.consumers?.find((mine) => mine.queue === queue)?.dead_letter_queue;
      return { ...item, queue, ...(item.dead_letter_queue && { dead_letter_queue: failed ?? own(item.dead_letter_queue) }) };
    });
  }
  return merged;
}

const CONFIG_NOTE = "// This install's settings. The Update job rewrites this file with each new version\n// and keeps your Worker name, resource names, IDs and variables.\n";

/**
 * Commits the newest release on a new branch in the installer's copy.
 * Returns null when there's nothing newer.
 */
export function prepareUpdate({ folder, source }) {
  const git = (...args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd: folder, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const lines = (...args) => git(...args).split("\n").filter(Boolean);
  if (lines("status", "--porcelain").length > 0) throw new UpdateError("The copy has changes that aren't committed, so the update stopped.");
  const base = git("rev-parse", "HEAD").trim();
  const installed = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version;

  const tags = lines("ls-remote", "--tags", "--refs", source).map((line) => line.split("refs/tags/")[1]);
  const tag = newestTag(tags);
  if (!tag || compareVersions(tag.slice(1), installed) <= 0) return null;
  git("fetch", "--quiet", "--no-tags", source, `+refs/tags/${tag}:refs/groundroot/release`, "+refs/heads/main:refs/groundroot/main");
  const release = git("rev-parse", "refs/groundroot/release^{commit}").trim();
  try {
    git("merge-base", "--is-ancestor", release, "refs/groundroot/main");
  } catch {
    throw new UpdateError(`${tag} isn't on the main branch of Groundroot, so it wasn't installed. Please report it.`);
  }

  // Every file version Groundroot ever had. A file here that isn't among them
  // was changed or added by the installer.
  const known = new Set(lines("rev-list", "--objects", release).map((line) => line.split(" ")[0]));
  const tree = (commit) => new Map(lines("ls-tree", "-r", commit).map((line) => {
    const [info, file] = line.split("\t");
    return [file, info.split(" ")[2]];
  }));
  const now = tree(base);
  const next = tree(release);
  const show = (file) => git("show", `${release}:${file}`);

  const replaced = [];
  const workflows = [];
  const take = [];
  for (const [file, blob] of next) {
    if (now.get(file) === blob || file === CONFIG) continue;
    if (isWorkflow(file)) workflows.push(file);
    else {
      if (now.has(file) && !known.has(now.get(file))) replaced.push(file);
      take.push(file);
    }
  }
  const ours = [...now].filter(([file, blob]) => !next.has(file) && known.has(blob)).map(([file]) => file);
  workflows.push(...ours.filter(isWorkflow));
  const remove = ours.filter((file) => !isWorkflow(file) && file !== CONFIG);

  const branch = `${UPDATE_BRANCH}${tag}`;
  git("checkout", "--quiet", "-B", branch, base);
  // In batches, because a command line has a length limit.
  for (let i = 0; i < take.length; i += 200) git("checkout", release, "--", ...take.slice(i, i + 200));
  for (let i = 0; i < remove.length; i += 200) git("rm", "--quiet", "--", ...remove.slice(i, i + 200));
  const merged = mergeConfig(parseJsonc(readFileSync(join(folder, CONFIG), "utf8")), parseJsonc(show(CONFIG)));
  writeFileSync(join(folder, CONFIG), `${CONFIG_NOTE}${JSON.stringify(merged, null, 2)}\n`);
  git("add", CONFIG);
  git("-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com", "commit", "--quiet", "-m", `Update Groundroot to ${tag}`);
  git("update-ref", "-d", "refs/groundroot/release");
  git("update-ref", "-d", "refs/groundroot/main");

  const notes = changelogSections(show("CHANGELOG.md")).filter(({ version }) => compareVersions(version, installed) > 0 && compareVersions(version, tag.slice(1)) <= 0);
  return { tag, installed, branch, replaced, workflows, notes };
}

const list = (files) => files.map((file) => `- \`${file}\``).join("\n");

export function pullRequestText({ tag, installed, notes, replaced, workflows }) {
  const parts = [
    `This brings your Groundroot from ${installed} to ${tag.slice(1)}. Press **Merge** to install it. Cloudflare then updates your databases, puts the new version live and checks it. If the check fails, it puts the old version back. Your data stays either way.`,
    ...notes.map((section) => `## New in ${section.version}\n\n${section.notes}`),
  ];
  if (replaced.length > 0) parts.push(`## Files you changed yourself\n\nThis update replaces them with our version. If you want to keep your changes, copy them somewhere first.\n\n${list(replaced)}`);
  if (workflows.length > 0) parts.push(`## Files GitHub won't let us update\n\nThese run on GitHub, not in your app. Everything works without them. To get the newest ones, copy each from [this version](https://github.com/${SOURCE_REPO}/tree/${tag}/.github/workflows) by hand, or remove it if it isn't there.\n\n${list(workflows)}`);
  parts.push("If an older Groundroot update is still open, close it. This one includes it.");
  return parts.join("\n\n");
}

/** `gh(...args)` runs GitHub's command line tool and throws with its message. */
export function openPullRequest({ update, repo, gh, push }) {
  const title = `Update Groundroot to ${update.tag}`;
  const earlier = JSON.parse(gh("pr", "list", "--repo", repo, "--head", update.branch, "--state", "all", "--json", "url,state"));
  if (earlier.length > 0) return `The update to ${update.tag} was already offered: ${earlier[0].url}`;
  push(update.branch);
  const body = pullRequestText(update);
  try {
    return `The update to ${update.tag} is ready to read and merge: ${gh("pr", "create", "--repo", repo, "--base", "main", "--head", update.branch, "--title", title, "--body", body).trim()}`;
  } catch (error) {
    if (!/not permitted to create|resource not accessible/i.test(error.message)) throw error;
  }
  // The setting that lets Actions open pull requests is off by default. An
  // issue needs no setting, and one click there opens the pull request.
  const link = `https://github.com/${repo}/compare/main...${update.branch}?expand=1&title=${encodeURIComponent(title)}`;
  const open = JSON.parse(gh("issue", "list", "--repo", repo, "--state", "all", "--limit", "200", "--json", "title,url")).find((issue) => issue.title === title);
  if (open) return `The update to ${update.tag} was already offered: ${open.url}`;
  const how = `**[Open the update](${link})**, press "Create pull request", then "Merge".\n\nTo have this done for you next time, open Settings, Actions, General in this repo and tick "Allow GitHub Actions to create and approve pull requests".`;
  return `The update to ${update.tag} is ready. GitHub didn't let us open a pull request, so we opened an issue with a link instead: ${gh("issue", "create", "--repo", repo, "--title", title, "--body", `${how}\n\n${body}`).trim()}`;
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || repo === SOURCE_REPO) {
    console.log("This is Groundroot's own repo, so there's nothing to update.");
    return;
  }
  const folder = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const update = prepareUpdate({ folder, source: `https://github.com/${SOURCE_REPO}.git` });
  const result = update
    ? openPullRequest({
        update, repo,
        gh: (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
        push: (branch) => execFileSync("git", ["push", "--force", "origin", `HEAD:refs/heads/${branch}`], { cwd: folder, stdio: "inherit" }),
      })
    : "You have the newest version.";
  console.log(result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`::error::The update couldn't be prepared, and nothing in your app changed. ${error.message}`);
    process.exitCode = 1;
  }
}
