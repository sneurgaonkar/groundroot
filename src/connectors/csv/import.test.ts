import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { AppError } from "../../core/errors.ts";
import { openDb } from "../../db/index.ts";
import { workspace } from "../../db/schema.ts";
import { TOOLS } from "../tools.ts";
import type { Connector, DayRecord, TableObject, Page, ToolKind } from "../types.ts";
import { csvFixture, streamOf } from "./fixture.ts";
import { importUpload } from "./import.ts";
import { openCsv } from "./index.ts";
import { load } from "./store.ts";
import { guessMatch } from "./table.ts";
import { takeUpload } from "./upload.ts";

const NOW = new Date("2027-03-05T18:00:00Z");
const EVER = { from: "2000-01-01", to: "2100-01-01" };

async function readAll(connector: Connector, object: TableObject, range = EVER) {
  const pages: Page<any>[] = [];
  let position: string | null = null;
  do {
    const page: Page<any> = object === "days" ? await connector.read("days.page", { position, ...range }) : await connector.read(`${object}.page`, { position });
    pages.push(page);
    position = page.next;
  } while (position);
  return { pages, records: pages.flatMap((page) => page.records), skipped: pages.flatMap((page) => page.skipped) };
}
async function imported(kind: ToolKind, object: TableObject, content: string) {
  const { connector, source, fileId } = await csvFixture(kind, object, content, NOW);
  return { ...(await readAll(connector, object)), listed: (await load(env, source.id, fileId, "rejected")).rows };
}
const failure = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return { code: error.code, fields: error.fields };
    throw error;
  }
  return { code: "accepted" };
};
const lines = (...rows: string[]) => rows.join("\n");

