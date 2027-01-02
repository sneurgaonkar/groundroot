import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { updateIndex } from "../ask/words.ts";
import { csvFixture } from "../connectors/csv/fixture.ts";
import { RETIRED_ROUTE } from "../connectors/settings.ts";
import { Browser, db, freshBackupCode, interrupt, OWNER_EMAIL, PASSWORD, SETUP, setUp as setUpOwner } from "../core/auth/test-client.ts";
import { getActor } from "../core/auth/index.ts";
import { buildApp } from "../core/http.ts";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { copy, copyOn, FakeBigQuery } from "../copy-out/test-kit.ts";
import { crmText } from "../crm-text/store.ts";
import * as schema from "../db/schema.ts";
import { jobs, sources } from "../db/schema.ts";
import { fillEveryTable, freshInstall, makeBackup } from "../ops/test-helpers.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { addSource, count, sync } from "../sync/test-kit.ts";
import { runErase, startErase } from "./erase.ts";
import { yourDataRoutes } from "./routes.ts";
import { everything, tableNames } from "./test-kit.ts";

type Started = { id: string; params: { work: string } };
function noted(fails = false): { env: Env; started: Started[] } {
  const started: Started[] = [];
  return { started, env: { ...env, BACKUP: { create: async (one: Started) => { if (fails) throw new Error("down"); started.push(one); return {}; } } } as unknown as Env };
}
const step = <T>(_name: string, work: () => Promise<T>) => work();
const noSleep = async () => {};

/** The signed-in owner of the test that runs, who types a fresh code unless told otherwise. */
let owner: Browser;
const setUp = async () => (owner = await setUpOwner());
async function press(body: object, { using = noted().env, cookie = owner.cookie } = {}) {
  const ctx = createExecutionContext();
  const code = "code" in body ? body.code : await freshBackupCode(OWNER_EMAIL);
  const response = await buildApp(yourDataRoutes, { getActor }).fetch(new Request("https://hub.example/api/your-data/delete-everything", { method: "POST", headers: { origin: "https://hub.example", "content-type": "application/json", cookie }, body: JSON.stringify({ ...body, code }) }), using, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any, cookie: response.headers.get("set-cookie") };
}
const RIGHT = { workspaceName: SETUP.workspaceName, password: PASSWORD };
/** Tables that still hold something, apart from the search index's own housekeeping. */
async function left(): Promise<string[]> {
  const names: string[] = [];
  for (const [database, label] of [[env.DB, "DB"], [env.SEARCH, "SEARCH"]] as const) {
    for (const name of await tableNames(database)) {
      if (label === "SEARCH" && name !== "search_text" && name !== "activity_search") continue;
      if ((await database.prepare(`SELECT count(*) AS n FROM "${name}"`).first<number>("n"))! > 0) names.push(`${label} ${name}`);
    }
  }
  for (const { key } of (await env.FILES.list()).objects) names.push(key);
  return names;
}

beforeEach(freshInstall);

test("removes every row, file and search entry, and leaves an install that can be set up again", async () => {
  await setUp();
  await loadSample(env, { timeZone: "America/Chicago" }, new Date());
  await updateIndex(env, 50);
  await csvFixture("hubspot", "contacts", "Record ID,Email,Create Date\n1,odalys@vantrell.example,1/4/2027\n");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO activities (id, created_at, updated_at, source_id, external_id, kind, happened_at) SELECT 'a1', 0, 0, id, 'note:1', 'note', 1 FROM sources LIMIT 1"),
    env.DB.prepare("INSERT INTO activity_text (id, created_at, updated_at, activity_id, text, expires_at) VALUES ('x1', 0, 0, 'a1', 'Odalys Vantrell wrote this', 1)"),
  ]);
  await crmText.tidy(env);
  expect(await left()).toEqual(expect.arrayContaining(["DB activity_text", "SEARCH activity_search"]));
  await env.FILES.put("exports/x/part", "x");
  await env.FILES.put("watched/w1.txt", "Quillmere");
  await makeBackup();
  expect((await left()).length).toBeGreaterThan(25);

  const starter = noted();
  const answer = await press(RIGHT, { using: starter.env });
  expect([answer.status, answer.body, /max-age=0/i.test(answer.cookie!)]).toEqual([200, { left: [], copy: null }, true]);
  // From the first moment nobody is in, nobody gets in, and nobody can set it up on top of what is left.
  expect(await owner.who()).toBeNull();
  const stranger = new Browser();
  expect((await stranger.signIn()).code).toBe("sign_in_wrong");
  expect((await stranger.call("setup", SETUP)).code).toBe("erase_running");
  expect(starter.started).toEqual([{ id: expect.stringMatching(/^erase-/), params: { work: "erase" } }]);

  await runErase(env, starter.started[0]!.id, step, noSleep);
  // The activity log can't be deleted. It holds IDs and codes, and none of the words that were here.
  expect(await left()).toEqual(["DB audit_events"]);
  const rest = (await everything()).filter(([place]) => !/^SEARCH (search_text|activity_search)_/.test(place)).map(([, content]) => content).join("\n");
  expect(rest).not.toMatch(/quillmere|maya|vantrell|@/i);
  expect((await db.select().from(schema.auditEvents)).filter((event) => event.action.startsWith("workspace.")).map((event) => event.action).sort()).toEqual(["workspace.delete", "workspace.delete_finish"]);

  const again = await setUp();
  expect((await again.who())!.role).toBe("owner");
});

