// Whole exports as other tools write them, from the file to the database:
// LinkedIn Ads, Salesforce opportunities and Meta Ads. Every row is made up.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { AppError } from "../../core/errors.ts";
import { count, runOf, sync } from "../../sync/test-kit.ts";
import { openConnector } from "../index.ts";
import { TOOLS } from "../tools.ts";
import type { SourceRow, TableObject, ToolKind } from "../types.ts";
import { csvFixture } from "./fixture.ts";
import { load } from "./store.ts";
import { guessMatch } from "./table.ts";

const NOW = new Date("2027-04-05T18:00:00Z");
const lines = (...rows: string[]) => rows.join("\n");
type File = { kind: ToolKind; object: TableObject; content: string | Uint8Array; platform?: string };
const upload = ({ kind, object, content, platform }: File, into?: SourceRow) => csvFixture(kind, object, content, NOW, platform ? { platform } : undefined, into);

/** Uploads a file and lets a sync save it, and then the same file once more. Gives what is in the database and what was left out. */
async function saved(file: File, sql: string) {
  const { source, fileId } = await upload(file);
  const run = async (hours: number) => sync({ open: openConnector, reads: [] }, { id: source.id, now: new Date(NOW.getTime() + hours * 3_600_000) });
  const read = async () => (await env.DB.prepare(sql).all()).results;
  const ran = await runOf((await run(0)).runId);
  const first = await read(), events = await count("deal_events");
  expect((await upload(file, source)).fileId).not.toBe(fileId);
  expect((await runOf((await run(24)).runId)).rowsIn).toBe(ran.rowsIn);
  expect(await read()).toEqual(first);
  expect(await count("deal_events")).toBe(events);
  return { rows: first.map(({ id: _, ...row }) => row), left: (await load(env, source.id, fileId, "rejected")).rows, skipped: ran.rowsSkipped };
}
const DAYS = "SELECT id, day, source, metric, json_extract(dimensions_json, '$.campaign') AS campaign, json_extract(dimensions_json, '$.currency') AS currency, value FROM daily_metrics WHERE metric IN ('ad_spend', 'ad_leads') ORDER BY metric DESC, day, campaign";
async function refused(work: Promise<unknown>) {
  const error = await work.then(() => null, (reason: unknown) => reason);
  if (!(error instanceof AppError)) throw new Error("it wasn't refused");
  return { code: error.code, fields: error.fields ?? {} };
}

// --- LinkedIn Ads ---

/** Tabs and UTF-16, with lines about the report on top, as Campaign Manager saves it. */
function linkedin(from: string, to: string, ...rows: string[]): Uint8Array {
  const text = lines("Ad Set Performance Report (in UTC)", `"Report Start: ${from}, 12:00 AM"`, `"Report End: ${to}, 11:59 PM"`, '"Date Generated: April 5, 2027, 5:10 PM"', "", "Start Date (in UTC)\tAccount Name\tCurrency\tCampaign Name\tAd Set Name\tCampaign Status\tTotal Spent\tImpressions\tClicks\tLeads", ...rows);
  const view = new DataView(new ArrayBuffer(text.length * 2 + 2));
  [...`\ufeff${text}`].forEach((letter, i) => view.setUint16(i * 2, letter.charCodeAt(0), true));
  return new Uint8Array(view.buffer);
}
const ads = (content: string | Uint8Array, platform = "LinkedIn Ads"): File => ({ kind: "ad_spend", object: "days", content, platform });

