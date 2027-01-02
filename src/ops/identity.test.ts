import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { loadSample } from "../../sample/index.ts";
import { FITS, TRIGGERS } from "../core/api/automations.ts";
import { addDays, instantOf } from "../core/dates.ts";
import type { LoadedModule, ModuleJob } from "../core/module.ts";
import { alerts, appErrors, automationRuns, automations, calls, companies, deals, jobs, metricSnapshots, moduleRuns, outputs, proposals, quotes, sources, syncRuns, user, utterances, watchedPages } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { pretendMeaning } from "../voices/test-kit.ts";
import { constantJobs, coreJobs, runDueJobs, type Job } from "./scheduler.ts";
import { addWorkspace, db } from "./test-helpers.ts";

const ZONE = "America/New_York";
const at = (day: string, clock: string) => instantOf(day, clock, ZONE);
type Run = Job["run"];
/** What the scheduler wrote down after one run of a job with these tables. */
async function runWith(tables: string[], run: Run): Promise<{ route: string; code: string }[]> {
  await runDueJobs(env, at("2027-03-02", "06:00"), { core: [{ name: "test", schedule: { at: "06:00" }, tables, run }], modules: [] });
  const found = await db.select({ route: appErrors.route, code: appErrors.code }).from(appErrors);
  expect((await db.select().from(jobs).where(eq(jobs.name, "test")))[0]!.lastErrorCode).toBe(found[0]?.code ?? null);
  return found;
}
const refused = [{ route: "job:test", code: "job_table_refused" }];

describe("a job that asks for a table outside its list is refused before anything runs", () => {
  const ways: [string, Run][] = [
    ["with Drizzle", async ({ db }) => void await db.select().from(user)],
    ["in a join", async ({ db }) => void await db.select({ id: companies.id }).from(companies).innerJoin(user, eq(user.id, companies.id))],
    ["in plain SQL through Drizzle", async ({ db }) => void await db.all(sql`select 1 from companies where exists (select 1 from ${user})`)],
    ["in plain SQL", async ({ env }) => void await env.DB.prepare("SELECT email FROM user").all()],
    ["in a batch(), of which nothing happens", async ({ env }) => void await env.DB.batch([env.DB.prepare("DELETE FROM companies"), env.DB.prepare("DELETE FROM user")])],
    ["in a batch() of Drizzle", async ({ db }) => void await db.batch([db.delete(companies), db.delete(user)])],
    ["to change it", async ({ db }) => void await db.update(user).set({ role: "owner" })],
    ["in the search database", async ({ env }) => void await env.SEARCH.prepare("SELECT body FROM search_text").all()],
    ["in a session", async ({ env }) => void await env.DB.withSession().prepare("SELECT email FROM user").all()],
  ];
  test.each(ways)("%s", async (_, run) => {
    await addWorkspace();
    await db.insert(user).values({ id: "u", name: "Maya", email: "maya@quillmere.example" });
    await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "s", status: "connected", allowedActions: [], lastOkAt: at("2027-03-02", "05:00") });
    await db.insert(companies).values({ id: "c", sourceId: "s", externalId: "1", name: "Wrenfield" });
    expect(await runWith(["companies"], run)).toEqual(refused);
    expect(await db.select().from(user)).toMatchObject([{ role: "reader" }]);
    expect(await db.select().from(companies)).toHaveLength(1);
  });

  test("the same work is done once the table is on the list", async () => {
    await addWorkspace();
    expect(await runWith(["companies", "user", "search_text"], async (context) => { for (const [, run] of ways) await run(context); })).toEqual([]);
  });

  test("the log names the job, the code and the table, and never the question", async () => {
    await addWorkspace();
    const lines: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
    await runWith([], async ({ env }) => void await env.DB.prepare("SELECT id FROM user WHERE email = 'maya@quillmere.example'").all());
    spy.mockRestore();
    expect(JSON.parse(lines[0]!)).toMatchObject({ code: "job_table_refused", route: "job:test", id: "user" });
    expect(lines.join()).not.toContain("quillmere");
  });
});

