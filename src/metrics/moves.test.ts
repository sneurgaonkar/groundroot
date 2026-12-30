import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { REAL_MOVES, STORIES, weeklyTotals } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { openDb } from "../db/index.ts";
import { facts, leads, sources, syncRuns, workspace } from "../db/schema.ts";
import { finishedWeeks, readHeard, readMoves, type MetricsContext, type RealMove } from "./index.ts";

const db = openDb(env);
const NOW = new Date("2027-03-10T15:00:00Z");
const ZONE = "America/New_York";
const weeks = weeklyTotals(generateSample("2027-03-10", ZONE), "2027-03-10", ZONE);
const startOf = (week: number) => weeks[week - 1]!.start;
const COMPETITORS = ["Brindlecrew", "Ovelshift", "Pellorota"];
const sum = (list: readonly number[]) => Math.round(list.reduce((all, one) => all + one, 0) * 100) / 100;

let ctx: MetricsContext;
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: ZONE });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const [settings] = await db.select().from(workspace);
  ctx = { db, workspace: settings!, now: NOW };
});

function addsUp(move: RealMove) {
  for (const split of move.splits) {
    expect(sum(split.parts.map((part) => part.value)), `${move.id} by ${split.by}`).toBe(move.value);
    if (split.by === "deal") continue;
    expect(sum(split.parts.map((part) => part.usual)), `${move.id} by ${split.by}`).toBe(move.usual);
    expect(sum(split.parts.map((part) => part.difference)), `${move.id} by ${split.by}`).toBe(move.difference);
  }
}

describe("the sample's seven stories", () => {
  test("each week has just its planted moves, five at most, and every split adds up to the whole", async () => {
    for (const week of [20, 21, 22, 23, 24, 25, 26]) {
      const { moves, sample, more, early, notFinal } = await readMoves(ctx, startOf(week));
      const planted = REAL_MOVES[week] ?? {};
      expect(Object.fromEntries(moves.map((move) => [move.id, move.state === "above" ? "up" : "down"])), `week ${week}`).toEqual(planted);
      expect([sample, more, early]).toEqual([true, [], []]);
      if (week < 26) expect(notFinal).toEqual([]);
      moves.forEach(addsUp);
    }
  });

  test("LinkedIn's pause sits in one channel and one campaign", async () => {
    const [leadMove] = (await readMoves(ctx, startOf(21))).moves;
    expect(leadMove).toMatchObject({ id: "leads", state: "below", value: 21, usual: 35.5, difference: -14.5, percent: 41, before: weeks[19]!.metrics.leads });
    expect(leadMove!.splits.map((split) => split.by)).toEqual(["channel", "campaign", "segment"]);
    expect(leadMove!.splits[0]!.parts[0]).toMatchObject({ label: "LinkedIn", difference: -14.2 });
  });

  test("the pushed deals are named, and the rest is one line", async () => {
    const [move] = (await readMoves(ctx, startOf(22))).moves;
    const split = move!.splits.find((one) => one.by === "deal")!;
    expect(split.parts.slice(0, 2).map((part) => ("id" in part ? part.id : null)).sort()).toEqual([...STORIES.pushedToApril.dealIds]);
  });

  test("the import is a data problem and no move", async () => {
    const { moves, problems } = await readMoves(ctx, startOf(23));
    expect(moves).toEqual([]);
    expect(problems).toMatchObject([{ kind: "import", metrics: ["leads"], count: STORIES.oldImport.importedLeads, counted: false }]);
  });

  test("one loud company isn't a trend, and four companies on one topic are", async () => {
    const heard = async (week: number) => readHeard(ctx, { from: weeks[week - 1]!.start, to: weeks[week - 1]!.end }, COMPETITORS, true);
    const { competitor, mentions, companies } = STORIES.oneLoudCustomer;
    expect(await heard(24)).toEqual({ topics: [], loud: [{ name: competitor, mentions, companies }] });
    const { topics, loud } = await heard(25);
    expect(loud).toEqual([]);
    expect(topics.map((one) => one.topic)).toEqual(["price"]);
    expect(topics[0]!.quotes.length).toBe(topics[0]!.companies);
    for (const week of [20, 21, 22, 23, 26]) expect(await heard(week), `week ${week}`).toEqual({ topics: [], loud: [] });
    // Next to a real tool, the sample's calls are nobody's news.
    expect(await readHeard(ctx, { from: weeks[24]!.start, to: weeks[24]!.end }, COMPETITORS, false)).toEqual({ topics: [], loud: [] });
  });
});

