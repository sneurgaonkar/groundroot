import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { REAL_MOVES, weeklyTotals } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { localDay } from "../core/dates.ts";
import { openDb } from "../db/index.ts";
import { sources, workspace } from "../db/schema.ts";
import { METRICS, presetPeriod, readBoard, type Card, type MetricsContext } from "./index.ts";
import { partMoves, sizeOf, standoutsOf, usualParts } from "./standouts.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const ZONE = "America/New_York";
const round = (value: number) => Math.round(value * 100) / 100;
const sum = (list: readonly number[]) => round(list.reduce((all, one) => all + one, 0));

describe("the sample company", () => {
  let ctx: MetricsContext;
  beforeEach(async () => {
    await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: ZONE });
    await loadSample(env, { timeZone: ZONE }, NOW);
    const [settings] = await db.select().from(workspace);
    ctx = { db, workspace: settings!, now: NOW };
  });
  const weeks = weeklyTotals(generateSample(localDay(NOW, ZONE), ZONE), localDay(NOW, ZONE), ZONE);
  const board = (week: number) => readBoard(ctx, METRICS, { from: weeks[week - 1]!.start, to: weeks[week - 1]!.end });

  test("the week LinkedIn was off says where the leads are missing, and never why", async () => {
    const { standouts, cards } = await board(21);
    expect(standouts.state).toBe("found");
    expect(standouts.found.map((one) => one.id)).toEqual(["leads", "cost_per_qualified_lead", "ad_spend"]);
    expect(standouts.found[0]).toEqual({
      id: "leads", title: "New leads", state: "below", say: "21, which is 14.5 (41%) below the usual 35.5.", short: "21, which is 41% below the usual 35.5.",
      where: "Most of the difference is in LinkedIn: 14.2 fewer than usual. The rest together: 0.3 fewer.",
    });
    expect(standouts.found[2]!.where).toMatch(/^Most of the difference is in LinkedIn: clinic managers: \$3,416 less than usual\./);
    expect(standouts.say).toBe("Also unusual: Key actions. The other 11 numbers are close to usual.");
    expect(JSON.stringify(standouts)).not.toMatch(/cause|because|due to/i);
    const leads = cards.find((card) => card.definition.id === "leads")!;
    expect(Object.fromEntries(leads.against.filter((part) => part.value > 0).map((part) => [part.label, part.value]))).toEqual(weeks[20]!.leadsByChannel);
  });

  test("a rise in every channel is called spread out", async () => {
    const { found } = (await board(26)).standouts;
    expect(found[0]).toMatchObject({ id: "leads", say: "53, which is 17.5 (49%) above the usual 35.5.", where: "The difference is spread out. The largest part is LinkedIn: 7.9 more than usual. The rest together: 9.6 more." });
  });

  test("each week names just the planted moves, and the parts add up to the number, its usual level and the difference", async () => {
    for (const week of [20, 21, 22, 23, 26]) {
      const { standouts, cards } = await board(week);
      const planted = Object.keys(REAL_MOVES[week] ?? {}).filter((id) => id !== "pushed_deals");
      expect(standouts.found.map((one) => one.id).filter((id) => id !== "pushed_deals").every((id) => planted.includes(id)), `week ${week}`).toBe(true);
      expect(standouts.found.length > 0, `week ${week}`).toBe(planted.length > 0);
      for (const { definition, value, comparison, against } of cards) {
        const unusual = comparison.state === "above" || comparison.state === "below";
        expect(against.length > 0, `${definition.id} in week ${week}`).toBe(unusual && (definition.splitBy === "channel" || definition.splitBy === "campaign"));
        if (against.length === 0) continue;
        expect(sum(against.map((part) => part.value))).toBe(value);
        expect(sum(against.map((part) => part.usual))).toBe(comparison.usual);
        expect(sum(against.map((part) => part.difference))).toBe(round(value! - comparison.usual!));
      }
    }
  });

  test("an ordinary week says so in one line", async () => {
    expect((await board(20)).standouts).toEqual({ state: "none", found: [], held: [], say: "Nothing is out of the ordinary. All 15 numbers we could compare are close to the usual level." });
  });

  test("a longer period is held against as many usual weeks", async () => {
    const { cards: [leads], standouts } = await readBoard(ctx, ["leads"], { from: weeks[24]!.start, to: weeks[25]!.end });
    expect(leads!.comparison.state).toBe("above");
    expect(sum(leads!.against.map((part) => part.usual))).toBe(leads!.comparison.usual! * 2);
    expect(sum(leads!.against.map((part) => part.difference))).toBe(leads!.value! - leads!.comparison.usual! * 2);
    expect(standouts.found[0]!.say).toBe(`${leads!.value}, which is ${leads!.value! - leads!.comparison.usual! * 2} (${Math.round((leads!.value! / (leads!.comparison.usual! * 2) - 1) * 100)}%) above the usual ${leads!.comparison.usual! * 2} for this many days.`);
  });

  test("days that aren't over aren't judged", async () => {
    expect((await readBoard(ctx, METRICS, presetPeriod(ctx, "this_week"))).standouts).toMatchObject({ state: "nothing", found: [], held: [], say: "Not compared yet, because these days aren't over." });
  });

  test("late data is said instead of a finding", async () => {
    await db.update(sources).set({ route: "direct", kind: "hubspot", lastOkAt: new Date(NOW.getTime() - 40 * 3_600_000) });
    const { standouts } = await board(26);
    expect(standouts.found.map((one) => one.id)).not.toContain("leads");
    expect(standouts.held).toContain("New leads");
    expect(standouts.say).not.toMatch(/ordinary/);
  });
});