test("what can't be read is refused, and says so with the job and a code of its own", async () => {
  await addWorkspace();
  for (const run of [
    async ({ env }) => void await env.DB.prepare("PRAGMA table_info(companies)").all(),
    async ({ env }) => void await env.DB.prepare("SELECT 1 FROM companies; DELETE FROM user").all(),
    async ({ env }) => void await env.DB.exec("SELECT 1"),
  ] as Run[]) {
    await db.delete(appErrors);
    await db.delete(jobs);
    expect(await runWith(["companies"], run)).toEqual([{ route: "job:test", code: "job_sql_unreadable" }]);
  }
});

describe("a module's job", () => {
  const moduleOf = (job: Partial<ModuleJob<unknown>>): LoadedModule => ({
    manifest: { name: "demo", title: "Demo", description: "", release: 1, roles: ["owner"], needs: [], enabledByDefault: true, order: 1 },
    job: { schedule: { at: "06:00" }, read: async () => null, ...job }, output: z.null(), recipe: "",
  });
  const run: ModuleJob<unknown>["run"] = async ({ db }) => { await db.select().from(companies); return { status: "ok", inputIds: [] }; };

  test("without a list may touch nothing, and its run says why", async () => {
    await addWorkspace();
    await runDueJobs(env, at("2027-03-02", "06:00"), { core: [], modules: [moduleOf({ run })] });
    expect(await db.select().from(moduleRuns)).toMatchObject([{ status: "failed", errorPlain: "A scheduled job asked for data that isn't on its list, so it was stopped." }]);
    await runDueJobs(env, at("2027-03-03", "06:00"), { core: [], modules: [moduleOf({ run, tables: ["companies"] })] });
    expect((await db.select().from(moduleRuns)).map((row) => row.status).sort()).toEqual(["failed", "ok"]);
  });
});

test("every job that ships has a list, of tables that exist", async () => {
  const inside = async (database: D1Database) => (await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>()).results.map(({ name }) => name);
  const real = new Set([...(await inside(env.DB)), ...(await inside(env.SEARCH))]);
  const lists = [...coreJobs, ...constantJobs, ...modules.filter(({ job }) => job.run).map(({ manifest, job }) => ({ name: manifest.name, tables: job.tables ?? [] }))];
  for (const { name, tables } of lists) {
    expect(tables.length, name).toBeGreaterThan(0);
    for (const table of tables) expect(real.has(table), `${name}: ${table}`).toBe(true);
    // Passwords, sessions and second steps belong to nobody's nightly work, except what ran out.
    for (const table of ["account", "two_factor", ...(name === "tidy_up" ? [] : ["session", "personal_keys", "oauth_clients", "oauth_consents", "oauth_tokens"])]) expect(tables, name).not.toContain(table);
  }
});