test("LinkedIn Ads: lines about the report, a currency that is kept, days in UTC and a campaign without spend", async () => {
  const { rows, left, skipped } = await saved(ads(linkedin("March 1, 2027", "March 31, 2027",
    "3/1/2027\tQuillmere\tEUR\tClinics: Spring\tOffice managers\tActive\t1,018.40\t900\t12\t2", "3/1/2027\tQuillmere\tEUR\tClinics: Spring\tOperations\tActive\t1.60\t90\t1\t0",
    "3/2/2027\tQuillmere\tEUR\tClinics: Spring\tOffice managers\tActive\t20.00\t800\t9\t1", "3/2/2027\tQuillmere\tEUR\tHiring guide\tEveryone\tPaused\t0.00\t0\t0\t0", "3/3/2027\tQuillmere\tEUR\tHiring guide\tEveryone\tPaused\tzebrafinch\t0\t0\t0",
  )), DAYS);
  const day = { source: "linkedin_ads", currency: "EUR", metric: "ad_spend" };
  expect(rows.filter(({ metric }) => metric === "ad_spend")).toEqual([
    { ...day, day: "2027-03-01", campaign: "Clinics: Spring", value: 102_000 }, { ...day, day: "2027-03-02", campaign: "Clinics: Spring", value: 2_000 }, { ...day, day: "2027-03-02", campaign: "Hiring guide", value: 0 },
  ]);
  expect(rows.filter(({ metric }) => metric === "ad_leads").map(({ campaign, value }) => [campaign, value])).toEqual([["Clinics: Spring", 2], ["Clinics: Spring", 1], ["Hiring guide", 0]]);
  expect(skipped).toBe(1);
  expect(left).toEqual([{ ref: "Row 11", why: "Spend: we couldn't read this as a number. Use a form such as 12400 or 12,400.00." }]);
});

const row = (day: string) => `${day}\tQuillmere\tUSD\tSpring\tEveryone\tActive\t10.00\t9\t1\t0`;
test.each([
  ["for all days at once", "March 1, 2027", "March 31, 2027", ["3/1/2027"]],
  ["by month", "January 15, 2027", "March 31, 2027", ["1/15/2027", "2/1/2027", "3/1/2027"]],
])("a LinkedIn report %s is refused, because its spend would land on one day", async (_what, from, to, dates) => {
  const { code, fields } = await refused(upload(ads(linkedin(from, to, ...dates.map(row)))));
  expect([code, Object.keys(fields)]).toEqual(["upload_unclear", ["day"]]);
  expect(fields.day).toMatch(/choose Daily at Time breakdown/);
});

test.each([
  ["by day", "March 1, 2027", "March 31, 2027", ["3/1/2027", "3/2/2027"]],
  ["for one day", "March 1, 2027", "March 1, 2027", ["3/1/2027"]],
  ["for one day that ends at midnight", "March 1, 2027", "March 2, 2027", ["3/1/2027"]],
])("a LinkedIn report %s comes in", async (_what, from, to, dates) => {
  const { connector } = await upload(ads(linkedin(from, to, ...dates.map(row))));
  expect((await connector.read("days.page", { position: null, from: "2027-01-01", to: "2027-12-31" })).records.filter(({ metric }) => metric === "ad_spend")).toHaveLength(dates.length);
});

// --- Salesforce opportunities ---

const REPORT = '"Opportunity ID","Opportunity Name","Account Name","Account ID","Opportunity Owner","Stage","Amount Currency","Amount","Close Date","Created Date","Lead Source","Closed","Won"';
const DEALS = "SELECT id, external_id, name, stage, amount, currency, close_date, owner_ref, is_open, is_won FROM deals ORDER BY external_id";

