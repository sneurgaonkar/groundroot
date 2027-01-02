// The installer. It asks a few questions, makes the secret keys, puts the app
// online and, if wanted, the docs. Run it again to upgrade: it remembers.
//   npm run put-online
//   npm run put-online -- --yes --domain groundroot.example.com --docs docs.example.com
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { addressState, cleanHost, isApp, isDocs, isOnCloudflare } from "./address.mjs";
import { readConfig } from "./config.mjs";
import { deploy, DeployError, explain, runCommand } from "./deploy.mjs";
import { deployDocs } from "./docs.mjs";
import { CHOICES, QUESTION, readChoice, readRegion } from "./regions.mjs";
import { checkNode } from "./setup.mjs";

const FREE = "free";

export function readOptions(args) {
  const options = { yes: false };
  for (let i = 0; i < args.length; i++) {
    const [name, value] = [args[i], args[i + 1]];
    if (name === "--yes") options.yes = true;
    else if (name === "--no-docs") options.docs = null;
    else if (name === "--only-this-address") options.onlyThisAddress = true;
    else if (name === "--region" && value && !value.startsWith("--")) {
      options.region = readRegion(value);
      if (options.region === undefined) throw new DeployError(`The installer doesn't know the region "${value}". Use one of these, in quotes: ${CHOICES.join(" / ")}.`);
      i++;
    } else if (["--domain", "--docs"].includes(name) && value && !value.startsWith("--")) {
      const host = value === FREE ? FREE : cleanHost(value);
      if (!host) throw new DeployError(`"${value}" isn't an address we can use. Type it like groundroot.example.com, or "free" for one from Cloudflare.`);
      options[name.slice(2)] = host;
      i++;
    } else throw new DeployError(`The installer doesn't know "${name}". It knows --yes, --region, --domain, --only-this-address, --docs and --no-docs. --domain and --docs need an address, or "free".`);
  }
  return options;
}

