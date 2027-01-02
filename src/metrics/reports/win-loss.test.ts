import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample, type SampleRows } from "../../../sample/generate.ts";
import { loadSample } from "../../../sample/load.ts";
import { halfYear, winLossKey } from "../../../sample/report-key.ts";
import { reportRoutes } from "../../reports/routes.ts";
import { buildApp, type Actor } from "../../core/http.ts";
import { openDb } from "../../db/index.ts";
import { calls, companies, deals, facts, quotes, sources, utterances, workspace } from "../../db/schema.ts";
import type { MetricsContext } from "../types.ts";
import { chanceOfDifference } from "../usual.ts";
import { buildReport, reportRows } from "./index.ts";
import type { Opens, Report } from "./shape.ts";
import { LEAST_DEALS, verdictOn } from "./win-loss.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const zone = "America/New_York";
const open = async (more: Partial<typeof workspace.$inferInsert> = {}): Promise<MetricsContext> => {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: zone, ...more });
  return { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
};
const table = (report: Report, id: string) => report.tables.find((one) => one.id === id)!;
const row = (report: Report, id: string, label: string) => table(report, id).rows.find((one) => one.label === label)!;
const allRows = async (ctx: MetricsContext, { show, part, from, to }: Opens, sees = true) => {
  const rows: Awaited<ReturnType<typeof reportRows>>["rows"] = [];
  for (let after: string | undefined; ;) {
    const found = await reportRows(ctx, show, { from, to }, { ...(part !== null && { part }), ...(after && { after }), sees });
    rows.push(...found.rows);
    if (!found.next) { expect(rows).toHaveLength(found.total); return rows; }
    after = found.next;
  }
};

describe("the sample company", () => {
  let ctx: MetricsContext, rows: SampleRows, report: Report;
  beforeEach(async () => { ctx = await open(); await loadSample(env, { timeZone: zone }, NOW); rows = generateSample("2026-12-29", zone); report = await buildReport(ctx, "win-loss"); });

  test("the report matches the answer key", async () => {
    const key = winLossKey(rows, zone, halfYear("2026-12-29"));
    expect(report.period).toEqual(halfYear("2026-12-29"));
    expect(report.numbers.map((one) => one.value)).toEqual([key.all.rate, key.all.won, key.all.lost, key.all.size]);
    for (const id of ["industries", "sizes", "sources", "competitors"] as const) {
      const shown = Object.fromEntries(table(report, id).rows.map(({ label, values }) => [label, values]));
      expect(shown, id).toEqual(Object.fromEntries(Object.entries(key[id]).map(([label, one]) => [label, [one.deals, one.rate, ...(one.rate === null ? [null, null] : [one.size, one.days]), one.quotes]])));
    }
    expect(Object.fromEntries(table(report, "reasons").rows.map(({ label, values }) => [label, values]))).toEqual(Object.fromEntries(Object.entries(key.reasons).map(([label, one]) => [label, [one.lost, one.won, one.size, one.quotes]])));
    expect(Object.fromEntries(table(report, "topics").rows.map(({ label, values }) => [label.toLowerCase(), values]))).toEqual(Object.fromEntries(Object.entries(key.topics).map(([label, one]) => [label, [one.lost, one.won, one.rate, one.quotes]])));
    expect(table(report, "verdicts").rows.map((one) => one.label)).toEqual(key.verdicts);
    expect(report.main).toBe(`${key.all.won} of ${key.all.deals} deals that ended in the 26 weeks up to Dec 27, 2026 were won, which is 38%. Do more: 50 to 99 people.`);
  });

  test("every number that opens something opens exactly its deals and quotes", async () => {
    let opened = 0;
    for (const { id, columns, rows: all } of report.tables) for (const one of all) for (const [i, opens] of one.opens.entries()) {
      if (!opens || id === "verdicts") continue;
      const found = await allRows(ctx, opens);
      const deals = columns[i]!.title === "Win rate" ? one.values[0]! + (id === "topics" ? one.values[1]! : 0) : one.values[i]!;
      expect(found.length, `${id} ${one.label} ${columns[i]!.title}`).toBe(deals);
      expect(new Set(found.map((each) => each.kind))).toEqual(new Set([opens.show === "wl_quotes" ? "quote" : "deal"]));
      opened++;
    }
    expect(opened).toBeGreaterThan(50);
    expect((await allRows(ctx, report.numbers[3]!.opens)).map((one) => one.value).sort((a, b) => a - b)[51]).toBe(report.numbers[3]!.value);
    expect((await allRows(ctx, report.numbers[0]!.opens)).filter((one) => one.detail!.includes("Won"))).toHaveLength(report.numbers[1]!.value!);
  });

  test("the copy that everyone gets names no company, no deal and no customer, and never says that one thing caused another", () => {
    const words = JSON.stringify(report);
    for (const { name } of [...rows.companies, ...rows.deals, ...rows.people]) expect(words).not.toContain(name);
    expect(words).not.toMatch(/\bcaus(?:e|ed|es|ing)\b|because of|\bled to\b|thanks to/i);
    expect(table(report, "verdicts").rows.map((one) => one.note)).toEqual(["It went together with winning more often.", "It went together with winning less often."]);
  });
});

