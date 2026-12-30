import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { API } from "../core/contract.ts";
import { addWorkspace, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { metricRoutes } from "./routes.ts";

const get = async (path: string, role: (typeof ROLES_AND_NOBODY)[number] = "reader") => {
  const response = await request("GET", path, role, {}, env, metricRoutes);
  return { status: response.status, body: (await response.json()) as any };
};
beforeEach(async () => {
  await addWorkspace();
  await loadSample(env, { timeZone: "America/New_York" }, new Date());
});

test("everyone signed in may read numbers and their rows, and nobody else", async () => {
  const { body: { period: { from, to } } } = await get("/api/numbers");
  for (const role of ROLES_AND_NOBODY) {
    for (const path of ["/api/numbers", `/api/numbers/leads/rows?from=${from}&to=${to}`, `/api/bridge/won/rows?from=${from}&to=${to}`]) {
      expect((await get(path, role)).status, `${path} as ${role}`).toBe(role ? 200 : 401);
    }
  }
});

test("answers fit the contract, and rows come a page at a time", async () => {
  const board = API.numbers.returns.parse((await get("/api/numbers?period=last_4_weeks")).body);
  expect(board.cards).toHaveLength(15);
  const { from, to } = board.period;
  const leads = board.cards.find((card) => card.definition.id === "leads")!;
  const first = API.numberRows.returns.parse((await get(`/api/numbers/leads/rows?from=${from}&to=${to}`)).body);
  expect(first).toMatchObject({ total: leads.value, definition: { id: "leads" }, currency: "USD" });
  expect(first.rows).toHaveLength(50);
  const second = (await get(`/api/numbers/leads/rows?from=${from}&to=${to}&after=${encodeURIComponent(first.next!)}`)).body;
  expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(100);
  const won = API.bridgeRows.returns.parse((await get(`/api/bridge/won/rows?from=${from}&to=${to}`)).body);
  expect(won.rows.reduce((sum, row) => sum + row.value, 0)).toBe(board.bridge!.won);
});

test("bad input is refused with a way forward", async () => {
  for (const [path, status, code] of [
    ["/api/numbers?period=yesterday", 400, "bad_input"], ["/api/numbers?from=2026-01-01", 400, "period_not_usable"], ["/api/numbers?from=2026-02-01&to=2026-01-01", 400, "period_not_usable"],
    ["/api/numbers?from=2020-01-01&to=2026-01-01", 400, "period_not_usable"], ["/api/numbers?from=2026-01-01&to=2099-01-01", 400, "period_not_usable"],
    ["/api/numbers/salaries/rows?from=2026-01-01&to=2026-01-02", 404, "not_found"], ["/api/bridge/everything/rows?from=2026-01-01&to=2026-01-02", 404, "not_found"],
    ["/api/numbers/leads/rows", 400, "bad_input"], ["/api/numbers/leads/rows?from=2026-01-01&to=2026-01-02&after=x", 400, "bad_input"], ["/api/numbers/sessions/rows?from=2026-01-01&to=2026-01-02&after=x~y", 400, "bad_input"],
  ] as const) expect(await get(path), path).toMatchObject({ status, body: { error: { code } } });
});
