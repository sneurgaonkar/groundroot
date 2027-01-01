import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { workspace } from "../db/schema.ts";
import { finishedWeeks } from "../metrics/index.ts";
import { readMaking } from "./making.ts";
import { startReview } from "./run.ts";
import { listReviews, loadReview } from "./store.ts";
import { db, settings } from "./test-kit.ts";

test("the real Workflow makes a review, with the AI off", async () => {
  const now = new Date();
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
  await loadSample(env, { timeZone: "America/New_York" }, now);
  const week = finishedWeeks({ now, workspace: await settings() })[0]!.from;
  await using workflow = await introspectWorkflow(env.BACKUP);
  await startReview(env, db, await settings(), { week, replace: false }, null, now);
  expect((await readMaking(db, now)).running).toBe(true);
  await (await workflow.get())[0]!.waitForStatus("complete");
  expect(await readMaking(db, new Date())).toEqual({ running: false, error: null });
  const [made] = await listReviews(db, true);
  expect(made).toMatchObject({ week, status: "draft", version: 1 });
  expect((await loadReview(db, made!.id))!.body).toMatchObject({ written: "template", writtenCode: "ai_off" });
});
