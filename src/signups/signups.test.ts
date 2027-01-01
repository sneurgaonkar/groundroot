import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { csvFixture } from "../connectors/csv/fixture.ts";
import { openConnector, tidyKey } from "../connectors/index.ts";
import { TOTAL } from "../connectors/posthog/index.ts";
import { answerWith, context, db, json, source, type Sent } from "../connectors/test-helpers.ts";
import type { SignupRecord } from "../connectors/types.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { companies, dailyMetrics, deals, leads, people, signups, sources, user, workspace } from "../db/schema.ts";
import { buildReport, reportRows, type MetricsContext } from "../metrics/index.ts";
import { quote, readTables } from "../ops/tables.ts";
import { startDelete } from "../sync/index.ts";
import { runSync } from "../sync/run.ts";
import { addSource, later, noted, range, sync, TUESDAY } from "../sync/test-kit.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { sweep, targetOf } from "../your-data/person.ts";
import { NO_RULES, type SignupRules } from "./shape.ts";

const SECRET = env.ENCRYPTION_SECRET, ZONE = "America/New_York";
const KEY = `phx_${"made".repeat(8)}`, ADDRESS = "https://eu.posthog.com/project/123/insights";
const settings = { key: tidyKey("posthog", KEY, ADDRESS), choice: { id: "eu:123", label: "2 setup steps" } };
const RULES: SignupRules = { signup: "signed_up", steps: [{ name: "Added staff", event: "staff_added" }, { name: "Built a rota", event: "rota_built" }], use: "rota_shared", domains: ["agency.example"], dailyTotals: false, testers: [] };
const iso = (days: number) => later(days).toISOString();
const person = (id: string, more: Partial<SignupRecord> = {}): SignupRecord => ({ externalId: id, email: null, signedUpAt: iso(-20), lastSeenAt: null, steps: {}, ...more });
const setRules = (rules: Partial<SignupRules>) => db.update(workspace).set({ signupRulesJson: { ...RULES, ...rules } });
const kept = () => db.select().from(signups).orderBy(signups.signedUpAt, signups.externalId);
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string }) => error.code);
const ctx = async (now = TUESDAY): Promise<MetricsContext> => ({ db, workspace: (await db.select().from(workspace))[0]!, now });
const table = (report: Awaited<ReturnType<typeof buildReport>>, id: string) => report.tables.find((one) => one.id === id)?.rows.map((row) => [row.label, row.values[0]]);

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: ZONE, signupRulesJson: { ...RULES, testers: [await emailFingerprint(SECRET, "tess@quillmere.example")] } });
  await db.insert(user).values({ id: "owner", name: "Maya", email: "maya@harborlane.example", role: "owner" });
});
afterEach(() => void vi.restoreAllMocks());

// --- PostHog ---

const unix = (days: number) => later(days).getTime() / 1000;
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** A made-up PostHog. */
function onPosthog(rows: unknown[][], totals = [3, 3, 3, 3, 3, 3, 3, 3], fail?: (sent: Sent) => Response | undefined): Sent[] {
  return answerWith((sent) => {
    const failed = fail?.(sent);
    if (failed) return failed;
    const query: string = sent.body.query.query;
    if (query === "SELECT 1") return json({ results: [[1]] });
    if (query.startsWith("SELECT event,")) return json({ results: [["$pageview", 900], ["signed_up", 40], ["it's odd", 3], ["", 1]] });
    if (query.startsWith("SELECT count(DISTINCT")) return json({ results: [totals] });
    const after = /toString\(person_id\) > '([^']+)'/.exec(query)?.[1] ?? "";
    return json({ results: rows.filter(([id]) => String(id) > after).slice(0, 1_000) });
  });
}

