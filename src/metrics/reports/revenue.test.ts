import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample, type SampleRows } from "../../../sample/generate.ts";
import { loadSample } from "../../../sample/load.ts";
import { BOUGHT_MORE, NOT_BILLED, OTHER_CURRENCY } from "../../../sample/revenue.ts";
import { lastMonths, notBilledKey, revenueKey } from "../../../sample/revenue-key.ts";
import { openDb } from "../../db/index.ts";
import { companies, deals, revenueMonths, sources, workspace } from "../../db/schema.ts";
import { daysOf } from "../revenue.ts";
import type { MetricsContext } from "../types.ts";
import { buildReport, reportRows } from "./index.ts";
import { monthName } from "./revenue.ts";
import type { Opens, Report } from "./shape.ts";

const db = openDb(env), zone = "America/New_York", NOW = new Date("2026-12-29T15:00:00Z");
const open = async (now = NOW): Promise<MetricsContext> => {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: zone });
  return { db, workspace: (await db.select().from(workspace))[0]!, now };
};
const table = (report: Report, id: string) => report.tables.find((one) => one.id === id);
const values = (report: Report, id: string) => Object.fromEntries((table(report, id)?.rows ?? []).map((row) => [row.label, row.values]));
const allRows = async (ctx: MetricsContext, { show, part, from, to }: Opens) => {
  const rows: Awaited<ReturnType<typeof reportRows>>["rows"] = [];
  for (let after: string | undefined; ;) {
    const found = await reportRows(ctx, show, { from, to }, { ...(part !== null && { part }), ...(after && { after }) });
    rows.push(...found.rows);
    if (!found.next) { expect(rows).toHaveLength(found.total); return { rows, currency: found.currency }; }
    after = found.next;
  }
};

describe.each(["2026-12-29", "2027-03-01"])("the sample company on %s", (today) => {
  let ctx: MetricsContext, rows: SampleRows, report: Report;
  beforeEach(async () => { const now = new Date(`${today}T15:00:00Z`); ctx = await open(now); await loadSample(env, { timeZone: zone }, now); rows = generateSample(today, zone); report = await buildReport(ctx, "revenue"); });

  test("the bridge adds up for every month and currency, and matches the answer key", () => {
    const months = lastMonths(today, 12).toReversed();
    for (const currency of ["USD", "CAD"]) {
      const shown = table(report, `bridge_${currency}`)!, billed = table(report, `billed_${currency}`)!;
      expect([shown.currency, billed.currency]).toEqual([currency, currency]);
      expect(shown.rows.map((row) => row.label)).toEqual(months.map(monthName));
      let end: number | null = null;
      shown.rows.forEach((row, i) => {
        const key = revenueKey(rows, months[i]!, currency), [start, , , , , last] = row.values as number[];
        expect(row.values, `${currency} ${months[i]}`).toEqual([key.start, key.new, key.grown, -key.shrunk, -key.lost, key.end].map((value) => value + 0));
        expect((row.values as number[]).slice(0, 5).reduce((a, b) => a + b, 0)).toBe(last);
        if (end !== null) expect(start).toBe(end);
        end = last!;
        expect(billed.rows[i]!.values).toEqual([key.billed, key.paid]);
      });
    }
    // Each thing that can happen does happen in the year.
    for (let part = 1; part <= 4; part++) expect(table(report, "bridge_USD")!.rows.some((row) => row.values[part] !== 0)).toBe(true);
  });

  test("the numbers are those of the last whole month, in the workspace's currency alone", () => {
    const [last, then] = lastMonths(today, 2), now = revenueKey(rows, last!, "USD"), before = revenueKey(rows, then!, "USD");
    expect(report.period).toEqual(daysOf(last!));
    expect(report.numbers.map((one) => [one.id, one.value, one.before, one.currency])).toEqual([["rev_recurring", now.end, before.end, "USD"], ["rev_new", now.new, before.new, "USD"], ["rev_grown", now.grown, before.grown, "USD"], ["rev_shrunk", now.shrunk, before.shrunk, "USD"], ["rev_lost", now.lost, before.lost, "USD"]]);
    expect(revenueKey(rows, last!, "CAD").end).toBeGreaterThan(0);
    expect(report.notes.join(" ")).toContain("Customers pay in USD and CAD. Amounts in different currencies are never added together");
  });

  test("everything that opens leads to rows that add up to it, in its own currency", async () => {
    let opened = 0;
    for (const { id, currency, rows: all } of report.tables) for (const row of all) for (const [i, opens] of row.opens.entries()) {
      if (!opens) { if (id !== "won_billed") expect(row.values[i]).toBe(0); continue; }
      const found = await allRows(ctx, opens), sum = found.rows.reduce((total, one) => total + one.value, 0);
      opened++;
      expect(found.currency).toBe(currency);
      if (id === "won_billed") expect([found.rows.length, sum]).toEqual(row.values); else expect(sum, `${id} ${row.label} ${i}`).toBe(Math.abs(row.values[i]!));
    }
    expect(opened).toBeGreaterThan(60);
  }, 60_000);

  test("won deals beside what was billed: the planted gaps are found, and only those", async () => {
    const gap = async (label: string) => { const row = table(report, "won_billed")!.rows.find((one) => one.label === label); return row ? (await allRows(ctx, row.opens[0]!)).rows : []; };
    expect((await gap("Won, and nothing billed")).map((one) => one.id).sort()).toEqual(notBilledKey(rows, lastMonths(today, 1)[0]!, zone));
    expect((await gap("Won, and billed in another currency")).map((one) => one.id)).toEqual(rows.deals.some((deal) => deal.companyId === OTHER_CURRENCY && deal.isWon) ? [OTHER_CURRENCY] : []);
    expect((await gap("Billed more than was won")).map((one) => one.id)).toContain(BOUGHT_MORE);
    if (today === "2026-12-29") expect((await gap("Won, and nothing billed")).map((one) => one.id).sort()).toEqual([...NOT_BILLED].sort());
  });

  test("a copy of the report names no company", () => {
    const text = JSON.stringify(report);
    for (const { name } of rows.companies) expect(text).not.toContain(name);
    expect(text).not.toContain("cus_sample");
  });
});

