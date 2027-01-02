import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { totalsBetween } from "../../../sample/answer-key.ts";
import { generateSample, type SampleRows } from "../../../sample/generate.ts";
import { loadSample } from "../../../sample/load.ts";
import { answersKey, ARTICLE_KEY, assistantsKey, funnelKey, reportWeeks, SEARCH_KEY, searchSum, stagesKey, websiteKey } from "../../../sample/report-key.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { openDb } from "../../db/index.ts";
import { companies, dailyMetrics, deals, facts, leads, sources, workspace } from "../../db/schema.ts";
import { readBoard } from "../board.ts";
import type { MetricsContext } from "../types.ts";
import { buildReport, reportRows, REPORTS } from "./index.ts";
import { fiscalMonths } from "./funnel.ts";
import type { Report } from "./shape.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const zone = "America/New_York";
const today = localDay(NOW, zone);
const { period, before } = reportWeeks(today);

const open = async (more: Partial<typeof workspace.$inferInsert> = {}): Promise<MetricsContext> => {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: zone, ...more });
  return { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
};
const table = (report: Report, id: string) => report.tables.find((one) => one.id === id)!;
const column = (report: Report, id: string, at: number) => Object.fromEntries(table(report, id).rows.map((row) => [row.label, row.values[at]]));

