import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample } from "../../../sample/generate.ts";
import { loadSample } from "../../../sample/load.ts";
import { EMAIL_LOOK, emailKey, reportWeeks } from "../../../sample/report-key.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { openDb } from "../../db/index.ts";
import { dailyMetrics, leads, sources, workspace } from "../../db/schema.ts";
import { emailsToTest, lookFirst, type Counts, type Send } from "../emails.ts";
import type { MetricsContext } from "../types.ts";
import { buildReport, reportRows } from "./index.ts";
import type { Report } from "./shape.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const zone = "America/New_York";
const { period, before } = reportWeeks(localDay(NOW, zone));
let ctx: MetricsContext;
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: zone });
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
});
const rowsOf = (report: Report, id: string) => Object.fromEntries((report.tables.find((one) => one.id === id)?.rows ?? []).map((row) => [row.label, row.values]));
const numbers = (report: Report) => Object.fromEntries(report.numbers.map((one) => [one.id, one.value]));

describe("the sample company", () => {
  beforeEach(async () => { await loadSample(env, { timeZone: zone }, NOW); });

  test("every number matches the answer key, and every rate is a share of what was delivered", async () => {
    const rows = generateSample(localDay(NOW, zone), zone), key = emailKey(rows, zone, period), then = emailKey(rows, zone, before);
    const report = await buildReport(ctx, "email");
    const five = ({ all, leads: people }: typeof key) => [all.clicks! / all.delivered!, people, all.delivered, all.delivered! / all.sent!, all.unsubscribes! / all.delivered!];
    expect(report.numbers.map((one) => one.id)).toEqual(["email_click_rate", "email_people", "email_delivered", "email_arrived_rate", "email_unsubscribe_rate"]);
    expect([report.numbers.map((one) => one.value), report.numbers.map((one) => one.before)]).toEqual([five(key), five(then)]);
    const line = (one: Record<string, number>, people: number) => [one.delivered, one.delivered! / one.sent!, one.clicks, one.clicks! / one.delivered!, one.replies, one.unsubscribes! / one.delivered!, people];
    expect(rowsOf(report, "emails")).toEqual({
      ...Object.fromEntries(Object.entries(key.emails).map(([name, one]) => [name, line(one, name === "Monthly newsletter" ? key.newsletterLeads : 0)])), "All emails": line(key.all, key.leads),
    });
    expect(key.newsletterLeads).toBeGreaterThan(0);
    expect(rowsOf(report, "crm")["These 28 days"]!.slice(0, 2)).toEqual([key.leads, key.qualified]);
    // It says so itself, on the page and behind the number.
    expect(report.notes.join(" ")).toContain("shares of the emails that were delivered, not of those that were sent");
    for (const show of ["email_click_rate", "email_reply_rate", "email_unsubscribe_rate"]) expect((await reportRows(ctx, show, period, {})).number.text).toContain("as a share of the emails that were delivered");
    // Opens are one line with the reason, and never a number or a column.
    expect([...report.numbers.map((one) => one.title), ...report.tables.flatMap((one) => one.columns.map((column) => column.title))].filter((title) => /open/i.test(title))).toEqual([]);
    expect(report.notes.filter((one) => one.startsWith("Opens: 4"))).toHaveLength(1);
  });

  test("the planted email is the one to look at first, by its words, and it is the only suggestion", async () => {
    const report = await buildReport(ctx, "email"), look = report.tables.find((one) => one.id === "look")!;
    expect(look.rows.map((row) => row.label)).toEqual([EMAIL_LOOK.email]);
    expect(look.note).toMatch(new RegExp(`^${EMAIL_LOOK.title}\\.`));
    // A week with the newsletter in it has more emails. That was planned, so it isn't what stands out.
    expect(report.standouts).toMatchObject({ state: "none", found: [] });
    expect(report.main).toContain(`Look first at the message of "${EMAIL_LOOK.email}".`);
  });

  test("a rate opens one row for each email with its own rate, and together they give the number", async () => {
    const report = await buildReport(ctx, "email"), rate = report.numbers[0]!;
    const { rows, total } = await reportRows(ctx, "email_click_rate", period, {});
    expect([rows.length, total]).toEqual([5, 5]);
    const parts = rows.map((row) => { const [, did, base] = /([\d,]+) of ([\d,]+)$/.exec(row.detail!)!.map((text) => Number(text.replaceAll(",", ""))); expect(row.value).toBe(did! / base!); return [did!, base!] as const; });
    expect(parts.reduce((sum, [did]) => sum + did, 0) / parts.reduce((sum, [, base]) => sum + base, 0)).toBe(rate.value);
    const one = await reportRows(ctx, "email_clicks", period, { part: EMAIL_LOOK.email });
    expect(one.rows.map((row) => [row.title, row.detail])).toEqual([[EMAIL_LOOK.email, "Mailchimp"]]);
  });

  test("the A/B test can take any email of the last half year, with what was delivered", async () => {
    const emails = await emailsToTest(ctx);
    expect(emails.length).toBeGreaterThan(25);
    expect(emails[0]).toMatchObject({ name: "Monthly newsletter", tool: "Mailchimp", what: "clicks" });
    expect(emails[1]!.name).toBe("Shift tips: Start the year with a plan");
    const row = (await reportRows(ctx, "email_delivered", period, { part: emails[1]!.name })).rows[0]!;
    expect(emails[1]!.delivered).toBe(row.value);
  });
});

