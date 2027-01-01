// Runs the real built app on this computer, with its own port and its own
// databases, and signs made-up people in over HTTP the way the screens do.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, cpSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { codeFor, stepAt } from "../../src/core/auth/totp.ts";

export const ROOT = resolve(import.meta.dirname, "../..");
const PORT = Number(process.env.LOAD_PORT ?? 4790);
export const HUB = `http://localhost:${PORT}`;
const STATE = join(ROOT, ".wrangler", `load-${PORT}`);
/** Where the memory of the night's Worker can be asked for. */
export const NIGHT_INSPECTOR = PORT + 1;
const LOG = join(STATE, "server.log");
/** The app runs from a copy, because Wrangler restarts it whenever a file changes, and a full run takes most of an hour. */
const APP = join(STATE, "app");
const COPIED = ["src", "sample", "scripts", "migrations", "migrations-search", "dist", "wrangler.jsonc", "package.json", "tsconfig.json", "test/load"];
const SETUP_CODE = "load-test-setup-code";
/** Made up, and only ever used on this computer. */
export const SECRET = "load-test-only-secret-long-enough-000";
const WRANGLER = join(ROOT, "node_modules/wrangler/bin/wrangler.js");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", CI: "true", CLOUDFLARE_CF_FETCH_ENABLED: "false" };

let server: ChildProcess | null = null;

/** Builds the app and makes two empty databases with today's shape. Returns their files. */
export function prepareState(): { main: string; search: string } {
  execFileSync("npm", ["run", "build"], { cwd: ROOT, env, stdio: "ignore" });
  rmSync(STATE, { recursive: true, force: true });
  mkdirSync(APP, { recursive: true });
  for (const name of COPIED) cpSync(join(ROOT, name), join(APP, name), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(APP, "node_modules"));
  for (const name of ["DB", "SEARCH"]) execFileSync(process.execPath, [WRANGLER, "d1", "migrations", "apply", name, "--local", "--persist-to", STATE], { cwd: APP, env, stdio: "ignore" });
  const folder = readdirSync(STATE, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".sqlite")).map((file) => join(STATE, file));
  const holding = (table: string) => {
    const found = folder.find((file) => {
      const db = new DatabaseSync(file, { readOnly: true });
      try { return db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table) !== undefined; } finally { db.close(); }
    });
    if (!found) throw new Error(`Wrangler made no local database with the table ${table}. Look in ${STATE}.`);
    return found;
  };
  return { main: holding("deal_events"), search: holding("search_text") };
}

/** How far away the databases are, in milliseconds for each trip. Nothing, unless LOAD_DISTANCE_MS says so. */
export const DISTANCE_MS = Number(process.env.LOAD_DISTANCE_MS ?? 0);
if (!Number.isFinite(DISTANCE_MS) || DISTANCE_MS < 0) throw new Error("LOAD_DISTANCE_MS has to be a number of milliseconds, such as 5.");
/** The same app behind a Worker that makes each trip to the databases longer. */
function farConfig(): string {
  const config = JSON.parse(readFileSync(join(APP, "wrangler.jsonc"), "utf8").replaceAll(/^\s*\/\/.*$/gm, ""));
  const file = join(APP, "far.json");
  writeFileSync(file, JSON.stringify({ ...config, env: undefined, main: "test/load/far-worker.ts" }));
  return file;
}

/** The same databases for the night's Worker, and nothing else that belongs to the app. */
function nightConfig(): string {
  const { name, compatibility_date, compatibility_flags, d1_databases } = JSON.parse(readFileSync(join(APP, "wrangler.jsonc"), "utf8").replaceAll(/^\s*\/\/.*$/gm, ""));
  const file = join(APP, "night.json");
  writeFileSync(file, JSON.stringify({ name, compatibility_date, compatibility_flags, d1_databases, main: "test/load/night-worker.ts" }));
  return file;
}

export async function startApp(which: "app" | "night" = "app"): Promise<void> {
  const log = openSync(LOG, "a+");
  const more = which === "night" ? ["--config", nightConfig(), "--inspector-port", String(NIGHT_INSPECTOR)] : DISTANCE_MS > 0 ? ["--config", farConfig(), "--var", `LOAD_DISTANCE_MS:${DISTANCE_MS}`] : [];
  // Its own process group, so that stopping it also stops the runtime it starts.
  server = spawn(process.execPath, [WRANGLER, "dev", "--local", "--port", String(PORT), "--persist-to", STATE, "--var", `SETUP_CODE:${SETUP_CODE}`, "--var", `ENCRYPTION_SECRET:${SECRET}`, "--show-interactive-dev-session=false", ...more], { cwd: APP, env, stdio: ["ignore", log, log], detached: true });
  try {
    for (let tries = 0; tries < 240; tries++) {
      if (server.exitCode !== null) break;
      const up = await fetch(`${HUB}/healthz`).then((response) => response.ok, () => false);
      if (up) return;
      await sleep(500);
    }
    throw new Error(`The app didn't start. The last lines of ${LOG}:\n${endOf(log)}`);
  } finally {
    closeSync(log); // The app keeps its own.
  }
}

