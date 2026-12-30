import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import { openDb } from "../../db/index.ts";
import { workspace } from "../../db/schema.ts";
import { METRICS } from "../../metrics/index.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
async function read() {
  const [settings] = await db.select().from(workspace);
  return output.parse(await job.read({ db, env, now: new Date(), workspace: settings!, role: "reader" }));
}

test("the page has every number for last week, and an empty install has none", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  const empty = await read();
  expect(empty.bridge).toBeNull();
  expect(empty.cards.every((card) => card.value === null && card.asOf === null)).toBe(true);

  await loadSample(env, { timeZone: "America/New_York" }, new Date());
  const page = await read();
  expect(page.cards.map((card) => card.definition.id)).toEqual([...METRICS]);
  expect(page.cards.every((card) => card.value !== null && card.trend.length === 12)).toBe(true);
  expect(page.bridge).not.toBeNull();
});