test("companies from a HubSpot export", async () => {
  const { records, skipped, listed } = await imported("hubspot", "companies", lines(
    "Record ID,Company name,Company Domain Name,Number of Employees,Industry",
    '8526275800,"Harbor Lane, Inc.",https://www.HarborLane.example/about,"1,200",Clinics',
    "8526275801,=HYPERLINK(1),not a domain,51-200,",
    "8526275802,,x.example,,",
    "2.83135E+11,Shortened,,,",
  ));
  expect(records).toEqual([
    { externalId: "8526275800", name: "Harbor Lane, Inc.", domain: "harborlane.example", employees: 1200, segment: "Clinics" },
    { externalId: "8526275801", name: "=HYPERLINK(1)", domain: null, employees: null, segment: null },
  ]);
  expect(skipped.map(({ ref }) => ref)).toEqual(["Row 4", "Row 5"]);
  expect(skipped[0]!.why).toBe("Company name: this is empty.");
  expect(skipped[1]!.why).toMatch(/^Record ID: a spreadsheet program shortened this ID/);
  // Details that were left out are listed for the owner, but the row still counts.
  expect(listed.slice(2)).toEqual([
    { ref: "Row 3", why: "Website domain: this isn't a website address, so the row came in without it." },
    { ref: "Row 3", why: expect.stringMatching(/^Number of employees: we couldn't read this as a number.*came in without it\.$/) },
  ]);
});

test("contacts from a HubSpot export", async () => {
  const { records, skipped } = await imported("hubspot", "contacts", lines(
    "Record ID,First Name,Last Name,Email,Create Date,Became a Sales Qualified Lead Date,Original Traffic Source,Record source,Associated Company IDs",
    "11,Ana,Bell,Ana@Quillmere.example,2027-03-01 14:05,2027-03-03 09:00,Paid Search,Forms,8526275800;8526275801",
    "12,,,nope,2027-03-01 14:05,,Offline Sources,Import,",
    "13,Bo,,,,,,,",
    "14,Bo,,,2027-03-01,someday,,,",
  ));
  expect(records).toEqual([
    { externalId: "11", name: "Ana Bell", email: "ana@quillmere.example", companyExternalId: "8526275800", createdAt: "2027-03-01T19:05:00.000Z", qualifiedAt: "2027-03-03T14:00:00.000Z", source: "Google Ads", campaign: null, createdByImport: false, mergedFrom: [] },
    { externalId: "12", name: null, email: null, companyExternalId: null, createdAt: "2027-03-01T19:05:00.000Z", qualifiedAt: null, source: "Other", campaign: null, createdByImport: true, mergedFrom: [] },
  ]);
  expect(skipped.map(({ why }) => why.split(":")[0])).toEqual(["Created on", "Qualified on"]);
});

test("deals: money, stages and dates", async () => {
  const { records, skipped } = await imported("other_crm", "deals", lines(
    "Deal ID,Deal Name,Stage,Amount,Currency,Created Date,Close Date,Won,Closed,Owner",
    '1,One,Closed won,"$12,400.00",,3/1/2027,03/04/2027 2:05 PM,,,Sam Field',
    "2,Two,Contract sent,€99.95,,3/1/2027,12/31/2027,,,",
    "3,Three,Done,1200,JPY,3/1/2027,3/2/2027,no,yes,",
    "4,Four,Done,5,,3/1/2027,3/2/2027,yes,,",
    "5,Five,Closed,5,,3/1/2027,3/2/2027,,,",
    "6,Six,Won,5,,3/1/2027,3/2/2027,no,,",
    "7,Seven,Open,$5,EUR,3/1/2027,,,,",
    "8,Eight,Open,5 GBP,EUR,3/1/2027,,,,",
    "9,Nine,Closed lost,--,,3/1/2027,,,,",
    "10,Ten,Open,lots,,3/1/2027,,,,",
  ));
  expect(records.map(({ externalId, amount, currency, isOpen, isWon, closedAt, closeDate }) => [externalId, amount, currency, isOpen ? "open" : isWon ? "won" : "lost", closedAt, closeDate])).toEqual([
    ["1", 1240000, "USD", "won", "2027-03-04T19:05:00.000Z", "2027-03-04"],
    ["2", 9995, "EUR", "open", null, "2027-12-31"],
    ["3", 1200, "JPY", "lost", "2027-03-02T05:00:00.000Z", "2027-03-02"],
    ["4", 500, "USD", "won", "2027-03-02T05:00:00.000Z", "2027-03-02"],
    ["7", 500, "EUR", "open", null, null],
    ["9", null, "USD", "lost", null, null],
  ]);
  expect(records[0]).toMatchObject({ ownerRef: "Sam Field", stage: "Closed won", history: null });
  expect(skipped.map(({ ref, why }) => `${ref} ${why.split(":")[0]}`)).toEqual(["Row 6 Stage", "Row 7 Won", "Row 9 Currency", "Row 11 Amount"]);
});

test("Google Analytics days: channels are ours, split rows add up, totals stay out", async () => {
  const { records, skipped, listed } = await imported("google_analytics", "days", lines(
    "# ----", "# Free form", "Date,Session default channel group,Device category,Sessions,Key events,Totals",
    '20270301,Paid Search,mobile,"1,200",1.1,', "20270301,Paid Search,desktop,34,1.2,", "20270301,Paid Shopping,desktop,1,0,", "20270305,Direct,desktop,5,0,", ",,,1240,2.3,Grand total", "20270401,Direct,desktop,1,1,",
  ));
  expect(records).toEqual([
    { day: "2027-03-01", source: "google_analytics", metric: "sessions", dimensions: { channel: "Google Ads" }, value: 1235, isFinal: true },
    { day: "2027-03-01", source: "google_analytics", metric: "key_events", dimensions: { channel: "Google Ads" }, value: 2.3, isFinal: true },
    { day: "2027-03-05", source: "google_analytics", metric: "sessions", dimensions: { channel: "Direct" }, value: 5, isFinal: false },
    { day: "2027-03-05", source: "google_analytics", metric: "key_events", dimensions: { channel: "Direct" }, value: 0, isFinal: false },
  ]);
  expect(skipped).toEqual([{ ref: "Row 9", why: "Day: this day is in the future." }]);
  expect(listed).toContainEqual({ ref: "Row 8", why: "This looks like a line of totals, so it was left out." });
});

test("Search Console days", async () => {
  const { records } = await imported("search_console", "days", lines("Date,Clicks,Impressions,CTR,Position", "2027-03-03,12,340,3.53%,8.1", "2027-03-02,0,20,0%,9"));
  expect(records.map(({ day, metric, dimensions, value, isFinal }: DayRecord) => [day, metric, dimensions.brand, value, isFinal])).toEqual([
    ["2027-03-03", "search_clicks", "unknown", 12, false], ["2027-03-03", "search_impressions", "unknown", 340, false],
    ["2027-03-02", "search_clicks", "unknown", 0, true], ["2027-03-02", "search_impressions", "unknown", 20, true],
  ]);
  const split = await imported("google_analytics", "days", "Date,Channel,Visits\n2027-03-01,Email,2\n");
  expect(split.records).toHaveLength(1);
});

test("Search Console days, split by brand", async () => {
  const { records } = await imported("search_console", "days", lines("Date,Clicks,Brand", "2027-03-01,1,yes", "2027-03-01,2,Non-brand", "2027-03-01,4,"));
  expect(records.map(({ dimensions, value }: DayRecord) => [dimensions.brand, value])).toEqual([["yes", 1], ["no", 2], ["unknown", 4]]);
});

test("ad spend: exact cents, platforms and rows that add up", async () => {
  const { records } = await imported("ad_spend", "days", lines("Day,Platform,Campaign,Cost,Clicks", '"Mar 1, 2027",LinkedIn Ads,Spring,$0.10,3', '"Mar 1, 2027",LinkedIn,Spring,$0.20,--', '"Mar 1, 2027",Google Ads,Spring,1.005,1'));
  expect(records.map(({ source, metric, dimensions, value }: DayRecord) => [source, metric, dimensions, value])).toEqual([
    ["linkedin_ads", "ad_spend", { campaign: "Spring", currency: "USD" }, 30], ["linkedin_ads", "ad_clicks", { campaign: "Spring" }, 3],
    ["google_ads", "ad_spend", { campaign: "Spring", currency: "USD" }, 101], ["google_ads", "ad_clicks", { campaign: "Spring" }, 1],
  ]);
});

test("the workspace's own zone and currency are used", async () => {
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: "America/Los_Angeles", currency: "CAD" });
  const { records } = await imported("other_crm", "deals", "ID,Deal name,Stage,Amount,Created\n1,One,Open,5,3/1/2027\n");
  expect(records[0]).toMatchObject({ createdAt: "2027-03-01T08:00:00.000Z", currency: "CAD" });
});

