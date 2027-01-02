import { createExecutionContext, createMessageBatch, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { TOOLS } from "../src/assistant/tools.ts";
import { auditInsert } from "../src/core/audit.ts";
import { API } from "../src/core/contract.ts";
import { rule, type Rule } from "../src/core/api/automations.ts";
import { routine, type Routine } from "../src/core/api/routines.ts";
import { routineColumns } from "../src/automations/routine.ts";
import { toColumns } from "../src/automations/rules.ts";
import { buildApp, OWNER, route, type Actor, type Route } from "../src/core/http.ts";
import { openDb } from "../src/db/index.ts";
import { activities, activityText, automationRuns, automations, calls, companies, deals, people, moduleSettings, personalKeys, revenueMonths, sources, tickets, user, utterances, workspace } from "../src/db/schema.ts";
import { sealSettings } from "../src/connectors/index.ts";
import * as attio from "../src/connectors/attio/test-fake.ts";
import * as intercom from "../src/connectors/intercom/test-fake.ts";
import * as pipedrive from "../src/connectors/pipedrive/test-fake.ts";
import * as stripe from "../src/connectors/stripe/test-fake.ts";
import { onSalesforce, settings as SALESFORCE, sfId, type Options, type Records } from "../src/connectors/salesforce/test-fake.ts";
import * as zendesk from "../src/connectors/zendesk/test-fake.ts";
import { json } from "../src/connectors/test-helpers.ts";
import { TryAgain } from "../src/connectors/types.ts";
import { sendAlerts } from "../src/ops/alerts.ts";
import { recordError } from "../src/ops/errors.ts";
import { routes } from "../src/routes.ts";
import { activity, company, contact, day, deal, fakeConnector, type Script } from "../src/sync/fake-connector.ts";
import { startDelete, startSync, type SyncParams } from "../src/sync/index.ts";
import { runSync, type Steps } from "../src/sync/run.ts";
import worker from "../src/worker.ts";

// Plants a made-up email, name and transcript line everywhere text can come
// in, runs every route and handler with good input, bad input and broken
// parts, then looks for them in the logs and in every table that must hold
// only codes. It reads src/routes.ts, so a new route is covered by itself.
const EMAIL = "odalys.vantrell@leakprobe.example";
const NAME = "Odalys Vantrell";
const LINE = "Honestly the zebrafinch pricing made us pause the renewal";
const MARKS = ["odalys", "vantrell", "leakprobe", "zebrafinch"];

const ORIGIN = "https://hub.example";
const CODES_ONLY = ["app_errors", "audit_events", "jobs", "module_runs", "sync_runs", "alerts", "attempts", "automation_runs", "automation_waits"];
const owner: Actor = { id: "u1", name: NAME, email: EMAIL, role: "owner", sessionId: "s1", twoStep: true };

/** Fills a schema with planted text wherever the schema takes it. */
const TOKEN = "zebrafinch-zebrafinch-zebrafinch-token";
const LEAVES: unknown[] = [EMAIL, LINE, NAME, TOKEN, "zebrafinch", "0123456789abcdef0123456789abcdef", "USD", "America/New_York", "2027-03-01", "2027-03-01T11:00:00.000Z", 1, 10, 20, 30, true, "company.zebrafinch", "deal:zebrafinch", "C0CHANNEL1", "harborlane-data.sales.deals", "1", "forget", "2.0", "yes", null, [{ subject: NAME, text: LINE, wait: 0 }, { subject: EMAIL, text: LINE, wait: 3 }]];
/** Where one field decides what another may be, a whole example, with a customer in every text. */
const WHOLE = new Map<unknown, unknown>([[rule, {
  title: NAME, when: "deal_close_passed", days: null, move: null, at: null, anytime: true, only: [{ about: "source", is: EMAIL }, { about: "industry", is: LINE }], steps: [{ do: "note", after: null, to: { to: "chat" }, text: `${LINE} {deal}`, names: true }, { do: "draft", after: 1 }],
} satisfies Rule], [routine, {
  title: NAME, instruction: `${LINE} ${EMAIL}`, when: "deal_close_passed", days: null, move: null, at: null, tool: null, only: [{ about: "source", is: EMAIL }], reads: ["numbers", "quotes", "companies"], to: { to: "chat" }, names: true, limit: 1, anytime: true,
} satisfies Routine]]);
function sample(schema: any): unknown {
  if (WHOLE.has(schema)) return WHOLE.get(schema);
  if (schema.shape) return Object.fromEntries(Object.entries(schema.shape).map(([key, field]) => [key, sample(field)]));
  const leaf = [...LEAVES, ...(schema.options ?? [])].find((value) => schema.safeParse(value).success);
  if (leaf !== undefined) return leaf;
  if (schema.keyType) return { [String(sample(schema.keyType))]: sample(schema.valueType) };
  if (schema.element) return [sample(schema.element)];
  if (schema.unwrap) return sample(schema.unwrap());
  if (schema.in) return sample(schema.in);
  for (const option of schema.options ?? []) if (option?.safeParse) return sample(option);
  throw new Error("The leak test can't make a value for a new kind of field. Add an example of it to LEAVES in test/leak.test.ts.");
}
function goodInput(schema: z.ZodType | undefined): unknown {
  if (!schema) return undefined;
  const value = sample(schema);
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`The leak test's example was refused at ${result.error.issues.map((issue) => issue.path.join(".")).join(", ")}. Add a fitting one to LEAVES in test/leak.test.ts.`);
  return value;
}