test("PostHog: a sync asks only its own questions, keeps fingerprints and no addresses, and takes the tool's own count along", async () => {
  const sent = onPosthog([
    [ID(1), "Ann@Wrenfield.example", unix(-20), unix(-18), unix(-3), unix(-19), 0], [ID(2), null, unix(-10), 0, 0, 0, 0], [ID(3), "not an address", unix(-9), 0, 0, unix(-9), unix(-8)], [4, "x@wrenfield.example", unix(-9), 0, 0, 0, 0],
  ]);
  await addSource("s1", { kind: "posthog" }, settings);
  const ran = await sync({ open: openConnector, reads: [] });
  expect(ran.status).toBe("partial"); // the row without an ID
  expect((await kept()).map(({ stepsJson, lastSeenAt, leftOut }) => [stepsJson, lastSeenAt?.getTime() ?? null, leftOut])).toEqual([
    [{ s1: later(-19).getTime(), use: later(-18).getTime() }, later(-3).getTime(), null], [{}, null, null], [{ s1: later(-9).getTime(), s2: later(-8).getTime() }, null, null],
  ]);
  const everything = (await Promise.all((await readTables(env.DB)).map(async ({ name }) => JSON.stringify((await env.DB.prepare(`SELECT * FROM ${quote(name)}`).all()).results)))).join("\n");
  for (const word of [ID(1), "wrenfield", "not an address"]) expect(everything.toLowerCase()).not.toContain(word);
  expect((await db.select().from(dailyMetrics)).map(({ metric, day, value }) => [metric, day, value])).toHaveLength(8);
  for (const { method, url, headers, body } of sent) {
    expect([method, url.href, headers.get("authorization")]).toEqual(["POST", "https://eu.posthog.com/api/projects/123/query/", `Bearer ${KEY}`]);
    expect(Object.keys(body)).toEqual(["query"]);
  }
  const queries = sent.map(({ body }) => body.query.query as string);
  expect(new Set(queries.join(" ").match(/person\.properties\.\w+/g))).toEqual(new Set(["person.properties.email"]));
  expect(queries.at(-1)).toContain("event IN ('signed_up', 'staff_added', 'rota_built', 'rota_shared')");
  // Again: the same rows.
  const before = await kept();
  await sync({ open: openConnector, reads: [] }, { now: later(0, 240), twice: true });
  expect((await kept()).map(({ id, externalId }) => [id, externalId])).toEqual(before.map(({ id, externalId }) => [id, externalId]));
  expect(await db.select().from(dailyMetrics)).toHaveLength(8);
});

test("PostHog: a full page goes on after the last person, and someone deleted there goes here too", async () => {
  const rows = range(1_002, (n) => [ID(n), null, unix(-10), 0, 0, 0, 0]);
  const sent = onPosthog(rows);
  await addSource("s1", { kind: "posthog" }, settings);
  await sync({ open: openConnector, reads: [] });
  expect(await kept()).toHaveLength(1_002);
  expect(sent.filter(({ body }) => body.query.query.includes("GROUP BY person"))).toHaveLength(2);
  rows.pop();
  await sync({ open: openConnector, reads: [] }, { now: later(1) });
  expect(await kept()).toHaveLength(1_001);
});

test("PostHog: only a personal key and the address of a project at its own two clouds, and each refusal in its own words", async () => {
  for (const [key, address, code] of [
    ["phc_projectkeyprojectkeyproject", ADDRESS, "posthog_key_form"], [KEY, "", "posthog_address"], [KEY, "https://posthog.harborlane.example/project/1", "posthog_address"], [KEY, "http://us.posthog.com/project/1", "posthog_address"],
    [KEY, "https://us.posthog.com.evil.example/project/1", "posthog_address"], [KEY, "https://us.posthog.com/home", "posthog_no_project"], [KEY, "https://us.posthog.com/project/1a", "posthog_no_project"],
  ] as const) expect(await codeOf(Promise.resolve().then(() => tidyKey("posthog", key, address))), address).toBe(code);
  expect(JSON.parse(tidyKey("posthog", ` ${KEY}\n`, "https://app.posthog.com/project/7"))).toEqual({ key: KEY, region: "us", project: "7" });
  const open = async () => openConnector(context, await source("posthog", "direct", settings));
  for (const [status, code] of [[401, "posthog_key_wrong"], [403, "posthog_no_right"], [404, "posthog_no_project"], [400, "posthog_question"]] as const) {
    onPosthog([], [], () => json({}, status));
    expect(await codeOf((await open()).connect())).toBe(code);
    vi.restoreAllMocks();
  }
  onPosthog([]);
  // An event whose name could end the text of a question is never offered.
  expect((await (await open()).read("choices", {})).map(({ id }) => id)).toEqual(["$pageview", "signed_up"]);
  await setRules({ signup: "a' OR 1=1 --" });
  expect(await codeOf((await open()).read("signups.page", { position: null, from: "2027-01-01", to: "2027-01-12" }))).toBe("signups_no_steps");
});