describe("the sample company", () => {
  let ctx: MetricsContext, rows: SampleRows;
  beforeAll(() => { rows = generateSample(today, zone); });
  beforeEach(async () => { ctx = await open(); await loadSample(env, { timeZone: zone }, NOW); });
  const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);

  test("the website report matches the answer key", async () => {
    const report = await buildReport(ctx, "website");
    const [now, then] = [websiteKey(rows, period), websiteKey(rows, before)];
    expect([report.period, report.before]).toEqual([period, before]);
    expect(report.numbers.map((one) => [one.id, one.value, one.before])).toEqual([["visitors", now.visitors, then.visitors], ["sessions", sum(now.channels), sum(then.channels)], ["key_events", sum(now.actions), sum(then.actions)]]);
    expect(column(report, "channels", 0)).toEqual(now.channels);
    expect(column(report, "channels", 1)).toEqual(then.channels);
    expect(column(report, "devices", 0)).toEqual(now.devices);
    const pages = column(report, "pages", 0);
    for (const [page, value] of Object.entries(now.pages)) if (page !== "All others") expect(pages[page], page).toBe(value);
    // Every split adds up to the same visits, and so do the key actions.
    for (const id of ["channels", "pages", "devices"]) expect(sum(column(report, id, 0) as Record<string, number>), id).toBe(sum(now.channels));
    expect(sum(column(report, "pages", 2) as Record<string, number>)).toBe(sum(now.actions));
    // Visitors are never added up: 28 days hold fewer people than four weeks one by one.
    expect(report.numbers[0]!.value!).toBeLessThan(report.trend!.points.slice(-4).reduce((all, point) => all + point.value!, 0));
  });

  test("the AI assistants report matches the answer key, and the channel it was taken from", async () => {
    const report = await buildReport(ctx, "assistants");
    const [now, then] = [assistantsKey(rows, period), assistantsKey(rows, before)];
    expect(report.numbers.map((one) => [one.id, one.value, one.before])).toEqual([["ai_sessions", now.visits, then.visits], ["ai_key_events", now.actions, then.actions]]);
    for (const [name, table, actions] of [["assistants", now.assistants, now.assistantActions], ["pages", now.pages, now.pageActions]] as const) {
      const [shown, shownActions] = [column(report, name, 0), column(report, name, 2)];
      for (const [label, value] of Object.entries(table)) if (label !== "All others") expect([shown[label], shownActions[label]], label).toEqual([value, actions[label] ?? 0]);
      expect([sum(shown as Record<string, number>), sum(shownActions as Record<string, number>)], name).toEqual([now.visits, now.actions]);
    }
    const all = websiteKey(rows, period);
    expect(table(report, "convert").rows.map((row) => row.values)).toEqual([[now.visits, now.actions], [sum(all.channels) - now.visits, sum(all.actions) - now.actions]].map(([visits, actions]) => [visits, actions, Math.round((actions! / visits!) * 1000) / 10]));
    expect(report.notes.join()).not.toContain("on their own from");
  });

  test("the pipeline report matches the answer key, and its parts add up", async () => {
    const report = await buildReport(ctx, "pipeline");
    const totals = totalsBetween(rows, zone);
    const [now, then] = [totals(period.from, period.to), totals(before.from, before.to)];
    for (const one of report.numbers) expect([one.value, one.before], one.id).toEqual([now.metrics[one.id as "won_revenue"], then.metrics[one.id as "won_revenue"]]);
    const key = stagesKey(rows, period.to, zone);
    expect(Object.fromEntries(table(report, "stages").rows.map(({ label, values: [value, count, days] }) => [label, { value, deals: count, days }]))).toEqual(key);
    // In the CRM's order, one pipeline after the other.
    expect(table(report, "stages").rows.map((row) => row.label)).toEqual(["Single clinics", "Clinic groups"].flatMap((name) => ["Discovery", "Demo", "Proposal", "Contract"].map((stage) => `${name}: ${stage}`)).filter((label) => label in key));
    const { openAtStart, openAtEnd, raised, lowered, won, lost } = now.bridge;
    expect(table(report, "movement").rows.map((row) => row.values[0])).toEqual([openAtStart, now.bridge.new, raised, lowered, won, lost, openAtEnd]);
    expect(table(report, "movement").rows.map((row) => row.values[1])).toEqual([then.bridge.openAtStart, then.bridge.new, then.bridge.raised, then.bridge.lowered, then.bridge.won, then.bridge.lost, then.bridge.openAtEnd]);
    [openAtEnd, now.bridge.new, won, lost].forEach((value, at) => expect(sum(column(report, "sources", at) as Record<string, number>)).toBe(value));
  });

  test("the funnel counts each company once, by month and by fiscal year", async () => {
    for (const fiscalYearStartMonth of [1, 11]) {
      const report = await buildReport({ ...ctx, workspace: { ...ctx.workspace, fiscalYearStartMonth } }, "funnel");
      const key = funnelKey(rows, zone);
      expect(report.numbers.map((one) => one.value)).toEqual(key.between(period.from, period.to));
      expect(report.numbers.map((one) => one.before)).toEqual(key.between(before.from, before.to));
      const start = fiscalYearStartMonth === 1 ? "2026-01-01" : "2026-11-01";
      expect(table(report, "drop").rows.map((row) => row.values[0])).toEqual(key.reached(start, today));
      const years = report.tables.filter((one) => one.id.startsWith("year_"));
      expect(years.map((one) => one.id)).toEqual(fiscalYearStartMonth === 1 ? ["year_2026"] : ["year_2026", "year_2025"]);
      for (const { rows: months } of years) for (const row of months) {
        const days = row.opens.find((one) => one)!;
        row.values.forEach((value, i) => { if (value !== null) expect(value, `${row.label} ${i}`).toBe(key.between(days.from, days.to)[i]); });
      }
    }
  });

  test("the time to a first answer matches the answer key, by source and by week, and names nobody", async () => {
    const report = await buildReport(ctx, "funnel");
    const shown = (values: (number | null)[]) => ({ minutes: values[0] === null ? null : Math.round(values[0]! * 60), leads: values[1], answered: values[2] });
    const near = (values: (number | null)[], key: ReturnType<typeof answersKey>, label: string) => {
      const { minutes, ...rest } = shown(values);
      expect(rest, label).toEqual({ leads: key.leads, answered: key.answered });
      if (key.minutes === null || minutes === null) expect(minutes, label).toBe(key.minutes); else expect(Math.abs(minutes - key.minutes), label).toBeLessThanOrEqual(1);
    };
    const sourceRows = table(report, "answers_source").rows;
    expect(sourceRows.length).toBeGreaterThan(4);
    for (const row of sourceRows) near(row.values, answersKey(rows, zone, period, NOW, row.total ? undefined : row.label), row.label);
    const weekRows = table(report, "answers_week").rows;
    expect(weekRows).toHaveLength(12);
    weekRows.forEach((row, n) => near(row.values, answersKey(rows, zone, { from: addDays(period.to, -6 - 7 * (11 - n)), to: addDays(period.to, -7 * (11 - n)) }, NOW), row.label));
    for (const row of [...sourceRows, ...weekRows]) expect(row.opens).toEqual([null, null, null]);
    const words = JSON.stringify([table(report, "answers_source"), table(report, "answers_week")]);
    for (const { name } of rows.owners) expect(words).not.toContain(name);
  });

  test("on the first days of a fiscal year, where companies stop still has last year in it", async () => {
    const report = await buildReport({ ...ctx, now: new Date("2027-01-01T18:00:00Z") }, "funnel");
    const drop = table(report, "drop");
    expect(drop.note).toContain("since Jan 1, 2026");
    expect(drop.rows.map((row) => row.values[0])).toEqual(funnelKey(rows, zone).reached("2026-01-01", "2027-01-01"));
    expect(drop.rows[0]!.opens[0]).toMatchObject({ from: "2026-01-01", to: "2027-01-01" });
  });

  test("the search report finds what was planted, and nothing else", async () => {
    const report = await buildReport(ctx, "search");
    const labels = (id: string, keep: (values: (number | null)[]) => boolean = () => true) => table(report, id).rows.filter((row) => keep(row.values)).map((row) => row.label).sort();
    expect(report.numbers.map((one) => one.id)).toEqual(["non_brand_clicks", "brand_clicks"]);
    expect([labels("moved_pages", ([change]) => change! > 0), labels("moved_pages", ([change]) => change! < 0)]).toEqual([SEARCH_KEY.won, SEARCH_KEY.lost]);
    expect(labels("next_page")).toEqual(SEARCH_KEY.nextPage.toSorted());
    expect(labels("rarely_clicked")).toEqual(SEARCH_KEY.rarelyClicked);
    expect(labels("competing")).toEqual(SEARCH_KEY.competing.toSorted());
    for (const row of table(report, "moved_pages").rows) {
      const page = `https://quillmere.example${row.label}`;
      expect(row.values.slice(1, 3)).toEqual([searchSum(rows, page, "", period).clicks, searchSum(rows, page, "", before).clicks]);
    }
    expect(report.main).toMatch(/The nearest win: "clinic scheduling software checklist" is at place 11\.\d and was seen [\d,]+ times\.$/);
    expect(report.notes.join(" ")).toMatch(/Not final: the week from Dec 21, 2026/);
  });

  test("the content report gives each of the 40 articles the action in the answer key", async () => {
    const report = await buildReport(ctx, "content");
    const got = Object.fromEntries(report.tables.map((one) => [one.id, one.rows.map((row) => row.link!.split("/").at(-1)!).sort()]));
    expect(got).toEqual(Object.fromEntries(Object.entries(ARTICLE_KEY).map(([action, list]) => [action, list.toSorted()])));
    expect(Object.values(got).flat()).toHaveLength(40);
    expect(report.main).toBe("24 of your 40 articles need work: 6 to refresh, 5 to merge, 6 to promote, 4 to redirect, and 3 to remove.");
    expect(report.period).toEqual({ from: addDays(period.to, -83), to: period.to });
    for (const row of report.tables.flatMap((one) => one.rows)) {
      expect(row.values.slice(0, 2), row.label).toEqual([searchSum(rows, row.link!, "", report.period).clicks, searchSum(rows, row.link!, "", report.before).clicks]);
      expect(row.note, row.label).not.toMatch(/[{}]|undefined|null/);
    }
  });

  test("the rows behind every number and every cell are as many, or add up to as much, as it says", async () => {
    for (const id of REPORTS) {
      const report = await buildReport(ctx, id);
      const cells = [...report.numbers.map((one) => ({ value: one.value, opens: one.opens, name: one.id })), ...report.tables.flatMap((one) => one.rows.flatMap((row) => row.values.map((value, i) => ({ value, opens: row.opens[i]!, name: `${one.id} ${row.label} ${i}` }))))];
      for (const { value, opens, name } of cells) {
        if (!opens || opens.show === "win_rate" || opens.show === "paid_cost" || opens.show === "wl_win_rate" || opens.show === "wl_size" || /^email_.*_rate$/.test(opens.show)) continue; // one number divided by another, or the one in the middle. win-loss.test.ts counts those
        let total = 0, seen = 0, after: string | undefined;
        do {
          const found = await reportRows(ctx, opens.show, opens, { part: opens.part ?? undefined, after });
          for (const row of found.rows) { total += row.value; seen++; }
          after = found.next ?? undefined;
          if (!after) expect(found.total, name).toBe(seen);
          expect(found.number.text.length, name).toBeGreaterThan(20);
        } while (after);
        // What was lost is shown with a minus. Only the amounts of a gap are in the second column.
        if (opens.show !== "rev_gap") expect(total, name).toBe(opens.show === "rev_lost" || opens.show === "rev_shrunk" ? Math.abs(value ?? 0) : value ?? 0); // a number that nobody knows has no rows
      }
    }
  }, 120_000);

  test("what stands out comes first, by the same rule and in the same words as on the Numbers page", async () => {
    const [website, pipeline, funnel] = await Promise.all((["website", "pipeline", "funnel"] as const).map((id) => buildReport(ctx, id))) as [Report, Report, Report];
    for (const report of [website, pipeline, funnel]) expect([report.numbers.length <= 5, report.standouts.held]).toEqual([true, []]);
    expect(website.main).toMatch(/^Nothing is out of the ordinary\. Visitors: [\d,]+ in the four weeks up to Dec 27, 2026\.$/);
    expect(funnel.main).toMatch(/^Nothing is out of the ordinary\. Became a lead: \d+ in the four weeks/);
    // Open pipeline grew a little every week. No single week shows that, and four weeks do.
    const board = await readBoard(ctx, ["open_pipeline", "deals_created_value", "won_revenue", "win_rate", "pushed_value"], period);
    expect(pipeline.standouts).toEqual(board.standouts);
    expect(pipeline.standouts.found.map((one) => `${one.id} ${one.state}`)).toEqual(["open_pipeline above"]);
    expect(pipeline.main).toBe(`Open pipeline: ${pipeline.standouts.found[0]!.say}`);
  });

  test("the funnel stays about as wide from week to week, so an ordinary week isn't news", () => {
    const key = funnelKey(rows, zone);
    const weeks = Array.from({ length: 24 }, (_, i) => addDays(period.to, -7 * i - 6)).map((from) => key.between(from, addDays(from, 6)));
    for (const [leads] of weeks) expect(leads! >= 3 && leads! <= 13, String(leads)).toBe(true);
  });

  test("an approved fact replaces the words of a report's own number, and raises its version", async () => {
    await db.insert(facts).values({ id: "f1", key: "definition.funnel_won", type: "definition", statement: "A clinic that signed.", status: "approved", approvedAt: NOW });
    expect((await reportRows(ctx, "funnel_won", period, {})).number).toMatchObject({ text: "A clinic that signed.", factKey: "definition.funnel_won", version: 2 });
  });
});