/** Everything outside fails, and says customer text while it does. Only the error table still works. */
function brokenEnv(): Env {
  const fail = () => { throw new Error(`near "${LINE}": ${NAME} <${EMAIL}>`); };
  const broken = () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : fail) });
  const DB = new Proxy(env.DB, {
    get(db, key) {
      if (key === "prepare") return (sql: string) => (/app_errors/.test(sql) ? db.prepare(sql) : fail());
      return key === "batch" || key === "exec" ? fail : Reflect.get(db, key);
    },
  });
  return { ...env, DB, SEARCH: broken(), FILES: broken(), JOBS: broken(), BACKUP: broken(), SYNC: broken(), AI: broken(), VECTORS: broken() } as unknown as Env;
}
/** Starting a real backup would outlive the test, so the starter is a stand-in. */
const workingEnv = (): Env => ({ ...env, BACKUP: { create: async () => ({ id: "backup-1" }), get: async () => ({ id: "backup-1", status: async () => ({ status: "running" }) }) }, SYNC: { create: async () => ({ id: "sync-1" }) } }) as unknown as Env;

async function seed() {
  const db = openDb(env);
  const at = new Date("2027-02-01T12:00:00Z");
  await db.batch([
    db.insert(user).values({ id: owner.id, name: NAME, email: EMAIL, role: "owner" }),
    db.insert(user).values({ id: "u2", name: `${NAME} 2`, email: `2.${EMAIL}`, role: "reader" }),
    db.insert(workspace).values({ id: "workspace", name: `${NAME} & Co` }),
    db.insert(sources).values({ id: "source1", kind: "calls", route: "csv", label: LINE, status: "connected", allowedActions: [], activityKinds: ["note", "note_text"] }),
    db.insert(companies).values({ id: "company1", sourceId: "source1", externalId: EMAIL, name: NAME }),
    db.insert(people).values({ id: "person1", sourceId: "source1", externalId: EMAIL, name: NAME, companyId: "company1" }),
    db.insert(calls).values({ id: "call1", sourceId: "source1", externalId: LINE, title: LINE, startedAt: at, companyId: "company1" }),
    db.insert(utterances).values({ id: "line1", callId: "call1", position: 1, speakerRef: NAME, isCustomer: true, text: LINE }),
    db.insert(activities).values({ id: "note1", sourceId: "source1", externalId: LINE, kind: "note", happenedAt: at, companyId: "company1", personId: "person1", subject: NAME }),
    db.insert(activityText).values({ id: "text1", activityId: "note1", text: `${NAME} <${EMAIL}>: ${LINE}`, expiresAt: new Date("2027-08-01T12:00:00Z") }),
  ]);
}

/** Runs `work`, and returns every place where a planted word turned up. */
async function leaksFrom(work: () => Promise<void>): Promise<string[]> {
  const seen: [string, string][] = [];
  const text = (value: unknown) => (value instanceof Error ? `${value.message} ${value.stack}` : typeof value === "string" ? value : JSON.stringify(value) ?? "");
  const levels = ["debug", "log", "info", "warn", "error", "trace", "dir"] as const;
  const spies = levels.map((level) => vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => void seen.push([`console.${level}`, parts.map(text).join(" ")])));
  try {
    await work();
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  for (const table of CODES_ONLY) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    seen.push(...results.map((row): [string, string] => [table, JSON.stringify(row)]));
  }
  return seen.filter(([, content]) => MARKS.some((mark) => content.toLowerCase().includes(mark))).map(([place, content]) => `${place}: ${content}`);
}

async function send(definition: Route, where: Env, app: { fetch: (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response> }, input: { param: string; body?: string; query?: string }) {
  const path = definition.path.replace(/:[a-zA-Z]+(\{[^}]*\})?\??/g, encodeURIComponent(input.param));
  const headers: Record<string, string> = {
    origin: ORIGIN, "content-type": "application/json", "user-agent": NAME, cookie: `session=${TOKEN}`,
    "cf-connecting-ip": "203.0.113.9", "x-setup-code": TOKEN, referer: `${ORIGIN}/?q=${encodeURIComponent(EMAIL)}`,
  };
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`${ORIGIN}${path}${input.query ? `?${input.query}` : ""}`, { method: definition.method, headers, body: definition.method === "GET" ? undefined : input.body }), where, ctx);
  await response.arrayBuffer();
  // Work left for after the answer may fail too. It must fail quietly in the same way.
  await waitOnExecutionContext(ctx).catch((error: unknown) => console.error(error));
}

