import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import { outputs, sources, syncRuns, workspace } from "../../db/schema.ts";
import { listReviews } from "../../review/store.ts";
import { db, settings } from "../../review/test-kit.ts";
import { job } from "./job.ts";

test("a review made before the week's last sync is made again once, unless someone touched it", async () => {
  const now = new Date();
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
  await loadSample(env, { timeZone: "America/New_York" }, now);
  const run = async (at = new Date()) => {
    await using workflow = await introspectWorkflow(env.BACKUP);
    const result = await job.run!({ db, env, now: at, workspace: await settings() } as never);
    const [started] = await workflow.get();
    await started?.waitForStatus("complete");
    return { result, made: started !== undefined };
  };
  const newest = async () => (await listReviews(db, true))[0]!.id;
  expect((await run()).made).toBe(true);
  const first = await newest();
  expect((await run()).made).toBe(false);

  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() });
  const late = (id: string) => db.insert(syncRuns).values({ id, sourceId: "crm", started: new Date(), finished: new Date(Date.now() + 1), status: "ok" });
  await late("r1");
  await new Promise((done) => setTimeout(done, 5));
  expect((await run()).made).toBe(true);
  const second = await newest();
  expect(second).not.toBe(first);
  await late("r2"); // the next night
  expect((await run()).made).toBe(false);

  // Someone changed a word before the late data came.
  await db.update(outputs).set({ createdAt: new Date(0) }).where(eq(outputs.id, second));
  await env.DB.prepare("UPDATE outputs SET body_json = json_set(body_json, '$.rev', 1) WHERE id = ?1").bind(second).run();
  expect((await run()).made).toBe(false);
  expect(await newest()).toBe(second);
});
