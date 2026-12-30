// The first days with a real tool: little data, and often the sample still there.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample, removeSample } from "../../sample/load.ts";
import { openDb } from "../db/index.ts";
import { deals, leads, metricSnapshots, sources, workspace } from "../db/schema.ts";
import { METRICS, presetPeriod, readBoard, readWeeks, type MetricId, type MetricsContext } from "./index.ts";
import { saveWeeks } from "./snapshots.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const DAY = 86_400_000;
let ctx: MetricsContext;

/** `ages` in days before now, one contact each. */
const contacts = async (ages: readonly number[]) => { for (const [i, age] of ages.entries()) await db.insert(leads).values({ id: `l${i}`, sourceId: "hub", externalId: `${i}`, createdOn: new Date(NOW.getTime() - age * DAY), qualifiedOn: new Date(NOW.getTime() - age * DAY), source: "LinkedIn" }); };
const read = async () => {
  const board = await readBoard(ctx, METRICS, presetPeriod(ctx, "last_week"));
  return { ...board, of: (id: MetricId) => board.cards.find((card) => card.definition.id === id)! };
};

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
  const [settings] = await db.select().from(workspace);
  ctx = { db, workspace: settings!, now: NOW };
  await db.insert(sources).values({ id: "hub", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: NOW });
});

describe("a real tool next to the sample", () => {
  beforeEach(async () => { await loadSample(env, { timeZone: "America/New_York" }, NOW); });

  test("a few contacts of your own are no drop from the sample's level", async () => {
    await contacts([5, 100]);
    const { of, standouts, bridge } = await read();
    expect(of("leads")).toMatchObject({ value: 1, sample: false, against: [], comparison: { state: "too_few", usual: null, say: "Not enough to compare yet. HubSpot has 2 contacts so far. We compare weeks once there are 20." } });
    // The weeks before are HubSpot's own too, and never the sample's 35 a week.
    expect(Math.max(...of("leads").trend.map((point) => point.value ?? 0))).toBe(1);
    for (const id of ["open_pipeline", "sessions", "ad_spend"] as const) {
      expect(of(id).sample, id).toBe(true);
      expect(of(id).notes[0]).toMatch(/^This comes from the sample company/);
    }
    expect(bridge!.notes[0]).toMatch(/^This comes from the sample company/);
    expect(standouts).toEqual({ state: "nothing", found: [], held: [], say: "Not enough to compare yet. HubSpot has 2 contacts so far. We compare weeks once there are 20. Numbers from the sample company are left out here." });
  });

  test("no number is half yours and half the sample's, also not from an old copy", async () => {
    await contacts([5, 100]);
    const mixed = { currency: "USD", source: "hub+smp_source", zone: "America/New_York" };
    const cost = (await read()).of("cost_per_qualified_lead");
    expect(cost).toMatchObject({ value: null, sample: false, complete: false });
    expect(cost.notes[0]).toMatch(/^Part of this would be yours/);
    await db.insert(metricSnapshots).values({ id: "smp_old", weekStart: cost.trend.at(-1)!.weekStart, metric: "cost_per_qualified_lead", dimensionsJson: mixed, value: 999, definitionVersion: cost.definition.version, complete: true });
    expect((await readWeeks(ctx, "cost_per_qualified_lead", 12)).every((point) => point.value === null)).toBe(true);
    await saveWeeks(ctx);
    expect((await db.select().from(metricSnapshots)).filter((row) => row.metric === "cost_per_qualified_lead").map((row) => row.id)).toEqual(["smp_old"]);
  });

  test("your own unusual week still stands out, and the sample's don't", async () => {
    await contacts([...Array.from({ length: 10 }, (_, week) => [0, 1].map((n) => 9 + n + week * 7)).flat(), ...Array.from({ length: 12 }, () => 4)]);
    const { standouts } = await read();
    expect(standouts.found.map((one) => one.id)).toEqual(["leads", "qualified_leads"]);
    expect(standouts.found[0]!.say).toMatch(/^12, which is 10 \(500%\) above the usual 2\.$/);
    expect(standouts.say).toMatch(/Numbers from the sample company are left out here\.$/);
  });

  test("a connected tool that brought nothing leaves the sample as it was", async () => {
    const { cards, standouts } = await read();
    expect(cards.some((card) => card.sample)).toBe(false);
    expect(standouts.say).not.toMatch(/sample/);
  });

  test("once the sample is gone, the numbers without a tool say what is missing", async () => {
    await contacts([5, 100]);
    await removeSample(env);
    const { of, standouts, bridge } = await read();
    expect(bridge).toBeNull();
    expect(of("open_pipeline")).toMatchObject({ value: null, sample: false, notes: expect.arrayContaining(["HubSpot is connected and has brought no deals yet."]) });
    expect(of("sessions").notes).toContain("No connected tool has brought visits yet. Connect Google Analytics under Connections.");
    expect(standouts).toMatchObject({ state: "nothing", found: [], say: "Not enough to compare yet. HubSpot has 2 contacts so far. We compare weeks once there are 20." });
  });
});

test("one deal in a small account is no finding", async () => {
  await contacts([5, 100]);
  await db.insert(deals).values({ id: "d", sourceId: "hub", externalId: "d", name: "Deal", stage: "won", amount: 500_000, currency: "USD", createdOn: new Date(NOW.getTime() - 100 * DAY), closedAt: new Date(NOW.getTime() - 4 * DAY), isOpen: false, isWon: true });
  const { cards, standouts } = await read();
  expect(standouts.found).toEqual([]);
  expect(cards.filter((card) => card.comparison.state === "above" || card.comparison.state === "below")).toEqual([]);
  expect(cards.find((card) => card.definition.id === "won_revenue")!.comparison.say).toBe("Not enough to compare yet. HubSpot has 1 deal so far. We compare weeks once there are 20.");
});
