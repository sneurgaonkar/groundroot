import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { openDb } from "../db/index.ts";
import { settingsSnapshots, sources } from "../db/schema.ts";
import { settingChanges } from "./settings.ts";

const db = openDb(env);
const WEEK = { from: "2027-02-26", to: "2027-03-07" };
beforeEach(async () => void await db.insert(sources).values(["s", "other"].map((id) => ({ id, kind: "ad_spend", route: "csv" as const, label: "Ads", status: "connected" as const, allowedActions: [] }))));
let n = 0;
const add = (day: string, values: Partial<typeof settingsSnapshots.$inferInsert> = {}) =>
  db.insert(settingsSnapshots).values({ id: `x${++n}`, sourceId: "s", externalId: `x${n}`, day, campaignRef: "linkedin_ads|Spring", name: "Spring", status: "running", budget: 30_000, currency: "USD", ...values });
const changes = async () => (await settingChanges({ db }, { id: "s" }, WEEK)).map(({ after, day, title, direction }) => [after, day, title, direction]);

test("a campaign that was paused and started again, and a budget that changed", async () => {
  await add("2027-03-01"); await add("2027-03-02", { status: "paused" }); await add("2027-03-05", { budget: 45_050 });
  await add("2027-03-03", { status: "paused", campaignRef: "reddit_ads|Spring" });
  expect(await changes()).toEqual([
    ["2027-03-01", "2027-03-02", 'LinkedIn campaign "Spring" was paused', "down"],
    ["2027-03-02", "2027-03-05", 'LinkedIn campaign "Spring" was turned on', "up"],
    ["2027-03-02", "2027-03-05", 'LinkedIn campaign "Spring" got a higher budget: $451 after $300', "up"],
  ]);
});

test("a day without a word about it is stepped over, and another currency or source is no change", async () => {
  await add("2027-03-01"); await add("2027-03-02", { status: null, budget: null, currency: null }); await add("2027-03-03", { currency: "CAD", budget: 40_000 });
  await add("2027-03-03", { sourceId: "other", status: "paused" });
  expect(await changes()).toEqual([]);
});

test("files that are too far apart, or a change before or after these days, say nothing", async () => {
  await add("2027-02-20"); await add("2027-03-05", { status: "paused" });
  await add("2027-02-24", { campaignRef: "a_ads|b" }); await add("2027-02-25", { campaignRef: "a_ads|b", status: "paused" });
  await add("2027-03-07", { campaignRef: "c_ads|d" }); await add("2027-03-08", { campaignRef: "c_ads|d", status: "paused" });
  expect(await changes()).toEqual([]);
});