async function exercise(definition: Route) {
  const app = buildApp([definition], { getActor: async () => owner });
  const real = { fetch: (request: Request, where: Env, ctx: ExecutionContext) => worker.fetch(request as never, where, ctx) as Promise<Response> };
  const good = goodInput(definition.body);
  const fields = goodInput(definition.query) as Record<string, unknown> | undefined;
  const query = fields && new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, String(value)])).toString();
  const junk = new URLSearchParams({ [NAME]: LINE, q: EMAIL }).toString();
  const wrong = JSON.stringify({ [EMAIL]: LINE, ...Object.fromEntries(Object.keys((good as object) ?? {}).map((key) => [key, { [NAME]: LINE }])) });

  for (const where of [workingEnv(), brokenEnv()]) {
    for (const param of [owner.id, "u2", EMAIL, LINE]) await send(definition, where, app, { param, body: JSON.stringify(good ?? { note: LINE }), query });
    await send(definition, where, app, { param: NAME, body: wrong, query: junk });
    await send(definition, where, app, { param: NAME, body: `{"${LINE}` });
    await send(definition, where, real, { param: EMAIL, body: JSON.stringify(good ?? {}), query });
  }
}

describe("no customer text in logs, errors, jobs or the audit log", () => {
  for (const definition of routes) {
    test(`${definition.method} ${definition.path}`, async () => {
      await seed();
      expect(await leaksFrom(() => exercise(definition))).toEqual([]);
    });
  }

  test("every question an assistant can ask, with a right and a broken database", async () => {
    await seed();
    const db = openDb(env);
    await db.insert(moduleSettings).values({ id: "assistant", enabled: true });
    await db.insert(personalKeys).values({ id: "s1", userId: owner.id, label: LINE, keyHash: "h", lastFour: "abcd", expiresAt: new Date(Date.now() + 86_400_000) });
    const definition = routes.find(({ method, path }) => method === "POST" && path === API.mcp.path)!;
    const app = buildApp([definition], { getActor: async () => owner });
    const answers: number[] = [];
    const counted = { fetch: async (request: Request, where: Env, ctx: ExecutionContext) => { const response = await app.fetch(request, where, ctx); answers.push(response.status); return response; } };
    expect(await leaksFrom(async () => {
      for (const where of [workingEnv(), brokenEnv()]) {
        for (const { name, input } of TOOLS) {
          for (const filled of [goodInput(input), { [NAME]: LINE }]) await send(definition, where, counted, { param: "", body: JSON.stringify({ jsonrpc: "2.0", id: LINE, method: "tools/call", params: { name, arguments: filled } }) });
        }
      }
    })).toEqual([]);
    expect(answers).toEqual([...Array(2 * TOOLS.length).fill(200), ...Array(2 * TOOLS.length).fill(500)]);
  });

  // Sign-in brings the setup route. Until then this shows as skipped, not as passed.
  const setup = routes.find(({ path }) => path === API.setup.path);
  test.skipIf(!setup)("a first setup, where the setup code still works", async () => {
    const definition = setup as Route;
    expect(await leaksFrom(async () => {
      const app = buildApp([definition], { getActor: async () => null });
      const body = { ...(goodInput(definition.body) as object), setupCode: env.SETUP_CODE };
      await send(definition, workingEnv(), app, { param: "", body: JSON.stringify(body) });
      await send(definition, brokenEnv(), app, { param: "", body: JSON.stringify(body) });
    })).toEqual([]);
  });

  test("the schedule, hour by hour through a week", async () => {
    await seed();
    // One automation that is on, with a customer in its name, its wording and what it finds.
    const early = new Date("2027-01-01T00:00:00Z");
    await openDb(env).insert(deals).values({ id: "deal1", sourceId: "source1", externalId: EMAIL, name: LINE, companyId: "company1", stage: NAME, createdOn: early, closeDate: "2027-02-02", currency: "USD", isOpen: true, isWon: false });
    await openDb(env).insert(automations).values({ id: "automation1", ...toColumns({ ...(WHOLE.get(rule) as Rule), only: [] }, ORIGIN, "USD"), enabled: true, createdAt: early, updatedAt: early });
    await openDb(env).insert(automations).values({ id: "routine1", ...routineColumns({ ...(WHOLE.get(routine) as Routine), only: [] }, ORIGIN, "USD"), createdBy: owner.id, enabled: true, createdAt: early, updatedAt: early });
    expect(await leaksFrom(async () => {
      for (const where of [workingEnv(), brokenEnv()]) {
        for (let hour = 0; hour < 7 * 24; hour += 1) {
          const ctx = createExecutionContext();
          const controller = createScheduledController({ scheduledTime: new Date(Date.UTC(2027, 1, 1, hour)), cron: "*/15 * * * *" });
          // Cloudflare writes an uncaught error to the log itself, so here it counts as logged.
          await Promise.resolve(worker.scheduled(controller, where)).catch((error: unknown) => console.error(error));
          await waitOnExecutionContext(ctx);
        }
      }
    })).toEqual([]);
    expect(new Set((await openDb(env).select().from(automationRuns)).map(({ automationId }) => automationId))).toEqual(new Set(["automation1", "routine1"]));
  });

  test("a sync and a removal, with good records, bad ones, broken tools and a broken database", async () => {
    await seed();
    const db = openDb(env);
    await db.insert(sources).values(["hubspot", "google_analytics"].map((kind) => ({ id: kind, kind, route: "direct" as const, label: LINE, status: "connected" as const, allowedActions: [], activityKinds: ["note", "note_text", "email", "email_text"] })));
    const planted = { name: NAME, source: LINE } as const;
    const full: Script = {
      companies: [company(1, { externalId: EMAIL, name: NAME, domain: "leakprobe.example", segment: LINE })],
      contacts: [contact(1, { ...planted, externalId: EMAIL, email: EMAIL, companyExternalId: EMAIL, campaign: LINE })],
      deals: [deal(1, { ...planted, externalId: EMAIL, stage: LINE, ownerRef: EMAIL, history: [{ field: "stage", value: LINE, happenedAt: "2027-01-04T15:00:00.000Z" }] }), deal(2, { ...planted, externalId: LINE, ownerRef: EMAIL })],
      days: [day("2027-02-01", { source: LINE, metric: "sessions", dimensions: { channel: NAME } })],
      activity: [activity(1, { externalId: LINE, kind: "note", subject: NAME, contactExternalIds: [EMAIL] }), activity(2, { externalId: EMAIL, dealExternalId: EMAIL, subject: LINE })],
      texts: { [LINE]: `${NAME} <${EMAIL}>: ${LINE}`, [EMAIL]: `<p>${LINE}</p>` },
      skipped: { contacts: [{ ref: EMAIL, why: "It has no created date." }, { ref: LINE, why: "It has no created date." }] },
    };
    const scripts: Script[] = [
      full, {}, // everything is gone
      { ...full, before: () => { throw new Error(`${NAME} <${EMAIL}>: ${LINE}`); } }, { ...full, before: ({ action }) => { if (action !== "deals.page") throw new TryAgain("tool_timeout"); } },
    ];
    let now = new Date("2027-02-08T09:00:00Z").getTime(); // a Monday, when counts are compared too
    expect(await leaksFrom(async () => {
      const started: SyncParams[] = [];
      const starter = { ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env;
      // What Cloudflare would store: step names, what steps return, and the messages of those that fail.
      const steps: Steps = { sleep: async (name) => console.log(name), run: async (name, work) => {
        try {
          const result = await work();
          console.log(name, JSON.stringify(result));
          return result;
        } catch (error) {
          throw new Error((error as { code?: string }).code ?? "internal");
        }
      } };
      const go = async (where: Env, script: Script) => { for (const params of started.splice(0)) await runSync(where, params, steps, fakeConnector(script).open, () => new Date(now)).then((result) => console.log(JSON.stringify(result)), (error: unknown) => console.error(error)); };
      for (const script of scripts) {
        for (const where of [env as Env, brokenEnv()]) {
          now += 2 * 60 * 60_000;
          for (const id of ["hubspot", "google_analytics"]) await startSync(starter, db, id, new Date(now));
          await go(where, script);
        }
      }
      await sendAlerts(env, db, new Date(now), async (_context, text) => { console.log(text); return true; });
      await sendAlerts(env, db, new Date(now), async () => { throw new Error(`${NAME}: ${LINE}`); });
      await startDelete(starter, db, "hubspot", new Date(now));
      const [removal] = started;
      await go(brokenEnv(), {});
      started.push(removal!);
      await go(env, {});
    })).toEqual([]);
    expect(await db.select({ id: sources.id }).from(sources)).toHaveLength(2); // HubSpot really went
  });

  test("Salesforce itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), at = "2027-02-01T15:00:00Z", said = `${NAME} <${EMAIL}>: ${LINE}`;
    await db.insert(sources).values({ id: "salesforce", kind: "salesforce", route: "direct", label: "Salesforce", status: "connected", allowedActions: [], activityKinds: ["email", "call", "meeting", "task"], secretEncrypted: await sealSettings(env, "salesforce", SALESFORCE) });
    const task = (n: number, TaskSubtype: string) => ({ Id: sfId("00T", n), TaskSubtype, Subject: said, Status: LINE, CallDisposition: LINE, CreatedDate: at, WhoId: sfId("003", 1), WhatId: sfId("006", 1), AccountId: sfId("001", 1), OwnerId: sfId("005", 1), Description: said });
    const records: Records = {
      Account: [{ Id: sfId("001", 1), Name: NAME, Website: "leakprobe.example", Industry: LINE }], User: [{ Id: sfId("005", 1), Name: NAME, Email: EMAIL, IsActive: true }],
      OpportunityStage: [{ Id: sfId("01J", 1), ApiName: LINE, MasterLabel: LINE, SortOrder: 1, IsActive: true, IsClosed: false, IsWon: false }],
      Lead: [{ Id: sfId("00Q", 1), Name: NAME, Email: EMAIL, LeadSource: LINE, CreatedDate: at }, { Id: sfId("00Q", 2), Name: NAME, Email: said, LeadSource: LINE, CreatedDate: LINE }], Contact: [{ Id: sfId("003", 1), Name: NAME, Email: EMAIL, AccountId: sfId("001", 1), LeadSource: LINE, CreatedDate: at }],
      Opportunity: [1, 2].map((n) => ({ Id: sfId("006", n), Name: said, StageName: LINE, Amount: n === 1 ? 10 : LINE, CloseDate: n === 1 ? "2027-03-01" : LINE, AccountId: sfId("001", 1), OwnerId: sfId("005", 1), LeadSource: LINE, CreatedDate: at, IsClosed: false, IsWon: false })),
      OpportunityHistory: [{ Id: sfId("008", 1), OpportunityId: sfId("006", 1), StageName: LINE, Amount: 10, CloseDate: "2027-03-01", CreatedDate: at }],
      Task: [task(1, "Call"), task(2, "Email"), task(3, "Task")], Event: [{ Id: sfId("00U", 1), Subject: said, StartDateTime: at, Location: said, Description: said, WhatId: sfId("001", 1), OwnerId: sfId("005", 1) }],
      EmailMessage: [{ Id: sfId("02s", 1), Subject: said, MessageDate: at, TextBody: said, RelatedToId: sfId("006", 1), CreatedById: sfId("005", 1) }],
    };
    const ways: Options[] = [
      {}, { instead: () => json([{ message: said, errorCode: "MALFORMED_QUERY" }], 400) }, { instead: () => json([{ message: said, errorCode: LINE }], 403) }, { instead: () => new Response(said, { status: 500 }) }, { instead: () => new Response(said) },
      { instead: () => json({ records: [{ Id: LINE, Name: NAME }], done: LINE }) }, { instead: () => { throw new Error(said); } }, { token: () => json({ error: "invalid_grant", error_description: said }, 400) }, { token: () => json({ access_token: LINE, instance_url: `https://${LINE}.example` }) },
    ];
    let now = new Date("2027-02-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        onSalesforce(records, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        // A refused key stops the tool. The next round starts from a working one again.
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "salesforce", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    // The customers did come in, so there was something to leak.
    expect(fine).toMatch(/"(ok|partial)"/);
    expect((await db.select().from(companies)).filter(({ sourceId }) => sourceId === "salesforce")).toHaveLength(1);
    expect((await db.select().from(activities)).filter(({ sourceId }) => sourceId === "salesforce").length).toBeGreaterThan(3);
    expect(JSON.stringify(await db.select().from(activityText))).not.toContain("salesforce");
  });

  test("Attio itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), at = "2027-02-01T15:00:00.000000000Z", said = `${NAME} <${EMAIL}>: ${LINE}`;
    await db.insert(sources).values({ id: "attio", kind: "attio", route: "direct", label: "Attio", status: "connected", allowedActions: [], activityKinds: ["call", "meeting", "task"], secretEncrypted: await sealSettings(env, "attio", attio.settings) });
    const row = (kind: "companies" | "people" | "deals", n: number, values: object) => ({ id: attio.idOf(kind, n), created_at: at, values: { name: [attio.text(said)], ...values } });
    const link = { object_slug: "people", record_id: attio.idOf("people", 1), target_object_id: "people", target_record_id: attio.idOf("people", 1) };
    const data = attio.world({
      companies: [row("companies", 1, { domains: [attio.site("leakprobe.example")], industry: [attio.select(LINE)] })],
      people: [1, 2].map((n) => row("people", n, { name: [{ full_name: NAME }], email_addresses: [attio.mail(n === 1 ? EMAIL : said.repeat(9))], company: [attio.to("companies", 1)], lead_source: [attio.select(LINE)], campaign: [attio.text(said)], qualified_on: [attio.day(n === 1 ? "2027-02-02" : LINE)] })),
      deals: [1, 2].map((n) => ({ ...row("deals", n, { source: [attio.select(LINE)], close_date: [attio.day(n === 1 ? "2027-03-01" : LINE)], owner: [attio.member(1)] }), past: { stage: [attio.stageAt(1, LINE, at), attio.stageAt(1, LINE, "2027-02-03T15:00:00Z")], value: [attio.money(n === 1 ? 10 : LINE as never, "2027-02-03T15:00:00Z")] } })),
      stages: [{ n: 1, title: LINE }], members: [{ id: { workspace_member_id: attio.idOf("members", 1) }, first_name: NAME, last_name: null, email_address: EMAIL, access_level: "admin" }],
      tasks: [{ id: { task_id: attio.id("7a", 1) }, content_plaintext: said, deadline_at: at, is_completed: false, linked_records: [link], assignees: [], created_at: at }],
      meetings: [{ id: { meeting_id: attio.id("b0", 1) }, title: said, description: said, start: { datetime: "2026-12-15T15:00:00Z" }, participants: [{ is_organizer: true, email_address: EMAIL, name: NAME }], linked_records: [link] }],
      calls: [{ id: attio.id("ca", 1), created_at: at, values: { title: [attio.text(said)], timestamp: [{ value: at }], outcome: [attio.select(LINE)], linked_records: [attio.to("people", 1)] } }],
    });
    const refused = (status: number) => () => json({ status_code: status, type: LINE, code: said, message: said }, status);
    const ways: attio.Options[] = [
      {}, ...[400, 403, 404, 429].map((status) => ({ instead: refused(status) })), { instead: () => new Response(said, { status: 500 }) }, { instead: () => new Response(said) }, { instead: () => json({ data: [{ id: LINE, values: NAME }] }) }, { instead: () => { throw new Error(said); } }, { scopes: [LINE, EMAIL] }, { scopes: null }, { dealsOff: true },
    ];
    let now = new Date("2027-02-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        attio.onAttio(data, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "attio", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    // The customers did come in, so there was something to leak.
    expect(fine).toMatch(/"(ok|partial)"/);
    expect((await db.select().from(companies)).filter(({ sourceId }) => sourceId === "attio")).toHaveLength(1);
    expect((await db.select().from(activities)).filter(({ sourceId }) => sourceId === "attio")).toHaveLength(3);
  });
  test("Pipedrive itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), at = "2027-02-01T15:00:00Z", said = `${NAME} <${EMAIL}>: ${LINE}`;
    await db.insert(sources).values({ id: "pipedrive", kind: "pipedrive", route: "direct", label: "Pipedrive", status: "connected", allowedActions: [], activityKinds: ["call", "meeting", "task"], secretEncrypted: await sealSettings(env, "pipedrive", pipedrive.settings) });
    const row = (id: number, more: object) => ({ id, add_time: at, update_time: at, custom_fields: { [pipedrive.code(1)]: 41, [pipedrive.code(2)]: id === 1 ? "2027-02-02" : LINE, [pipedrive.code(3)]: said }, ...more });
    const done = { subject: said, note: said, public_description: said, attendees: [{ email: EMAIL }], person_id: 1, due_date: "2027-02-01", due_time: "15:00", done: true };
    const data = pipedrive.world({
      organizations: [row(1, { name: said, website: "leakprobe.example", address: { value: said } })],
      persons: [1, 2].map((id) => row(id, { name: NAME, emails: [{ value: id === 1 ? EMAIL : said.repeat(9), primary: true }], phones: [{ value: said }], notes: said, org_id: 1 })),
      deals: [1, 2].map((id) => row(id, { title: said, stage_id: 11, pipeline_id: 1, status: "won", value: id === 1 ? 10 : LINE, currency: "USD", owner_id: 1, org_id: 1, update_time: "2027-02-03T15:00:00Z", won_time: "2027-02-03T15:00:00Z", lost_reason: said, past: [pipedrive.change("value", LINE, "10", at), pipedrive.change("title", said, said, at), pipedrive.change("status", "open", "won", "2027-02-03T15:00:00Z")] })),
      stages: [{ id: 11, name: LINE, order_nr: 1, pipeline_id: 1 }], pipelines: [{ id: 1, name: said, order_nr: 0 }], users: [{ id: 1, name: NAME, email: EMAIL, active_flag: true }],
      activities: ["call", "meeting", "task"].map((type, i) => row(i + 1, { type, ...done })),
    });
    const refused = (status: number) => () => json({ success: false, error: said, error_info: said, data: said }, status);
    const ways: pipedrive.Options[] = [
      {}, ...[400, 402, 403, 404, 429].map((status) => ({ instead: refused(status) })), { instead: () => new Response(said, { status: 500 }) }, { instead: () => new Response(said, { status: 403 }) }, { instead: () => new Response(said) }, { instead: () => json({ data: [{ id: LINE, name: NAME }] }) }, { instead: () => { throw new Error(said); } }, { wrongToken: true }, { company: LINE }, { hidden: ["v1/users", "archived", "activities"] },
    ];
    let now = new Date("2027-02-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        pipedrive.onPipedrive(data, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "pipedrive", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    // The customers did come in, so there was something to leak.
    expect(fine).toMatch(/"(ok|partial)"/);
    expect((await db.select().from(companies)).filter(({ sourceId }) => sourceId === "pipedrive")).toHaveLength(1);
    expect((await db.select().from(activities)).filter(({ sourceId }) => sourceId === "pipedrive")).toHaveLength(3);
  });

  test("Intercom itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), said = `${NAME} <${EMAIL}>: ${LINE}`, company = { name: NAME, website: "leakprobe.example" };
    await db.insert(sources).values({ id: "intercom", kind: "intercom", route: "direct", label: "Intercom", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "intercom", intercom.settings) });
    const words = { topics: { topics: [{ name: said }] }, tags: { tags: [{ name: NAME }] }, company };
    const data = { said, companies: { a: company }, conversations: [intercom.conversation("1", said, words), intercom.conversation(said, said, words), intercom.conversation("2", said, { created_at: said })], tickets: [intercom.ticket("3", said, { company_id: "a", ticket_type: { name: said } })] };
    const refused = (status: number) => () => json({ type: "error.list", errors: [{ code: said, message: said }] }, status);
    const ways: intercom.Options[] = [{}, ...[400, 401, 403, 404, 429, 500].map((status) => ({ instead: refused(status) })), { instead: () => new Response(said) }, { instead: () => json({ conversations: said }) }, { instead: () => { throw new Error(said); } }];
    let now = new Date("2027-02-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        intercom.onIntercom(data, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "intercom", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    expect(fine).toMatch(/"(ok|partial)"/);
    // The tickets did come in, and nothing that anyone wrote is in the table either.
    const rows = await db.select().from(tickets);
    expect(rows.map(({ externalId }) => externalId).sort()).toEqual(["1", "3"]);
    for (const mark of MARKS) expect(JSON.stringify(rows).toLowerCase()).not.toContain(mark);
  });

  test("Zendesk itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), said = `${NAME} <${EMAIL}>: ${LINE}`, company = { organization_id: 5 };
    await db.insert(sources).values({ id: "zendesk", kind: "zendesk", route: "direct", label: "Zendesk", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "zendesk", zendesk.settings) });
    const data = { organizations: [zendesk.organization(5, NAME, ["leakprobe.example"], said)], fields: [zendesk.dropDown("Topic"), zendesk.dropDown(said)], tickets: [zendesk.ticket(1, said, { ...company, topic: said }), zendesk.ticket(2, said, { ...company, created_at: said }), zendesk.ticket(3, said, { type: said }), zendesk.ticket(4, said, { id: said, status: said })] };
    const refused = (status: number) => () => json({ error: said, error_description: said, details: said }, status);
    const ways: zendesk.Options[] = [{}, ...[400, 401, 403, 404, 429, 500].map((status) => ({ instead: refused(status) })), { instead: () => new Response(said) }, { instead: () => json({ access_token: "made-up", tickets: said }) }, { instead: () => { throw new Error(said); } }];
    let now = new Date("2027-02-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        zendesk.onZendesk(data, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "zendesk", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    expect(fine).toMatch(/"(ok|partial)"/);
    // The tickets did come in, and nothing that anyone wrote is in the table either.
    const rows = await db.select().from(tickets);
    expect(rows.map(({ externalId }) => externalId).sort()).toEqual(["1", "3"]);
    for (const mark of MARKS) expect(JSON.stringify(rows).toLowerCase()).not.toContain(mark);
  });

  test("Stripe itself, with customers in every field and in every refusal", async () => {
    await seed();
    const db = openDb(env), said = `${NAME} <${EMAIL}>: ${LINE}`, words = { description: said, name: said, phone: said, address: { line1: said } };
    await db.insert(sources).values({ id: "stripe", kind: "stripe", route: "direct", label: "Stripe", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "stripe", stripe.settings) });
    const data = stripe.world({
      customers: [{ ...stripe.customer("cus_brightwave", EMAIL), ...words }, { ...stripe.customer("cus_fernhill", said), ...words }],
      subscriptions: [stripe.subscription("sub_1", words), stripe.subscription("sub_2", { customer: "cus_fernhill", status: said, ...words }), stripe.subscription("sub_3", { currency: said })],
      invoices: [stripe.invoice("in_1", { customer_email: EMAIL, customer_name: NAME, lines: { data: [{ description: said }] }, ...words }), stripe.invoice("in_2", { customer_email: said, total_excluding_tax: said, currency: said })], products: [{ id: "prod_1", name: "Team plan", description: said }],
    });
    const refused = (status: number) => () => json({ error: { type: said, message: said, param: said, request_log_url: said } }, status);
    const ways: stripe.Options[] = [{}, { wrongKey: true }, { hidden: ["invoices"] }, ...[400, 402, 404, 429].map((status) => ({ instead: refused(status) })), { instead: () => new Response(said, { status: 500 }) }, { instead: () => new Response(said) }, { instead: () => json({ object: "list", has_more: false, data: [said, { id: said }] }) }, { instead: () => { throw new Error(said); } }];
    let now = new Date("2026-12-08T09:00:00Z").getTime(), fine = "";
    expect(await leaksFrom(async () => {
      const steps: Steps = { sleep: async () => {}, run: async (name, work) => {
        try { const result = await work(); console.log(name, JSON.stringify(result)); return result; } catch (error) { throw new Error((error as { code?: string }).code ?? "internal"); }
      } };
      for (const way of ways) {
        stripe.onStripe(data, way);
        now += 2 * 60 * 60_000;
        const started: SyncParams[] = [];
        await db.update(sources).set({ status: "connected" });
        await startSync({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void started.push(params) } } as unknown as Env, db, "stripe", new Date(now));
        expect(started).toHaveLength(1);
        await runSync(env, started[0]!, steps, undefined, () => new Date(now)).then((result) => { fine ||= JSON.stringify(result); console.log(JSON.stringify(result)); }, (error: unknown) => console.error(error));
      }
    })).toEqual([]);
    vi.restoreAllMocks();
    // The invoice did come in, so there was something to leak.
    expect(fine).toMatch(/"(ok|partial)"/);
    expect((await db.select().from(revenueMonths)).filter(({ externalId }) => externalId === "inv:in_1")).toHaveLength(1);
  });

  test("the queue, with messages nobody expects", async () => {
    await seed();
    expect(await leaksFrom(async () => {
      for (const where of [workingEnv(), brokenEnv()]) {
        const bodies: unknown[] = [LINE, { type: NAME, email: EMAIL }, { kind: "module", name: LINE }, null];
        const batch = createMessageBatch("groundroot-jobs", bodies.map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts: 1, body })));
        await Promise.resolve(worker.queue(batch, where)).catch((error: unknown) => console.error(error));
      }
    })).toEqual([]);
  });
});

