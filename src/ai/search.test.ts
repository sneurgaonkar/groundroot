import { env } from "cloudflare:workers";
import { beforeEach, expect, test, vi } from "vitest";
import { all, db, seedPeople } from "../brain/test-helpers.ts";
import { searchWeb } from "./search.ts";

beforeEach(seedPeople);
const hub = (websearch: unknown, more = {}) => ({ ...env, AI: { websearch }, ...more }) as unknown as Env;
const runs = () => all("select module, model, status, cost_estimate from ai_runs");

test("gives addresses only, asks for a short text, and counts what it costs", async () => {
  const websearch = vi.fn(async (_request: { query: string }) => Response.json({ items: [{ url: "https://a.example/", title: "Never kept", description: "Never kept" }] }));
  expect(await searchWeb({ env: hub(websearch), db }, "q".repeat(900))).toEqual(["https://a.example/"]);
  expect(websearch.mock.lastCall![0]).toMatchObject({ provider: "linkup", limit: 10, query: "q".repeat(200) });
  expect(await runs()).toEqual([{ module: "brain", model: "websearch/linkup", status: "ok", cost_estimate: 0.005 }]);
});
test.each([
  ["search_unpaid", async () => new Response("{}", { status: 402 })], ["search_failed", async () => new Response("", { status: 500 })],
  ["search_failed", async () => Response.json({ items: "odd" })], ["search_failed", async () => { throw new Error("secret words"); }],
])("%s", async (code, answer) => {
  await expect(searchWeb({ env: hub(answer), db }, "x")).rejects.toMatchObject({ code });
  expect(await runs()).toMatchObject([{ status: "failed", cost_estimate: 0 }]);
});
test("stays within the monthly limit, and off means off", async () => {
  const never = vi.fn();
  await expect(searchWeb({ env: hub(never, { AI_MONTHLY_LIMIT_USD: "0" }), db }, "x")).rejects.toMatchObject({ code: "ai_off" });
  await env.DB.prepare("insert into ai_runs (id, module, model, tokens_in, tokens_out, cost_estimate, status, created_at) values ('a', 'ask', 'm', 1, 1, 20, 'ok', ?)").bind(Date.now()).run();
  await expect(searchWeb({ env: hub(never), db }, "x")).rejects.toMatchObject({ code: "ai_limit" });
  expect(never).not.toHaveBeenCalled();
});