test("PostHog without a signup event: the sync is fine, asks about nobody, and the report claims no number", async () => {
  await setRules({ signup: null, steps: [], use: null });
  const sent = onPosthog([[ID(1), "ann@wrenfield.example", unix(-20), 0, 0]]);
  await addSource("s1", { kind: "posthog", label: "PostHog" }, settings);
  expect((await sync({ open: openConnector, reads: [] })).status).toBe("ok");
  expect(new Set(sent.map(({ body }) => body.query.query))).toEqual(new Set(["SELECT 1"]));
  expect([await kept(), await db.select().from(dailyMetrics)]).toEqual([[], []]);
  const report = await buildReport(await ctx(), "signups");
  expect(report.numbers.map((one) => one.value)).toEqual(report.numbers.map(() => null));
  expect(report.tables).toEqual([]);
  expect(report.notes).toContain("PostHog is connected, and no event counts as a signup yet. An owner can pick one under Connections.");
  // A key that stopped working still says so.
  vi.restoreAllMocks();
  onPosthog([], [], () => json({}, 401));
  expect(await codeOf((await openConnector(context, await source("posthog", "direct", settings))).read("signups.page", { position: null, from: "2027-01-01", to: "2027-01-12" }))).toBe("posthog_key_wrong");
  vi.restoreAllMocks();
  // Nobody ever said anything: that is not the same as having none.
  onPosthog([]);
  await db.update(workspace).set({ signupRulesJson: null });
  expect(await codeOf((await openConnector(context, await source("posthog", "direct", settings))).read("signups.page", { position: null, from: "2027-01-01", to: "2027-01-12" }))).toBe("signups_no_steps");
});

test("PostHog without an event for real use: people are counted, and nobody is called stuck", async () => {
  await setRules({ use: null });
  const sent = onPosthog([[ID(1), null, unix(-20), 0, 0, unix(-19), 0], [ID(2), null, unix(-20), 0, 0, 0, 0]]);
  await addSource("s1", { kind: "posthog", label: "PostHog" }, settings);
  expect((await sync({ open: openConnector, reads: [] })).status).toBe("ok");
  const query: string = sent.at(-1)!.body.query.query;
  expect(query).toContain("0 AS first_use, 0 AS last_use, ");
  expect(query).toContain("event IN ('signed_up', 'staff_added', 'rota_built')");
  const report = await buildReport(await ctx(), "signups");
  expect(report.numbers.map((one) => [one.id, one.value])).toEqual([["signups", 2], ["signups_set_up", 0]]);
  expect(table(report, "steps")).toEqual([["Signed up", 2], ["Added staff", 1], ["Built a rota", 0]]);
  expect(table(report, "stuck")).toBeUndefined();
  expect(report.notes.join(" ")).toContain("No event counts as real use yet");
});

// --- What is saved ---

test("a signup finds its contact and company by email, never those of the sample, and says who is left out", async () => {
  const hash = (email: string) => emailFingerprint(SECRET, email);
  await db.insert(sources).values([{ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] }, { id: "smp_source", kind: "hubspot", route: "sample", label: "Sample", status: "connected", allowedActions: [] }]);
  await db.insert(companies).values([{ id: "c1", sourceId: "crm", externalId: "1", name: "Wrenfield", domain: "wrenfield.example" }, { id: "smp_c", sourceId: "smp_source", externalId: "1", name: "Sample Co", domain: "sampleco.example" }]);
  await db.insert(people).values([{ id: "p1", sourceId: "crm", externalId: "9", name: "Ann", emailHash: await hash("ann@wrenfield.example"), isInternal: false }, { id: "smp_p", sourceId: "smp_source", externalId: "9", name: "Sam", emailHash: await hash("sam@sampleco.example"), isInternal: false }]);
  await db.insert(leads).values([{ id: "l1", sourceId: "crm", externalId: "9", companyId: "c1", createdOn: later(-30), createdByImport: false }, { id: "smp_l", sourceId: "smp_source", externalId: "9", companyId: "smp_c", createdOn: later(-30), createdByImport: false }]);
  await addSource("s1", { kind: "posthog" }, settings);
  await sync({ signups: [
    person("a", { email: "ann@wrenfield.example" }), person("b", { email: "bo@wrenfield.example" }), person("c", { email: "sam@sampleco.example" }), person("d", { email: "dev@harborlane.example" }),
    person("e", { email: "eve@mail.agency.example" }), person("f", { email: "tess@quillmere.example" }), person("g"),
  ] });
  const rows = await kept();
  const byLead = Object.fromEntries(await Promise.all(["ann@wrenfield.example", "bo@wrenfield.example", "sam@sampleco.example", "dev@harborlane.example", "eve@mail.agency.example", "tess@quillmere.example"].map(async (email) => { const end = `|${await hash(email)}`; const row = rows.find((one) => one.externalId.endsWith(end))!; return [email.split("@")[0], [row.leadId, row.companyId, row.leftOut]]; })));
  expect(byLead).toEqual({ ann: ["l1", "c1", null], bo: [null, "c1", null], sam: [null, null, null], dev: [null, null, "staff"], eve: [null, null, "domain"], tess: [null, null, "tester"] });
  // Someone who changes their address is still one person.
  await sync({ signups: [person("a", { email: "ann.new@wrenfield.example" }), ...["b", "c", "d", "e", "f", "g"].map((id) => person(id))] }, { now: later(1) });
  expect(await kept()).toHaveLength(7);
});

