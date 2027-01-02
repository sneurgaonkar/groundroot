import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { openDb } from "../db/index.ts";
import { deals, moduleSettings, sources, workspace } from "../db/schema.ts";
import { modulePage, moduleView } from "./contract.ts";
import { buildApp, type Actor, type Role } from "./http.ts";
import { defineJob, type LoadedModule, type ModuleManifest } from "./module.ts";
import { buildModuleRoutes, listModules } from "./modules.ts";

const ORIGIN = "https://hub.example";
const HOUR = 60 * 60_000;
const db = openDb(env);

function fake(name: string, more: Partial<ModuleManifest> = {}, read: () => unknown = () => ({ n: 1 })): LoadedModule & { read: ReturnType<typeof vi.fn> } {
  const spy = vi.fn(async () => read());
  return {
    manifest: { name, title: name, description: "For tests.", release: 1, roles: ["owner", "editor", "reader"], needs: [], enabledByDefault: true, order: 1, ...more },
    job: defineJob<unknown>({ schedule: null, read: spy }), output: z.object({ n: z.number() }), recipe: "", read: spy,
  };
}
/** `name` can be "module/page". */
async function ask(list: LoadedModule[], method: "GET" | "PATCH", name: string, role: Role | null, body?: unknown) {
  const ctx = createExecutionContext();
  const actor: Actor | null = role && { id: "u1", name: "Maya", email: "maya@harborlane.example", role, sessionId: "s1", twoStep: true };
  const app = buildApp(buildModuleRoutes(list), { getActor: async () => actor });
  const response = await app.fetch(new Request(`${ORIGIN}/api/modules/${name}`, {
    method, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}
async function addSource(id: string, more: Partial<typeof sources.$inferInsert> = {}, withDeal = true) {
  await db.insert(sources).values({ id, kind: "hubspot", route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: new Date(), ...more });
  if (withDeal) await db.insert(deals).values({ id: `${id}-deal`, sourceId: id, externalId: "1", name: "Deal", stage: "open", createdOn: new Date(), isOpen: true, isWon: false });
}
beforeEach(async () => { await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" }); });

test("a page answers with its checked data and what the contract promises", async () => {
  const answer = await ask([fake("one", {}, () => ({ n: 1, secret: "not in output.ts" }))], "GET", "one", "reader");
  expect(answer.status).toBe(200);
  expect(modulePage.parse(answer.body)).toMatchObject({ state: "ready", sample: false, body: { n: 1 } });
  expect(answer.body.body).not.toHaveProperty("secret");
});

test("only the roles in module.json get in, nobody else learns that the page exists, and nothing is read for them", async () => {
  const one = fake("one", { roles: ["owner"] });
  for (const role of ["editor", "reader"] as const) {
    const said = async (name: string) => { const { status, body: { error: { ref: _ref, ...error } } } = await ask([one], "GET", name, role); return { status, error }; };
    expect(await said("one")).toEqual(await said("no-such-page"));
    expect((await said("one")).status).toBe(404);
  }
  expect((await ask([one], "GET", "one", null)).body.error.code).toBe("signed_out");
  expect(one.read).not.toHaveBeenCalled();
  expect((await ask([one], "GET", "one", "owner")).status).toBe(200);
});

test("an unknown module and one that is off say so", async () => {
  const one = fake("one", { enabledByDefault: false });
  expect((await ask([one], "GET", "two", "owner")).body.error.code).toBe("not_found");
  expect((await ask([one], "GET", "one", "owner")).body.error.code).toBe("module_off");
  expect(one.read).not.toHaveBeenCalled();
});

test("without its data a module isn't read, and its page says what it needs", async () => {
  const one = fake("one", { needs: ["deals", "campaigns"] });
  await addSource("crm");
  const answer = await ask([one], "GET", "one", "reader");
  expect(answer.body).toMatchObject({ state: "needs_data", body: null, asOf: null, module: { dataReady: false, needs: ["deals", "campaigns"] } });
  expect(one.read).not.toHaveBeenCalled();
});

test("data in the wrong shape becomes an error with a code, never a page", async () => {
  const answer = await ask([fake("one", {}, () => ({ n: "maya@harborlane.example" }))], "GET", "one", "owner");
  expect(answer.status).toBe(500);
  expect(answer.body.error.code).toBe("module_output");
  expect(JSON.stringify(answer.body)).not.toContain("harborlane");
});

test("a page is late once a source that feeds it is over 26 hours old", async () => {
  const one = fake("one", { needs: ["deals"] });
  const fresh = new Date(Date.now() - 25 * HOUR);
  await addSource("crm", { lastOkAt: fresh });
  await addSource("unrelated", { lastOkAt: new Date(0) }, false);
  expect((await ask([one], "GET", "one", "owner")).body).toMatchObject({ state: "ready", asOf: fresh.toISOString() });

  const old = new Date(Date.now() - 27 * HOUR);
  await addSource("other-crm", { lastOkAt: old });
  expect((await ask([one], "GET", "one", "owner")).body).toMatchObject({ state: "late", asOf: old.toISOString(), body: { n: 1 } });
});

test("uploads, the sample and replaced tools never make a page late", async () => {
  const old = new Date(Date.now() - 1000 * HOUR);
  await addSource("list", { route: "csv", lastOkAt: old });
  await addSource("smp_1", { route: "sample", lastOkAt: old });
  await addSource("old-crm", { status: "disconnected", lastOkAt: new Date(0) });
  expect((await ask([fake("one", { needs: ["deals"] })], "GET", "one", "owner")).body).toMatchObject({ state: "ready", asOf: old.toISOString(), sample: true });
});

test("a page with no tool's data on it never shows a tool's age", async () => {
  await addSource("old", { lastOkAt: new Date(Date.now() - 27 * HOUR) });
  const one = fake("one");
  expect((await ask([one], "GET", "one", "reader")).body).toMatchObject({ state: "late" });
  one.job.synced = false;
  expect((await ask([one], "GET", "one", "reader")).body).toMatchObject({ state: "ready", asOf: null });
});

test("Slack, the old key's own row and an unfinished connection bring no data, so they never make a page late", async () => {
  const none = { lastOkAt: null, createdAt: new Date(0) };
  await addSource("slack", { kind: "slack", ...none }, false);
  await addSource("key", { kind: "platform", ...none }, false);
  await addSource("unfinished", { status: "disconnected", ...none }, false);
  expect((await ask([fake("one")], "GET", "one", "owner")).body).toMatchObject({ state: "ready", asOf: null });
  const fresh = new Date();
  await addSource("crm", { lastOkAt: fresh }, false);
  expect((await ask([fake("one")], "GET", "one", "owner")).body).toMatchObject({ state: "ready", asOf: fresh.toISOString() });
});

test("a new source has a day to finish loading before the page is late", async () => {
  const one = fake("one", { needs: ["deals"] });
  await addSource("crm", { lastOkAt: null });
  expect((await ask([one], "GET", "one", "owner")).body).toMatchObject({ state: "ready", asOf: null });
  await db.update(sources).set({ createdAt: new Date(Date.now() - 27 * HOUR) });
  expect((await ask([one], "GET", "one", "owner")).body).toMatchObject({ state: "late", asOf: null });
});

test("a new install shows release 1, and later modules once their data is there", async () => {
  const list = [fake("later", { release: 2, needs: ["deals"], order: 2 }), fake("third", { release: 3, order: 3 }), fake("first", { needs: ["calls"] })];
  const shown = async () => (await listModules(db, "reader", list)).map((module) => module.name);
  expect(await shown()).toEqual(["first"]);
  await addSource("crm");
  expect(await shown()).toEqual(["first", "later"]);
});

test("a later module that works without data waits in Settings until the data it goes with is there, and then opens without needing it", async () => {
  const list = [fake("plans", { release: 3, showsWith: ["campaigns", "deals"] })];
  expect((await listModules(db, "owner", list))[0]).toMatchObject({ enabled: false, dataReady: true });
  expect(await listModules(db, "reader", list)).toEqual([]);
  // The owner's switch opens it on an empty install: no dead end.
  await ask(list, "PATCH", "plans", "owner", { enabled: true });
  expect((await ask(list, "GET", "plans", "reader")).body).toMatchObject({ state: "ready", body: { n: 1 } });
  await db.delete(moduleSettings);
  await addSource("crm");
  expect((await listModules(db, "reader", list)).map((module) => module.name)).toEqual(["plans"]);
});

test("a page that was a part of another follows its switch, until it is switched itself", async () => {
  const list = [fake("whole"), fake("part", { switchedWith: "whole" })];
  const on = async () => (await listModules(db, "reader", list)).map((module) => module.name);
  expect((await on()).sort()).toEqual(["part", "whole"]);
  await ask(list, "PATCH", "whole", "owner", { enabled: false });
  expect(await on()).toEqual([]);
  await ask(list, "PATCH", "part", "owner", { enabled: true });
  expect(await on()).toEqual(["part"]);
});

test("the menu's main pages come before those for setting up, each part in its own order", async () => {
  const list = [fake("tools", { order: 0, menu: { group: "setup" } }), fake("facts", { order: 5, menu: { note: "What is true" } }), fake("start", { order: 1, menu: { group: "main" } })];
  const views = (await listModules(db, "owner", list)).map((view) => moduleView.parse(view));
  expect(views.map((view) => [view.name, view.menu])).toEqual([["start", { group: "main", note: null }], ["facts", { group: "main", note: "What is true" }], ["tools", { group: "setup", note: null }]]);
});

test("an owner gets every module and others only what they can open", async () => {
  const list = [fake("a", { enabledByDefault: false }), fake("b", { roles: ["owner", "editor"] }), fake("c")];
  const names = async (role: Role) => (await listModules(db, role, list)).map((view) => moduleView.parse(view).name);
  expect(await names("owner")).toEqual(["a", "b", "c"]);
  expect(await names("editor")).toEqual(["b", "c"]);
  expect(await names("reader")).toEqual(["c"]);
});

test("a module's other pages open by their own address, with their own needs and age", async () => {
  const page = { title: "Page", section: "Sales", description: "For tests." };
  const one = fake("one", { needs: ["campaigns"], pages: [{ ...page, name: "deals", needs: ["deals"], reads: ["calls"] }, { ...page, name: "plans" }] });
  await addSource("crm");
  expect((await listModules(db, "reader", [one]))[0]!.pages.map(({ name, needs, reads, dataReady }) => [name, needs, reads, dataReady])).toEqual([["deals", ["deals"], ["calls"], true], ["plans", ["campaigns"], [], false]]);

  const answer = modulePage.parse((await ask([one], "GET", "one/deals", "reader")).body);
  expect(answer).toMatchObject({ state: "ready", module: { name: "one" }, page: { name: "deals", section: "Sales" }, body: { n: 1 } });
  expect(one.read.mock.calls[0]).toMatchObject([{ page: "deals" }]);
  await db.update(sources).set({ lastOkAt: new Date(Date.now() - 27 * HOUR) });
  expect((await ask([one], "GET", "one/deals", "reader")).body.state).toBe("late");

  expect((await ask([one], "GET", "one/plans", "reader")).body).toMatchObject({ state: "needs_data", page: { needs: ["campaigns"] } });
  expect((await ask([one], "GET", "one/nothing", "reader")).body.error.code).toBe("not_found");
  expect((await ask([one], "GET", "one", "reader")).body).not.toHaveProperty("page");
});

test("switching a module works, leaves one line in the activity log and is safe to repeat", async () => {
  const list = [fake("one")];
  const answer = await ask(list, "PATCH", "one", "owner", { enabled: false });
  expect(moduleView.parse(answer.body).enabled).toBe(false);
  await ask(list, "PATCH", "one", "owner", { enabled: false });
  expect((await ask(list, "GET", "one", "owner")).body.error.code).toBe("module_off");
  const { results } = await env.DB.prepare("SELECT action, target_id, actor_id, result FROM audit_events").all();
  expect(results).toEqual([{ action: "module.switch", target_id: "one", actor_id: "u1", result: "ok" }]);
  await ask(list, "PATCH", "one", "owner", { enabled: true });
  expect((await ask(list, "GET", "one", "owner")).status).toBe(200);
});

test("only an owner can switch modules, and only ones that exist", async () => {
  for (const role of ["editor", "reader"] as const) expect((await ask([fake("one")], "PATCH", "one", role, { enabled: false })).body.error.code).toBe("no_access");
  expect((await ask([fake("one")], "PATCH", "one", null, { enabled: false })).body.error.code).toBe("signed_out");
  expect((await ask([fake("one")], "PATCH", "two", "owner", { enabled: false })).body.error.code).toBe("not_found");
  expect((await ask([fake("one")], "PATCH", "one", "owner", { enabled: "no" })).body.error.code).toBe("bad_input");
  expect(await db.select().from(moduleSettings)).toEqual([]);
});

test("a page that hangs on a switch in Settings is there for nobody while that is off", async () => {
  const page = { name: "prices", title: "Prices", section: "More", description: "What a year costs.", only_if: "sells_by_usage" as const };
  const one = fake("one", { pages: [page] });
  for (const role of ["owner", "reader"] as const) {
    expect((await listModules(db, role, [one]))[0]!.pages).toEqual([]);
    expect(await ask([one], "GET", "one/prices", role)).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
  }
  expect(one.read).not.toHaveBeenCalled();
  await db.update(workspace).set({ sellsByUsage: true });
  const [shown] = (await listModules(db, "reader", [one])).map((view) => moduleView.parse(view));
  expect(shown!.pages[0]).toEqual({ name: "prices", title: "Prices", section: "More", description: "What a year costs.", needs: [], reads: [], dataReady: true });
  expect((await ask([one], "GET", "one/prices", "reader")).status).toBe(200);
});
