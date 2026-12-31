import { hashPassword } from "better-auth/crypto";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../connectors/index.ts";
import { connectionRoutes } from "../connectors/routes.ts";
import { sealSettings } from "../connectors/settings.ts";
import { googleFile } from "../connectors/test-helpers.ts";
import { account, auditEvents, companies, jobs, people, sources, user } from "../db/schema.ts";
import { addWorkspace, db, request } from "../ops/test-helpers.ts";
import { count } from "../sync/test-kit.ts";
import { job } from "../modules/connections/job.ts";
import { yourDataRoutes } from "../your-data/routes.ts";
import { COPY } from "./run.ts";
import { copyOutRoutes } from "./routes.ts";
import { COPY_KIND, findCopy, openCopy } from "./store.ts";
import { carryOut, copy, COPY_EMAIL, copyFile, copyOn, FakeBigQuery, noted, PROJECT } from "./test-kit.ts";

const PASSWORD = "tangerine bicycle parade";
let lake: FakeBigQuery;
beforeEach(async () => {
  await addWorkspace();
  await db.insert(user).values({ id: "person-owner", name: "Dana Whitcombe", email: "dana@harborlane.example", role: "owner" }).onConflictDoNothing();
  await db.insert(account).values({ id: "a1", accountId: "person-owner", providerId: "credential", userId: "person-owner", password: await hashPassword(PASSWORD) }).onConflictDoNothing();
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "csv", label: "HubSpot", status: "connected", allowedActions: [] });
  await db.insert(companies).values({ id: "c1", sourceId: "s1", externalId: "1", name: "Wrenfield Clinics" });
  lake = new FakeBigQuery();
});
afterEach(() => void vi.restoreAllMocks());

async function press(path: string, body: object = {}, { role = "owner", using = noted().env, routes = copyOutRoutes, method = "POST" } = {}) {
  const response = await request(method, path, role as "owner", { ...(method !== "GET" && { body: JSON.stringify(body) }), headers: { "content-type": "application/json" } }, using, routes);
  return { status: response.status, body: (await response.json()) as any };
}
const on = async (changes: object = {}, how = {}) => press("/api/copy-out/on", { key: await copyFile(), dataset: "groundroot", location: "EU", people: false, quotes: false, password: PASSWORD, ...changes }, how);
const state = async () => (await press("/api/copy-out", {}, { method: "GET" })).body;
const actions = async () => (await db.select().from(auditEvents)).map(({ action, result }) => `${action} ${result}`);