test("a repeated record counts once, and the last row wins, across pages too", async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => `${i},Company ${i}`);
  const { records, pages, listed, skipped } = await imported("other_crm", "companies", lines("Company ID,Company name", "7,Old name", ...rows, "8,New name"));
  expect(records).toHaveLength(1200);
  expect(new Set(records.map(({ externalId }) => externalId)).size).toBe(1200);
  expect(records.find(({ externalId }) => externalId === "7").name).toBe("Company 7");
  expect(records.find(({ externalId }) => externalId === "8").name).toBe("New name");
  expect(pages.map((page) => page.records.length)).toEqual([500, 500, 200]);
  expect(listed).toEqual([{ ref: "Row 2", why: "The same record comes again in row 10, and the last one counts." }, { ref: "Row 11", why: "The same record comes again in row 1203, and the last one counts." }]);
  expect(skipped).toEqual([]); // nothing is missing
});

test("days that repeat add up even when they are far apart in the file", async () => {
  const row = (i: number) => `2027-03-01,LinkedIn,Campaign ${i},0.01`;
  const { records, pages } = await imported("ad_spend", "days", lines("Day,Platform,Campaign,Spend", row(0), ...Array.from({ length: 1100 }, (_, i) => row(i)), row(0)));
  expect(records).toHaveLength(1100);
  expect(records.find(({ dimensions }) => dimensions.campaign === "Campaign 0").value).toBe(3);
  expect(pages).toHaveLength(3);
});

test.each<[string, ToolKind, TableObject, string, string, RegExp]>([
  ["day-first dates", "other_crm", "contacts", "ID,Created\n1,3/1/2027\n2,25/12/2026\n", "createdAt", /^Row 3 has the day before the month/],
  ["dotted dates", "google_analytics", "days", "Date,Channel,Sessions\n1.3.2027,Direct,2\n", "day", /^Row 2 has the day before the month/],
  ["decimal commas", "ad_spend", "days", 'Day;Platform;Campaign;Spend\n2027-03-01;Meta;A;12.400,00\n', "spend", /^Row 2 uses a comma for decimals/],
  ["an amount that could be twelve or twelve thousand", "ad_spend", "days", "Day,Platform,Campaign,Spend\n2027-03-01,Meta,A,12.400\n2027-03-01,Meta,B,7\n", "spend", /^Row 2 could mean twelve or twelve thousand/],
])("%s stop the whole import", async (_name, kind, object, content, column, why) => {
  const { code, fields } = await failure(csvFixture(kind, object, content, NOW)) as { code: string; fields: Record<string, string> };
  expect(code).toBe("upload_unclear");
  expect(Object.keys(fields)).toEqual([column]);
  expect(fields[column]).toMatch(why);
});