test("whoever is forgotten goes, and doesn't come back by their address or by their ID at the tool", async () => {
  await addSource("s1", { kind: "posthog" }, settings);
  const all = [person("a", { email: "ann@wrenfield.example" }), person("b", { email: "bo@wrenfield.example" })];
  await sync({ signups: all });
  const target = await targetOf(env, { email: "ann@wrenfield.example", name: "", picked: [] });
  expect((await sweep(env, target, ZONE, false)).records).toBe(1);
  expect(await kept()).toHaveLength(2);
  await addPrints(env.DB, [await emailPrint(SECRET, "ann@wrenfield.example")]).reduce(async (before, one) => { await before; await one.run(); }, Promise.resolve());
  await sweep(env, target, ZONE, true);
  expect(await kept()).toHaveLength(1);
  await sync({ signups: all }, { now: later(1) });
  await sync({ signups: [{ ...all[0]!, email: "other@wrenfield.example" }, all[1]!] }, { now: later(2) });
  expect(await kept()).toHaveLength(1);
});

test("removing the connection with its data leaves no signup and no count", async () => {
  await addSource("s1", { kind: "posthog" }, settings);
  await sync({ signups: [person("a")] });
  await db.insert(dailyMetrics).values({ id: "d", sourceId: "s1", externalId: "d", day: "2027-01-10", source: "posthog", metric: TOTAL, dimensionsJson: {}, value: 1, isFinal: true });
  const starter = noted();
  await startDelete(starter.env, db, "s1");
  await runSync(env, starter.started[0]!, { run: async (_name, work) => work(), sleep: async () => {} });
  expect([await kept(), await db.select().from(dailyMetrics), await db.select().from(sources)]).toEqual([[], [], []]);
});

test("a file from another tool gives the same rows", async () => {
  await setRules({ signup: null, use: null });
  const { connector } = await csvFixture("other_product", "signups", [
    "User ID,Email,Created at,Step 1,Step 2,First use,Last seen", "7,ann@wrenfield.example,2027-01-02,2027-01-03,,2027-01-04,2027-01-09", "8,,2027-01-05,,,,", "9,bo@wrenfield.example,,,,,",
  ].join("\n"), TUESDAY);
  const page = await connector.read("signups.page", { position: null, from: "2027-01-01", to: "2027-01-12" });
  expect(page.records.map(({ externalId, email, steps }) => [externalId, email, Object.keys(steps)])).toEqual([["7", "ann@wrenfield.example", ["s1", "use"]], ["8", null, []]]);
  expect(page.skipped).toEqual([{ ref: "Row 4", why: "Signed up on: this is empty." }]);
});

// --- The report ---

/** 28 days that end on the last whole week, seen from that Tuesday: 2026-12-14 to 2027-01-10. */
const PERIOD = { from: "2026-12-14", to: "2027-01-10" };
async function filled() {
  await addSource("s1", { kind: "posthog", label: "PostHog" }, settings);
  const done = (days: number, ...steps: (keyof SignupRecord["steps"])[]) => Object.fromEntries(steps.map((step) => [step, iso(days)]));
  await sync({ signups: [
    person("a", { email: "ann@wrenfield.example", steps: done(-15, "s1", "s2", "use"), lastSeenAt: iso(-3) }), person("b", { steps: done(-15, "s1", "use"), lastSeenAt: iso(-15) }), person("c", { steps: done(-15, "s1") }), person("d"),
    person("e", { signedUpAt: iso(-4) }), person("f", { email: "dev@harborlane.example" }), person("g", { email: "eve@agency.example" }), person("h", { email: "tess@quillmere.example" }),
    person("old", { signedUpAt: iso(-60), steps: done(-10, "s1", "s2", "use") }),
  ] });
  await db.insert(dailyMetrics).values({ id: "d", sourceId: "s1", externalId: "d", day: PERIOD.to, source: "posthog", metric: TOTAL, dimensionsJson: {}, value: 9, isFinal: true });
}

