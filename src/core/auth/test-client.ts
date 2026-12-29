// For tests only: a small browser that keeps its cookie and talks to the real app.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { openDb } from "../../db/index.ts";
import { auditEvents, user } from "../../db/schema.ts";
import { API } from "../contract.ts";
import { buildApp, type Role } from "../http.ts";
import { authRoutes, getActor } from "./index.ts";

export const db = openDb(env);
export const PASSWORD = "made-up-password-1";
export const OWNER_EMAIL = "maya@quillmere.example";
export const SETUP = { setupCode: env.SETUP_CODE, name: "Maya Example", email: OWNER_EMAIL, password: PASSWORD, workspaceName: "Quillmere Shifts", timeZone: "America/Chicago", fiscalYearStartMonth: 2 };

type AuthRoute = "session" | "setup" | "signIn" | "signOut" | "signOutEverywhere" | "changePassword" | "lookUpLink" | "acceptLink" | "people" | "invite" | "cancelInvite" | "resetLink" | "changeRole" | "removePerson" | "settings";
type Options = { id?: string; headers?: Record<string, string> };

const app = buildApp(authRoutes, { getActor });

export class Browser {
  cookie = "";
  lastCookie = "";
  constructor(readonly origin = "https://hub.example", readonly address = "192.0.2.1", readonly appEnv: Env = env) {}

  async call(name: AuthRoute, body?: unknown, { id = "", headers = {} }: Options = {}) {
    const { method, path } = API[name];
    const request = new Request(this.origin + path.replace(":id", id), {
      method,
      headers: { origin: this.origin, "content-type": "application/json", "cf-connecting-ip": this.address, "user-agent": "Test Browser", ...(this.cookie && { cookie: this.cookie }), ...headers },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const ctx = createExecutionContext();
    const response = await app.fetch(request, this.appEnv, ctx);
    await waitOnExecutionContext(ctx);
    const set = response.headers.getSetCookie().at(-1);
    if (set) {
      this.lastCookie = set;
      this.cookie = /max-age=0/i.test(set) ? "" : set.split(";")[0]!;
    }
    const answer = (await response.json()) as any;
    return { status: response.status, body: answer, code: (answer.error?.code ?? "ok") as string };
  }
  signIn = (email = OWNER_EMAIL, password = PASSWORD) => this.call("signIn", { email, password });
  /** Who the app thinks this is. */
  who = async () => (await this.call("session")).body.person as { id: string; role: Role } | null;
}

/** A fresh workspace, with its owner signed in. */
export async function setUp(): Promise<Browser> {
  const owner = new Browser();
  const answer = await owner.call("setup", SETUP);
  if (answer.status !== 200) throw new Error(`setup: ${answer.code}`);
  return owner;
}

export const tokenIn = (url: string) => url.split("#")[1]!;

/** Invites someone and accepts, as they would. */
export async function join(owner: Browser, role: Role, email = `${role}2@quillmere.example`) {
  const invite = await owner.call("invite", { email, role });
  const browser = new Browser();
  const answer = await browser.call("acceptLink", { token: tokenIn(invite.body.url), name: `Jo ${role}`, password: PASSWORD });
  if (answer.status !== 200) throw new Error(`accept: ${answer.code}`);
  const [row] = await db.select().from(user).where(eq(user.email, email));
  return { browser, email, id: row!.id };
}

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
