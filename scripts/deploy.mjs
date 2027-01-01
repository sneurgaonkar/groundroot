// Puts Groundroot live, for a first install, an upgrade and the maintainer's
// staging and production alike. In order: build, find the databases, note the
// restore point, change the databases, deploy, check the live app, and put the
// previous version back if the check fails. Nothing here ever deletes data.
//   npm run deploy
//   npm run deploy -- --env staging --smoke
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addressState, cleanHost, isApp } from "./address.mjs";
import { isPlaceholder, readConfig, section } from "./config.mjs";
import { smoke } from "./smoke.mjs";

/** Holds real database IDs for the length of one deploy. Git ignores it. */
const TEMPORARY_CONFIG = "wrangler.deploy.jsonc";
/** The shortest value the app accepts for each. With a shorter one it runs, but nobody can set it up. */
const SECRETS = { SETUP_CODE: 12, ENCRYPTION_SECRET: 32 };
/** The shape of the index for the search by meaning. It has to fit MEANING in src/ai/models.ts, and a test compares the two. */
export const VECTORS = { dimensions: 256, metric: "cosine" };
export const UPDATE_BRANCH = "groundroot-update/";

/** The alert that the owner sees on Home, and in Slack if that is connected. Both are safe to repeat. */
export const UPGRADE_FAILED = "INSERT INTO alerts (id, kind, subject, opened_at) VALUES (lower(hex(randomblob(16))), 'upgrade_failed', '', CAST(unixepoch('subsec') * 1000 AS INTEGER)) ON CONFLICT DO NOTHING";
export const UPGRADE_WORKED = "UPDATE alerts SET closed_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE kind = 'upgrade_failed' AND closed_at IS NULL";

/** What happened, then what to do next. Shown as it is, without a stack trace. */
export class DeployError extends Error {}

/** Turns the errors an installer is likely to meet into something they can act on. */
export function explain(output) {
  if (/enable R2|code: 10042\b/i.test(output)) {
    return "File storage (R2) isn't turned on in your Cloudflare account. In Cloudflare, open R2, turn it on, then run this again. It's free up to 10 GB, but Cloudflare asks for a payment method.";
  }
  if (/code: (10000|7403|9109)\b|authentication error|not authorized|not have permission|\b403 Forbidden/i.test(output)) {
    return "Cloudflare refused, because the key used for this deploy isn't allowed to do that. In Cloudflare, open My Profile, then API Tokens, and edit the token this Worker's builds use. Add these under Account: Workers Scripts (Edit), D1 (Edit), Queues (Edit), Workers R2 Storage (Edit) and, for the search by meaning, Vectorize (Edit). For an address of your own, add under Zone: Workers Routes (Edit) and Zone (Read). Save it, then run the deploy again.";
  }
  if (/CLOUDFLARE_API_TOKEN|not logged in|code: 10001\b/i.test(output)) {
    return "There's no Cloudflare key for this deploy. Run it from Cloudflare's builds, or sign in first with: npx wrangler login";
  }
  if (/workers\.dev subdomain|code: 10063\b/i.test(output)) {
    return "Your Cloudflare account has no workers.dev address yet. In Cloudflare, open Workers & Pages once and choose one, then run this again.";
  }
  // Colors are left out, and so is everything before the error itself.
  const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
  const lines = plain.slice(Math.max(plain.lastIndexOf("[ERROR]"), 0)).split("\n").filter((line) => line.trim() && !/logs were written to|think this is a bug/i.test(line));
  return `Cloudflare's tool said:\n${lines.slice(-12).join("\n")}`;
}

