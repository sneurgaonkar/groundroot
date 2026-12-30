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
  test("a page keeps the headers it was served with", async () => {
    const response = await get("https://hub.example.com/people", answer("text/html", { "content-security-policy": "default-src 'none'" }));
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'");
  });
  test("a script that is gone is missing, and nothing may keep that answer", async () => {
    const gone = await get("https://hub.example.com/assets/old-1a2b.js");
    expect([gone.status, gone.headers.get("cache-control")]).toEqual([404, "no-store"]);
    // It has no headers from the _headers file, so it brings its own.
    for (const [name, value] of Object.entries(API_HEADERS)) expect(gone.headers.get(name)).toBe(value);
    const there = await get("https://hub.example.com/assets/new-3c4d.js", answer("text/javascript"));
    expect([there.status, there.headers.get("cache-control")]).toEqual([200, "public, max-age=31536000, immutable"]);
  });
  test("an unknown API address answers as the API, not with a page", async () => {
    const response = await get("https://hub.example.com/api/nothing");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });
});
