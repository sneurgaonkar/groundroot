// Gets a newcomer's laptop ready: made-up secrets, local databases, three test
// accounts and the sample company. It needs no account and no key, it is safe
// to run twice, and it only ever touches the databases inside this folder.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * The same for everyone, on purpose. It opens only the sample on your own
 * laptop, a second run can print it again, and browser tests can rely on it.
 */
export const TEST_PASSWORD = "quillmere-test-only";
export const TEST_ACCOUNTS = [
  { id: "local_owner", role: "owner", name: "Olive Owner", email: "owner@quillmere.example" },
  { id: "local_editor", role: "editor", name: "Edgar Editor", email: "editor@quillmere.example" },
  { id: "local_reader", role: "reader", name: "Rhea Reader", email: "reader@quillmere.example" },
];

/** A problem the person can fix. The message says what happened, then what to do. */
class SetupError extends Error {}

export function readOptions(args) {
  const unknown = args.filter((arg) => arg !== "--reset");
  if (unknown.length > 0) {
    throw new SetupError(`Setup doesn't know ${unknown.join(" ")}. It only works on this laptop, never on Cloudflare. Use "npm run setup", or "npm run setup -- --reset" to start over.`);
  }
  return { reset: args.includes("--reset") };
}

export function checkNode(version, wanted) {
  const [major, minor] = version.split(".").map(Number);
  const [wantedMajor, wantedMinor] = wanted.split(".").map(Number);
  if (major < wantedMajor || (major === wantedMajor && minor < wantedMinor)) {
    throw new SetupError(`This needs Node ${wantedMajor}.${wantedMinor} or newer, and you have ${version}. Install the version named in .nvmrc, then run setup again.`);
  }
}

/** Writes made-up secrets the first time. A file that is already there is never changed. */
export function writeSecrets(file) {
  try {
    writeFileSync(file, `# Made by "npm run setup" for this laptop only. Never use these on a real install.\nSETUP_CODE=${randomBytes(12).toString("hex")}\nENCRYPTION_SECRET=${randomBytes(32).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

async function main() {
  const { reset } = readOptions(process.argv.slice(2));
  checkNode(process.versions.node, readFileSync(join(root, "package.json"), "utf8").match(/"node": ">=([\d.]+)"/)[1]);
  if (!existsSync(join(root, "node_modules/wrangler"))) throw new SetupError("The packages aren't installed yet. Run \"npm ci\", then run setup again.");

  const step = (text) => console.log(`- ${text}`);
  if (reset) {
    rmSync(join(root, ".wrangler/state"), { recursive: true, force: true });
    step("Deleted the local databases");
  }
  const newSecrets = writeSecrets(join(root, ".dev.vars"));
  step(newSecrets ? "Wrote made-up secrets to .dev.vars" : "Kept your .dev.vars as it is");

  // No sign-in and no usage reports: nothing here needs Cloudflare.
  Object.assign(process.env, { WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", WRANGLER_LOG: "error", CI: "true" });
  for (const database of ["DB", "SEARCH"]) {
    try {
      execFileSync(process.execPath, [join(root, "node_modules/wrangler/bin/wrangler.js"), "d1", "migrations", "apply", database, "--local"], { cwd: root, stdio: "pipe" });
    } catch (error) {
      throw new SetupError(`The local database ${database} couldn't be updated. Stop "npm run dev" if it is running, then try "npm run setup -- --reset".\n\n${error.stderr}`);
    }
  }
  step("Updated the local databases");

  const { getPlatformProxy } = await import("wrangler");
  const { runnerImport } = await import("vite");
  const { hashPassword } = await import("better-auth/crypto");
  const { env, dispose } = await getPlatformProxy({ configPath: join(root, "wrangler.jsonc"), persist: { path: join(root, ".wrangler/state/v3") }, remoteBindings: false });
  try {
    if (!(env.ENCRYPTION_SECRET?.length >= 32)) throw new SetupError("ENCRYPTION_SECRET in .dev.vars is missing or shorter than 32 characters. Fix it, or delete the file and run setup again to get a new one.");
    await addAccounts(env.DB, hashPassword);
    step("Added three test accounts");

    // Vite turns the sample's TypeScript into something every supported Node can run.
    const { module } = await runnerImport(join(root, "sample/load.ts"), { root, configFile: false, logLevel: "error" });
    const workspace = await env.DB.prepare("SELECT time_zone AS timeZone FROM workspace").first();
    // A sample sealed with an older secret can't be opened any more.
    if (newSecrets) await module.removeSample(env);
    const { counts } = await module.loadSample(env, workspace, new Date());
    step(`Loaded Quillmere Shifts: ${counts.deals} deals, ${counts.leads} leads and ${counts.calls} calls`);
  } finally {
    await dispose();
  }

  console.log("\nReady. Sign in with one of these test accounts:\n");
  for (const { role, email } of TEST_ACCOUNTS) console.log(`  ${role.padEnd(7)} ${email.padEnd(26)} ${TEST_PASSWORD}`);
  console.log('\nStart the app with "npm run dev".');
}

/** Also puts the printed password back, in case someone changed it. */
async function addAccounts(db, hashPassword) {
  const now = Date.now();
  const statements = [db.prepare("INSERT INTO workspace (id, name) VALUES ('workspace', 'Quillmere Shifts') ON CONFLICT DO NOTHING")];
  for (const { id, role, name, email } of TEST_ACCOUNTS) {
    statements.push(
      db.prepare("INSERT INTO user (id, name, email, email_verified, role) VALUES (?, ?, ?, 1, ?) ON CONFLICT (email) DO UPDATE SET role = excluded.role, updated_at = ?").bind(id, name, email, role, now),
      db.prepare("DELETE FROM account WHERE provider_id = 'credential' AND user_id = (SELECT id FROM user WHERE email = ?)").bind(email),
      db.prepare("INSERT INTO account (id, account_id, provider_id, user_id, password) SELECT ?, id, 'credential', id, ? FROM user WHERE email = ?").bind(`${id}_password`, await hashPassword(TEST_PASSWORD), email),
    );
  }
  await db.batch(statements);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof SetupError ? `\n${error.message}` : error);
    process.exitCode = 1;
  }
}