/** Wrangler can print a notice before its JSON. */
function parseJson(output) {
  const start = output.search(/^[[{]/m);
  return JSON.parse(start === -1 ? "" : output.slice(start));
}

/** The address in Wrangler's own list of what it connected, such as "https://x.y.workers.dev" or "hub.example.com (custom domain)". */
export function liveAddress(targets) {
  const hosts = targets.map((target) => target.replace(/^https?:\/\//, "").split(" ")[0].replace(/\/\*?$/, "")).filter((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host));
  const host = hosts.find((name) => name.endsWith(".workers.dev")) ?? hosts[0];
  return host ? `https://${host}` : null;
}

/** Cloudflare Access sends visitors to a sign-in page of its own. */
function leadsToAccess(response, url) {
  const location = response.headers.get("location");
  return location !== null && URL.canParse(location, url) && new URL(location, url).hostname.endsWith(".cloudflareaccess.com");
}

/**
 * Needs three good answers in a row, because right after a deploy some of
 * Cloudflare's machines may still run the version before.
 */
export async function checkHealth({ url, version, fetch, sleep, tries, inARow = 3 }) {
  let good = 0;
  let reason = "It never answered.";
  for (let i = 0; i < tries && good < inARow; i++) {
    if (i > 0) await sleep(5_000);
    try {
      const response = await fetch(`${url}/healthz`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
      if (leadsToAccess(response, url)) return { ok: false, behindAccess: true };
      const body = await response.json().catch(() => null);
      if (response.ok && body?.ok === true && (version === undefined || body.version === version)) good += 1;
      else {
        good = 0;
        if (body?.error?.what) reason = `It said: ${body.error.what} ${body.error.next}`;
        else if (response.ok && body?.ok === true) reason = `It still answers as version ${body.version}, not ${version}.`;
        else reason = `It answered with status ${response.status}.`;
      }
    } catch (error) {
      good = 0;
      reason = `It didn't answer (${error.name}).`;
    }
  }
  return { ok: good >= inARow, reason };
}

/**
 * `run(command, args, { env, quiet })` answers { code, output, stdout }. Everything that
 * touches the outside comes in as a parameter, so the tests can play each failure.
 */
export async function deploy({ root, environment = "", withSmoke = false, secrets = {}, /** An address of their own, beside the free one. */ domain = null, /** A person said yes to taking over an address that is in use. */ mayReplace = false, resolver, run, fetch, sleep, say }) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const config = readConfig(join(root, "wrangler.jsonc"));
  const settings = section(config, environment);
  let configFile = join(root, "wrangler.jsonc");
  const scratch = mkdtempSync(join(tmpdir(), "groundroot-deploy-"));
  const outputFile = join(scratch, "wrangler.ndjson");

  const wrangler = (args, { quiet = false, env } = {}) => run("wrangler", [...args, "--config", configFile, "--env", environment], { quiet, env: { WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", ...env } });
  // Quiet is for questions to Cloudflare, and for steps that may fail harmlessly.
  const quiet = { quiet: true };
  const must = async (args, what, options) => {
    const result = await wrangler(args, options);
    if (result.code !== 0) throw new DeployError(`${what}\n${explain(result.output)}`);
    return result;
  };

  /** The version that has all or most of the traffic now, or null on a first install. */
  async function liveVersion() {
    const listed = await wrangler(["deployments", "list", "--json"], quiet);
    if (listed.code !== 0) {
      if (/does not exist|code: 10007\b/i.test(listed.output)) return null;
      throw new DeployError(`We couldn't see which version runs now, so we stopped. Nothing changed.\n${explain(listed.output)}`);
    }
    const newest = parseJson(listed.stdout).sort((a, b) => a.created_on.localeCompare(b.created_on)).at(-1);
    const id = newest?.versions.toSorted((a, b) => b.percentage - a.percentage)[0]?.version_id;
    if (!id) return null;
    const { stdout } = await must(["versions", "view", id, "--json"], "We couldn't read the version that runs now, so we stopped. Nothing changed.", quiet);
    const bindings = parseJson(stdout).resources?.bindings ?? [];
    return {
      id,
      // The Deploy button first makes an empty Worker. Going back to that helps nobody.
      isGroundroot: bindings.some((binding) => binding.name === "DB"),
      secrets: bindings.filter((binding) => binding.type === "secret_text").map((binding) => binding.name),
    };
  }

  /** The source repo has placeholder IDs. Find each database by name, or make it. */
  async function resolveDatabases() {
    const missing = settings.d1_databases.filter((database) => isPlaceholder(database.database_id));
    if (missing.length === 0) return;
    const listDatabases = async () => parseJson((await must(["d1", "list", "--json"], "We couldn't list your databases, so we stopped. Nothing changed.", quiet)).stdout);
    let existing = await listDatabases();
    for (const { database_name: name } of missing) {
      if (existing.some((database) => database.name === name)) continue;
      say(`Making the database ${name}.`);
      await must(["d1", "create", name, "--update-config=false"], `The database ${name} couldn't be made, so we stopped. The app wasn't touched.`);
      existing = await listDatabases();
    }
    for (const database of missing) {
      database.database_id = existing.find(({ name }) => name === database.database_name)?.uuid;
      if (isPlaceholder(database.database_id)) throw new DeployError(`We couldn't find the ID of the database ${database.database_name}, so we stopped. Run the deploy again.`);
    }
    useChangedConfig();
  }

  function useChangedConfig() {
    configFile = join(root, TEMPORARY_CONFIG);
    writeFileSync(configFile, JSON.stringify(config, null, 2));
  }

  /**
   * Cloudflare doesn't make this index during a deploy, and refuses a deploy
   * that names a missing one. So it is made here. The app also works without
   * it, by word search, so no trouble with it ever stops a deploy.
   */
  async function prepareVectors() {
    if (!settings.vectorize) return;
    const usable = [];
    for (const binding of settings.vectorize) {
      // Someone, or the Deploy button, may have made one with that name in another shape. It can't be changed, so ours goes beside it.
      for (const name of [binding.index_name, `${binding.index_name}-${VECTORS.dimensions}`]) {
        const state = await vectorIndex(name);
        if (state === "ready") usable.push({ ...binding, index_name: name });
        if (state !== "other") break;
      }
    }
    if (usable.length < settings.vectorize.length) {
      say("The search by meaning isn't set up, so this version searches calls by word only. Everything else works. To add it, allow Vectorize (Edit) on the token this deploy uses, then run the deploy again.");
    }
    if (JSON.stringify(usable) === JSON.stringify(settings.vectorize)) return;
    settings.vectorize = usable;
    useChangedConfig();
  }

  /** "ready", "other" when its shape doesn't fit, or "missing" when it can't be made. */
  async function vectorIndex(name) {
    const look = async () => {
      const seen = await wrangler(["vectorize", "get", name, "--json"], quiet);
      if (seen.code !== 0) return null;
      try {
        return parseJson(seen.stdout).config ?? null;
      } catch {
        return null; // not an answer we can read, which is the same as none
      }
    };
    let shape = await look();
    if (!shape) {
      say(`Making the search index ${name}.`);
      await wrangler(["vectorize", "create", name, `--dimensions=${VECTORS.dimensions}`, `--metric=${VECTORS.metric}`, "--update-config=false"], quiet);
      shape = await look();
    }
    if (!shape) return "missing";
    return shape.dimensions === VECTORS.dimensions && shape.metric === VECTORS.metric ? "ready" : "other";
  }

  /** Only for secrets the Worker doesn't have yet, so a deploy can never swap the encryption password. */
  const secretsToSend = (previous) => Object.keys(SECRETS).filter((name) => secrets[name] && !previous?.secrets.includes(name));

  function secretsArguments(previous) {
    const missing = secretsToSend(previous);
    if (missing.length === 0) return [];
    const file = join(scratch, "secrets.json");
    writeFileSync(file, JSON.stringify(Object.fromEntries(missing.map((name) => [name, secrets[name]]))), { mode: 0o600 });
    return ["--secrets-file", file];
  }

  /** Puts the previous version back and says, truthfully, how that went. */
  async function goBack(previous, url, why) {
    const kept = "Your data was not touched and nothing was deleted.";
    if (!previous?.isGroundroot) {
      return new DeployError(`${why}\nThis is a first install, so there is no earlier version to go back to. ${kept} Fix what it says above, then run the deploy again.`);
    }
    say("The new version isn't healthy. Putting the previous one back.");
    const result = await wrangler(["rollback", previous.id, "--yes", "--message", `Groundroot ${version} failed its health check`]);
    if (result.code !== 0) {
      return new DeployError(`${why}\nPutting the previous version back failed too, so the app may be down. ${kept}\nIn Cloudflare, open this Worker, then Deployments, and choose Rollback on the version before this one.\n${explain(result.output)}`);
    }
    const health = url ? await checkHealth({ url, fetch, sleep, tries: 12, inARow: 2 }) : { ok: false, reason: "We have no address to check." };
    if (health.ok) return new DeployError(`${why}\nThe previous version is back and healthy. ${kept} Database changes stay, and the previous version works with them.`);
    return new DeployError(`${why}\nWe put the previous version back, but we couldn't confirm that it's healthy. ${health.reason ?? ""} ${kept}\nOpen the app to see for yourself, and see docs/runbook.md.`);
  }

  /** An owner may never look at the build, so the app says it too. This never hides how the deploy itself went. */
  async function tellOwner(sql) {
    const result = await wrangler(["d1", "execute", "DB", "--remote", "--yes", "--command", sql], quiet);
    if (result.code !== 0) say(`We couldn't update the alert about failed updates in the app. The deploy isn't affected.\n${explain(result.output)}`);
  }

  /** Cloudflare's tool would take over an address that is in use, and ask nobody. */
  async function connectDomain(previous) {
    if (!domain) return;
    const state = mayReplace ? "free" : await addressState({ host: domain, isOurs: isApp, fetch, resolver });
    if (state === "taken" || state === "unknown") {
      const why = state === "taken" ? `${domain} leads to something that doesn't answer as Groundroot` : `We couldn't check whether ${domain} is free`;
      if (!previous?.isGroundroot) throw new DeployError(`${why}, so we stopped. Nothing changed. ${state === "taken" ? "Pick another address, or remove that one in Cloudflare under DNS first." : "Check your internet connection, then try again."}`);
      // A broken app may be exactly what this upgrade repairs. Without a word about addresses, the ones it has stay as they are.
      say(`${why}, so we leave the addresses as they are. The upgrade goes on.`);
      return;
    }
    own = `https://${domain}`;
    settings.routes = [{ pattern: domain, custom_domain: true }];
    useChangedConfig();
  }

  let previous;
  /** The address to show. The checks use the free one, which works sooner. */
  let own = null;
  try {
    say(`Building Groundroot ${version}.`);
    const built = await run("npm", ["run", "build"]);
    if (built.code !== 0) throw new DeployError(`The build failed, so nothing changed.\n${built.output.trim().split("\n").slice(-12).join("\n")}`);

    previous = await liveVersion();
    const short = secretsToSend(previous).filter((name) => secrets[name].length < SECRETS[name]);
    if (short.length > 0) {
      throw new DeployError(`${short.map((name) => `${name} is too short: it needs at least ${SECRETS[name]} characters.`).join("\n")}\nNothing was changed. Save a longer random value where this deploy gets its keys, then run it again.`);
    }
    await connectDomain(previous);
    await resolveDatabases();

    // Written down before anything changes. docs/restore.md says how to use it.
    const info = await wrangler(["d1", "time-travel", "info", "DB", "--json"], quiet);
    if (info.code === 0) say(`Restore point of the main database, from before this deploy: ${parseJson(info.stdout).bookmark}`);
    else if (previous?.isGroundroot) throw new DeployError(`We couldn't note a restore point for your database, so we stopped before changing it. The app still runs as before.\n${explain(info.output)}`);
    else say("There is no restore point yet, because the database is new.");

    for (const binding of ["DB", "SEARCH"]) {
      say(`Updating the database ${binding}.`);
      await must(["d1", "migrations", "apply", binding, "--remote"], `A database change failed, so the new version was not put live. ${previous?.isGroundroot ? "The previous version keeps running." : "The app isn't live yet."} Your data is safe.`);
    }

    // Cloudflare makes this queue by itself when it's missing. Making it here
    // as well is a second chance, so a refusal is worth a note, not a stop.
    for (const { dead_letter_queue: queue } of settings.queues?.consumers ?? []) {
      const made = queue && (await wrangler(["queues", "create", queue], quiet));
      if (made && made.code !== 0 && !/already (exists|taken)|code: 11009\b/i.test(made.output)) say(`We couldn't make sure that the queue ${queue} exists. Cloudflare normally makes it during the deploy.`);
    }

    await prepareVectors();

    say("Putting the new version live.");
    const putLive = () => wrangler(["deploy", ...secretsArguments(previous)], { env: { WRANGLER_OUTPUT_FILE_PATH: outputFile } });
    let deployed = await putLive();
    if (deployed.code !== 0 && settings.vectorize?.length > 0 && /vectorize/i.test(deployed.output)) {
      say("Cloudflare didn't accept the search index, so this version goes live without the search by meaning.");
      settings.vectorize = [];
      useChangedConfig();
      deployed = await putLive();
    }
    const entries = existsSync(outputFile) ? readFileSync(outputFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
    const url = liveAddress(entries.findLast((entry) => entry.type === "deploy")?.targets ?? []);
    if (deployed.code !== 0) {
      const why = `The deploy failed.\n${explain(deployed.output)}`;
      // It can fail after the new code is live, for example while connecting the queue.
      const now = await liveVersion().catch(() => "unknown");
      if (now === "unknown") throw new DeployError(`${why}\nWe couldn't tell which version runs now. Open the app to see. Your data is safe.`);
      if (now && now.id !== previous?.id) throw await goBack(previous, url, why);
      throw new DeployError(`${why}\n${previous?.isGroundroot ? "The previous version keeps running." : "The app isn't live yet."} Your data is safe.`);
    }
    if (!url) throw await goBack(previous, null, "The new version is up, but Cloudflare gave it no address we can check. Turn on its workers.dev address or a custom domain in the Worker's Settings, under Domains & Routes.");

    say(`Checking ${url}`);
    // A brand new workers.dev address can take a few minutes to start working.
    own ??= url;
    const health = await checkHealth({ url, version, fetch, sleep, tries: previous?.isGroundroot ? 24 : 60 });
    if (health.behindAccess) {
      if (withSmoke) throw new DeployError(`Groundroot ${version} is deployed to ${url}, but Cloudflare Access guards that address, so the live test couldn't run. The new version is live and unchecked.`);
      say(`Groundroot ${version} is deployed to ${url}, but Cloudflare Access guards that address, so its health was NOT checked. Open it and look for yourself.`);
      await tellOwner(UPGRADE_WORKED);
      return { url: own, version, checked: false };
    }
    if (!health.ok) throw await goBack(previous, url, `Groundroot ${version} was put live but failed its health check. ${health.reason}`);
    if (withSmoke) {
      const problems = await smoke({ url, version, fetch });
      if (problems.length > 0) throw await goBack(previous, url, `Groundroot ${version} was put live but failed the live test.\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    }
    await tellOwner(UPGRADE_WORKED);
    say(`Groundroot ${version} is live and healthy: ${own}`);
    return { url: own, version, checked: true };
  } catch (error) {
    try {
      // A failed build stops before anyone asked what runs now. On a first install the answer was null.
      if (previous === undefined) previous = await liveVersion();
      if (previous?.isGroundroot) {
        await resolveDatabases();
        await tellOwner(UPGRADE_FAILED);
      }
    } catch (second) {
      say(`We couldn't put an alert about this in the app either. ${second instanceof DeployError ? second.message : ""}`);
    }
    throw error;
  } finally {
    rmSync(join(root, TEMPORARY_CONFIG), { force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runCommand(command, args, { env, quiet = false } = {}) {
  // Wrangler is started through Node, because Windows can't start npx without a shell.
  const wrangler = command === "wrangler";
  const all = wrangler ? [fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url)), ...args] : args;
  return new Promise((done) => {
    const child = spawn(wrangler ? process.execPath : command, all, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], shell: !wrangler && process.platform === "win32" });
    let output = "";
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; output += chunk; if (!quiet) process.stdout.write(chunk); });
    child.stderr.on("data", (chunk) => { output += chunk; if (!quiet) process.stderr.write(chunk); });
    child.on("error", (error) => done({ code: 1, output: error.message, stdout }));
    child.on("close", (code) => done({ code: code ?? 1, output, stdout }));
  });
}

/** Empty when nobody set one, which is how GitHub passes a missing variable. */
function domainFrom(text) {
  if (!text) return null;
  const host = cleanHost(text);
  if (!host) throw new DeployError(`APP_DOMAIN is "${text}", which isn't an address we can use. Write it like groundroot.example.com. Nothing was changed.`);
  return host;
}

async function main() {
  const args = process.argv.slice(2);
  const environment = args.includes("--env") ? args[args.indexOf("--env") + 1] : "";
  // Cloudflare can also build branches that aren't live yet. An update that
  // nobody has merged must not reach the database.
  if (process.env.WORKERS_CI_BRANCH?.startsWith(UPDATE_BRANCH)) {
    console.log("This is an update that nobody has merged yet, so it was not deployed. Merge its pull request to install it.");
    return;
  }
  const { url, version, checked } = await deploy({
    root: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    environment,
    withSmoke: args.includes("--smoke"),
    secrets: process.env,
    domain: domainFrom(process.env.APP_DOMAIN),
    run: runCommand,
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    say: (line) => console.log(`\n>> ${line}`),
  });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Groundroot ${version} is live at ${url}. ${checked ? "The live checks passed." : "Its health was not checked."}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`\n>> ${error instanceof DeployError ? error.message : error.stack}`);
    process.exitCode = 1;
  });
}