test("three decimals are fine once another row shows what the point means", async () => {
  const { records } = await imported("ad_spend", "days", "Day,Platform,Campaign,Spend\n2027-03-01,Meta,A,12.400\n2027-03-01,Meta,B,7.25\n");
  expect(records.map(({ value }) => value)).toEqual([1240, 725]);
});

test("Meta Ads Manager's own headings, with the currency in them and the platform told by hand", async () => {
  // As Meta writes them: https://www.facebook.com/business/help/393890194130036
  const file = (last: string) => lines(
    "Campaign name,Campaign delivery,Reporting starts,Reporting ends,Results,Leads,Link clicks,Clicks (all),Amount spent (EUR),Campaign budget",
    "Clinics: Spring,active,2027-03-01,2027-03-01,40,3,40,55,120.50,Using ad set budget", `Clinics: Spring,active,2027-03-02,${last},10,,10,12,30.25,Using ad set budget`,
  );
  const match = { day: "Reporting starts", lastDay: "Reporting ends", campaign: "Campaign name", spend: "Amount spent (EUR)", clicks: "Link clicks", leads: "Leads", status: "Campaign delivery", budget: "Campaign budget" };
  expect(guessMatch(TOOLS.ad_spend.uploads[0]!, file("2027-03-02").split("\n")[0]!.split(","))).toEqual(match);
  const read = async (content: string) => { const { connector } = await csvFixture("ad_spend", "days", content, NOW, { platform: "Meta Ads" }); return readAll(connector, "days"); };
  const { records, skipped } = await read(file("2027-03-02"));
  expect(records.map(({ day, source, metric, dimensions, value }: DayRecord) => [day, source, metric, dimensions.currency ?? "", value])).toEqual([
    ["2027-03-01", "meta_ads", "ad_spend", "EUR", 12050], ["2027-03-01", "meta_ads", "ad_clicks", "", 40], ["2027-03-01", "meta_ads", "ad_leads", "", 3], ["2027-03-02", "meta_ads", "ad_spend", "EUR", 3025], ["2027-03-02", "meta_ads", "ad_clicks", "", 10],
  ]);
  expect(skipped).toEqual([]);
  // Exported without "By day": all of a month's spend would land on its first day.
  const whole = await read(file("2027-03-31"));
  expect(whole.records).toHaveLength(3);
  expect(whole.skipped).toEqual([{ ref: "Row 3", why: expect.stringContaining("covers more than one day. In Meta Ads Manager, open Breakdown, By time, pick Day") }]);
});