describe("what connected tools do that the sample doesn't", () => {
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => db.insert(sources).values({ id, kind, route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: new Date("2026-01-01T00:00:00Z"), ...more });

  test("with nothing connected, each report says what to do", async () => {
    const ctx = await open();
    for (const [id, words] of [["website", "Connect Google Analytics"], ["assistants", "Connect Google Analytics"], ["pipeline", "Connect your CRM"], ["funnel", "Connect your CRM"]] as const) {
      const report = await buildReport(ctx, id);
      expect(report.main).toContain(words);
      expect([report.tables, report.trend]).toEqual([[], null]);
    }
  });

  test("an uploaded file has visits but no visitors, and the report says why", async () => {
    const ctx = await open();
    await source("Website file", "google_analytics", { route: "csv" });
    await db.insert(dailyMetrics).values({ id: "m1", sourceId: "Website file", externalId: "m1", day: "2026-12-20", source: "google_analytics", metric: "sessions", dimensionsJson: { channel: "Direct" }, value: 40, isFinal: true });
    const report = await buildReport(ctx, "website");
    expect(report.numbers.slice(0, 2).map((one) => one.value)).toEqual([null, 40]);
    expect(report.notes.join(" ")).toContain("Connect Google Analytics directly");
    expect(report.tables.map((one) => one.id)).toEqual(["channels"]);
  });

  test("a website that had visits before says from which week those from AI assistants stand on their own, and compares nothing until it can", async () => {
    const ctx = await open();
    await source("Website", "google_analytics");
    const day = (on: string, metric: string, dimensionsJson: Record<string, string>, value: number) => ({ id: `${on}${metric}${Object.values(dimensionsJson)}`, sourceId: "Website", externalId: `${on}${metric}${Object.values(dimensionsJson)}`, day: on, source: "google_analytics", metric, dimensionsJson, value, isFinal: true });
    const days = Array.from({ length: 120 }, (_, i) => addDays("2026-12-28", -i));
    const save = async (rows: ReturnType<typeof day>[]) => { for (let i = 0; i < rows.length; i += 9) await db.insert(dailyMetrics).values(rows.slice(i, i + 9)); };
    await save(days.map((on) => day(on, "sessions", { channel: "Referral" }, 40)));
    const none = await buildReport(ctx, "assistants");
    expect([none.numbers.map((one) => one.value), none.tables, none.main]).toEqual([[null, null], [], expect.stringContaining("from the first whole week")]);
    // Two of the four weeks are split.
    await save(days.filter((on) => on >= "2026-12-14").flatMap((on) => [day(on, "sessions", { channel: "AI assistants" }, 5), day(on, "ai_sessions", { assistant: "ChatGPT" }, 5), day(on, "ai_page_sessions", { page: "/" }, 5)]));
    const some = await buildReport(ctx, "assistants");
    expect(some.numbers[0]).toMatchObject({ value: 70, before: null, complete: false, state: "too_early" });
    expect(some.notes.join(" ")).toContain("on their own from the week of Dec 14, 2026");
    expect(some.trend!.points.map((point) => point.value).slice(-3)).toEqual([null, 35, 35]);
    expect(some.tables.map((one) => one.id)).toEqual(["assistants", "pages"]);
  });

  test("a deal without a pipeline goes by the name of its stage", async () => {
    const ctx = await open();
    await source("CRM", "hubspot");
    const deal = (id: string, days: number, amount: number | null) => ({ id, sourceId: "CRM", externalId: id, name: id, stage: "Demo", amount, createdOn: new Date(Date.parse("2026-12-28T05:00:00Z") - days * 86_400_000), isOpen: true, isWon: false });
    await db.insert(deals).values([deal("d1", 2, 100), deal("d2", 10, 200), deal("d3", 30, null)]);
    const report = await buildReport(ctx, "pipeline");
    expect(table(report, "stages").rows).toMatchObject([{ label: "Demo", values: [300, 3, 10] }]);
    const behind = await reportRows(ctx, "stage_open", report.period, { part: table(report, "stages").rows[0]!.opens[0]!.part! });
    expect(behind.rows.map((row) => [row.id, row.detail])).toEqual([["d2", "10 days in this stage"], ["d1", "2 days in this stage"], ["d3", "30 days in this stage"]]);
  });

  test("a deal saved a moment before its contact still came from that lead, and one from the day before didn't", async () => {
    const ctx = await open();
    await source("CRM", "hubspot");
    const synced = (id: string) => ({ id, sourceId: "CRM", externalId: id });
    await db.insert(companies).values([{ ...synced("c1"), name: "Larkhollow" }, { ...synced("c2"), name: "Pinecrest" }]);
    // 9:00 AM in New York, for both.
    await db.insert(leads).values(["c1", "c2"].map((companyId) => ({ ...synced(`l-${companyId}`), companyId, createdOn: new Date("2026-12-10T14:00:00Z") })));
    const deal = (companyId: string, at: string) => ({ ...synced(`d-${companyId}`), companyId, name: companyId, stage: "Demo", createdOn: new Date(at), isOpen: true, isWon: false });
    await db.insert(deals).values([deal("c1", "2026-12-10T13:59:58Z"), deal("c2", "2026-12-10T04:59:00Z")]);
    expect(table(await buildReport(ctx, "funnel"), "drop").rows.map((row) => row.values[0])).toEqual([2, 0, 1, 0]);
  });

  test("how fast leads hear back is unknown without activity, and says why", async () => {
    const ctx = await open();
    const lead = (sourceId: string) => db.insert(leads).values({ id: `l-${sourceId}`, sourceId, externalId: "l", createdOn: new Date("2026-12-20T12:00:00Z") });
    const answers = async () => { const { rows, note } = table(await buildReport(ctx, "funnel"), "answers_source"); return [rows.length, note]; };
    await source("File", "other_crm", { route: "csv" }); await lead("File");
    expect(await answers()).toEqual([0, expect.stringContaining("Other CRMs and uploaded files don't.")]);
    await source("CRM", "hubspot", { activityKinds: ["call", "meeting"] }); await lead("CRM");
    expect(await answers()).toEqual([0, expect.stringContaining("doesn't share emails with Groundroot, so we can't know")]);
    await db.update(sources).set({ activityKinds: ["email", "call", "meeting"] });
    expect(await answers()).toEqual([0, expect.stringContaining("still coming in")]);
  });

  test("half from a tool and half from the sample makes no funnel, and contacts without a company are named", async () => {
    const ctx = await open();
    await loadSample(env, { timeZone: zone }, NOW);
    await source("CRM", "hubspot");
    await db.insert(leads).values({ id: "l1", sourceId: "CRM", externalId: "l1", createdOn: new Date("2026-12-20T12:00:00Z"), companyId: null });
    const mixed = await buildReport(ctx, "funnel");
    expect(mixed.numbers.every((one) => one.value === null)).toBe(true);
    expect(mixed.main).toContain("Remove the sample");
    await db.insert(deals).values({ id: "d1", sourceId: "CRM", externalId: "d1", name: "d1", stage: "Demo", createdOn: new Date("2026-12-20T12:00:00Z"), isOpen: true, isWon: false });
    const real = await buildReport(ctx, "funnel");
    expect(real.numbers.map((one) => one.value)).toEqual([0, 0, 0, 0]);
    expect(real.notes.join(" ")).toContain("1 new contact in these 28 days has no company in the CRM, so it isn't counted here.");
  });
});

test("the months of a fiscal year stop at today", () => {
  expect(fiscalMonths("2026-12-29", 11)).toEqual([{ from: "2026-11-01", to: "2026-11-30" }, { from: "2026-12-01", to: "2026-12-29" }]);
  expect(fiscalMonths("2026-10-31", 11)).toHaveLength(12);
  expect(fiscalMonths("2026-10-31", 11)[0]!.from).toBe("2025-11-01");
});
