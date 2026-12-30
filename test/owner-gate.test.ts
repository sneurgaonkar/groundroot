import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { BEFORE_TWO_STEP, buildApp, type Actor } from "../src/core/http.ts";
import { routes } from "../src/routes.ts";

// Reads src/routes.ts, so a new route is refused to an owner or editor without two-step
// sign-in unless someone adds it to the short list on purpose.
const someone: Actor = { id: "u1", name: "Maya", email: "maya@quillmere.example", role: "owner", sessionId: "s1", twoStep: false };

async function codeFor(definition: (typeof routes)[number], actor: Actor) {
  let reached = false;
  const app = buildApp([{ ...definition, body: undefined, query: undefined, handler: async () => { reached = true; return { ok: true }; } }], { getActor: async () => actor });
  const ctx = createExecutionContext();
  const path = definition.path.replace(/:[a-zA-Z]+(\{[^}]*\})?\??/g, "x");
  const response = await app.fetch(new Request(`https://hub.example${path}`, { method: definition.method, headers: { origin: "https://hub.example" } }), env, ctx);
  const text = await response.text();
  await waitOnExecutionContext(ctx);
  return { reached, refused: text.includes('"two_step_needed"') };
}

test.each(["owner", "editor"] as const)("an %s without two-step sign-in reaches only the public routes and the short list", async (role) => {
  const person: Actor = { ...someone, role };
  const mine = routes.filter(({ access }) => access === "public" || access?.includes(role));
  const open: string[] = [];
  for (const definition of mine) {
    const { reached, refused } = await codeFor(definition, person);
    expect(reached, `${definition.method} ${definition.path}`).toBe(!refused);
    if (reached && definition.access !== "public") open.push(`${definition.method} ${definition.path}`);
    // With it on, the same person gets in everywhere their role may.
    expect((await codeFor(definition, { ...person, twoStep: true })).refused).toBe(false);
  }
  expect(open.sort()).toEqual([...BEFORE_TWO_STEP].sort());
  expect(open.length).toBeLessThan(routes.length / 4);
});

test("a reader may go without it", async () => {
  for (const definition of routes) expect((await codeFor(definition, { ...someone, role: "reader" })).refused, definition.path).toBe(false);
});