test("a week of everything that ships runs inside its lists, with data in every table", { timeout: 120_000 }, async () => {
  await addWorkspace({ timeZone: ZONE });
  const start = at("2027-03-07", "00:00"); // Sunday, the day of the backup
  await loadSample(env, { timeZone: ZONE }, start);
  // Real rows beside the made-up ones, because most jobs leave those out.
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], lastOkAt: start, ...more });
  await db.insert(user).values({ id: "u", name: "Maya", email: "maya@quillmere.example", role: "owner" });
  await db.insert(sources).values([source("crm", "hubspot"), source("cal", "google_calendar"), source("files", "call_files", { route: "csv" }), source("chat", "slack"), source("late", "google_analytics", { lastOkAt: new Date(0), createdAt: new Date(0) })]);
  await db.insert(companies).values([1, 2].map((n) => ({ id: `c${n}`, sourceId: "crm", externalId: `${n}`, name: `Wrenfield ${n}`, domain: "wrenfield.example" })));
  await db.insert(deals).values({ id: "d", sourceId: "crm", externalId: "1", companyId: "c1", name: "Deal", stage: "open", createdOn: new Date(0), isOpen: true, isWon: false });
  await db.insert(calls).values([
    { id: "new", sourceId: "files", externalId: "1", title: "Call", startedAt: start, companyId: "c1", consentConfirmed: true, readState: "waiting" },
    { id: "old", sourceId: "files", externalId: "2", title: "Call", startedAt: new Date(0), companyId: "c1", consentConfirmed: true },
  ]);
  await db.insert(utterances).values(["new", "old"].map((callId) => ({ id: `u-${callId}`, callId, position: 1, speakerRef: "a", isCustomer: true, text: "Building the rota is too pricey for us." })));
  // Two speakers and enough words, or it would be left out.
  await db.insert(utterances).values({ id: "u-us", callId: "new", position: 2, speakerRef: "b", isCustomer: false, text: "I hear that a lot. Let me show you how other teams of your size plan their shifts in an hour." });
  await db.insert(watchedPages).values({ id: "w", url: "https://prices.example/", title: "Prices", kind: "competitor" } as never);
  await db.insert(proposals).values({ id: "p", targetTool: "hubspot", recordRef: "d", why: "Test", kind: "stale_deal", connectionId: "crm", recordKind: "deal", externalId: "1", field: "closedate", status: "open" } as never);
  await db.insert(syncRuns).values({ id: "r", sourceId: "crm", started: new Date(0), status: "running" } as never);
  await db.insert(alerts).values({ id: "a", kind: "sync_failed", subject: "crm", openedAt: start });
  for (const one of TRIGGERS.flatMap((when) => FITS[when].map((then) => ({ id: `${when}-${then}`, name: when, triggerKind: when, triggerJson: { amount: null }, actionKind: then, actionJson: { names: false }, enabled: true, createdBy: "u", createdAt: new Date(0), updatedAt: new Date(0) })))) await db.insert(automations).values(one as never);

  const made = pretendMeaning();
  const embed = (made.env as unknown as { AI: { run: (model: string, body: unknown) => Promise<unknown> } }).AI.run;
  const AI = { run: async (model: string, body: { input?: unknown }) => (body.input ? embed(model, body) : { choices: [{ message: { content: JSON.stringify({ points: [{ topic: "price", lines: [1], summary: "Finds the price too high." }], against: [] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  const started = { create: async () => ({}) };
  const using = { ...made.env, AI, BACKUP: started, SYNC: started } as unknown as Env;
  const web = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  for (let day = 0; day < 2; day++) for (const clock of ["00:00", "00:30", "03:00", "04:00", "05:00", "05:30", "06:15", "07:00", "07:10", "11:10", "15:10", "18:00", "19:10"]) await runDueJobs(using, at(addDays("2027-03-07", day), clock));
  web.mockRestore();

  const wrong = (await db.select({ route: appErrors.route, code: appErrors.code }).from(appErrors)).filter(({ code }) => code.startsWith("job_") || code === "internal");
  expect(wrong).toEqual([]);
  // They did work, and didn't just find nothing.
  const ran = new Set((await db.select().from(jobs).where(sql`${jobs.lastOkAt} is not null`)).map((job) => job.name));
  for (const { name } of coreJobs) expect(ran, name).toContain(name);
  for (const { manifest, job } of modules) if (job.schedule && job.run) expect(ran, manifest.name).toContain(`module:${manifest.name}`);
  expect((await db.select().from(quotes).where(eq(quotes.callId, "new"))).length).toBe(1);
  expect(await db.select().from(utterances).where(eq(utterances.callId, "old"))).toEqual([]);
  expect((await db.select().from(metricSnapshots)).length).toBeGreaterThan(0);
  expect((await db.select().from(automationRuns)).length).toBeGreaterThan(0);
  expect((await db.select().from(outputs).where(eq(outputs.module, "accounts"))).length).toBeGreaterThan(0);
});
