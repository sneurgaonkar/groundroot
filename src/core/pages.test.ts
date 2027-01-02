import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import worker from "../worker.ts";
import { API_HEADERS } from "./http.ts";

const answer = (contentType: string, headers = {}) => new Response("body", { headers: { "content-type": contentType, "cache-control": "public, max-age=31536000, immutable", ...headers } });
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const get = (url: string, asset = answer("text/html; charset=utf-8"), init?: RequestInit) =>
  worker.fetch(new Request(url, init) as never, { ...env, ASSETS: { fetch: async () => asset } } as unknown as Env, ctx) as Promise<Response>;

describe("pages", () => {
  test("plain http goes to https for a page, and is refused out loud for the API", async () => {
    const page = await get("http://hub.example.com/sign-in?back=%2Fpeople");
    expect([page.status, page.headers.get("location")]).toEqual([308, "https://hub.example.com/sign-in?back=%2Fpeople"]);
    for (const path of ["/api/session", "/healthz"]) {
      const response = await get(`http://hub.example.com${path}`);
      expect([response.status, response.headers.get("location")]).toEqual([403, null]);
      expect(await response.json()).toMatchObject({ error: { code: "needs_https" } });
    }
  });
  test("an outdated secure connection is refused, for pages and for the API", async () => {
    const over = (path: string, tlsVersion: string) => get(`https://hub.example.com${path}`, undefined, { cf: { tlsVersion } } as RequestInit);
    for (const path of ["/sign-in", "/api/session"]) {
      for (const old of ["TLSv1", "TLSv1.1"]) expect(await (await over(path, old)).json()).toMatchObject({ error: { code: "old_tls" } });
      for (const fine of ["TLSv1.2", "TLSv1.3"]) expect((await over(path, fine)).status).toBe(200);
    }
  });
  test("a developer's own computer keeps working over http", async () => {
    for (const host of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) expect((await get(`http://${host}/sign-in`)).status).toBe(200);
  });
  const files = (known: Record<string, Response>, missing = {}) => ({ fetch: async (request: Request) => known[new URL(request.url).pathname]?.clone() ?? new Response(null, { status: 404, headers: { "cache-control": "public, max-age=31536000, immutable", ...missing } }) });
  const from = (path: string, assets: ReturnType<typeof files>, init?: RequestInit) => worker.fetch(new Request(`https://hub.example.com${path}`, init) as never, { ...env, ASSETS: assets } as unknown as Env, ctx) as Promise<Response>;
  const start = answer("text/html; charset=utf-8", { "cache-control": "no-cache", "content-security-policy": "default-src 'none'" });
  test("every address of a page gets the start page with its headers", async () => {
    for (const path of ["/", "/people", "/m/numbers?metric=leads"]) {
      const response = await from(path, files({ "/": start }));
      expect([response.status, await response.text()]).toEqual([200, "body"]);
      expect([response.headers.get("content-security-policy"), response.headers.get("cache-control"), response.headers.get("x-robots-tag")]).toEqual(["default-src 'none'", "no-cache", null]);
    }
    expect((await from("/shared", files({ "/": start }, { "x-robots-tag": "noindex" }))).headers.get("x-robots-tag")).toBe("noindex");
    expect((await from("/assistant/allow", files({ "/": start }, { "cross-origin-opener-policy": "unsafe-none" }))).headers.get("cross-origin-opener-policy")).toBe("unsafe-none");
  });
  test("a browser that has the start page already isn't sent it again", async () => {
    const response = await from("/people", files({ "/": new Response(null, { status: 304 }) }), { headers: { "if-none-match": '"a"' } });
    expect([response.status, await response.text()]).toEqual([304, ""]);
  });
  test("sending something to a page is refused, not an error of ours", async () => {
    const assets = { fetch: async (request: Request) => { await request.text(); return new URL(request.url).pathname !== "/" ? new Response(null, { status: 404 }) : new Response(null, { status: request.method === "GET" ? 200 : 405 }); } };
    expect((await from("/people", assets, { method: "POST", body: "a=b" })).status).toBe(405);
  });
  test("a script that is gone is missing, and nothing may keep that answer", async () => {
    const gone = await from("/assets/old-1a2b.js", files({ "/": start }));
    expect([gone.status, gone.headers.get("cache-control")]).toEqual([404, "no-store"]);
    // It has no headers from the _headers file, so it brings its own.
    for (const [name, value] of Object.entries(API_HEADERS)) expect(gone.headers.get(name)).toBe(value);
  });
  test("an unknown API address answers as the API, not with a page", async () => {
    const response = await get("https://hub.example.com/api/nothing");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });
});