describe("what files do that the sample doesn't", () => {
  const file = (more: Partial<typeof sources.$inferInsert> = {}) => db.insert(sources).values({ id: "mail", kind: "email_files", route: "csv", label: "Email results", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: NOW, ...more });
  const send = async (day: string, campaign: string, counts: Partial<Counts>, isFinal = true) => {
    for (const [what, value] of Object.entries(counts)) { const id = `${day} ${campaign} ${what}`; await db.insert(dailyMetrics).values({ id, sourceId: "mail", externalId: id, day, source: "kit", metric: `email_${what}`, dimensionsJson: { campaign }, value: value!, isFinal }); }
  };
  const crm = async (...rows: { day: string; source: string; campaign: string | null }[]) => {
    await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: new Date("2026-01-01T00:00:00Z") });
    await db.insert(leads).values([{ day: "2026-01-05", source: "Direct", campaign: null }, ...rows].map(({ day, source, campaign }, i) => ({ id: `l${i}`, sourceId: "crm", externalId: `l${i}`, createdOn: new Date(`${day}T15:00:00Z`), source, campaign })));
  };

  test("nothing uploaded: it says what to do, and shows no zeros", async () => {
    await crm({ day: "2026-12-10", source: "Email", campaign: "news" });
    const report = await buildReport(ctx, "email");
    expect([report.main, report.tables, report.trend, Object.values(numbers(report))]).toEqual(["No connected tool has brought emails yet. Connect Email results, with a file from your email tool, under Connections.", [], null, [null, null, null, null, null]]);
  });

  test("without delivered or bounced there are no rates, and the page says which column is missing", async () => {
    await file();
    await send("2026-12-08", "News", { sent: 800, clicks: 40, opens: 300 });
    const report = await buildReport(ctx, "email");
    expect(numbers(report)).toMatchObject({ email_click_rate: null, email_delivered: null, email_arrived_rate: null });
    expect(report.main).toBe("The file doesn't have this. Match the column Delivered or Bounced when you upload one.");
    expect(report.numbers.every((one) => one.value === null)).toBe(true);
  });

  test("an email whose delivered number is missing isn't in the rate at all", async () => {
    await file();
    await send("2026-12-08", "One", { sent: 1_000, delivered: 900, clicks: 90 });
    await send("2026-12-15", "Two", { sent: 1_000, clicks: 500 });
    expect(numbers(await buildReport(ctx, "email"))).toMatchObject({ email_click_rate: 0.1, email_arrived_rate: 0.9 });
  });

  test("leads stand beside the email that their links name, and the rest keep a line of their own, so nothing is lost", async () => {
    await file();
    await send("2026-12-08", "Spring: News", { sent: 1_000, delivered: 1_000, clicks: 90 });
    await crm({ day: "2026-12-09", source: "Email", campaign: "spring-news" }, { day: "2026-12-10", source: "Email", campaign: null }, { day: "2026-12-10", source: "LinkedIn", campaign: "spring-news" });
    const report = await buildReport(ctx, "email"), emails = rowsOf(report, "emails");
    expect(Object.fromEntries(Object.entries(emails).map(([label, values]) => [label, values.at(-1)]))).toEqual({ "Spring: News": 1, "Leads from other emails": 1, "All emails": 2 });
    const opens = report.tables.find((one) => one.id === "emails")!.rows[0]!.opens.at(-1)!;
    expect((await reportRows(ctx, opens.show, opens, { part: opens.part! })).rows.map((row) => row.detail)).toEqual(["spring-news"]);
  });

  test("weeks between two emails aren't missing data, and there is no usual week for someone who writes once a month", async () => {
    await file();
    for (const day of ["2026-08-04", "2026-09-01", "2026-10-06", "2026-11-03", "2026-12-08"]) await send(day, `News ${day}`, { sent: 1_000, delivered: 990, clicks: 40 });
    const report = await buildReport(ctx, "email");
    expect(report.numbers[0]).toMatchObject({ value: 40 / 990, complete: true, state: "too_few", say: expect.stringContaining("an email in each of the eight weeks before") });
    expect(report.trend!.points.filter((point) => point.value !== null)).toHaveLength(3);
  });

  test("an old file says nothing about these weeks, and a file from before the last day isn't complete", async () => {
    await file({ lastOkAt: new Date("2026-12-20T15:00:00Z") });
    await send("2026-11-03", "News", { sent: 1_000, delivered: 990, clicks: 40 });
    expect(await buildReport(ctx, "email")).toMatchObject({ main: "The newest email in the uploaded file was sent on Nov 3, 2026.", numbers: expect.arrayContaining([expect.objectContaining({ id: "email_delivered", value: null })]) });
    await send("2026-12-15", "More", { sent: 1_000, delivered: 990, clicks: 40 }, false);
    const report = await buildReport(ctx, "email");
    expect(report.numbers[0]).toMatchObject({ value: 40 / 990, complete: false });
    expect(report.notes.join(" ")).toMatch(/less than three days old in the file.*Emails sent after the last upload are missing/);
  });

  test("a tool that knows replies and no clicks leads with replies", async () => {
    await file();
    await send("2026-12-08", "Hello", { sent: 400, delivered: 380, replies: 19 });
    const report = await buildReport(ctx, "email");
    expect([report.numbers[0]!.id, report.numbers[0]!.value]).toEqual(["email_reply_rate", 0.05]);
    expect((await emailsToTest(ctx))[0]).toMatchObject({ did: 19, what: "replies" });
  });

  test("more rows behind a rate than fit on one page come one page after the other, each once", async () => {
    await file();
    for (let i = 0; i < 60; i++) await send(addDays(period.from, i % 20), `Mail ${i}`, { delivered: 100, clicks: i % 7, sent: 100 });
    const first = await reportRows(ctx, "email_click_rate", period, {}), second = await reportRows(ctx, "email_click_rate", period, { after: first.next! });
    expect([first.rows.length, second.rows.length, second.next, first.total]).toEqual([50, 10, null, 60]);
    expect(new Set([...first.rows, ...second.rows].map((row) => row.title)).size).toBe(60);
    await expect(reportRows(ctx, "email_click_rate", period, { after: "2026-12-01~x" })).rejects.toMatchObject({ code: "bad_input" });
  }, 60_000);
});

