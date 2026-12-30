import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { sealSettings, TOOLS } from "../../connectors/index.ts";
import { openDb } from "../../db/index.ts";
import { jobs, sources, syncRuns } from "../../db/schema.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
const NOW = new Date("2027-03-01T15:00:00Z");
const read = async () => output.parse(await job.read({ db, env, now: NOW, workspace: null as never, role: "editor" }));
const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: "HubSpot", status: "connected" as const, allowedActions: [], createdAt: new Date(0), ...more });

test("a new install lists every tool, how to connect it, and nothing as connected", async () => {
  await db.insert(sources).values(source("smp_source", "sample", { route: "sample" }));
  const { tools } = await read();
  expect(tools.map((tool) => tool.kind)).toEqual(Object.keys(TOOLS));
  expect(tools.every((tool) => tool.connection === null)).toBe(true);
  expect(tools[0]!.routes.map((way) => way.route)).toEqual(["platform", "direct", "csv"]);
  // The steps ask for reading and nothing else.
  const scopes = tools[0]!.routes[1]!.needsKey!.help.match(/crm\.[\w.]+\w/g)!;
  expect(scopes).toHaveLength(3);
  expect(scopes.every((scope) => scope.endsWith(".read"))).toBe(true);
});

test("a stopped tool says why, how late it is and what is missing, and never shows its key", async () => {
  const late = new Date(NOW.getTime() - 27 * 60 * 60_000);
  await db.insert(sources).values(source("s1", "hubspot", { status: "needs_attention", lastOkAt: late, secretEncrypted: await sealSettings(env, "s1", { key: "very-secret" }) }));
  await db.insert(jobs).values({ id: "j", name: "sync:s1", lastErrorCode: "no_access" });
  await db.insert(syncRuns).values([
    { id: "r1", sourceId: "s1", started: new Date(1), status: "ok" },
    { id: "r2", sourceId: "s1", started: new Date(2), finished: new Date(3), status: "partial", rowsIn: 40, rowsSkipped: 2, errorPlain: "Deals didn't come in." },
  ]);
  const page = await read();
  expect(page.tools[0]!.connection).toMatchObject({
    state: "needs_attention", late: true, problem: { what: "Your role doesn't allow that." }, sync: { id: "r2", status: "partial", missing: "Deals didn't come in.", rowsSkipped: 2 },
  });
  expect(JSON.stringify(page)).not.toContain("very-secret");
});

test("Slack is never late", async () => {
  await db.insert(sources).values(source("s1", "slack"));
  expect((await read()).tools.find((tool) => tool.kind === "slack")!.connection).toMatchObject({ late: false });
});
