// Every route is a plain description, and this file is the only place that
// turns descriptions into a running app. That is how "no rule means no access",
// input checks, request limits and error wording apply to all of them.
import { Hono } from "hono";
import type { z } from "zod";
import { openDb, type Db } from "../db/index.ts";
import type { ROLES } from "../db/schema.ts";
import { recordError } from "../ops/errors.ts";
import { IN_PARTS, TWO_STEP_ROLES } from "./contract.ts";
import { fingerprint } from "./crypto.ts";
import { AppError } from "./errors.ts";
import { newId } from "./ids.ts";
import { log } from "./log.ts";
import { countTrips } from "./trips.ts";

export type Role = (typeof ROLES)[number];
export type Actor = { id: string; name: string; email: string; role: Role; sessionId: string; /** Two-step sign-in is on. */ twoStep: boolean };

export const OWNER = ["owner"] as const;
export const EDITORS = ["owner", "editor"] as const;
export const EVERYONE = ["owner", "editor", "reader"] as const;

export type RouteContext<B = undefined, Q = undefined> = {
  env: Env;
  db: Db;
  request: Request;
  /** The signed-in person. On a public route it can be null. */
  actor: Actor | null;
  params: Record<string, string>;
  body: B;
  query: Q;
  ref: string;
  /** One-way fingerprint of the caller's address, for limits and the audit log. */
  ipHash: string;
  /** Headers to add to the answer, such as a cookie. */
  headers: Headers;
  waitUntil(work: Promise<unknown>): void;
};
export type SignedIn<B = undefined, Q = undefined> = RouteContext<B, Q> & { actor: Actor };

export type By = "key" | "program";
type Common = {
  method: "GET" | "POST" | "PATCH" | "DELETE"; path: `/${string}`; maxBytes?: number;
  /**
   * Called by a program and not by a page, so a cookie counts for nothing.
   * "key": it shows a key in its header, which counts nowhere else.
   * "program": it shows who it is in the body, and the route itself checks that.
   */
  by?: By;
  /** Takes the fields of a form instead of JSON, as sign-ins between programs send them. */
  form?: boolean;
  /** Tells a program without a working key where to get one. */
  challenge?: (request: Request) => string;
  /** For a caller that expects errors in another form. `sent` is what came in, if it could be read. */
  errorBody?: (error: ShownError, sent: unknown) => unknown;
};
export type ShownError = { status: number; code: string; what: string; next: string; ref: string };
export type Route = Common & {
  /** Who may use it. Leaving it out refuses everyone. */
  access?: "public" | readonly Role[];
  body?: z.ZodType;
  query?: z.ZodType;
  handler: (ctx: never) => Promise<unknown>;
};

/** Checks types while keeping each route's own body and query shapes. Return data, or a Response for a file. */
export function route<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, A extends "public" | readonly Role[] = readonly Role[]>(
  definition: Common & {
    access: A;
    body?: B;
    query?: Q;
    handler: (
      ctx: (A extends "public" ? RouteContext<Out<B>, Out<Q>> : SignedIn<Out<B>, Out<Q>>),
    ) => Promise<unknown>;
  },
): Route {
  return definition as unknown as Route;
}
export const needsTwoStep = (actor: Pick<Actor, "role" | "twoStep">): boolean => TWO_STEP_ROLES.includes(actor.role) && !actor.twoStep;

type Out<T> = T extends z.ZodType ? z.output<T> : undefined;

/**
 * All that an owner or editor without two-step sign-in may use, besides public routes:
 * setting it up, leaving, and changing their password. Anything not named here
 * is refused, so a new route is closed to them without anyone thinking of it.
 */
export const BEFORE_TWO_STEP: ReadonlySet<string> = new Set(["POST /api/two-step/start", "POST /api/two-step/confirm", "POST /api/sign-out", "POST /api/sign-out-everywhere", "POST /api/password"]);

const DEFAULT_MAX_BYTES = 256 * 1024;
export const API_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000",
};

export type AppOptions = { getActor: (request: Request, env: Env, by?: By) => Promise<Actor | null> };