describe("turning it on", () => {
  test("makes one marked dataset with the shortest history, and starts the first copy", async () => {
    expect(await state()).toMatchObject({ state: "off", dataset: null, tables: 0, problem: null });
    const { env: using, started } = noted();
    expect(await on({ quotes: true }, { using })).toEqual({ status: 200, body: { ok: true } });
    const row = (await findCopy(db))!;
    expect(lake.datasets.groundroot!.made).toEqual({
      datasetReference: { projectId: PROJECT, datasetId: "groundroot" }, location: "EU", description: expect.any(String), labels: { groundroot: row.id }, maxTimeTravelHours: "48",
      access: [{ role: "OWNER", specialGroup: "projectOwners" }, { role: "OWNER", userByEmail: COPY_EMAIL }],
    });
    expect(started).toHaveLength(1);
    expect(await state()).toMatchObject({ state: "on", running: true, dataset: `${PROJECT}.groundroot`, location: "EU", people: false, quotes: true, lastOkAt: null });
    expect((await carryOut(started[0]!.id)).error).toBeNull();
    expect(await state()).toMatchObject({ state: "on", running: false, tables: 2, lastOkAt: expect.any(String), late: false });
    expect(await actions()).toEqual(["copy_out.on ok", "copy_out.finish ok"]);
    // The key is stored sealed, and the page never gets it.
    expect(JSON.stringify([row, await state()])).not.toMatch(/PRIVATE KEY|iam.gserviceaccount/);
    expect((await on()).body.error.code).toBe("copy_state_changed");
  });

  test("needs the password, a sound name and a key", async () => {
    expect((await on({ password: "wrong" })).body.error.code).toBe("password_wrong");
    expect((await on({ dataset: "sales.public" })).status).toBe(400);
    expect((await on({ key: "not a key" })).status).toBeGreaterThanOrEqual(400);
    expect(lake.sent).toEqual([]);
    expect(await findCopy(db)).toBeNull();
  });

  test.each(["editor", "reader"])("an %s can't do any of it", async (role) => {
    await copyOn(lake);
    for (const [path, body] of [["on", { key: await copyFile(), dataset: "x", location: "US", people: true, quotes: true, password: PASSWORD }], ["change", { people: true, quotes: true, password: PASSWORD }], ["now", {}], ["off", { tables: "delete" }]] as const) {
      expect((await press(`/api/copy-out/${path}`, body, { role })).status, path).toBe(403);
    }
    expect((await press("/api/copy-out", {}, { role, method: "GET" })).status).toBe(role === "editor" ? 200 : 403);
    expect((await findCopy(db))!.writesOn).toBe(true);
    expect(lake.sent).toEqual([]);
  });

  test("a dataset that was there before is refused, and stays as it was", async () => {
    const theirs = { labels: { team: "finance" }, location: "EU", tables: { deals: { labels: {}, fields: [], rows: [{ precious: true }] } } };
    lake.datasets.groundroot = structuredClone(theirs);
    expect((await on()).body.error.code).toBe("copy_dataset_taken");
    expect(lake.datasets.groundroot).toEqual(theirs);
    expect(lake.sent.map(({ method }) => method)).toEqual(["GET"]);
    expect(await actions()).toEqual(["copy_out.on failed"]);
    expect(await state()).toMatchObject({ state: "off" });
    expect((await on({ dataset: "groundroot_copy" })).status).toBe(200);
  });

  test("an answer that got lost doesn't leave a dataset nobody can use: the second try finds its own", async () => {
    let lost = false;
    lake.fail = ({ method, body }) => {
      if (method !== "POST" || lost) return;
      lost = true;
      lake.datasets.groundroot = { labels: body.labels, location: body.location, tables: {} };
      throw new DOMException("too slow", "TimeoutError");
    };
    expect((await on()).body.error.code).toBe("tool_no_answer");
    expect((await on()).status).toBe(200);
  });

  test("the same dataset in another place is refused in plain words", async () => {
    await on();
    await press("/api/copy-out/off", { tables: "keep" });
    expect((await on({ location: "US" })).body.error.code).toBe("copy_other_place");
    expect((await on()).status).toBe(200);
  });
});

describe("one key never does both", () => {
  test("an account that reads can't copy, even with another key of its own", async () => {
    await db.insert(sources).values({ id: "g1", kind: "google_analytics", route: "direct", label: "Analytics", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "g1", { key: await googleFile({ client_email: COPY_EMAIL, private_key_id: "older" }) }) });
    expect((await on()).body.error).toMatchObject({ code: "copy_same_key", fields: { key: expect.any(String) } });
    expect(lake.sent).toEqual([]);
  });

  test("an account that copies can't read", async () => {
    await copyOn(lake);
    const { body } = await press("/api/connections", { kind: "bigquery", route: "direct", key: await copyFile() }, { routes: connectionRoutes });
    expect(body.error.code).toBe("copy_key_reads");
    expect(await count("sources", "kind = 'bigquery'")).toBe(0);
  });
});