/** Null when there is no such file. */
function textOf(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const KEYS = /^(SETUP_CODE|ENCRYPTION_SECRET)=(.+)$/gm;
/** The keys from an earlier run, or new ones. They are on the disk before Cloudflare gets them, so a try that breaks off can't lose them. */
export function keysIn(file, given = {}) {
  const text = textOf(file);
  if (text !== null) {
    const found = Object.fromEntries([...text.matchAll(KEYS)].map(([, name, value]) => [name, value.trim()]));
    if (!found.SETUP_CODE || !found.ENCRYPTION_SECRET) throw new DeployError(`The file ${file} should hold SETUP_CODE and ENCRYPTION_SECRET, and doesn't. Put them back, or move the file away if you have never installed Groundroot. Nothing was changed.`);
    return found;
  }
  const keys = { SETUP_CODE: randomBytes(9).toString("hex"), ENCRYPTION_SECRET: randomBytes(32).toString("hex"), ...given };
  writeFileSync(file, `# Groundroot's keys. Save both in your password manager.\n# ENCRYPTION_SECRET opens saved keys and backups. Nobody can recover it.\nSETUP_CODE=${keys.SETUP_CODE}\nENCRYPTION_SECRET=${keys.ENCRYPTION_SECRET}\n`, { flag: "wx", mode: 0o600 });
  return keys;
}

const json = (text) => { const start = text.search(/^[[{]/m); return start < 0 ? null : JSON.parse(text.slice(start)); };

/** Everything that touches the outside comes in as a parameter, so the tests can play each answer. */
export async function install({ root, home, options = { yes: false }, env, run, login, ask, fetch, resolver, sleep, say, parts = { deploy, deployDocs } }) {
  const yes = async (question, standard) => {
    if (options.yes) return standard;
    const answer = (await ask(`${question} ${standard ? "[Y/n]" : "[y/N]"} `)).trim().toLowerCase();
    return answer === "" ? standard : answer.startsWith("y");
  };
  const wrangler = (...args) => run("wrangler", args, { quiet: true, env: { WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" } });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const choicesFile = join(home, "choices.json"), keysFile = join(home, "keys.txt");
  const saved = JSON.parse(textOf(choicesFile) ?? "null");

  // --- Who ---
  const who = async () => json((await wrangler("whoami", "--json")).stdout);
  let me = await who();
  if (!me?.loggedIn) {
    if (options.yes) throw new DeployError("You aren't signed in to Cloudflare. Sign in with \"npx wrangler login\", or set CLOUDFLARE_API_TOKEN, then run this again.");
    say("First, sign in to Cloudflare. A page opens in your browser. Press Allow there, then come back.");
    await login();
    me = await who();
    if (!me?.loggedIn) throw new DeployError("You aren't signed in to Cloudflare yet, so nothing was changed. Run this again, and press Allow on the page that opens.");
  }
  const accounts = me.accounts ?? [];
  const wanted = env.CLOUDFLARE_ACCOUNT_ID ?? saved?.account;
  let account = wanted ? accounts.find(({ id }) => id === wanted) : accounts.length === 1 ? accounts[0] : undefined;
  if (wanted && !account) throw new DeployError("You are signed in to Cloudflare, but not to the account that Groundroot is in. Sign in there with \"npx wrangler login\", then run this again. Nothing was changed.");
  if (!account) {
    if (accounts.length === 0) throw new DeployError("Your sign-in shows no Cloudflare account. Open dash.cloudflare.com once, then run this again.");
    if (options.yes) throw new DeployError("You have more than one Cloudflare account. Set CLOUDFLARE_ACCOUNT_ID to the one to use, then run this again.");
    say(`Which Cloudflare account?\n${accounts.map(({ name }, i) => `   ${i + 1}. ${name}`).join("\n")}`);
    while (!account) account = accounts[Number(await ask(`Type a number from 1 to ${accounts.length}: `)) - 1];
  }
  env.CLOUDFLARE_ACCOUNT_ID = account.id;

  // --- What is there ---
  const config = readConfig(join(root, "wrangler.jsonc"));
  const listed = await wrangler("deployments", "list", "--json", "--name", config.name);
  const isNew = listed.code !== 0 && /does not exist|code: 10007\b/i.test(listed.output);
  if (listed.code !== 0 && !isNew) throw new DeployError(`We couldn't see whether Groundroot is already there, so we stopped. Nothing changed.\n${explain(listed.output)}`);
  const databases = await wrangler("d1", "list", "--json");
  if (databases.code !== 0) throw new DeployError(`We couldn't look for earlier databases, so we stopped. Nothing changed.\n${explain(databases.output)}`);
  // One that was moved to another region has a longer name.
  const main = config.d1_databases[0].database_name;
  const hasData = json(databases.stdout)?.some(({ name }) => name === main || name.startsWith(`${main}-`)) ?? false;
  if (!isNew && !hasData) throw new DeployError(`There is a Worker named ${config.name} in ${account.name}, and it isn't a Groundroot: it has no database. It may be an empty one from a try that failed, or something of yours. Look at it in Cloudflare. If you don't need it, delete it there, then run this again. Nothing was changed.`);
  if (!isNew && !(await yes(`Groundroot is already in ${account.name}. Upgrade it? Your data stays.`, true))) { say("Nothing was changed."); return null; }

  // --- Where ---
  // Before the database is made: later it can't be changed.
  let region = options.region ?? null;
  if (hasData && options.region) say("The database is there already, so it stays in its region. docs/runbook.md says how to move it.");
  if (!hasData && options.region === undefined && !options.yes) {
    for (;;) {
      region = readChoice(await ask(`${QUESTION}\nType a number, or press Enter if you're not sure: `));
      if (region !== undefined) break;
      say("That isn't one of the numbers.");
    }
  }
  /** Asks until there is an address we may use. Answers the host, or null for the free one. */
  async function pick({ given, before, question, isOurs }) {
    // Ours since an earlier run, even if it doesn't answer right now.
    const ours = before === undefined || before === null || before === FREE ? null : cleanHost(before);
    if (before !== undefined && (given === undefined || given === ours)) return { host: ours, mayReplace: ours !== null };
    let typed = given;
    for (;;) {
      typed ??= options.yes ? FREE : (await ask(question)).trim() || FREE;
      if (typed === FREE) return { host: null, mayReplace: false };
      const host = cleanHost(typed);
      const again = (why) => { if (options.yes) throw new DeployError(`${why} Nothing was changed.`); say(why); typed = undefined; };
      if (!host) { again(`"${typed}" isn't an address we can use. Type it like groundroot.example.com.`); continue; }
      if (await isOnCloudflare(host, resolver) === false) { again(`${host} isn't on a domain that Cloudflare looks after. Add the domain to your Cloudflare account first, or press Enter for the free address.`); continue; }
      const state = await addressState({ host, isOurs, fetch, resolver });
      if (state === "free" || state === "ours") return { host, mayReplace: false };
      if (state === "unknown") { again(`We couldn't check whether ${host} is free. Check your internet connection.`); continue; }
      if (options.yes) again(`${host} already leads to something else.`);
      if ((await ask(`${host} already leads to something else. Groundroot would take its place, and what is there now stops working. Type "replace" to do that, or press Enter to pick another: `)).trim().toLowerCase() === "replace") return { host, mayReplace: true };
      typed = undefined;
    }
  }
  const app = await pick({ given: options.domain, before: saved?.domain, isOurs: isApp, question: "Where should the app live? Type an address on your own domain, such as groundroot.example.com,\nor press Enter for a free one from Cloudflare: " });
  const before = saved?.docs; // undefined: never asked. null: no. Otherwise an address or "free".
  const wantsDocs = options.docs !== undefined ? options.docs !== null : before !== undefined ? before !== null : await yes("Do you also want the user guide as a public website? It holds nothing about your company.", false);
  const docs = wantsDocs ? await pick({ given: options.docs, before, isOurs: isDocs, question: "Where should the docs live? Type an address such as docs.example.com, or press Enter for a free one: " }) : null;
  if (docs?.host && docs.host === app.host) throw new DeployError("The app and the docs need two different addresses. Run this again and pick another one for the docs. Nothing was changed.");

  // --- The keys ---
  let given = {};
  if (isNew && !existsSync(keysFile)) {
    // New keys can't open what older ones locked.
    if (hasData) {
      const how = "There is already a Groundroot database in this account, from an earlier install. Its saved keys open only with the ENCRYPTION_SECRET from then.";
      if (options.yes) throw new DeployError(`${how} Put SETUP_CODE and ENCRYPTION_SECRET into ${keysFile}, one on each line, then run this again. Nothing was changed.`);
      const old = (await ask(`${how}\nPaste it here, or press Enter to stop: `)).trim();
      if (old.length < 32) throw new DeployError("That isn't an ENCRYPTION_SECRET: it has at least 32 characters. Nothing was changed. If you don't need the old data, delete the databases groundroot-db and groundroot-search in Cloudflare yourself, then run this again.");
      given = { ENCRYPTION_SECRET: old };
    }
  }
  // An install that is running has its keys. They never change, so none are made here.
  /** Also when an earlier try broke off after Cloudflare had the app: nobody has seen the setup code yet. */
  const isFirst = isNew || (saved === null && existsSync(keysFile));
  const keys = isNew || existsSync(keysFile) ? keysIn(keysFile, given) : {};

  if (isNew && !(await yes(`Ready. This puts Groundroot into ${account.name}. Go on?`, true))) { say(`Nothing was put online. Your keys wait in ${keysFile} for the next time.`); return null; }

  // --- Online ---
  const tools = { root, run, fetch, resolver, sleep, say };
  // After a move, links and assistants still use the address from before. It works until someone says that it may go.
  const older = options.onlyThisAddress ? [] : [...new Set([...(saved?.older ?? []), ...(saved?.domain ? [saved.domain] : [])])].filter((host) => host !== app.host);
  const { url, version, checked } = await parts.deploy({ ...tools, secrets: keys, region, domain: app.host, older, mayReplace: app.mayReplace });
  if (app.host && older.length > 0) say(`The app still answers at ${older.join(" and ")} too, until you run this again with --only-this-address. Each assistant that is connected there has to be connected again at the new address before that.`);
  if (saved?.domain && !app.host) say(`The app still answers at ${saved.domain} too. To stop that, open the Worker in Cloudflare, then Settings, Domains & Routes.`);
  const keep = (docsChoice) => { writeFileSync(`${choicesFile}.new`, JSON.stringify({ account: account.id, domain: app.host, ...(older.length > 0 && { older }), ...(docsChoice !== undefined && { docs: docsChoice }) }, null, 2)); renameSync(`${choicesFile}.new`, choicesFile); };
  keep(docs ? before : null);
  let docsUrl = null, docsProblem = null;
  if (docs) {
    try {
      ({ url: docsUrl } = await parts.deployDocs({ ...tools, domain: docs.host, mayReplace: docs.mayReplace }));
      keep(docs.host ?? FREE);
    } catch (error) {
      if (!(error instanceof DeployError)) throw error;
      docsProblem = error.message;
    }
  }
  say([
    `Groundroot ${version} is online: ${url}${checked ? "" : "\nWe couldn't check it from here, so open it and look."}`,
    ...(docsUrl ? [`The docs are online: ${docsUrl}`] : []),
    ...(docsProblem ? [`The app is fine, but the docs aren't online. ${docsProblem}\nRun this again to try once more.`] : []),
    ...(isFirst ? [`Next:\n   1. Save both keys from ${keysFile} in your password manager. Nobody can recover them.\n   2. Open ${url} and type the setup code: ${keys.SETUP_CODE}\n   3. Have an authenticator app ready on your phone.\nA new address can take a few minutes to start working.`] : []),
    "To upgrade later, run the same command again.",
  ].join("\n\n"));
  return { url, docsUrl, docsProblem, isNew };
}

/** Wrangler's sign-in needs the real screen and keyboard. */
const login = (root) => new Promise((done, fail) => {
  const child = spawn(process.execPath, [join(root, "node_modules/wrangler/bin/wrangler.js"), "login"], { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" } });
  child.on("error", fail);
  child.on("close", done);
});

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  checkNode(process.versions.node, readFileSync(join(root, "package.json"), "utf8").match(/"node": ">=([\d.]+)"/)[1]);
  if (!existsSync(join(root, "node_modules/wrangler"))) throw new DeployError("The packages aren't installed yet. Run \"npm ci\", then run this again.");
  const options = readOptions(process.argv.slice(2));
  if (!options.yes && !process.stdin.isTTY) throw new DeployError("The installer has questions, and there is nobody to answer them here. Run it in a terminal, or add --yes.");
  const ask = async (question) => {
    // One at a time, so that the sign-in has the keyboard to itself in between.
    const lines = createInterface({ input: process.stdin, output: process.stdout });
    lines.on("SIGINT", () => { lines.close(); console.log("\n\nStopped. Run it again when you're ready."); process.exit(130); });
    try { return await lines.question(`\n${question}`); } finally { lines.close(); }
  };
  const done = await install({
    root, home: process.env.GROUNDROOT_HOME ?? join(homedir(), ".groundroot"), options, env: process.env, run: runCommand, login: () => login(root), ask,
    fetch: globalThis.fetch, sleep: (ms) => new Promise((go) => setTimeout(go, ms)), say: (line) => console.log(`\n>> ${line}`),
  });
  if (done?.docsProblem) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`\n>> ${error instanceof DeployError || error.constructor.name === "SetupError" ? error.message : error.stack}`);
    process.exitCode = 1;
  });
}
