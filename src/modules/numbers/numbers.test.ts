import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import { openDb } from "../../db/index.ts";
import { workspace } from "../../db/schema.ts";
import { METRICS } from "../../metrics/index.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
async function read(query?: Record<string, string>) {
  const [settings] = await db.select().from(workspace);
  return output.parse(await job.read({ db, env, now: new Date(), workspace: settings!, role: "reader", query }));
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
  // Whoever can open the page sees the goal, whatever days it shows.
  expect(page.targets).toMatchObject([{ id: "qualified_leads", goal: 45, factKey: "target.qualified_leads" }]);
  expect((await read({ period: "last_4_weeks" })).targets).toMatchObject([{ goal: 45 }]);
});

test("the page answers with the period in its address, and with last week if that can't be used", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  await loadSample(env, { timeZone: "America/New_York" }, new Date());
  const usual = await read();
  expect(usual.preset).toBe("last_week");
  const longer = await read({ period: "last_4_weeks", metric: "leads" });
  expect(longer.preset).toBe("last_4_weeks");
  expect(longer.period.to).toBe(usual.period.to);
  expect(longer.period.from < usual.period.from).toBe(true);

  const own = { from: longer.period.from, to: usual.period.from };
  expect(await read(own)).toMatchObject({ preset: null, period: own });
  const unusable: Record<string, string>[] = [{ period: "forever" }, { from: own.to, to: own.from }, { from: "yesterday", to: "today" }, { from: own.from, to: "2999-01-01" }, { from: own.from }];
  for (const odd of unusable) expect(await read(odd)).toMatchObject({ preset: "last_week", period: usual.period });
});