describe("made-up customers", () => {
  const at = (day: string) => new Date(`${day}T15:00:00Z`);
  let n = 0;
  const pay = (customerRef: string, month: string, amounts: { recurring?: number; billed?: number; paid?: number; currency?: string; companyId?: string }) => db.insert(revenueMonths).values({ id: `r${++n}`, sourceId: "stripe", externalId: `r${n}`, customerRef, month, currency: "USD", recurring: 0, billed: 0, paid: 0, ...amounts });
  const win = (companyId: string, closedOn: string, amount: number, more: Partial<typeof deals.$inferInsert> = {}) => db.insert(deals).values({ id: `d${++n}`, sourceId: "crm", externalId: `d${n}`, companyId, name: "A deal", amount, currency: "USD", stage: "Won", pipeline: "Sales", isOpen: false, isWon: true, createdOn: at(closedOn), closedAt: at(closedOn), ...more } as typeof deals.$inferInsert);
  const gaps = async (ctx: MetricsContext) => Object.fromEntries((table(await buildReport(ctx, "revenue"), "won_billed")?.rows ?? []).map((row) => [row.opens[0]!.part!.split(":")[0], row.values]));
  beforeEach(async () => {
    await db.insert(sources).values([{ id: "stripe", kind: "stripe", route: "direct", label: "Stripe", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: at("2024-01-01") }, { id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW }]);
    for (const id of ["a", "b", "c"]) await db.insert(companies).values({ id, sourceId: "crm", externalId: id, name: `Company ${id}` });
  });

  test("without a billing tool or any invoice it says what to connect, and shows no number", async () => {
    const ctx = await open();
    expect((await buildReport(ctx, "revenue")).numbers.every((one) => one.value === null)).toBe(true);
    expect((await buildReport(ctx, "revenue")).main).not.toMatch(/\d{3}/);
    await db.delete(sources).where(eq(sources.id, "stripe"));
    expect((await buildReport(ctx, "revenue")).main).toContain("Stripe");
  });

  test("two subscriptions of one customer are one customer: it grows, and isn't new twice", async () => {
    await pay("x", "2026-10", { recurring: 100 }); await pay("x", "2026-11", { recurring: 100 }); await pay("x", "2026-11", { recurring: 50 });
    // Two customers of the billing tool that are one company are one too.
    await pay("y1", "2026-10", { recurring: 30, companyId: "a" }); await pay("y2", "2026-11", { recurring: 30, companyId: "a" });
    expect(values(await buildReport(await open(), "revenue"), "bridge_USD")["November 2026"]).toEqual([130, 0, 50, 0, 0, 180]);
  });

  test("someone who leaves is lost, and new when they come back", async () => {
    await pay("x", "2026-08", { recurring: 100 }); await pay("x", "2026-10", { recurring: 80 });
    const shown = values(await buildReport(await open(), "revenue"), "bridge_USD");
    expect([shown["September 2026"], shown["October 2026"], shown["November 2026"]]).toEqual([[100, 0, 0, 0, -100, 0], [0, 80, 0, 0, 0, 80], [80, 0, 0, 0, -80, 0]]);
  });

  test("a customer who changes the currency is lost in one and new in the other, and nothing is added up", async () => {
    await pay("x", "2026-10", { recurring: 100 }); await pay("x", "2026-11", { recurring: 90, currency: "EUR" });
    const report = await buildReport(await open(), "revenue");
    expect([values(report, "bridge_USD")["November 2026"], values(report, "bridge_EUR")["November 2026"]]).toEqual([[100, 0, 0, 0, -100, 0], [0, 90, 0, 0, 0, 90]]);
    expect(report.numbers[0]!.value).toBe(0);
  });

  test("without the workspace's currency, the one that most customers pay in is told first", async () => {
    await pay("x", "2026-11", { recurring: 9_000, currency: "JPY" }); await pay("y", "2026-11", { recurring: 10, currency: "EUR" }); await pay("z", "2026-11", { recurring: 10, currency: "EUR" });
    const report = await buildReport(await open(), "revenue");
    expect([report.currency, report.numbers[0]!.value]).toEqual(["EUR", 20]);
  });

  test("each kind of gap, and its limits", async () => {
    const ctx = await open();
    await win("a", "2025-08-10", 1_200); // a whole year ago
    await pay("z", "2026-11", { billed: 5 });
    await pay("x", "2025-09", { billed: 1_080, companyId: "a" });
    expect(await gaps(ctx)).toEqual({ no_company: [1, 5],  agree: [1, 1_080] });
    await pay("x", "2026-07", { billed: -1, companyId: "a" }); // the last month that counts
    expect(await gaps(ctx)).toEqual({ no_company: [1, 5],  less: [1, 121] });
    await pay("x", "2026-08", { billed: 500, companyId: "a" }); // after the year
    expect(await gaps(ctx)).toEqual({ no_company: [1, 5],  less: [1, 121] });
    await pay("x", "2026-01", { billed: 242, companyId: "a" });
    expect(await gaps(ctx)).toEqual({ no_company: [1, 5],  more: [1, 121] });
    await pay("x", "2025-06", { billed: 5, companyId: "a" }); // a customer before the deal
    expect(await gaps(ctx)).toEqual({ no_company: [1, 5],  before: [1, 1_321] });
  });

  test("a new customer has 30 days until an invoice is missed, and a deal in another currency isn't compared", async () => {
    await pay("z", "2026-11", { billed: 5 });
    const ctx = await open();
    await win("a", "2026-11-05", 1_000);
    expect(await gaps(ctx)).toEqual({ running: [1, 0], no_company: [1, 5] });
    await win("b", "2026-10-20", 700);
    await win("c", "2026-10-20", 900, { currency: "EUR" });
    await win("c", "2026-10-20", 900, { deletedAt: new Date(0) });
    expect(await gaps(ctx)).toEqual({ running: [1, 0], nothing: [1, 700], no_company: [1, 5] });
    expect((await buildReport(ctx, "revenue")).main).toContain("1 customer that was won more than a month ago has no invoice yet.");
    await pay("b", "2026-11", { billed: 800, currency: "EUR", companyId: "b" }); await pay("c", "2026-11", { billed: 70, companyId: "c" });
    expect(await gaps(ctx)).toMatchObject({ other_currency: [1, 700], no_company: [1, 5] });
  });

  test("a deal won just after midnight in UTC is still in the month before in the workspace", async () => {
    await db.insert(deals).values({ id: "late", sourceId: "crm", externalId: "late", companyId: "a", name: "A deal", amount: 100, currency: "USD", stage: "Won", pipeline: "Sales", isOpen: false, isWon: true, createdOn: at("2025-10-01"), closedAt: new Date("2025-12-01T03:00:00Z") } as typeof deals.$inferInsert);
    // Its year is November to October, so November's invoice is after it.
    await pay("x", "2026-11", { billed: 100, companyId: "a" });
    expect(await gaps(await open())).toEqual({ nothing: [1, 100] });
  });

  test("a month before the tool was connected is said to be worked out with today's amounts", async () => {
    await db.update(sources).set({ createdAt: at("2026-12-20") });
    await pay("x", "2026-11", { recurring: 100 });
    expect((await buildReport(await open(), "revenue")).notes.join(" ")).toContain("what grew or shrank back then isn't known");
  });

  test("refuses a period that isn't a month, an unknown currency and an unknown gap", async () => {
    const ctx = await open(), month = daysOf("2026-11");
    await expect(reportRows(ctx, "rev_new", { from: "2026-11-01", to: "2026-11-29" }, {})).rejects.toMatchObject({ code: "bad_input" });
    for (const part of ["usd", "US", "USD'--"]) await expect(reportRows(ctx, "rev_new", month, { part })).rejects.toMatchObject({ code: "bad_input" });
    for (const part of ["USD", "other:USD", "nothing:", "nothing"]) await expect(reportRows(ctx, "rev_gap", month, { part })).rejects.toMatchObject({ code: "bad_input" });
  });
});
