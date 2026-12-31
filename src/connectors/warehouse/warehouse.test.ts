import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { companies, deals, leads, sources, user, workspace } from "../../db/schema.ts";
import { startDelete } from "../../sync/index.ts";
import { runSync } from "../../sync/run.ts";
import { addSource, later, noted, range, sync } from "../../sync/test-kit.ts";
import { leaveOutForgotten, addPrints, emailPrint } from "../../your-data/forgotten.ts";
import { accessFor, keyEmail, openConnector, tidyKey } from "../index.ts";
import { context, db, GOOGLE_EMAIL, googleFile, json, onGoogle, source, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings, ContactRecord } from "../types.ts";
import { bigquery, MOST_ROWS, projectOf } from "./bigquery.ts";
import { MOST_BYTES } from "./limits.ts";
import { tableName, type ApprovedTables } from "./names.ts";
import { onlyTables, tablesChoice } from "./tables.ts";

const COMPANIES = "harborlane-data.sales.companies", DEALS = "harborlane-data.sales.deals", CONTACTS = "harborlane-data.sales.contacts", PAY = "harborlane-data.hr.pay";
const HOME = "https://bigquery.googleapis.com/bigquery/v2/projects";
type Table = { fields: { name: string; type: string; mode?: string }[]; rows: (string | null)[][] };
/** A made-up BigQuery. It holds more than Groundroot may see, so that a wrong question would show. */
let lake: { tables: Record<string, Table>; fail?: (sent: Sent) => Response | undefined; slow: number; lost: boolean };
let jobs: Map<string, { table: string; columns: string[] }>;
const field = (name: string, type = "STRING", mode?: string) => ({ name, type, ...(mode && { mode }) });

const onLake = () => onGoogle((sent) => {
  const failed = lake.fail?.(sent);
  if (failed) return failed;
  const table = /^\/bigquery\/v2\/projects\/([\w-]+)\/datasets\/(\w+)\/tables\/([\w-]+)$/.exec(sent.path);
  if (table) {
    const found = lake.tables[table.slice(1).join(".")];
    return found ? json({ schema: { fields: found.fields } }) : json({ error: { errors: [{ reason: "notFound" }] } }, 404);
  }
  let job = /\/queries\/([\w-]+)$/.exec(sent.path)?.[1], at = 0;
  if (job) {
    if (lake.lost) { lake.lost = false; return json({ error: { errors: [{ reason: "notFound" }] } }, 404); }
    at = Number(sent.url.searchParams.get("pageToken") ?? 0);
  } else {
    const [, columns, from] = /^SELECT (.+) FROM `(.+)`$/.exec(sent.body.query)!;
    jobs.set((job = `job_${jobs.size + 1}`), { table: from!, columns: columns!.split(", ").map((name) => name.slice(1, -1)) });
  }
  const jobReference = { jobId: job, location: "EU" };
  if (lake.slow-- > 0) return json({ jobComplete: false, jobReference });
  const { table: name, columns } = jobs.get(job)!, { fields, rows } = lake.tables[name]!, places = columns.map((one) => fields.findIndex((f) => f.name === one));
  return json({
    jobComplete: true, jobReference, schema: { fields: places.map((i) => fields[i]) }, totalRows: String(rows.length), ...(at + 500 < rows.length && { pageToken: String(at + 500) }),
    ...(rows.length > 0 && { rows: rows.slice(at, at + 500).map((row) => ({ f: places.map((i) => ({ v: row[i] })) })) }),
  });
});

const TABLES: ApprovedTables = {
  companies: { table: COMPANIES, match: { externalId: "account_id", name: "account_name", domain: "site" } },
  deals: { table: DEALS, match: { externalId: "id", name: "title", companyExternalId: "account_id", stage: "stage", amount: "amount", createdAt: "created", closeDate: "close_date" } },
};
let KEY: string;
const settings = (tables = TABLES): ConnectionSettings => ({ key: KEY, tables, choice: tablesChoice(tables) });
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string }) => error.code);
const open = async (tables = TABLES) => openConnector(context, await source("bigquery", "direct", settings(tables)));
const micros = (days: number) => String(later(days).getTime() * 1000);