test("too little history says so and names no move", async () => {
  const early = await readMoves(ctx, startOf(5));
  expect(early.moves).toEqual([]);
  expect(early.early).toEqual(expect.arrayContaining(["New leads", "Ad spend"]));
  expect(finishedWeeks(ctx)[0]).toEqual({ from: weeks[25]!.start, to: weeks[25]!.end });
});

test("a definition that was changed that week ends the finding", async () => {
  const [old] = await db.select().from(facts).where(eq(facts.key, "definition.lead"));
  await db.update(facts).set({ status: "retired" }).where(eq(facts.id, old!.id));
  await db.insert(facts).values({ ...old!, id: "new", status: "approved", supersedesId: old!.id, approvedAt: new Date(`${startOf(21)}T15:00:00Z`) });
  const { moves, problems } = await readMoves(ctx, startOf(21));
  expect(moves.map((move) => move.id)).not.toContain("leads");
  expect(problems).toMatchObject([{ kind: "definition", metrics: ["leads"], on: startOf(21) }]);
});

test("a sync that failed before the week was in ends its findings, and one that worked later doesn't", async () => {
  await db.update(sources).set({ route: "direct", kind: "hubspot", label: "HubSpot", lastOkAt: new Date(`${startOf(26)}T08:00:00Z`) }).where(eq(sources.id, "smp_source"));
  await db.insert(syncRuns).values({ id: "r1", sourceId: "smp_source", started: new Date(`${weeks[25]!.end}T09:00:00Z`), status: "failed" });
  const broken = await readMoves(ctx, startOf(26));
  expect(broken.moves).toEqual([]);
  expect(broken.problems).toMatchObject([{ kind: "sync", source: "HubSpot", on: startOf(26) }]);
  expect(broken.problems[0]!.metrics).toContain("leads");
  expect(broken.late).toEqual(["HubSpot"]);
  await db.insert(syncRuns).values({ id: "r2", sourceId: "smp_source", started: new Date("2027-03-10T08:00:00Z"), status: "ok" });
  await db.update(sources).set({ lastOkAt: new Date("2027-03-10T08:00:00Z") });
  expect((await readMoves(ctx, startOf(26))).problems).toEqual([]);
});

test("whatever the week's contacts look like, the parts add up to the whole", async () => {
  // A small fixed dice, so that a failure can be repeated.
  let seed = 7;
  const dice = (sides: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % sides; };
  const channels = ["LinkedIn", "Referral", "Google Ads", null], campaigns = ["Spring", "Autumn", null];
  let moved = 0;
  for (let round = 0; round < 6; round++) {
    const rows = Array.from({ length: 20 + dice(120) }, (_, i) => ({
      id: `x${round}-${i}`, sourceId: "smp_source", externalId: `x${round}-${i}`, createdOn: new Date(new Date(`${startOf(26)}T14:00:00Z`).getTime() + dice(6) * 86_400_000),
      source: channels[dice(4)]!, campaign: campaigns[dice(3)]!, companyId: dice(3) === 0 ? null : `smp_company_${String(1 + dice(60)).padStart(4, "0")}`, createdByImport: false,
    }));
    for (let at = 0; at < rows.length; at += 10) await db.insert(leads).values(rows.slice(at, at + 10));
    const { moves } = await readMoves(ctx, startOf(26));
    moves.forEach(addsUp);
    moved += moves.filter((move) => move.id === "leads").length;
  }
  expect(moved).toBeGreaterThan(3);
});
