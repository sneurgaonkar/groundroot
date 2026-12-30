// For tests only: a small browser that keeps its cookie and talks to the real app.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { openDb } from "../../db/index.ts";
import { auditEvents, twoFactor, user } from "../../db/schema.ts";
import { API, TWO_STEP_ROLES } from "../contract.ts";
import { buildApp, type Role } from "../http.ts";
import { authRoutes, getActor } from "./index.ts";
import { codeFor, stepAt } from "./totp.ts";
import { seal } from "./two-step.ts";

export const db = openDb(env);
export const PASSWORD = "made-up-password-1";
export const OWNER_EMAIL = "maya@quillmere.example";
export const SETUP = { setupCode: env.SETUP_CODE, name: "Maya Example", email: OWNER_EMAIL, password: PASSWORD, workspaceName: "Quillmere Shifts", timeZone: "America/Chicago", fiscalYearStartMonth: 2 };

type AuthRoute = "session" | "setup" | "signIn" | "signOut" | "signOutEverywhere" | "sessions" | "endSession" | "endPersonSessions" | "changePassword" | "lookUpLink" | "acceptLink" | "signInCode" | "startTwoStep" | "confirmTwoStep" | "newBackupCodes" | "turnOffTwoStep" | "resetTwoStep" | "people" | "invite" | "cancelInvite" | "resetLink" | "changeRole" | "removePerson" | "settings";
type Options = { id?: string; headers?: Record<string, string> };

const app = buildApp(authRoutes, { getActor });

export class Browser {
  /** The session. */
  cookie = "";
  /** A sign-in that waits for its second step. */
  codeCookie = "";
  lastCookie = "";
  /** Everything the last answer set. */
  set: string[] = [];
  constructor(readonly origin = "https://hub.example", readonly address = "192.0.2.1", readonly appEnv: Env = env) {}

  async call(name: AuthRoute, body?: unknown, { id = "", headers = {} }: Options = {}) {
    const { method, path } = API[name];
    const request = new Request(this.origin + path.replace(":id", id), {
      method,
      headers: { origin: this.origin, "content-type": "application/json", "cf-connecting-ip": this.address, "user-agent": "Test Browser", ...((this.cookie || this.codeCookie) && { cookie: [this.cookie, this.codeCookie].filter(Boolean).join("; ") }), ...headers },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const ctx = createExecutionContext();
    const response = await app.fetch(request, this.appEnv, ctx);
    await waitOnExecutionContext(ctx);
    this.set = response.headers.getSetCookie();
    for (const set of this.set) {
      const value = /max-age=0/i.test(set) ? "" : set.split(";")[0]!;
      if (/^(__Host-)?groundroot-code=/.test(set)) this.codeCookie = value;
      else [this.lastCookie, this.cookie] = [set, value];
    }
    const answer = (await response.json()) as any;
    return { status: response.status, body: answer, code: (answer.error?.code ?? "ok") as string };
  }
  /** Only the first step. */
  password = (email = OWNER_EMAIL, password = PASSWORD) => this.call("signIn", { email, password });
  /** Both steps, for whoever has two. */
  async signIn(email = OWNER_EMAIL, password = PASSWORD) {
    const first = await this.password(email, password);
    return first.body.codeNeeded ? this.call("signInCode", { code: await freshBackupCode(email) }) : first;
  }
  /** Sets up two-step sign-in as a person would. Answers with the app's key and the backup codes. */
  async turnOnTwoStep(password = PASSWORD) {
    const { body: { key, sealed } } = await this.call("startTwoStep", { password });
    const answer = await this.call("confirmTwoStep", { sealed, code: await codeFor(key, stepAt(Date.now())) });
    if (answer.status !== 200) throw new Error(`two-step: ${answer.code}`);
    return { key: key as string, backupCodes: answer.body.backupCodes as string[] };
  }
  /** Who the app thinks this is. */
  who = async () => (await this.call("session")).body.person as { id: string; role: Role } | null;
}

/**
 * A fresh backup code for this person, in place of the old ones, encrypted as the app does it. A
 * code works once, and a test signs the same person in many times a minute.
 */
export async function freshBackupCode(email: string): Promise<string> {
  const letters = [...crypto.getRandomValues(new Uint8Array(10))].map((byte) => "abcdefghijklmnopqrstuvwxyz234567"[byte % 32]).join("");
  const code = `${letters.slice(0, 5)}-${letters.slice(5)}`;
  const backupCodes = await seal({ db, env, request: new Request("https://hub.example") }, JSON.stringify([code]));
  await db.update(twoFactor).set({ backupCodes }).where(eq(twoFactor.userId, db.select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase()))));
  return code;
}

/** A fresh workspace, with its owner signed in and past two-step sign-in. */
export async function setUp(): Promise<Browser> {
  const owner = await newOwner();
  await owner.turnOnTwoStep();
  return owner;
}
/** The same, as it is right after the setup page. */
export async function newOwner(): Promise<Browser> {
  const owner = new Browser();
  const answer = await owner.call("setup", SETUP);
  if (answer.status !== 200) throw new Error(`setup: ${answer.code}`);
  return owner;
}

export const tokenIn = (url: string) => url.split("#")[1]!;

/** Invites someone and accepts, as they would. Whoever must also sets up two-step sign-in, unless `steps` says otherwise. */
export async function join(owner: Browser, role: Role, email = `${role}2@quillmere.example`, steps = TWO_STEP_ROLES.includes(role)) {
  const invite = await owner.call("invite", { email, role });
  const browser = new Browser();
  const answer = await browser.call("acceptLink", { token: tokenIn(invite.body.url), name: `Jo ${role}`, password: PASSWORD });
  if (answer.status !== 200) throw new Error(`accept: ${answer.code}`);
  if (steps) await browser.turnOnTwoStep();
  const [row] = await db.select().from(user).where(eq(user.email, email));
  return { browser, email, id: row!.id };
}

/** The same, as they are right after the invite, with two-step sign-in still off. */
export const joinWithout = (owner: Browser, role: Role, email?: string) => join(owner, role, email, false);

export const audit = async () => (await db.select().from(auditEvents)).map(({ action, result, actorId, targetId }) => ({ action, result, actorId, targetId }));
export const auditCount = async (action: string, result = "ok") => (await audit()).filter((row) => row.action === action && row.result === result).length;

/** Runs `before` just ahead of the first matching statement, to act out two things happening at once. */
export function interrupt(match: RegExp, before: () => Promise<unknown>): Env {
  let done = false;
  const once = async () => {
    if (done) return;
    done = true;
    await before();
  };
  let waiting = false;
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...values: unknown[]) => wrap(target.bind(...values));
        const value = Reflect.get(target, key) as unknown;
        if (typeof value !== "function") return value;
        return async (...args: unknown[]) => {
          await once();
          return value.apply(target, args);
        };
      },
    });
  const DB = new Proxy(env.DB, {
    get(target, key) {
      if (key === "prepare") {
        return (query: string) => {
          if (!match.test(query)) return target.prepare(query);
          waiting = true;
          return wrap(target.prepare(query));
        };
      }
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          if (waiting) await once();
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, key) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ...env, DB };
}