describe("the leak test itself", () => {
  const db = openDb(env);
  const body = z.object({ email: z.email(), note: z.string().optional() });
  const leaky = (handler: (email: string) => Promise<unknown>) => route({ method: "POST", path: "/leaky/:id", access: OWNER, body, handler: async (ctx) => handler(ctx.body.email) });
  const planted: Record<string, Route> = {
    "console.log": leaky(async (email) => console.log("new person", { email })),
    "console.error": leaky(async (email) => console.error(new Error(email))),
    app_errors: leaky(async (email) => recordError(db, `failed for ${email}`, "/leaky")),
    audit_events: leaky(() => auditInsert(db, { actorId: "u1", action: "invite.create", targetId: "Odalys", result: "ok" }).run()),
    module_runs: leaky(async (email) => env.DB.prepare("INSERT INTO module_runs (id, module, started, status, input_ids_json, error_plain) VALUES (?, 'm', 0, 'failed', '[]', ?)").bind(crypto.randomUUID(), email).run()),
  };
  for (const [place, definition] of Object.entries(planted)) {
    test(`catches a leak into ${place}`, async () => {
      await seed();
      const leaks = await leaksFrom(() => exercise(definition));
      expect(leaks.some((leak) => leak.startsWith(`${place}:`)), leaks.join("\n")).toBe(true);
    });
  }

  test("catches a leak that only shows when something breaks", async () => {
    await seed();
    const definition = route({ method: "GET", path: "/leaky", access: OWNER, handler: async (ctx) => {
      try { await ctx.env.DB.prepare("SELECT 1").run(); } catch (error) { console.warn((error as Error).message); }
    } });
    expect((await leaksFrom(() => exercise(definition))).length).toBeGreaterThan(0);
  });

  test("a well-behaved route passes", async () => {
    await seed();
    const definition = leaky(async (email) => { if (email) throw new Error(email); });
    expect(await leaksFrom(() => exercise(definition))).toEqual([]);
  });

  test("it can fill in every form in the contract", () => {
    for (const [name, entry] of Object.entries(API)) {
      if ("body" in entry) expect(JSON.stringify(goodInput(entry.body)), name).toBeTruthy();
      if ("query" in entry) goodInput(entry.query);
    }
    expect(goodInput(API.invite.body)).toEqual({ email: EMAIL, role: "owner" });
  });
});