test("a file where no row can be used is refused with the first reason", async () => {
  expect(await failure(csvFixture("google_analytics", "days", "Date,Channel,Sessions\nsoon,Direct,2\n", NOW))).toEqual({ code: "upload_nothing_usable", fields: { day: expect.stringMatching(/^We couldn't read this as a date/) } });
});

test("a missing required column is refused, a contact without a record ID column too", async () => {
  expect(await failure(csvFixture("other_crm", "contacts", "Email,Created\na@quillmere.example,3/1/2027\n", NOW))).toEqual({ code: "upload_match", fields: { externalId: expect.stringMatching(/^Pick the column that holds this\. If your file has none, .* add the column Contact ID/) } });
});

test("no reason ever repeats a value from the file", async () => {
  const mark = "zebrafinch";
  const { skipped, listed } = await imported("other_crm", "deals", lines(
    "ID,Deal name,Stage,Amount,Currency,Created,Won,Closed", `1,${mark},Open,${mark},,3/1/2027,,`, `2,a,Open,1,${mark},3/1/2027,,`, `3,a,Open,1,,${mark},,`, `4,a,Open,1,,3/1/2027,${mark},`,
    `5,${mark.repeat(100)},Open,1,,3/1/2027,,`, `6,a,Open,1,,3/1/2027,,,${mark}`, "7,a,Open,1,,3/1/2027,,",
  ));
  expect(skipped).toHaveLength(6);
  expect(JSON.stringify(listed)).not.toContain(mark);
  for (const { ref } of listed) expect(ref).toMatch(/^[\w .:#-]{1,64}$/);
});

test("the list of rejected rows stops at 500 and says how many more there are", async () => {
  const { connector, source, fileId } = await csvFixture("other_crm", "companies", lines("ID,Name", "ok,ok", ...Array.from({ length: 700 }, (_, i) => `${i},`)), NOW);
  const { rows, more } = await load(env, source.id, fileId, "rejected");
  expect([rows.length, more]).toEqual([500, 200]);
  expect((await readAll(connector, "companies")).skipped).toHaveLength(700);
});

test("reading: a page works again days later, and nothing but the five actions is allowed", async () => {
  const { connector } = await csvFixture("ad_spend", "days", lines("Day,Platform,Campaign,Spend", ...Array.from({ length: 600 }, (_, i) => `2027-03-0${(i % 3) + 1},Meta,C${i},1`)), NOW);
  const first = await connector.read("days.page", { position: null, ...EVER });
  const second = await connector.read("days.page", { position: first.next, ...EVER });
  expect(first.next).toMatch(/^[0-9a-f]{32}:1$/);
  expect(second.next).toBeNull();
  expect(await connector.read("days.page", { position: first.next, ...EVER })).toEqual(second);
  // A nightly sync asks for the last days only. A file is still read in full, or its older rows would be lost.
  const { records } = await readAll(connector, "days", { from: "2027-03-02", to: "2027-03-02" });
  expect(records).toHaveLength(600);
  expect(await connector.read("contacts.page", { position: null })).toEqual({ records: [], skipped: [], next: null });
  expect(await connector.read("count", { object: "days" })).toBeNull();
  expect(await connector.read("choices", {})).toEqual([]);
  expect(await failure(connector.read("contacts.delete" as "count", { object: "days" }))).toMatchObject({ code: "upload_action_refused" });
  expect(await failure(connector.read("days.page", { position: "../other:1", ...EVER }))).toMatchObject({ code: "upload_gone" });
});

test("status and disconnect", async () => {
  const { connector, source } = await csvFixture("other_crm", "companies", "ID,Name\n1,One\n", NOW);
  const other = await csvFixture("ad_spend", "days", "Day,Platform,Campaign,Spend\n2027-03-01,Meta,A,1\n", NOW);
  const db = openDb(env);
  expect(await connector.connect()).toBeUndefined();
  expect(await connector.status()).toEqual({ state: "connected" });
  expect(await (await openCsv({ env, db }, { ...source, secretEncrypted: null })).status()).toEqual({ state: "waiting" });
  await connector.disconnect();
  await connector.disconnect();
  expect((await env.FILES.list({ prefix: `uploads/${source.id}/` })).objects).toEqual([]);
  expect(await connector.status()).toEqual({ state: "broken", code: "upload_gone" });
  expect(await other.connector.status()).toEqual({ state: "connected" });
  const down = { ...env, FILES: { get: async () => { throw new Error("R2 is away"); } } } as unknown as Env;
  await expect((await openCsv({ env: down, db }, source)).read("companies.page", { position: null })).rejects.toMatchObject({ name: "TryAgain", code: "tool_unavailable" });
});

test("files are stored encrypted", async () => {
  const { source } = await csvFixture("other_crm", "contacts", "ID,Name,Created\n1,Zebrafinch,3/1/2027\n", NOW);
  const { objects } = await env.FILES.list({ prefix: `uploads/${source.id}/` });
  expect(objects.length).toBeGreaterThan(3);
  for (const { key } of objects) expect(await (await env.FILES.get(key))!.text()).not.toContain("Zebrafinch");
});

test("50,000 wide contacts: the file streams through, and every part and page stays small", async () => {
  const upload = TOOLS.hubspot.uploads.find(({ object }) => object === "contacts")!;
  const extra = 150; // columns nobody matches, as in an export of all properties
  const head = `Record ID,First Name,Last Name,Email,Create Date,Original Traffic Source${Array.from({ length: extra }, (_, i) => `,Property ${i}`).join("")}\n`;
  const row = (i: number) => `${i},Ana,Bell ${i},ana.${i}@quillmere.example,2026-0${(i % 9) + 1}-1${i % 10} 14:05,Paid Search${`,"note"`.repeat(extra)}\n`;
  const total = 50_000;
  let sent = 0;
  let size = 0;
  let largest = 0;
  let firstSavedAt = 0;
  const counting = { ...env, FILES: new Proxy(env.FILES, { get: (files, key) => (key === "put" ? (name: string, value: Uint8Array) => {
    firstSavedAt ||= sent;
    largest = Math.max(largest, value.length);
    return files.put(name, value);
  } : (Reflect.get(files, key) as Function).bind(files)) }) } as Env;
  const body = new ReadableStream<Uint8Array>({ pull(out) {
    if (sent === total) return out.close();
    const piece = new TextEncoder().encode((sent === 0 ? head : "") + Array.from({ length: 500 }, (_, i) => row(sent + i)).join(""));
    sent += 500;
    size += piece.length;
    out.enqueue(piece);
  } });
  const { source } = await csvFixture("hubspot", "contacts", "Record ID,Create Date\n1,2027-03-01\n", NOW);
  const { rows } = await takeUpload(counting, source.id, "a".repeat(32), upload, body);
  expect(rows).toBe(total);
  expect(size).toBeGreaterThan(50_000_000);
  expect(firstSavedAt).toBeLessThan(3_000); // parts are saved while the file is still arriving
  expect(largest).toBeLessThan(3_000_000);
}, 120_000);

test("50,000 contacts come in as 100 pages of 500", async () => {
  const row = (i: number) => `${i},Bell ${i},ana.${i}@quillmere.example,2026-0${(i % 9) + 1}-1${i % 10} 14:05`;
  const { pages, records } = await imported("other_crm", "contacts", lines("Contact ID,Name,Email,Created", ...Array.from({ length: 50_000 }, (_, i) => row(i))));
  expect(pages.map((page) => page.records.length)).toEqual(Array(100).fill(500));
  expect(new Set(records.map(({ externalId }) => externalId)).size).toBe(50_000);
}, 120_000);

test("a currency in the heading is used when no column names one", async () => {
  const upload = TOOLS.other_crm.uploads.find(({ object }) => object === "deals")!;
  const { source } = await csvFixture("ad_spend", "days", "Day,Platform,Campaign,Spend\n2027-03-01,Meta,A,1\n", NOW);
  const fileId = "b".repeat(32);
  await takeUpload(env, source.id, fileId, upload, streamOf("ID,Deal name,Stage,Total (EUR),Created\n1,One,Open,5,3/1/2027\n"));
  const [home] = await openDb(env).select().from(workspace);
  await importUpload(env, { id: source.id, kind: "other_crm" }, { fileId, object: "deals", upload, workspace: home!, now: NOW, match: { externalId: "ID", name: "Deal name", stage: "Stage", amount: "Total (EUR)", createdAt: "Created" } });
  expect((await load(env, source.id, fileId, "page-0")).records).toMatchObject([{ amount: 500, currency: "EUR" }]);
});

test("an ad file also says what each campaign is set to today, from its newest row", async () => {
  const { pages, records, listed } = await imported("ad_spend", "days", lines(
    "Day,Platform,Campaign,Cost,Campaign status,Budget",
    "2027-03-01,LinkedIn,Spring,10,Active,$300.00", "2027-03-02,LinkedIn,Spring,10,Paused,$250.00",
    // Two rows of one day that disagree say nothing.
    "2027-03-02,Google Ads,Brand,5,Enabled,40", "2027-03-02,Google Ads,Brand,5,Paused,40",
    "2027-03-02,Google Ads,Old,5,Removed,--", "2027-03-02,Google Ads,Odd,5,Under review,",
  ));
  expect(records).toHaveLength(5);
  expect(pages.flatMap((page) => page.settings ?? [])).toEqual([
    { day: "2027-03-05", source: "linkedin_ads", campaignId: "Spring", name: "Spring", status: "paused", budget: 25_000, currency: "USD" },
    { day: "2027-03-05", source: "google_ads", campaignId: "Brand", name: "Brand", status: null, budget: 4_000, currency: "USD" },
    { day: "2027-03-05", source: "google_ads", campaignId: "Old", name: "Old", status: "ended", budget: null, currency: null },
  ]);
  expect(listed).toEqual([{ ref: "Row 7", why: "Campaign status: we don't know this status. Use Running, Paused or Ended, so the row came in without it." }]);
});

test("an ad file without those columns, or an old one, says nothing about settings", async () => {
  const old = await imported("ad_spend", "days", "Day,Platform,Campaign,Spend,Status\n2027-02-01,Meta,A,1,Active\n");
  expect(old.pages.every((page) => !("settings" in page))).toBe(true);
  const { pages } = await imported("ad_spend", "days", "Day,Platform,Campaign,Spend\n2027-03-01,Meta,A,1\n");
  expect(pages.every((page) => !("settings" in page))).toBe(true);
});

test("links from an SEO tool", async () => {
  const { records, skipped } = await imported("seo_files", "links", lines("Target URL,Referring domains", "https://quillmere.example/guides/a?x=1,12", "quillmere.example/b,3", "nothing here,2"));
  expect(records).toEqual([{ page: "https://quillmere.example/guides/a", sites: 12, on: "2027-03-05" }, { page: "https://quillmere.example/b", sites: 3, on: "2027-03-05" }]);
  expect(skipped).toHaveLength(1);
});

test("rankings are added up by week, with a total for each page and each search", async () => {
  const { records, skipped } = await imported("seo_files", "searches", lines(
    "Date,Keyword,URL,Position,Impressions,Clicks",
    "2027-02-22,Shift planner,https://quillmere.example/a,12,100,2", "2027-02-24,shift planner,https://quillmere.example/a,6,300,8", "2027-02-24,rota,https://quillmere.example/a,3,,",
    // This week isn't over, so it counts for the last whole one.
    "2027-03-04,rota,https://quillmere.example/b,9,,", "2027-02-24,ana@quillmere.example,https://quillmere.example/a,1,5,5", "2026-01-05,rota,https://quillmere.example/a,1,5,5",
  ));
  expect(records.map((one) => [one.weekStart, one.page.slice(-2), one.query, one.clicks, one.impressions, one.position])).toEqual([
    ["2027-02-22", "/a", "", 10, 400, 7.49], ["2027-02-22", "/b", "", 0, 0, 9],
    ["2027-02-22", "", "shift planner", 10, 400, 7.5], ["2027-02-22", "", "rota", 0, 0, 6],
    ["2027-02-22", "/a", "shift planner", 10, 400, 7.5], ["2027-02-22", "/a", "rota", 0, 0, 3], ["2027-02-22", "/b", "rota", 0, 0, 9],
  ]);
  expect(skipped.map(({ why }) => why)).toEqual([expect.stringContaining("someone's email or phone number")]);
});

test("who owns it, where it is, the contract, and who is on a deal: from the columns that are there", async () => {
  const [first, second] = (await imported("hubspot", "companies", lines("Record ID,Company name,Company owner,Country/Region,Renewal date", "1,Harbor Lane,Maya Ferris,France,4/1/2027", "2,Fernhill,,,next spring"))).records;
  expect(first).toMatchObject({ ownerName: "Maya Ferris", region: "France", renewsOn: "2027-04-01" });
  expect(second).toMatchObject({ ownerName: null, region: null, renewsOn: null });
  // No column for it isn't the same as an empty one.
  expect(first).not.toHaveProperty("contractStartsOn");

  const contacts = (await imported("hubspot", "contacts", lines("Record ID,Email,Create Date,Job Title,Contact owner,Unsubscribed from all email", "1,ada@harborlane.example,2027-01-01,Head of Finance,Maya Ferris,true", "2,ivo@harborlane.example,2027-01-01,,,Subscribed", "3,nela@harborlane.example,2027-01-01,,,perhaps"))).records;
  expect(contacts.map(({ jobTitle, ownerName, optedOut }) => [jobTitle, ownerName, optedOut])).toEqual([["Head of Finance", "Maya Ferris", true], [null, null, false], [null, null, null]]);

  const deals = (await imported("salesforce", "deals", lines("Opportunity ID,Opportunity Name,Stage,Created Date,Close Date,Lost Reason,Won Reason,Contact ID",
    "006Kx0000000001,One,Closed Lost,2027-01-01,2027-01-09,Too expensive,,003Kx0000000001AAA; 003Kx0000000002", "006Kx0000000002,Two,Closed Won,2027-01-01,2027-01-09,,Fast setup,", "006Kx0000000003,Three,Proposal,2027-01-01,,Too expensive,,3.1E+11"))).records;
  expect(deals.map(({ closeReason, people }) => [closeReason, people])).toEqual([
    ["Too expensive", [{ contactExternalId: "003Kx0000000001", role: null }, { contactExternalId: "003Kx0000000002", role: null }]], ["Fast setup", []], [null, undefined],
  ]);
});