beforeEach(async () => {
  KEY = tidyKey("bigquery", await googleFile());
  jobs = new Map();
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: "America/New_York", currency: "USD" });
  await db.insert(user).values({ id: "owner", name: "Maya", email: "maya@harborlane.example", role: "owner" });
  lake = { slow: 0, lost: false, tables: {
    [COMPANIES]: { fields: [field("account_id"), field("account_name"), field("site"), field("secret_note")], rows: [["7", "Wrenfield Clinics", "wrenfield.example", "Zebracake"], ["8", "Quillmere", null, null]] },
    [DEALS]: { fields: [field("id", "INTEGER"), field("title"), field("account_id"), field("stage"), field("amount", "NUMERIC"), field("created", "TIMESTAMP"), field("close_date", "DATE"), field("tags", "STRING", "REPEATED"), field("more", "RECORD"), field("raw", "BYTES")],
      rows: [["1", "Wrenfield rollout", "7", "Demo", "12400.5", micros(-20), "2027-03-01", null, null, null], ["2", "", "7", "Demo", null, micros(-10), null, null, null, null], ["3", "Quillmere pilot", "8", "Closed won", "900", micros(-30), "2027-01-05", null, null, null]] },
    [CONTACTS]: { fields: [field("id"), field("mail"), field("made", "DATETIME")], rows: [["c1", "ann@wrenfield.example", "2027-01-03T10:00:00"], ["c2", "bo@wrenfield.example", "2027-01-04T10:00:00"]] },
    [PAY]: { fields: [field("person"), field("salary")], rows: [["Quokkaville", "1"]] },
  } };
});
afterEach(() => void vi.restoreAllMocks());