test("the report counts who signed up, how far they got, who is stuck and who came back", async () => {
  await filled();
  const report = await buildReport(await ctx(), "signups");
  expect(report.period).toEqual(PERIOD);
  expect(report.numbers.map((one) => [one.id, one.value])).toEqual([["signups", 5], ["signups_set_up", 2], ["signups_used", 3]]);
  expect(table(report, "steps")).toEqual([["Signed up", 5], ["Added staff", 3], ["Built a rota", 1], ["First real use", 2], ["Came back later", 1]]);
  // Someone who signed up four days ago is still at it.
  expect(table(report, "stuck")).toEqual([["Signed up", 1], ["Added staff", 1]]);
  // Every number opens as many rows as it says.
  for (const opens of [...report.numbers.map((one) => [one.opens, one.value] as const), ...report.tables.flatMap((one) => one.rows.flatMap((row) => row.opens.map((to, i) => [to, row.values[i]] as const)))]) {
    const [to, value] = opens;
    if (!to) continue;
    const { rows, total } = await reportRows(await ctx(), to.show, { from: to.from, to: to.to }, to.part === null ? {} : { part: to.part });
    expect([rows.length, total], `${to.show} ${to.part}`).toEqual([value, value]);
  }
});

test("the page leads from the tool's own number to ours, and every person left out has a reason", async () => {
  await filled();
  const rows = table(await buildReport(await ctx(), "signups"), "left_out")!;
  expect(rows).toEqual([
    ["PostHog counts", 9], ["Your own team, by the email domain of an owner here", -1], ["Email domains on your list", -1], ["Testers on your list", -1], ["Signed up before too, asked to be forgotten, or changed there since", -1], ["Counted here", 5],
  ]);
  expect(rows.slice(0, -1).reduce((sum, [, value]) => sum + (value as number), 0)).toBe(rows.at(-1)![1]);
});

test("without a CRM, or with a late one, only that part says so", async () => {
  await filled();
  const alone = await buildReport(await ctx(), "signups");
  expect(alone.notes.join(" ")).toContain("No CRM has brought contacts yet");
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: later(-9), createdAt: later(-90) });
  await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "1", name: "Wrenfield", domain: "wrenfield.example" });
  await db.insert(leads).values({ id: "l1", sourceId: "crm", externalId: "9", companyId: "c1", createdOn: later(-30), createdByImport: false });
  await db.insert(deals).values({ id: "deal", sourceId: "crm", externalId: "1", companyId: "c1", name: "Wrenfield", stage: "Demo", createdOn: later(-30), isOpen: true, isWon: false });
  await db.update(signups).set({ leadId: "l1", companyId: "c1" }).where(eq(signups.externalId, (await kept()).find((row) => row.stepsJson.s2 && row.lastSeenAt)!.externalId));
  const both = await buildReport(await ctx(), "signups");
  expect(table(both, "crm")).toEqual([["A contact there", 1], ["Their company has a deal", 1], ["Not there, or without an email", 4]]);
  expect(both.tables.find((one) => one.id === "crm")!.note).toContain("HubSpot is late");
  expect(both.numbers).toEqual(alone.numbers);
  expect(both.numbers[0]!.late).toBe(false);
});

test("no signups, no page: it says what to connect, and rules that can't be read count as none", async () => {
  const report = await buildReport(await ctx(), "signups");
  expect(report.numbers.every((one) => one.value === null)).toBe(true);
  expect(report.main).toBe("No connected tool has brought signups yet. Connect PostHog or another product tool under Connections.");
  await env.DB.prepare("UPDATE workspace SET signup_rules_json = '{\"signup\":4}'").run();
  await addSource("s1", { kind: "posthog" }, settings);
  onPosthog([]);
  expect((await sync({ open: openConnector, reads: [] })).status).toBe("failed");
  expect(NO_RULES.signup).toBeNull();
});