export function buildApp(routes: readonly Route[], options: AppOptions) {
  const app = new Hono<{ Bindings: Env }>();
  const seen = new Set<string>();

  for (const definition of routes) {
    const name = `${definition.method} ${definition.path}`;
    if (seen.has(name)) throw new Error(`Two routes share ${name}`);
    seen.add(name);

    app.on(definition.method, definition.path, async (c) => {
      const started = Date.now();
      const ref = newId().slice(0, 12);
      const headers = new Headers(API_HEADERS);
      const request = c.req.raw;
      const { env, trips, end } = countTrips(c.env, definition.method === "GET");
      let response: Response;
      let actor: Actor | null = null;
      let sent: unknown;
      try {
        if (definition.access === undefined) throw new AppError("no_rule");
        if (definition.method !== "GET" || definition.by) checkOrigin(request, definition.by);
        actor = await options.getActor(request, env, definition.by);
        if (definition.access !== "public") {
          if (!actor) throw new AppError(definition.by ? "key_missing" : "signed_out");
          if (!definition.access.includes(actor.role)) throw new AppError("no_access");
          if (needsTwoStep(actor) && !BEFORE_TWO_STEP.has(name)) throw new AppError("two_step_needed");
        }
        if (definition.body) sent = await (definition.form ? readForm : readJson)(request, definition.maxBytes ?? DEFAULT_MAX_BYTES);
        const ctx: RouteContext<unknown, unknown> = {
          env,
          db: openDb(env),
          request,
          actor,
          params: c.req.param() as Record<string, string>,
          body: definition.body ? check(definition.body, sent) : undefined,
          query: definition.query ? check(definition.query, c.req.query()) : undefined,
          ref,
          ipHash: await addressHash(request, env),
          headers,
          waitUntil: (work) => c.executionCtx.waitUntil(work),
        };
        const result = await (definition.handler as (ctx: RouteContext<unknown, unknown>) => Promise<unknown>)(ctx);
        if (result instanceof Response) {
          response = new Response(result.body, result);
          headers.forEach((value, key) => {
            if (key === "set-cookie") response.headers.append(key, value);
            else if (!response.headers.has(key)) response.headers.set(key, value);
          });
        } else {
          response = Response.json(result ?? { ok: true }, { headers });
        }
      } catch (error) {
        const { status, body } = await errorParts(error, { env, method: definition.method, path: definition.path, ref, actor });
        if (status === 401 && definition.by) headers.set("www-authenticate", definition.challenge?.(request) ?? "Bearer");
        response = Response.json(definition.errorBody ? definition.errorBody({ status, ...body.error }, sent) : body, { status, headers });
      }
      end();
      log("info", "request", { route: definition.path, method: definition.method, status: response.status, ms: Date.now() - started, trips: trips.count, inRow: trips.inRow, dbMs: trips.ms, ref });
      // For an owner who looks into a slow page, in the network tools of a browser. Times only.
      if (actor?.role === "owner") response.headers.set("server-timing", `app;dur=${Date.now() - started}, db;dur=${trips.ms};desc="${trips.count} trips, ${trips.inRow} in a row"`);
      return response;
    });
  }

  app.notFound((c) => errorResponse(new AppError("not_found"), { env: c.env, path: "unknown", ref: newId().slice(0, 12), actor: null }, new Headers(API_HEADERS)));
  return app;
}

type Where = { env: Env; method?: string; path: string; ref: string; actor: Actor | null };

async function errorResponse(error: unknown, where: Where, headers: Headers): Promise<Response> {
  const { status, body } = await errorParts(error, where);
  return Response.json(body, { status, headers });
}

async function errorParts(error: unknown, { env, method, path, ref, actor }: Where) {
  const known = error instanceof AppError ? error : new AppError("internal");
  if (known.status >= 500) await recordError(openDb(env), known.code, path, ref);
  // Whoever looks into a break-in needs to see what was refused, and to whom.
  else log("warn", known.code, { route: path, method, status: known.status, ref, id: actor?.id });
  return { status: known.status, body: { error: { code: known.code, what: known.what, next: known.next, fields: known.fields, ref } } };
}

/**
 * Sends something early, and the real answer or its error when `work` is done.
 * The status is 200 by then, so an error is a line of its own.
 */
export function inParts({ env, ref, actor, waitUntil }: Pick<RouteContext<unknown, unknown>, "env" | "ref" | "actor" | "waitUntil">, path: string, early: unknown, work: Promise<unknown>): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const send = (line: unknown) => writer.write(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
  const finish = async () => {
    const last = work.then((done) => ({ done }), async (error: unknown) => (await errorParts(error, { env, path, ref, actor })).body);
    // Writing fails only when the person has left the page. The work still ends in order.
    try {
      await send({ early });
      await send(await last);
      await writer.close();
    } catch {
      await last;
    }
  };
  waitUntil(finish());
  return new Response(readable, { headers: { "content-type": IN_PARTS } });
}

/**
 * Refuses changes asked for by another website while the person is signed in
 * here. A program sends no origin, so with a key only a wrong one is refused.
 */
function checkOrigin(request: Request, by?: By): void {
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin && !(by && origin === null)) throw new AppError("wrong_origin");
}

/** One-way fingerprint of the caller's address, for limits and the activity log. */
export const addressHash = (request: Request, env: Env) => fingerprint(env.ENCRYPTION_SECRET, "address", request.headers.get("cf-connecting-ip") ?? "unknown");

async function readText(request: Request, maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new AppError("too_large");
      chunks.push(chunk);
    }
  }
  return new Blob(chunks as BlobPart[]).text();
}

async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AppError("not_json");
  const text = await readText(request, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("not_json");
  }
}

async function readForm(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) throw new AppError("not_form");
  return fieldsOf(await readText(request, maxBytes));
}

/** The fields of a form or an address. One that is there twice could be read in two ways, so it is refused. */
export function fieldsOf(text: string): Record<string, string> {
  const all = [...new URLSearchParams(text)];
  const fields = Object.fromEntries(all);
  if (Object.keys(fields).length !== all.length) throw new AppError("bad_input");
  return fields;
}

function check(schema: z.ZodType, value: unknown): unknown {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
  throw new AppError("bad_input", fields);
}
