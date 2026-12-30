import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { BEFORE_TWO_STEP, buildApp, type Actor } from "../src/core/http.ts";
import { routes } from "../src/routes.ts";

// Reads src/routes.ts, so a new route is refused to an owner without two-step
// sign-in unless someone adds it to the short list on purpose.
const owner: Actor = { id: "u1", name: "Maya", email: "maya@quillmere.example", role: "owner", sessionId: "s1", twoStep: false };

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

test("an owner without two-step sign-in reaches only the public routes and the short list", async () => {
  const open: string[] = [];
  for (const definition of routes) {
    const { reached, refused } = await codeFor(definition, owner);
    expect(reached, `${definition.method} ${definition.path}`).toBe(!refused);
    if (reached && definition.access !== "public") open.push(`${definition.method} ${definition.path}`);
    // With it on, the same owner gets in everywhere an owner may.
    expect((await codeFor(definition, { ...owner, twoStep: true })).refused).toBe(false);
  }
  expect(open.sort()).toEqual([...BEFORE_TWO_STEP].sort());
  expect(open.length).toBeLessThan(routes.length / 4);
});