/** Reads the open file and not its path, so it is surely the one the app wrote to. */
function endOf(file: number): string {
  const { size } = fstatSync(file);
  const text = Buffer.alloc(Math.min(size, 2_000));
  readSync(file, text, 0, text.length, size - text.length);
  return text.toString("utf8");
}

export async function stopApp(): Promise<void> {
  const running = server;
  server = null;
  if (!running?.pid || running.exitCode !== null) return;
  const gone = new Promise((done) => running.once("exit", done));
  process.kill(-running.pid, "SIGTERM");
  const force = setTimeout(() => process.kill(-running.pid!, "SIGKILL"), 15_000);
  await gone;
  clearTimeout(force);
  await sleep(500);
}

/** Between two runs nothing else may have the database files open. */
export async function whileStopped(work: () => void | Promise<void>): Promise<void> {
  await stopApp();
  await work();
  await startApp();
}

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export type Answer = { status: number; ms: number; body: unknown };
export type Role = "owner" | "editor" | "reader";

/** One signed-in person: their cookie, and an address of their own. */
export class Person {
  cookies = new Map<string, string>();
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  readonly address: string;
  constructor(n: number, role: Role) {
    this.name = `Teammate ${n}`;
    this.email = `teammate${n}@harborlane.example`;
    this.role = role;
    this.address = `203.0.113.${n + 1}`; // a range kept free for examples
  }

  /** Times the whole answer, body included. A dropped connection comes back as status 0. */
  async send(method: string, path: string, body?: unknown): Promise<Answer> {
    const started = performance.now();
    try {
      const response = await fetch(`${HUB}${path}`, {
        method, redirect: "manual",
        headers: {
          "cf-connecting-ip": this.address, cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
          ...(method !== "GET" && { origin: HUB }), ...(body !== undefined && { "content-type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      for (const line of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (value) this.cookies.set(name!, value); else this.cookies.delete(name!);
      }
      const text = await response.text();
      return { status: response.status, ms: performance.now() - started, body: response.headers.get("content-type")?.startsWith("application/json") ? JSON.parse(text) : text };
    } catch (error) {
      return { status: 0, ms: performance.now() - started, body: String(error instanceof Error ? error.cause ?? error : error) };
    }
  }

  /** For setting up, where anything but a good answer ends the run. */
  async must<T>(method: string, path: string, body?: unknown): Promise<T> {
    const answer = await this.send(method, path, body);
    if (answer.status !== 200) throw new Error(`${method} ${path} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 400)}`);
    return answer.body as T;
  }
}

const PASSWORD = "tangerine bicycle parade";

async function turnOnTwoStep(person: Person): Promise<void> {
  const { key, sealed } = await person.must<{ key: string; sealed: string }>("POST", "/api/two-step/start", { password: PASSWORD });
  await person.must("POST", "/api/two-step/confirm", { sealed, code: await codeFor(key, stepAt(Date.now())) });
}

/** The first owner by the setup code, everyone else by an invite. Owners get two-step sign-in. */
export async function signEveryoneUp(roles: readonly Role[]): Promise<Person[]> {
  const people = roles.map((role, n) => new Person(n, role));
  const [first, ...others] = people as [Person, ...Person[]];
  await first.must("POST", "/api/setup", { setupCode: SETUP_CODE, name: first.name, email: first.email, password: PASSWORD, workspaceName: "Harbor Lane Software", timeZone: "America/Chicago", fiscalYearStartMonth: 1 });
  await turnOnTwoStep(first);
  for (const person of others) {
    const { url } = await first.must<{ url: string }>("POST", "/api/invites", { email: person.email, role: person.role });
    await person.must("POST", "/api/links/accept", { token: url.split("#")[1], name: person.name, password: PASSWORD });
    if (person.role !== "reader") await turnOnTwoStep(person);
  }
  return people;
}

/** How many different addresses the app has seen. Its log keeps only fingerprints of them. */
export async function addressesSeen(owner: Person, names: readonly string[]): Promise<number> {
  const csv = await owner.must<string>("GET", "/api/audit/export");
  return new Set(csv.split("\r\n").filter((line) => names.some((name) => line.includes(`"${name}"`))).map((line) => line.split(",").at(-1))).size;
}

/** Calls the app's own clock, as Cloudflare does every 15 minutes. */
export async function runScheduler(): Promise<void> {
  const response = await fetch(`${HUB}/cdn-cgi/handler/scheduled`);
  if (!response.ok) throw new Error(`The scheduler answered ${response.status}.`);
}

/** Codes and counts of what went wrong, from the app's own request log. */
export const serverLog = (): string => readFileSync(LOG, "utf8");