describe("changing it and turning it off", () => {
  test("options need the password, and a new key has to be of the same project", async () => {
    await copyOn(lake);
    expect((await press("/api/copy-out/change", { people: true, quotes: false, password: "wrong" })).body.error.code).toBe("password_wrong");
    const elsewhere = await googleFile({ client_email: "copy@another-project.iam.gserviceaccount.com", project_id: "another-project" });
    expect((await press("/api/copy-out/change", { people: true, quotes: false, key: elsewhere, password: PASSWORD })).body.error.code).toBe("copy_other_project");
    expect((await openCopy(env, db))!.setup).toMatchObject({ people: false });
    const { env: using, started } = noted();
    expect((await press("/api/copy-out/change", { people: true, quotes: false, password: PASSWORD }, { using })).status).toBe(200);
    expect(started).toHaveLength(1);
    expect(await state()).toMatchObject({ people: true, quotes: false });
    expect(await actions()).toContain("copy_out.change ok");
  });

  test("off, and the tables stay: the key is gone, and the page still says where they are", async () => {
    await copyOn(lake);
    await copy();
    const before = structuredClone(lake.datasets);
    expect((await press("/api/copy-out/off", { tables: "keep" })).status).toBe(200);
    expect(await findCopy(db)).toMatchObject({ writesOn: false, writeSecretEncrypted: null });
    expect(lake.datasets).toEqual(before);
    expect(await state()).toMatchObject({ state: "off", dataset: `${PROJECT}.groundroot`, tables: 2, problem: null });
    expect((await press("/api/copy-out/now")).body.error.code).toBe("copy_state_changed");
    // On again with the same dataset, it goes on where it was.
    expect((await on({ location: "US" })).status).toBe(200);
    expect(await state()).toMatchObject({ state: "on", tables: 2 });
  });

  test("off, and the tables go", async () => {
    await copyOn(lake);
    await copy();
    const { env: using, started } = noted();
    await press("/api/copy-out/off", { tables: "delete" }, { using });
    expect(await state()).toMatchObject({ state: "removing", running: true });
    expect((await carryOut(started[0]!.id)).error).toBeNull();
    expect(lake.tables).toEqual({});
    expect(await state()).toMatchObject({ state: "off", dataset: null });
    expect(await actions()).toEqual(["copy_out.finish ok", "copy_out.delete ok", "copy_out.delete_finish ok"]);
  });

  test("Cloudflare not starting it is said, and the scheduler has it on its list", async () => {
    await copyOn(lake);
    expect((await press("/api/copy-out/now", {}, { using: noted(true).env })).body.error.code).toBe("copy_not_started");
    expect((await db.select().from(jobs).where(eq(jobs.name, COPY)))[0]).toMatchObject({ lockToken: null, lastDueKey: expect.any(String) });
  });
});

describe("forgetting a person", () => {
  beforeEach(async () => void (await db.insert(people).values({ id: "p1", sourceId: "s1", externalId: "55", companyId: "c1", name: "Ann Zebracake" })));
  test("starts a copy right away, and after it nothing of them is there", async () => {
    await copyOn(lake, { people: true });
    await copy();
    expect(lake.text).toContain("Zebracake");
    const { env: using, started } = noted();
    expect((await press("/api/your-data/forget", { email: "", name: "Ann Zebracake", picked: ["p1"], confirm: "forget" }, { using, routes: yourDataRoutes })).status).toBe(200);
    const id = started.find(({ params }) => params.work === "copy")!.id;
    expect((await carryOut(id)).error).toBeNull();
    expect(lake.text).not.toContain("Zebracake");
    expect((await press("/api/your-data", {}, { routes: yourDataRoutes, method: "GET" })).body.copy).toEqual({ dataset: `${PROJECT}.groundroot`, state: "on" });
  });

  test("starts nothing while the copy is off", async () => {
    const { env: using, started } = noted();
    await press("/api/your-data/forget", { email: "", name: "Ann Zebracake", picked: ["p1"], confirm: "forget" }, { using, routes: yourDataRoutes });
    expect(started.filter(({ params }) => params.work === "copy")).toEqual([]);
    expect((await press("/api/your-data", {}, { routes: yourDataRoutes, method: "GET" })).body.copy).toBeNull();
  });
});

test("the copy's own row never shows as a connected tool", async () => {
  await copyOn(lake);
  expect(await count("sources", `kind = '${COPY_KIND}'`)).toBe(1);
  const page = JSON.stringify(await job.read({ db, env, now: new Date(), workspace: null as never, role: "owner" }));
  expect(page).not.toContain(COPY_KIND);
  expect(page).not.toContain("mark1");
  // And none of the ways to change a connection reaches it.
  for (const [method, path, body] of [["DELETE", "/api/connections/mark1?data=delete", {}], ["POST", "/api/connections/mark1/sync", {}], ["POST", "/api/connections/mark1/choose", { choiceId: "x" }]] as const) {
    expect((await press(path, body, { method, routes: connectionRoutes })).status, path).toBeGreaterThanOrEqual(400);
  }
  expect((await findCopy(db))!.writesOn).toBe(true);
});