test("Salesforce opportunities: IDs, amounts with commas, no amount, US dates and the owner", async () => {
  const { rows, left, skipped } = await saved({ kind: "other_crm", object: "deals", content: lines(REPORT,
    '"006Hs00001AbCdE","40 seats","Harbor Lane","001Hs00001XyZaB","Ana Ruiz","Closed Won","USD","12,400.00","3/1/2027","1/12/2027","Web","1","1"', '"006Hs00001AbCde","Pilot","Fernhill Clinic","001Hs00001XyZab","Leo Park","Proposal","EUR","","4/30/2027","2/2/2027","","0","0"',
    '"006Hs00001AbCdF","Renewal","Fernhill Clinic","001Hs00001XyZab","Leo Park","Closed Lost","EUR","950.50","3/9/2027","2/2/2027","","1","0"', '"006Hs00001AbCdG","zebrafinch","Fernhill Clinic","001Hs00001XyZab","Leo Park","Proposal","EUR","zebrafinch","4/30/2027","2/2/2027","","0","0"',
  ) }, DEALS);
  expect(rows).toEqual([
    { external_id: "006Hs00001AbCdE", name: "40 seats", stage: "Closed Won", amount: 1_240_000, currency: "USD", close_date: "2027-03-01", owner_ref: "Ana Ruiz", is_open: 0, is_won: 1 },
    { external_id: "006Hs00001AbCdF", name: "Renewal", stage: "Closed Lost", amount: 95_050, currency: "EUR", close_date: "2027-03-09", owner_ref: "Leo Park", is_open: 0, is_won: 0 },
    // Another record than the first: the IDs of a report differ in capital letters only. Without an amount, it is unknown and not zero.
    { external_id: "006Hs00001AbCde", name: "Pilot", stage: "Proposal", amount: null, currency: "EUR", close_date: "2027-04-30", owner_ref: "Leo Park", is_open: 1, is_won: 0 },
  ]);
  expect(skipped).toBe(1);
  expect(left).toEqual([{ ref: "Row 5", why: "Amount: we couldn't read this as a number. Use a form such as 12400 or 12,400.00." }]);
});

test("a Salesforce report of accounts and one of opportunities point to each other", () => {
  const match = (object: string, headings: string) => guessMatch(TOOLS.other_crm.uploads.find((one) => one.object === object)!, headings.replaceAll('"', "").split(","));
  expect(match("companies", '"Account ID","Account Name","Website","Industry","Employees"')).toEqual({ externalId: "Account ID", name: "Account Name", domain: "Website", segment: "Industry", employees: "Employees" });
  expect(match("deals", REPORT)).toEqual({
    externalId: "Opportunity ID", name: "Opportunity Name", companyExternalId: "Account ID", ownerRef: "Opportunity Owner", stage: "Stage", currency: "Amount Currency", amount: "Amount", closeDate: "Close Date", createdAt: "Created Date", source: "Lead Source", isClosed: "Closed", isWon: "Won",
  });
  // The currency of the opportunity stands in when the report has no other.
  expect(match("deals", "Opportunity ID,Opportunity Currency,Amount")).toEqual({ externalId: "Opportunity ID", currency: "Opportunity Currency", amount: "Amount" });
});

test("a Salesforce report without the opportunity ID stops, and says how to add it", async () => {
  const { code, fields } = await refused(upload({ kind: "other_crm", object: "deals", content: "Opportunity Name,Account ID,Stage,Amount,Close Date,Created Date\n40 seats,001Hs00001XyZaB,Proposal,5,3/1/2027,1/12/2027\n" }));
  expect([code, Object.keys(fields)]).toEqual(["upload_match", ["externalId"]]);
  expect(fields.externalId).toMatch(/double everything\. In a Salesforce report, press Edit, add the column Opportunity ID/);
});

test("Salesforce dates with the day first are refused", async () => {
  const { code, fields } = await refused(upload({ kind: "other_crm", object: "deals", content: "Opportunity ID,Opportunity Name,Stage,Close Date,Created Date\n1,a,Proposal,3/4/2027,1/2/2027\n2,b,Proposal,25/4/2027,1/2/2027\n" }));
  expect([code, Object.keys(fields)]).toEqual(["upload_unclear", ["closeDate"]]);
  expect(fields.closeDate).toMatch(/^Row 3 has the day before the month/);
});

// --- Meta Ads ---

const META = "Campaign name,Campaign delivery,Results,Result indicator,Reach,Leads,Amount spent (EUR),Reporting starts,Reporting ends";