// The emails below are all in December 2026. Dec 1 is a Tuesday.
const good: Counts = { sent: 1_000, delivered: 990, bounced: 10, clicks: 40, replies: 5, unsubscribes: 2, complaints: 0, opens: 400 };
const mail = (day: string, name: string, more: Partial<Counts> = {}): Send => ({ day, tool: "kit", name, unsettled: 0, ...good, ...more });
const DECEMBER = { from: "2026-12-01", to: "2026-12-28" };
const earlier = ["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"].map((day) => mail(day, `Before ${day}`));
const fridays = ["2026-11-06", "2026-11-13", "2026-11-20"].map((day) => mail(day, `Friday ${day}`, { clicks: 12 }));
const weak = { clicks: 12 }, late = { bounced: 90, delivered: 910 }, hated = { unsubscribes: 25 };

describe("what to look at first", () => {
  test.each([
    ["delivery before all else", [mail("2026-12-01", "A", { ...late, ...hated, ...weak })], "delivery", "A"],
    ["delivery of an older email before the words of a newer one", [mail("2026-12-01", "A", late), mail("2026-12-08", "B", weak)], "delivery", "A"],
    ["the list before the message", [mail("2026-12-01", "A", { ...hated, ...weak })], "list", "A"],
    ["marked as spam by three in a thousand", [mail("2026-12-01", "A", { sent: 2_000, delivered: 1_990, complaints: 6, clicks: 80 })], "list", "A"],
    ["the message", [mail("2026-12-01", "A", weak)], "message", "A"],
    ["the newest of two with the same trouble", [mail("2026-12-01", "A", weak), mail("2026-12-08", "B", weak)], "message", "B"],
    ["the day, if every email on a Friday does as badly", [...fridays, mail("2026-12-04", "A", weak)], "timing", "A"],
    ["the message, if this one is worse than the other Fridays too", [...fridays, mail("2026-12-04", "A", { clicks: 1 })], "message", "A"],
  ] as const)("%s", (_what, sends, area, name) => expect(lookFirst([...earlier, ...sends], DECEMBER)).toMatchObject({ area, name }));

  test.each([
    ["all is well", [mail("2026-12-01", "A")]],
    ["a few bounces in a tiny email", [mail("2026-12-01", "A", { sent: 20, delivered: 17, bounced: 3, clicks: 1 })]],
    ["a little fewer clicks, which luck explains", [mail("2026-12-01", "A", { clicks: 33 })]],
    ["nothing was sent", []],
    ["nothing is known but what was sent", [mail("2026-12-01", "A", { delivered: null, bounced: null })]],
  ] as const)("nothing, when %s", (_what, sends) => expect(lookFirst([...earlier, ...sends], DECEMBER)).toBeNull());

  test("it only says that people stayed if the file says who left", () => {
    expect(lookFirst([...earlier, mail("2026-12-01", "A", weak)], DECEMBER)!.why).toMatch(/^It arrived, and people stayed on the list\. 12 of 990 clicked\./);
    expect(lookFirst([...earlier, mail("2026-12-01", "A", { ...weak, unsubscribes: null })], DECEMBER)!.why).toMatch(/^It arrived\. 12 of 990 clicked\./);
  });

  test("without others to compare with, fewer clicks are no finding", () => expect(lookFirst([mail("2026-12-01", "A", weak)], DECEMBER)).toBeNull());
});