test("a sync asks for the picked columns of the tables on the list, with a limit on the cost, and for nothing else", async () => {
  const sent = onLake();
  await addSource("s1", { kind: "bigquery" }, settings());
  expect((await sync({ open: openConnector, reads: [] })).status).toBe("partial"); // the deal without a name
  expect((await db.select().from(companies)).map(({ name, domain }) => [name, domain])).toEqual([["Wrenfield Clinics", "wrenfield.example"], ["Quillmere", null]]);
  const rows = await db.select().from(deals).orderBy(deals.externalId);
  expect(rows.map(({ externalId, amount, currency, isWon, createdOn }) => [externalId, amount, currency, isWon, createdOn.getTime()])).toEqual([["1", 1_240_050, "USD", false, later(-20).getTime()], ["3", 90_000, "USD", true, later(-30).getTime()]]);
  expect(rows.every(({ companyId }) => companyId !== null)).toBe(true);
  const asked = sent.filter(({ url }) => url.host === "bigquery.googleapis.com");
  expect(asked.map(({ method, url, body }) => [method, url.href.split("?")[0], body?.query])).toEqual([
    ["POST", `${HOME}/made-up-project/queries`, `SELECT \`account_id\`, \`account_name\`, \`site\` FROM \`${COMPANIES}\``],
    ["POST", `${HOME}/made-up-project/queries`, `SELECT \`id\`, \`title\`, \`account_id\`, \`stage\`, \`amount\`, \`created\`, \`close_date\` FROM \`${DEALS}\``],
  ]);
  expect(asked.every(({ body, headers }) => body.maximumBytesBilled === String(MOST_BYTES) && body.useLegacySql === false && headers.get("authorization") === "Bearer made-up-token")).toBe(true);
  // The token itself may only read.
  const claims = JSON.parse(atob(sent[0]!.body.assertion.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
  expect([claims.scope, claims.aud]).toEqual(["https://www.googleapis.com/auth/bigquery.readonly", "https://oauth2.googleapis.com/token"]);
});

test("a table that isn't on the list is refused before anything leaves, whatever the key would allow", async () => {
  const sent = onLake();
  const house = onlyTables(bigquery(KEY), [COMPANIES]);
  for (const name of [DEALS, PAY, `${COMPANIES} `, COMPANIES.toUpperCase(), "harborlane-data.sales.*", `${COMPANIES}\` JOIN \`${PAY}`, ""]) {
    expect(await codeOf(house.columns(name)), name).toBe("warehouse_not_on_list");
    expect(await codeOf(house.rows(name, ["person"], null)), name).toBe("warehouse_not_on_list");
  }
  // One that is on the list, asked for more than a column's name.
  for (const columns of [[], ["*"], ["a` FROM `x"], ["(SELECT 1)"]]) expect(await codeOf(house.rows(COMPANIES, columns, null))).toBe("warehouse_not_on_list");
  // Even a list that was tampered with can't name something that isn't one table.
  expect(await codeOf(onlyTables(bigquery(KEY), ["harborlane-data.sales.*"]).columns("harborlane-data.sales.*"))).toBe("warehouse_not_on_list");
  // A position from another table's read leads nowhere else.
  const old = JSON.stringify({ table: PAY, job: "job_9", location: "EU", page: "2" });
  await house.rows(COMPANIES, ["account_id"], old);
  expect(sent.filter(({ url }) => url.host === "bigquery.googleapis.com").map(({ body }) => body?.query)).toEqual([`SELECT \`account_id\` FROM \`${COMPANIES}\``]);
  // A kind without a table on the list asks nothing and brings nothing.
  sent.length = 0;
  expect(await (await open()).read("contacts.page", { position: null })).toEqual({ records: [], skipped: [], next: null });
  expect(sent).toEqual([]);
});

test("names: one table each, and none of the lists of what else is there", () => {
  for (const wrong of ["deals", "sales.deals", "a.b.c", "harborlane-data.sales.deals.x", "harborlane-data.sales.INFORMATION_SCHEMA", "harborlane-data.INFORMATION_SCHEMA.TABLES", "harborlane-data.sales.__TABLES__", "harborlane-data.sales.deals*", "harborlane-data.sa-les.deals", "Harborlane-data.sales.deals", "harborlane-data.sales.de als"]) expect(tableName.safeParse(wrong).success, wrong).toBe(false);
  for (const right of [DEALS, `\`${DEALS}\``, "harborlane-data:sales.deals", ` ${DEALS} `]) expect(tableName.parse(right)).toBe(DEALS);
});

test("many rows come a page at a time from one question, and one that is lost is asked again", async () => {
  lake.tables[COMPANIES]!.rows = range(1_200, (n) => [String(n), `Clinic ${n}`, null, null]);
  lake.slow = 1;
  const sent = onLake();
  await addSource("s1", { kind: "bigquery" }, settings({ companies: TABLES.companies }));
  expect((await sync({ open: openConnector, reads: [] })).status).toBe("ok");
  expect(await db.select().from(companies)).toHaveLength(1_200);
  const asked = sent.filter(({ url }) => url.host === "bigquery.googleapis.com");
  expect(asked.map(({ method }) => method)).toEqual(["POST", "GET", "GET", "GET"]);
  expect(asked[1]!.url.searchParams.get("location")).toBe("EU");
  // The next night, an answer that BigQuery no longer has. Everyone is still there, once. One is gone at the warehouse.
  lake.tables[COMPANIES]!.rows.pop();
  lake.lost = true;
  expect((await sync({ open: openConnector, reads: [] }, { now: later(1) })).status).toBe("ok");
  expect(await db.select().from(companies)).toHaveLength(1_199);
});

test("a question that takes long is waited for, and never paid for twice", async () => {
  lake.slow = 3;
  const sent = onLake();
  const first = await (await open()).read("companies.page", { position: null });
  expect(first).toMatchObject({ records: [], next: expect.any(String) });
  expect(await codeOf((await open()).read("companies.page", { position: first.next }))).toBe("tool_unavailable");
  expect(await codeOf((await open()).read("companies.page", { position: first.next }))).toBe("tool_unavailable");
  expect((await (await open()).read("companies.page", { position: first.next })).records).toHaveLength(2);
  expect(sent.filter(({ method, path }) => method === "POST" && path.endsWith("/queries"))).toHaveLength(1);
});

test("only columns that hold one plain value are offered", async () => {
  onLake();
  expect((await onlyTables(bigquery(KEY), [DEALS]).columns(DEALS)).map(({ name }) => name)).toEqual(["id", "title", "account_id", "stage", "amount", "created", "close_date"]);
});

test("each refusal is said in its own words, and too much is refused", async () => {
  const say = (status: number, reason: string, message = "") => () => json({ error: { errors: [{ reason }], message } }, status);
  for (const [fail, code] of [
    [say(403, "accessDenied"), "warehouse_no_access"], [say(403, "accessNotConfigured"), "warehouse_api_off"], [say(404, "notFound"), "warehouse_no_table"], [say(400, "bytesBilledLimitExceeded"), "warehouse_too_large"],
    [say(400, "invalidQuery"), "warehouse_question"], [say(401, "authError"), "google_key_revoked"], [say(403, "rateLimitExceeded"), "tool_slow_down"], [say(503, "backendError"), "tool_unavailable"], [say(400, "other"), "tool_refused"],
  ] as const) {
    lake.fail = fail;
    onLake();
    expect(await codeOf((await open()).read("companies.page", { position: null }))).toBe(code);
    vi.restoreAllMocks();
  }
  lake.fail = ({ method }) => (method === "POST" ? json({ jobComplete: true, jobReference: { jobId: "j" }, schema: { fields: [field("a"), field("b"), field("c")] }, totalRows: String(MOST_ROWS + 1), rows: [] }) : undefined);
  onLake();
  expect(await codeOf((await open()).read("companies.page", { position: null }))).toBe("warehouse_too_many_rows");
});

test("the key: only a service account's own, which names the project that pays", async () => {
  expect(projectOf(KEY)).toBe("made-up-project");
  expect(keyEmail("bigquery", { key: KEY })).toBe(GOOGLE_EMAIL);
  expect(await codeOf(googleFile({ client_email: "made@developer.gserviceaccount.com" }).then((file) => tidyKey("bigquery", file)))).toBe("warehouse_key_form");
  expect(await codeOf(Promise.resolve().then(() => tidyKey("bigquery", "{}")))).toBe("google_key_form");
  expect(accessFor("bigquery", "direct").reads.join(" ")).toContain("Never read: any other table");
});

test("forgetting a person and deleting the connection's data work as with any CRM", async () => {
  onLake();
  await addSource("s1", { kind: "bigquery" }, settings({ ...TABLES, contacts: { table: CONTACTS, match: { externalId: "id", email: "mail", createdAt: "made" } } }));
  await sync({ open: openConnector, reads: [] });
  expect(await db.select().from(leads)).toHaveLength(2);
  for (const one of addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "ann@wrenfield.example")])) await one.run();
  const page = await (await open({ contacts: { table: CONTACTS, match: { externalId: "id", email: "mail", createdAt: "made" } } })).read("contacts.page", { position: null });
  // 10:00 without a zone is 10:00 in the workspace's own.
  expect(page.records[0]!.createdAt).toBe("2027-01-03T15:00:00.000Z");
  expect((await leaveOutForgotten(env, "bigquery", page.records as ContactRecord[])).map(({ externalId }) => externalId)).toEqual(["c2"]);
  const starter = noted();
  await startDelete(starter.env, db, "s1");
  await runSync(env, starter.started[0]!, { run: async (_name, work) => work(), sleep: async () => {} });
  expect([await db.select().from(companies), await db.select().from(deals), await db.select().from(leads), await db.select().from(sources)]).toEqual([[], [], [], []]);
});