test("Meta Ads: the currency in a heading, each kind of result left alone, and the sum of all campaigns never a campaign", async () => {
  const { rows, left, skipped } = await saved(ads(lines(META,
    "Clinics: Spring,active,40,actions:link_click,900,3,120.50,2027-03-01,2027-03-01", "Hiring guide,active,2,actions:lead,90,2,30.25,2027-03-02,2027-03-02",
    ",,,,990,5,150.75,2027-03-01,2027-03-31", "All,,,,990,5,150.75,2027-03-01,2027-03-31",
  ), "Meta Ads"), DAYS);
  expect(rows.map(({ day, source, metric, campaign, currency, value }) => [day, source, metric, campaign, currency, value])).toEqual([
    ["2027-03-01", "meta_ads", "ad_spend", "Clinics: Spring", "EUR", 12_050], ["2027-03-02", "meta_ads", "ad_spend", "Hiring guide", "EUR", 3_025],
    ["2027-03-01", "meta_ads", "ad_leads", "Clinics: Spring", null, 3], ["2027-03-02", "meta_ads", "ad_leads", "Hiring guide", null, 2],
  ]);
  // Nothing is missing, so the import isn't called incomplete.
  expect(skipped).toBe(0);
  expect(left).toEqual([4, 5].map((n) => ({ ref: `Row ${n}`, why: "This looks like a line of totals, so it was left out." })));
});

test.each(["Results from 2 campaigns", "Total", "All"])("in a Meta report of one day, %s isn't a campaign either", async (name) => {
  const { rows } = await saved(ads(lines(META, "Spring,active,1,actions:link_click,9,0,10,2027-03-01,2027-03-01", `Results from us,active,1,actions:link_click,9,0,5,2027-03-01,2027-03-01`, `${name},,,,18,0,15,2027-03-01,2027-03-01`), "Meta Ads"), DAYS);
  expect(rows.filter(({ metric }) => metric === "ad_spend").map(({ campaign, value }) => [campaign, value])).toEqual([["Results from us", 500], ["Spring", 1_000]]);
});

test("a Meta row of one day without a campaign's name is reported as missing, not taken for a total", async () => {
  const { left, skipped } = await saved(ads(lines(META, "Spring,active,1,actions:link_click,9,0,10,2027-03-01,2027-03-01", ",active,1,actions:link_click,9,0,5,2027-03-01,2027-03-01"), "Meta Ads"), DAYS);
  expect([left, skipped]).toEqual([[{ ref: "Row 3", why: "Campaign: this is empty." }], 1]);
});

// --- All of them ---

test.each<[string, File, string, string]>([
  ["LinkedIn Ads", ads("Start Date (in UTC),Campaign Name,Clicks\n3/1/2027,Spring,1\n"), "spend", "Spend"],
  ["Salesforce", { kind: "other_crm", object: "deals", content: "Opportunity ID,Opportunity Name,Created Date\n1,a,3/1/2027\n" }, "stage", "Stage"],
  ["Meta Ads", ads("Campaign name,Reporting starts,Reporting ends\nSpring,2027-03-01,2027-03-01\n", "Meta Ads"), "spend", "Spend"],
])("%s: a missing column stops the import and is named, and so does an empty file", async (_tool, file, column, label) => {
  expect(await refused(upload(file))).toEqual({ code: "upload_match", fields: { [column]: "Pick the column that holds this." } });
  expect(TOOLS[file.kind].uploads.find((one) => one.object === file.object)!.columns.find(({ name }) => name === column)!.label).toBe(label);
  expect((await refused(upload({ ...file, content: "" }))).code).toBe("upload_empty");
  expect((await refused(upload({ ...file, content: String(file.content).split("\n")[0]! }))).code).toBe("upload_no_rows");
});

// --- Emails ---