describe("made-up deals", () => {
  const period = halfYear("2026-12-29");
  type Plan = { won: number; lost: number; source?: string; reason?: string | null; currency?: string };
  let n = 0;
  async function add(plans: Plan[]) {
    for (const { won, lost, source = "Ads", reason = null, currency = "USD" } of plans) {
      for (let i = 0; i < won + lost; i++) await db.insert(deals).values({ id: `d${++n}`, sourceId: "crm", externalId: `d${n}`, companyId: "c1", name: `Deal ${n}`, stage: "Closed", amount: 100_00, currency, createdOn: new Date("2026-09-01T12:00:00Z"), closedAt: new Date("2026-10-01T12:00:00Z"), source, closeReason: reason, isOpen: false, isWon: i < won });
    }
  }
  beforeEach(async () => {
    n = 0;
    await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW });
    await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "c1", name: "Aspen Clinic" });
  });

  test("a group with too few deals shows its count, and no rate and no verdict, however clear it looks", async () => {
    await add([{ won: LEAST_DEALS - 1, lost: 0, source: "Referral" }, { won: 0, lost: 30 }]);
    const report = await buildReport(await open(), "win-loss");
    expect(row(report, "sources", "Referral")).toMatchObject({ note: "Too few deals for a rate", values: [LEAST_DEALS - 1, null, null, null, 0] });
    expect(table(report, "verdicts")).toMatchObject({ rows: [], note: expect.stringMatching(/^Nothing stands out\./) });
    await add([{ won: 1, lost: 0, source: "Referral" }]);
    const after = await buildReport(await open(), "win-loss");
    expect(row(after, "sources", "Referral").values.slice(0, 2)).toEqual([LEAST_DEALS, 1]);
    expect(table(after, "verdicts").rows.map((one) => one.label)).toEqual(["Do more: deals from Referral", "Stop, or change it: deals from Ads"]);
  });

  test("the rule needs enough deals on both sides, a clear distance and more than luck", () => {
    expect(verdictOn(9, 9, 0, 40)).toBeNull();
    expect(verdictOn(10, 10, 0, 9)).toBeNull();
    expect(verdictOn(6, 10, 4, 10)).toBeNull();
    // Sure, and too small to matter.
    expect(verdictOn(5_500, 10_000, 5_000, 10_000)).toBeNull();
    expect([verdictOn(18, 22, 21, 81), verdictOn(3, 30, 20, 40)]).toEqual(["more", "less"]);
    // A known table: 8 of 10 next to 1 of 6.
    expect(chanceOfDifference(8, 10, 1, 6)).toBeCloseTo(0.035, 3);
    expect(chanceOfDifference(5, 10, 5, 10)).toBe(1);
  });

  test("a reason used once or twice can be about a person, so the copy doesn't name it, and a reader doesn't see it", async () => {
    await add([{ won: 0, lost: 2, reason: "Dana Mock left the company" }, { won: 0, lost: 2, reason: "price" }, { won: 1, lost: 3, reason: "Price" }]);
    const ctx = await open(), report = await buildReport(ctx, "win-loss");
    expect(JSON.stringify(report)).not.toContain("Dana");
    expect(table(report, "reasons").rows.map((one) => [one.label, one.values.slice(0, 2)])).toEqual([["Price", [5, 1]], ["Rarer reasons", [2, 0]]]);
    const rare = table(report, "reasons").rows[1]!.opens[0]!;
    expect((await allRows(ctx, rare, true))[0]!.detail).toContain("Dana Mock left");
    expect((await allRows(ctx, rare, false))[0]!.detail).toBe("Aspen Clinic · Lost · $100 · 30 days to close");
  });

  test("with no reason at all it says where to pick the field, and a deal in another currency is left out with a note", async () => {
    await add([{ won: 1, lost: 1 }, { won: 3, lost: 0, currency: "EUR" }]);
    const report = await buildReport(await open(), "win-loss");
    expect(table(report, "reasons")).toMatchObject({ rows: [], note: "HubSpot hasn't brought a reason for any of these deals. An owner can pick the field that holds it under Connections, in the settings of HubSpot." });
    expect(report.numbers.map((one) => one.value)).toEqual([0.5, 1, 1, 100_00]);
    expect(report.notes.join(" ")).toContain("3 deals in another currency are left out");
  });

  test("without a CRM, or without a deal that ended, it says so and makes up nothing", async () => {
    await add([{ won: 0, lost: 1 }]);
    await db.update(deals).set({ isOpen: true, closedAt: null });
    expect(await buildReport(await open(), "win-loss")).toMatchObject({ tables: [], main: "No deal was won or lost in the 26 weeks up to Dec 27, 2026." });
    await db.delete(deals); await db.delete(companies); await db.delete(sources);
    const none = await buildReport(await open(), "win-loss");
    expect(none).toMatchObject({ tables: [], main: expect.stringContaining("Connect your CRM under Connections") });
    expect(none.numbers.every((one) => one.value === null)).toBe(true);
  });

  test("only a customer's words count, from a call that everyone agreed to and before the deal ended", async () => {
    await add([{ won: 0, lost: 1 }]);
    await db.insert(facts).values({ id: "f1", key: "competitor.relay", type: "competitor", statement: "Relay is cheaper.", valueJson: { name: "Relay" }, status: "approved" });
    const call = async (id: string, text: string, more: Partial<typeof calls.$inferInsert> = {}, isCustomer = true) => {
      await db.insert(calls).values({ id, sourceId: "crm", externalId: id, title: "Call", companyId: "c1", dealId: "d1", startedAt: new Date("2026-09-20T12:00:00Z"), consentConfirmed: true, ...more });
      await db.insert(utterances).values({ id: `u-${id}`, callId: id, position: 1, speakerRef: "x", isCustomer, text });
    };
    await call("late", "We picked Relay.", { startedAt: new Date("2026-10-02T12:00:00Z") });
    await call("no", "Relay is cheaper.", { consentConfirmed: false });
    await call("rep", "Do you also look at Relay?", {}, false);
    await call("word", "We relay every message by hand.");
    const named = async () => table(await buildReport(await open(), "win-loss"), "competitors").rows.map((one) => one.label);
    expect(await named()).toEqual(["No competitor named"]);
    await call("yes", "Relay offered us less.", { dealId: null });
    expect(await named()).toEqual(["Relay"]);
  });

  test("a reader gets the company and the topic of a quote, and its words only once it's cleared", async () => {
    await add([{ won: 0, lost: 1 }]);
    await db.insert(quotes).values([
      { id: "q1", companyId: "c1", topic: "price", text: "It costs too much.", saidOn: "2026-09-20" }, { id: "q2", companyId: "c1", topic: "price", text: "It is worth it.", saidOn: "2026-09-21", approvedForUse: true },
    ]);
    await open();
    const ask = async (role: Actor["role"]) => {
      const app = buildApp(reportRoutes, { getActor: async () => ({ id: role, name: "Mock", email: `${role}@quillmere.example`, role, sessionId: "s", twoStep: true }) });
      const response = await app.request(`/api/reports/rows/wl_quotes?${new URLSearchParams({ part: "topic:price", ...period })}`, {}, env);
      return ((await response.json()) as { rows: { title: string; detail: string }[] }).rows.map((one) => one.title);
    };
    expect(await ask("owner")).toEqual(["“It is worth it.”", "“It costs too much.”"]);
    expect(await ask("editor")).toEqual(await ask("owner"));
    expect(await ask("reader")).toEqual(["“It is worth it.”", "You can read this once an owner or editor clears it for use."]);
    await open({ readersSeeTranscripts: true });
    expect(await ask("reader")).toEqual(await ask("owner"));
  });
});