const card = (id: "leads" | "win_rate" | "won_revenue", value: number | null, usual: number | null, more: Partial<Card> = {}) => ({
  definition: { id, title: id, unit: id === "leads" ? "count" as const : id === "win_rate" ? "rate" as const : "money" as const, version: 1, text: "", factKey: null, splitBy: null, better: null },
  period: { from: "2027-02-22", to: "2027-02-28" }, currency: id === "won_revenue" ? "USD" : null, value, parts: [], asOf: null, late: false, sample: false, complete: true, notes: [], against: [], trend: [],
  comparison: { state: value === null ? "unknown" as const : usual === null ? "too_early" as const : value === usual ? "usual" as const : value > usual ? "above" as const : "below" as const, usual, say: "Its own reason." }, expected: usual, ...more,
});

test("the wording holds at the edges", () => {
  expect(standoutsOf([card("leads", null, null)])).toMatchObject({ state: "nothing", say: "There are no numbers for these days yet." });
  expect(standoutsOf([card("leads", 5, null)])).toMatchObject({ state: "nothing", say: "Its own reason." });
  expect(standoutsOf([card("leads", 50, 10, { complete: false })])).toMatchObject({ state: "nothing", found: [], held: ["leads"], say: expect.stringMatching(/late or not all here/) });
  expect(standoutsOf([card("leads", 10, 10)]).say).toBe("Nothing is out of the ordinary. The one number we could compare is close to the usual level.");
  expect(standoutsOf([card("won_revenue", 2_180_000, 0)]).found[0]!.say).toBe("$21,800. The usual is $0.");
  expect(standoutsOf([card("win_rate", 0.24, 0.3)]).found[0]).toMatchObject({ say: "24%, which is 6 points below the usual 30%.", short: "24%, which is 6 points below the usual 30%." });
  const against = [{ label: "Referral", value: 160, usual: 10, difference: 150 }, { label: "Email", value: 0, usual: 20, difference: -20 }];
  expect(standoutsOf([card("leads", 160, 30, { against })]).found[0]!.where).toBe("Most of the difference is in Referral: 150 more than usual. The rest together: 20 fewer.");
  expect(standoutsOf([card("leads", 160, 10, { against: [against[0]!] })]).found[0]!.where).toBe("Most of the difference is in Referral: 150 more than usual.");
  expect(sizeOf(0.01, "rate", null)).toBe("1 point");
});

test("a usual level is split into parts that add up to it, whatever the shares", () => {
  const thirds = [[{ label: "a", value: 1 }, { label: "b", value: 1 }], [{ label: "c", value: 1 }]];
  expect(usualParts(10, thirds, "count").map((part) => part.value)).toEqual([3.4, 3.3, 3.3]);
  for (const [usual, unit] of [[35.5, "count"], [142.25, "count"], [583_000, "money"], [583_001, "money"]] as const) expect(sum(usualParts(usual, thirds, unit).map((part) => part.value))).toBe(usual);
  // Nothing in those weeks can't be shared out.
  expect(usualParts(10, [[], []], "count")).toEqual([]);
  expect(partMoves([{ label: "new", value: 4 }], [{ label: "gone", value: 6 }])).toEqual([{ label: "gone", value: 0, usual: 6, difference: -6 }, { label: "new", value: 4, usual: 0, difference: 4 }]);
});