test("empties every table there is, also ones that come later", async () => {
  await fillEveryTable(3);
  await env.DB.prepare("CREATE TABLE later_table (id TEXT PRIMARY KEY, words TEXT)").run();
  await env.DB.prepare("INSERT INTO later_table VALUES ('t1', 'Odalys')").run();
  await db.update(schema.user).set({ role: "owner" });
  const starter = noted();
  await startErase(starter.env, db, { actorId: "user-id-0", ipHash: "ip" });
  await runErase(env, starter.started[0]!.id, step, noSleep);
  expect(await left()).toEqual(["DB audit_events"]);
});

describe("what it asks for", () => {
  test("the company's name, the password, a code that is right and unused, and an owner", async () => {
    await setUp();
    const starter = noted();
    const used = await freshBackupCode(OWNER_EMAIL);
    expect((await owner.call("newBackupCodes", { password: PASSWORD, code: used })).status).toBe(200);
    for (const [body, status, code] of [
      [{ ...RIGHT, workspaceName: "Quillmere" }, 400, "workspace_name_wrong"],
      [{ ...RIGHT, password: "not-the-password" }, 400, "password_wrong"],
      [{ ...RIGHT, code: "000000" }, 400, "code_wrong"],
      [{ ...RIGHT, code: used }, 400, "code_wrong"],
      [{ ...RIGHT, code: "" }, 400, "bad_input"],
    ] as const) {
      const answer = await press(body, { using: starter.env });
      expect([answer.status, answer.body.error.code]).toEqual([status, code]);
    }
    expect([await count("workspace"), await count("user"), await count("audit_events", "action = 'workspace.delete' AND result = 'refused'"), starter.started]).toEqual([1, 1, 3, []]);
    await press({ ...RIGHT, password: "not-the-password" });
    expect((await press(RIGHT)).status).toBe(429);

    for (const role of ["editor", "reader"] as const) {
      await db.update(schema.user).set({ role });
      expect((await press(RIGHT)).status).toBe(403);
    }
    expect((await press(RIGHT, { cookie: "" })).status).toBe(401);
    expect(await count("workspace")).toBe(1);
  });

  test("someone who stopped being an owner a moment ago deletes nothing", async () => {
    await setUp();
    const using = { ...interrupt(/^delete from "jobs"/i, () => db.update(schema.user).set({ role: "editor" })), BACKUP: noted().env.BACKUP };
    expect((await press(RIGHT, { using })).body.error.code).toBe("no_access");
    expect(await count("workspace")).toBe(1);
  });
});

test("names the tools where a key still works, and leaves out the ones where none is left", async () => {
  await setUp();
  const started = "2027-01-04T10:00:00.000Z";
  await addSource("a", { kind: "google_analytics", label: "GA", route: "direct", status: "disconnected" }, { waiting: { key: "made-up", startedAt: started } });
  await addSource("b", { kind: "slack", label: "Slack", route: RETIRED_ROUTE });
  await addSource("c", { kind: "hubspot", label: "CRM", route: "direct" }, { key: "made-up" });
  await addSource("d", { kind: "search_console", label: "GSC", route: "direct", status: "disconnected" }, { choice: { id: "x", label: "x" } });
  await addSource("e", { kind: "ad_spend", label: "Ads", route: "csv" }, {});
  await addSource("f", { kind: "other_crm", label: "CRM", route: "csv", secretEncrypted: "sealed-with-another-password" });
  const { status, body } = await press(RIGHT);
  expect([status, body.left.sort(), await count("workspace")]).toEqual([200, ["Google Analytics", "Slack", "HubSpot", "Another CRM"].sort(), 0]);
});

