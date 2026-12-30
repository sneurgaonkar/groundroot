import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { BEFORE_TWO_STEP, buildApp, EVERYONE, OWNER, route, type Actor, type Role, type Route } from "./http.ts";

const ORIGIN = "https://hub.example";
const routes: Route[] = [
  route({ method: "GET", path: "/owner", access: OWNER, handler: async (ctx) => ({ role: ctx.actor.role }) }),
  route({ method: "GET", path: "/all", access: EVERYONE, handler: async () => ({ ok: true }) }),
  route({ method: "GET", path: "/open", access: "public", handler: async () => ({ ok: true }) }),
  route({ method: "POST", path: "/echo", access: "public", maxBytes: 100, body: z.object({ n: z.number("Enter a number.") }), handler: async (ctx) => ctx.body }),
  route({ method: "GET", path: "/boom", access: "public", handler: async () => { throw new Error("maya@quillmere.example"); } }),
  { method: "GET", path: "/forgot", handler: async () => ({ secret: true }) },
];
const as = (role: Role | null, twoStep = true): Actor | null => role && { id: "u1", name: "Maya", email: "maya@quillmere.example", role, sessionId: "s1", twoStep };

async function call(path: string, role: Role | null, init?: RequestInit, twoStep = true) {
  const ctx = createExecutionContext();
  const app = buildApp(routes, { getActor: async () => as(role, twoStep) });
  const response = await app.fetch(new Request(ORIGIN + path, init), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}
const post = (body: string, headers: Record<string, string> = {}) => ({ method: "POST", body, headers: { origin: ORIGIN, "content-type": "application/json", ...headers } });

test("a role gets in only where the route names it", async () => {
  expect((await call("/owner", "owner")).status).toBe(200);
  for (const role of ["editor", "reader"] as const) expect((await call("/owner", role)).body.error.code).toBe("no_access");
  expect((await call("/owner", null)).body.error.code).toBe("signed_out");
  expect((await call("/all", "reader")).status).toBe(200);
  expect((await call("/open", null)).status).toBe(200);
});

test("an owner or editor without two-step sign-in gets in nowhere, unless the short list names the route", async () => {
  // Also where every role may go: the rule is about the account, not about the page.
  for (const path of ["/owner", "/all"]) expect((await call(path, "owner", undefined, false)).body.error.code).toBe("two_step_needed");
  expect((await call("/forgot", "owner", undefined, false)).body.error.code).toBe("no_rule");
  expect((await call("/open", "owner", undefined, false)).status).toBe(200);
  expect((await call("/all", "editor", undefined, false)).body.error.code).toBe("two_step_needed");
  expect((await call("/owner", "editor", undefined, false)).body.error.code).toBe("no_access");
  expect((await call("/all", "reader", undefined, false)).status).toBe(200);
  expect([...BEFORE_TWO_STEP].sort()).toEqual(["POST /api/password", "POST /api/sign-out", "POST /api/sign-out-everywhere", "POST /api/two-step/confirm", "POST /api/two-step/start"]);
});

test("a route with no rule refuses everyone", async () => {
  for (const role of ["owner", "editor", "reader", null] as const) {
    const answer = await call("/forgot", role);
    expect(answer.status).toBe(403);
    expect(answer.body.error.code).toBe("no_rule");
  }
});

test("a change asked for by another website is refused", async () => {
  expect((await call("/echo", "owner", post('{"n":1}'))).body).toEqual({ n: 1 });
  expect((await call("/echo", "owner", post('{"n":1}', { origin: "https://evil.example" }))).body.error.code).toBe("wrong_origin");
  expect((await call("/echo", "owner", { method: "POST", body: "{}", headers: { "content-type": "application/json" } })).body.error.code).toBe("wrong_origin");
});

test("bad, oversized and non-JSON input is refused with a reason", async () => {
  expect((await call("/echo", null, post('{"n":"x"}'))).body.error).toMatchObject({ code: "bad_input", fields: { n: "Enter a number." } });
  expect((await call("/echo", null, post(`{"n":1,"x":"${"a".repeat(200)}"}`))).body.error.code).toBe("too_large");
  expect((await call("/echo", null, post("nope"))).body.error.code).toBe("not_json");
});

test("an unexpected error keeps its text out of the answer, the logs and the error table", async () => {
  const lines: string[] = [];
  const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((line) => void lines.push(String(line))));
  const answer = await call("/boom", null);
  await call("/boom", null);
  spies.forEach((spy) => spy.mockRestore());
  expect(answer.status).toBe(500);
  expect(answer.body.error.ref).toMatch(/^[0-9a-f]{12}$/);
  const { results } = await env.DB.prepare("SELECT * FROM app_errors").all();
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ code: "internal", route: "/boom", times: 2 });
  expect(lines.length).toBeGreaterThan(0);
  expect(JSON.stringify([answer.body, lines, results])).not.toContain("quillmere");
});

test("a refused request is written down with its reason, and without what was sent", async () => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "warn").mockImplementation((line) => void lines.push(String(line)));
  const refused = [
    await call("/owner", null), await call("/owner", "reader"), await call("/echo", "reader", post('{"n":1}', { origin: "https://evil.example" })),
    await call("/echo", "reader", post('{"n":"maya@quillmere.example"}')), await call("/nowhere", null),
  ];
  spy.mockRestore();
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    ["signed_out", "/owner", undefined], ["no_access", "/owner", "u1"], ["wrong_origin", "/echo", undefined], ["bad_input", "/echo", "u1"], ["not_found", "unknown", undefined],
  ].map(([code, route, id], i) => expect.objectContaining({ level: "warn", code, route, ref: refused[i]!.body.error.ref, ...(id && { id }) })));
  expect(lines.join()).not.toMatch(/quillmere|evil/);
});

test("two routes can't share an address", () => {
  expect(() => buildApp([routes[0]!, routes[0]!], { getActor: async () => null })).toThrow("Two routes share");
});