const SENDS = "SELECT id, day, source, metric, json_extract(dimensions_json, '$.campaign') AS campaign, value, is_final FROM daily_metrics WHERE metric GLOB 'email_*' ORDER BY day, campaign, metric";
const mails = (platform: string, ...rows: string[]): File => ({ kind: "email_files", object: "days", content: lines(...rows), platform });
/** By email: what was saved, without "email_" in front. */
const byEmail = (rows: Record<string, unknown>[]) => { const found: Record<string, Record<string, unknown>> = {}; for (const { campaign, metric, value } of rows) (found[String(campaign)] ??= {})[String(metric).slice("email_".length)] = value; return found; };

test("Klaviyo: its own headings are matched, people are taken and not every click, text messages are left out, and a second upload changes nothing", async () => {
  const { rows, left, skipped } = await saved(mails("Klaviyo",
    '"Campaign ID","Campaign name","Message send date time","Subject line","Send channel","Total recipients","Unique opens","Open rate","Total opens","Unique clicks","Click rate","Total clicks","Unique unsubscribes","Unsubscribe rate","Total spam complaints","Spam complaint rate","Total deliveries","Total bounced","Bounce rate"',
    '"01A","Spring rota tips","2027-03-02 09:00:00","Plan it once","email","1,000","400","0.41","900","60","0.06","95","4","0.004","1","0.001","980","20","0.02"',
    '"01B","Reminder by text","2027-03-03 09:00:00","","sms","500","0","0","0","40","0.08","44","2","0.004","0","0","500","0","0"',
    '"01C","Open house","2027-04-04 09:00:00","Come by","Email","200","70","0.35","80","9","0.045","11","0","0","0","0","200","0","0"'), SENDS);
  expect(byEmail(rows)).toEqual({
    "Spring rota tips": { sent: 1000, delivered: 980, bounced: 20, clicks: 60, unsubscribes: 4, complaints: 1, opens: 400 },
    "Open house": { sent: 200, delivered: 200, bounced: 0, clicks: 9, unsubscribes: 0, complaints: 0, opens: 70 },
  });
  expect([...new Set(rows.map((row) => `${row.source} ${row.day} ${row.is_final}`))]).toEqual(["klaviyo 2027-03-02 1", "klaviyo 2027-04-04 0"]);
  expect([skipped, left]).toEqual([0, [{ ref: "Row 3", why: "Sent as: this wasn't sent as an email, so the row was left out." }]]);
});

test("Kit names no bounces, so what was delivered stays unknown, and no rate is made up from what was sent", async () => {
  const { rows } = await saved(mails("Kit", "Broadcast name,Broadcast send date,Broadcast send time,Number of recipients,Number of opens,Open rate,Number of clicks,Click rate,Click-to-open rate", "Spring news,2027-03-02,09:00,800,300,37.5%,40,5%,13.3%"), SENDS);
  expect(byEmail(rows)).toEqual({ "Spring news": { sent: 800, opens: 300, clicks: 40 } });
});

test("any other tool: delivered is sent less bounced, every click in place of people is left out with a reason, and what can't be is turned away", async () => {
  const { rows, left, skipped } = await saved(mails("Constant Contact", "Campaign Name,Date,Sent,Bounces,Clicks,Replies", "News,3/1/2027,100,10,95,3", "News,3/1/2027,50,0,5,1", "Other,3/2/2027,10,11,1,0", "maya@harborlane.example,3/2/2027,1,0,1,0"), SENDS);
  // Two rows with one name and day are parts of one email. Clicks of only one part would look like a low rate, so there are none.
  expect(byEmail(rows)).toEqual({ News: { sent: 150, delivered: 140, bounced: 10, replies: 4 } });
  expect(rows[0]!.source).toBe("constant_contact");
  expect(skipped).toBe(2);
  expect(left.map(({ ref, why }) => `${ref} ${why}`)).toEqual([
    expect.stringMatching(/^Row 4 Bounced: this is more than were sent/), expect.stringMatching(/^Row 5 Name of the email: this is a person's address/), expect.stringMatching(/^Row 2 People who clicked: this is more than were delivered/),
  ]);
  expect(JSON.stringify(left)).not.toContain("maya");
});