describe("when it stops", () => {
  test("it goes on from any step, and the scheduler starts it again", async () => {
    let stops = 0;
    for (let allowed = 0; ; allowed += 7) {
      await freshInstall();
      await fillEveryTable(2);
      await db.update(schema.user).set({ role: "owner" });
      const starter = noted();
      await startErase(starter.env, db, { actorId: "user-id-0", ipHash: "ip" });
      let steps = 0;
      const dies = <T>(name: string, work: () => Promise<T>) => { if (name !== "record failure" && ++steps > allowed) throw new Error("gone"); return work(); };
      const whole = await runErase(env, starter.started[0]!.id, dies, noSleep).then(() => true, () => false);
      if (whole) break;
      stops++;
      expect((await new Browser().call("setup", SETUP)).code).toBe("erase_running");
      await runDueJobs(starter.env, new Date());
      expect(starter.started).toHaveLength(2);
      await runErase(env, starter.started[1]!.id, step, noSleep);
      expect(await left()).toEqual(["DB audit_events"]);
    }
    expect(stops).toBeGreaterThan(5);
    // It fills every table again for each place to stop at, so it takes longer with every table that is added.
  }, 120_000);

  test("if Cloudflare can't start it, the scheduler does, and only one at a time", async () => {
    await setUp();
    expect((await press(RIGHT, { using: noted(true).env })).status).toBe(200);
    const starter = noted();
    await runDueJobs(starter.env, new Date());
    await runDueJobs(starter.env, new Date());
    expect(starter.started).toHaveLength(1);
    // A worker that was thought dead comes back: it may not touch anything any more.
    await expect(runErase(env, "erase-old", step, noSleep)).rejects.toMatchObject({ code: "erase_running" });
    await runErase(env, starter.started[0]!.id, step, noSleep);
    expect(await left()).toEqual(["DB audit_events"]);
    await runDueJobs(starter.env, new Date());
    expect(starter.started).toHaveLength(1);
  });

  test("a deletion that comes back late can't touch a new workspace", async () => {
    await setUp();
    const starter = noted();
    await press(RIGHT, { using: starter.env });
    const id = starter.started[0]!.id;
    await runErase(env, id, step, noSleep);
    await setUp();
    await expect(runErase(env, id, step, noSleep)).rejects.toMatchObject({ code: "setup_done" });
    expect([await count("workspace"), await count("user")]).toEqual([1, 1]);
  });

  test("a sync that was reading stops, and what was written meanwhile goes in the second round", async () => {
    await setUp();
    await addSource("s1");
    const starter = noted();
    const { company, contact } = await import("../sync/fake-connector.ts");
    const many = { companies: [company(1)], contacts: [contact(1), contact(2), contact(3)], pageSize: 1 };
    const ran = await sync({ ...many, before: async (read) => { if (read.action === "contacts.page" && read.nth === 2) await press(RIGHT, { using: starter.env }); } }).then((one) => one.status, () => "stopped");
    expect(ran).toBe("stopped");
    await runErase(env, starter.started[0]!.id, step, async () => { await env.DB.prepare("INSERT INTO app_errors (id, fingerprint, code, route, version, first_seen, last_seen, times) VALUES ('late', 'f', 'c', 'r', 'v', 1, 1, 1)").run(); await env.FILES.put("backups-unfinished/x/late", "x"); });
    expect(await left()).toEqual(["DB audit_events"]);
  });

  describe("the copy in the company's own BigQuery", () => {
    afterEach(() => void vi.restoreAllMocks());
    const there = async () => {
      await setUp();
      const lake = new FakeBigQuery();
      await copyOn(lake);
      await addSource("s1");
      await copy();
      expect(Object.keys(lake.tables)).toContain("sources");
      lake.tables.precious = { labels: {}, fields: [], rows: [] };
      return lake;
    };

    test("goes at once, others' tables stay, and what a copy still brought goes a minute later", async () => {
      const lake = await there();
      const starter = noted();
      const { body } = await press(RIGHT, { using: starter.env });
      expect(body).toMatchObject({ copy: { dataset: "harborlane-data.groundroot", gone: true } });
      expect(body.left).toContain("Google BigQuery, the key for the copy");
      expect(Object.keys(lake.tables)).toEqual(["precious"]);
      await runErase(env, starter.started.find(({ params }) => params.work === "erase")!.id, step, async (name) => {
        if (name.includes("copy")) lake.tables.deals = { labels: { groundroot: "mark1" }, fields: [], rows: [] };
      });
      expect(Object.keys(lake.tables)).toEqual(["precious"]);
      expect(await left()).toEqual(["DB audit_events"]);
    });

    test("is said to be there still if Google refuses, and the rest is deleted all the same", async () => {
      const lake = await there();
      lake.fail = () => Response.json({ error: { errors: [{ reason: "accessDenied" }] } }, { status: 403 });
      const starter = noted();
      expect((await press(RIGHT, { using: starter.env })).body).toMatchObject({ copy: { gone: false } });
      await runErase(env, starter.started.find(({ params }) => params.work === "erase")!.id, step, noSleep);
      expect(await left()).toEqual(["DB audit_events"]);
    });

    test("isn't called gone while a copy is running, because a table can still arrive", async () => {
      await there();
      await db.update(jobs).set({ lockedUntil: new Date(Date.now() + 60_000), lockToken: "copy-x" }).where(eq(jobs.name, "copy_out"));
      expect((await press(RIGHT)).body).toMatchObject({ copy: { gone: false } });
    });

    test("an old copy whose key is forgotten is named, and nothing is asked of Google", async () => {
      const lake = await there();
      await db.update(sources).set({ writesOn: false, writeSecretEncrypted: null }).where(eq(sources.id, "mark1"));
      lake.sent = [];
      const { body } = await press(RIGHT);
      expect(body).toMatchObject({ copy: { dataset: "harborlane-data.groundroot", gone: false } });
      expect(body.left).not.toContain("Google BigQuery, the key for the copy");
      expect(lake.sent).toEqual([]);
    });
  });
});
