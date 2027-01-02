import { env } from "cloudflare:workers";
import { eq, isNotNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { json, timeOut } from "../connectors/test-helpers.ts";
import { openSettings } from "../connectors/index.ts";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { ERRORS } from "../core/errors.ts";
import { account, auditEvents, deals, proposals, sources } from "../db/schema.ts";
import { db, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { cleanupRoutes } from "./routes.ts";
import { all, FakeHubspot, idOf, lockRunsOut, oldDate, range, READ_KEY, setUp, work, WRITE_KEY } from "./test-kit.ts";
import { workOn } from "./hubspot.ts";

const TODAY = localDay(new Date(), "America/New_York");
const TO = addDays(TODAY, 45);
const NEW = instantOf(TO, "12:00", "America/New_York").toISOString();
const started: unknown[] = [];
const using = { ...env, BACKUP: { create: async (options: unknown) => { started.push(options); return {}; } } } as unknown as Env;
beforeEach(() => { started.length = 0; });
afterEach(() => void vi.restoreAllMocks());

async function ask(method: string, path: string, body?: unknown, role: "owner" | "editor" | "reader" | null = "editor") {
  const response = await request(method, path, role, body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, using, cleanupRoutes);
  return { status: response.status, body: (await response.json()) as any };
}
/** Approves through the route, and then frees the lock, so that the test can run the work itself. */
async function approve(ids: string[], to = TO, role: "owner" | "editor" = "editor") {
  const rows = new Map((await all()).map((row) => [row.id, row]));
  const answer = await ask("POST", "/api/clean-up/changes", { changes: ids.map((id) => ({ id, was: rows.get(id)!.oldValue, to })) }, role);
  await lockRunsOut();
  return answer;
}
async function undo(ids: string[], role: "owner" | "editor" = "editor") {
  const answer = await ask("POST", "/api/clean-up/undo", { ids }, role);
  await lockRunsOut();
  return answer;
}
const states = async () => {
  const counted: Record<string, number> = {};
  for (const { status, errorCode } of await all()) { const key = errorCode ? `${status}:${errorCode}` : status; counted[key] = (counted[key] ?? 0) + 1; }
  return counted;
};
const untouched = (hubspot: FakeHubspot) => { expect(hubspot.changes).toEqual([]); };

describe("a write needs an approval", () => {
  test("nothing leaves for a proposal in any other state, or when one thing about the approval isn't true", async () => {
    const { ids } = await setUp(1);
    const hubspot = new FakeHubspot(1);
    const id = ids[0]!;
    const good = { status: "approved" as const, batchId: "b1", decidedBy: "person-editor", decidedAt: new Date(), newValue: NEW };
    const bad: Record<string, () => Promise<unknown>> = {
      ...Object.fromEntries((["open", "dismissed", "applied", "undone", "failed"] as const).map((status) => [status, () => db.update(proposals).set({ status })])),
      "nobody approved it": () => db.update(proposals).set({ decidedBy: null }),
      "a reader approved it": () => db.update(proposals).set({ decidedBy: "person-reader" }),
      "the approver was removed": () => db.update(proposals).set({ decidedBy: "person-gone" }),
      "it was approved two hours ago": () => db.update(proposals).set({ decidedAt: new Date(Date.now() - 2 * 3_600_000) }),
      "changes are off": () => db.update(sources).set({ writesOn: false }),
      "the second key is gone": () => db.update(sources).set({ writeSecretEncrypted: null }),
      "HubSpot is disconnected": () => db.update(sources).set({ status: "disconnected" }),
      "it comes from a file": () => db.update(sources).set({ route: "csv" }),
      "it is another tool": () => db.update(sources).set({ kind: "other_crm" }),
      "it is about a contact": () => db.update(proposals).set({ recordKind: "contact" }),
      "it is about another field": () => db.update(proposals).set({ field: "amount" }),
      // A new lead's owner is only ever suggested, so not even an approved row may write one.
      "it is the owner of a deal": () => db.update(proposals).set({ field: "hubspot_owner_id", newValue: "1" }),
      "it is the owner of a contact": () => db.update(proposals).set({ recordKind: "contact", field: "hubspot_owner_id", newValue: "1" }),
      "the new value isn't a time": () => db.update(proposals).set({ newValue: "2027-13-45" }),
      "the record's ID isn't HubSpot's": () => db.update(proposals).set({ externalId: "../contacts/1" }),
    };
    const [source] = await db.select().from(sources);
    for (const [what, spoil] of Object.entries(bad)) {
      await db.update(sources).set({ writesOn: true, writeSecretEncrypted: source!.writeSecretEncrypted, status: "connected", route: "direct", kind: "hubspot" });
      await db.update(proposals).set({ ...good, externalId: idOf(1), recordKind: "deal", field: "closedate", oldValue: (await db.select().from(deals))[0]!.closeDate, appliedAt: null, undoneAt: null, errorCode: null });
      await spoil();
      await work();
      expect(hubspot.changes, what).toEqual([]);
      expect(hubspot.dates(), what).toEqual({ [idOf(1)]: oldDate(1) });
    }
    // The same row with nothing spoiled does leave, so the loop above proves something.
    await db.update(sources).set({ writesOn: true, writeSecretEncrypted: source!.writeSecretEncrypted, status: "connected", route: "direct", kind: "hubspot" });
    await db.update(proposals).set({ ...good, externalId: idOf(1), recordKind: "deal", field: "closedate", appliedAt: null, errorCode: null, oldValue: (await db.select().from(deals))[0]!.closeDate }).where(eq(proposals.id, id));
    await work();
    expect(hubspot.changes).toEqual([{ id: idOf(1), closedate: NEW }]);
  });

  test("a batch of 101 never leaves, however it got into the database", async () => {
    await setUp(101);
    const hubspot = new FakeHubspot(101);
    await db.update(proposals).set({ status: "approved", batchId: "b1", decidedBy: "person-owner", decidedAt: new Date(), newValue: NEW });
    await work();
    untouched(hubspot);
    expect(await states()).toEqual({ "failed:cleanup_too_many": 101 });
    // And the route refuses it before that.
    await db.update(proposals).set({ status: "open", batchId: null });
    expect((await approve((await all()).map(({ id }) => id))).status).toBe(400);
  });

  test("the approval is checked again right before it leaves", async () => {
    const { ids } = await setUp(3);
    const hubspot = new FakeHubspot(3);
    await approve(ids);
    // Changes are turned off after Groundroot has looked at the deals, and before it writes.
    hubspot.fail = async (what) => { if (what === "read") await db.update(sources).set({ writesOn: false }); };
    await work();
    untouched(hubspot);
    expect(await states()).toEqual({ "failed:cleanup_off": 3 });
  });

  test("only src/cleanup/hubspot.ts can write to a tool, and only through what a person approved", () => {
    const files = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "../../sample/*.ts", "!../**/*.test.ts", "!../**/test-kit.ts"], { query: "?raw", import: "default", eager: true });
    const having = (pattern: RegExp) => Object.entries(files).filter(([, code]) => pattern.test(code)).map(([file]) => file.replace(/^\.\//, "../cleanup/")).sort();
    expect(Object.keys(files).length).toBeGreaterThan(100);
    expect(having(/sendChecked/)).toEqual(["../cleanup/hubspot.ts", "../connectors/send.ts"]);
    expect(having(/source-write:/)).toEqual(["../cleanup/hubspot.ts"]);
    expect(having(/batch\/update/)).toEqual(["../cleanup/hubspot.ts"]);
    expect(having(/hubapi\\?\.com/)).toEqual(["../cleanup/hubspot.ts", "../connectors/allowed.ts", "../connectors/hubspot/direct.ts"]);
    // The functions that get out of the file, and who uses them.
    const code = files["./hubspot.ts"]!;
    expect([...code.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((match) => match[1]).sort()).toEqual(["CHUNK", "sealWriteKey", "tryWriteKey", "waitingFor", "workOn"]);
    expect(having(/\bworkOn\b/)).toEqual(["../cleanup/hubspot.ts", "../cleanup/work.ts"]);
    expect(having(/\btryWriteKey\b/)).toEqual(["../cleanup/hubspot.ts", "../cleanup/routes.ts"]);
    // One place writes, and it takes only what `claim` gave back.
    expect(code.match(/ask\(UPDATE/g)).toHaveLength(2); // the change, and the empty one that tries a key
    expect(code.match(/ as Claimed\)/g)).toHaveLength(1);
  });

  test("workOn sends nothing for a batch that doesn't exist", async () => {
    await setUp(1);
    const hubspot = new FakeHubspot(1);
    expect(await workOn(env, db, "made-up", "change", async () => {})).toEqual({ outcomes: [] });
    expect(hubspot.sent).toEqual([]);
  });
});

describe("approving", () => {
  test("saves who, when and what, starts the work, and refuses roles that may not", async () => {
    const { ids } = await setUp(2);
    const hubspot = new FakeHubspot(2);
    const changes = ids.map((id, i) => ({ id, was: localDay(new Date(oldDate(i + 1)!), "America/New_York"), to: TO }));
    for (const role of ROLES_AND_NOBODY.filter((one) => one !== "owner" && one !== "editor")) expect((await ask("POST", "/api/clean-up/changes", { changes }, role)).status).toBe(role ? 403 : 401);
    expect(await states()).toEqual({ open: 2 });
    const { status, body } = await ask("POST", "/api/clean-up/changes", { changes });
    expect([status, body.batch.length]).toEqual([200, 32]);
    expect(started).toEqual([{ id: expect.stringMatching(/^cleanup-/), params: { work: "cleanup" } }]);
    expect((await all()).map(({ status, batchId, decidedBy, newValue }) => ({ status, batchId, decidedBy, newValue }))).toEqual(ids.map(() => ({ status: "approved", batchId: body.batch, decidedBy: "person-editor", newValue: NEW })));
    untouched(hubspot);
    expect(await db.select({ action: auditEvents.action, by: auditEvents.actorId, target: auditEvents.targetId }).from(auditEvents)).toEqual([{ action: "cleanup.approve", by: "person-editor", target: body.batch }]);
  });

  test("refuses the whole batch when a date is wrong, a row moved on, or changes are off", async () => {
    const { ids } = await setUp(3);
    expect((await approve(ids, addDays(TODAY, -1))).body.error.fields).toEqual({ "changes.0.to": "Enter a day from today on, at most five years ahead." });
    expect((await approve(ids, addDays(TODAY, 3000))).status).toBe(400);
    const stale = { id: ids[0], was: "2020-01-01", to: TO };
    expect((await ask("POST", "/api/clean-up/changes", { changes: [stale] })).body.error.code).toBe("cleanup_list_changed");
    expect((await ask("POST", "/api/clean-up/changes", { changes: [{ ...stale, id: "nothing" }] })).body.error.code).toBe("cleanup_list_changed");
    await db.update(proposals).set({ status: "dismissed" }).where(eq(proposals.id, ids[1]!));
    expect((await approve(ids)).body.error.code).toBe("cleanup_list_changed");
    await db.update(proposals).set({ status: "open", kind: "duplicate_contact" }).where(eq(proposals.id, ids[1]!));
    expect((await approve(ids)).body.error.code).toBe("cleanup_list_changed");
    await db.update(sources).set({ writesOn: false });
    expect((await approve([ids[0]!])).body.error.code).toBe("cleanup_off");
    expect(await states()).toEqual({ open: 3 });
    expect(started).toEqual([]);
  });

  test("when Cloudflare can't start the work, it says so, and the approval stays for the next try", async () => {
    const { ids } = await setUp(1);
    const [row] = await all();
    const broken = { ...env, BACKUP: { create: async () => { throw new Error("no"); } } } as unknown as Env;
    const response = await request("POST", "/api/clean-up/changes", "owner", { body: JSON.stringify({ changes: [{ id: ids[0], was: row!.oldValue, to: TO }] }), headers: { "content-type": "application/json" } }, broken, cleanupRoutes);
    expect(((await response.json()) as any).error.code).toBe("cleanup_not_started");
    const hubspot = new FakeHubspot(1);
    await work();
    expect(hubspot.changes).toHaveLength(1);
  });
});

describe("making the changes", () => {
  test("100 deals get their new date, with the exact old one saved before", async () => {
    const { ids } = await setUp(100);
    const hubspot = new FakeHubspot(100);
    await approve(ids);
    // At the moment an update arrives, the old values of its deals are saved already.
    hubspot.fail = async (what, sent) => {
      if (what !== "update") return;
      const rows = new Map((await db.select().from(proposals).where(isNotNull(proposals.appliedAt))).map((row) => [row.externalId, row.oldValue]));
      for (const { id } of sent.body.inputs) expect([id, rows.has(id), rows.get(id)]).toEqual([id, true, oldDate(Number(id) - 90_000)]);
    };
    const { done } = await work();
    expect(done).toBe(100);
    expect(await states()).toEqual({ applied: 100 });
    expect(new Set(Object.values(hubspot.dates()))).toEqual(new Set([NEW]));
    expect(hubspot.changes).toHaveLength(100);
    expect((await all()).every((row) => row.oldValue === oldDate(Number(row.externalId) - 90_000))).toBe(true);
    const made = await db.select().from(auditEvents).where(eq(auditEvents.action, "cleanup.change"));
    expect([made.length, new Set(made.map(({ actorId }) => actorId))]).toEqual([100, new Set(["person-editor"])]);
    expect(hubspot.sent.every(({ url, method }) => method === "POST" && /^https:\/\/api\.hubapi\.com\/crm\/objects\/2026-09\/deals\/batch\/(read|update)$/.test(url.href))).toBe(true);
    expect(hubspot.sent.filter(({ path }) => path.endsWith("update")).every(({ body }) => Object.keys(body).join() === "inputs" && body.inputs.every((one: object) => JSON.stringify(Object.keys(one)) === '["id","properties"]'))).toBe(true);
  });

  test("a deal that someone changed, closed or deleted meanwhile is left alone, and the others go on", async () => {
    const { ids } = await setUp(5);
    const hubspot = new FakeHubspot(5);
    await approve(ids);
    hubspot.deals.get(idOf(1))!.closedate = "2028-01-05T10:00:00Z";
    hubspot.deals.get(idOf(2))!.hs_is_closed = "true";
    hubspot.deals.delete(idOf(3));
    await work();
    expect(hubspot.changes.map(({ id }) => id)).toEqual([idOf(4), idOf(5)]);
    expect(hubspot.dates()[idOf(1)]).toBe("2028-01-05T10:00:00Z");
    expect(await states()).toEqual({ "failed:cleanup_changed_meanwhile": 2, "failed:cleanup_gone": 1, applied: 2 });
  });

  test("when HubSpot refuses one deal, the others still get theirs", async () => {
    const { ids } = await setUp(5);
    const hubspot = new FakeHubspot(5);
    await approve(ids);
    hubspot.fail = (what, sent) => (what === "update" && sent.body.inputs.some(({ id }: { id: string }) => id === idOf(3)) ? json({ category: "VALIDATION_ERROR", message: "Secret Deal can't be moved" }, 400) : undefined);
    await work();
    expect(await states()).toEqual({ applied: 4, "failed:cleanup_refused": 1 });
    expect(hubspot.dates()[idOf(3)]).toBe(oldDate(3));
    expect(JSON.stringify([await all(), await db.select().from(auditEvents)])).not.toContain("Secret Deal");
  });

  test("waits as long as HubSpot asks, and goes on", async () => {
    const { ids } = await setUp(30);
    const hubspot = new FakeHubspot(30);
    await approve(ids);
    hubspot.fail = (what, _sent, nth) => (what === "update" && nth === 2 ? json({ policyName: "SECONDLY" }, 429, { "retry-after": "30" }) : undefined);
    expect((await work()).slept).toEqual([30]);
    expect(await states()).toEqual({ applied: 30 });
    expect(hubspot.changes).toHaveLength(30);
  });

  test("gives up after five tries, and says what isn't known", async () => {
    const { ids } = await setUp(25);
    const hubspot = new FakeHubspot(25);
    await approve(ids);
    // The first update arrives, but its answer doesn't, and from then on nothing answers.
    hubspot.afterUpdate = () => { hubspot.fail = () => timeOut(); timeOut(); };
    const { slept } = await work();
    expect(slept).toEqual([10, 20, 40, 80]);
    expect(await states()).toEqual({ "failed:cleanup_unknown": 20, "failed:cleanup_no_answer": 5 });
    // Undo looks first, so it settles all twenty.
    hubspot.fail = () => {};
    hubspot.afterUpdate = () => {};
    expect((await undo(ids)).status).toBe(200);
    await work();
    expect(hubspot.dates()).toEqual(new FakeHubspot(25).dates());
    expect(await states()).toEqual({ undone: 20, "failed:cleanup_no_answer": 5 });
  });

  test.each([[401, {}, "cleanup_key_wrong"], [403, {}, "cleanup_key_scope"], [429, { policyName: "DAILY" }, "cleanup_daily_limit"]])("status %i ends the batch at once", async (status, body, code) => {
    const { ids } = await setUp(25);
    const hubspot = new FakeHubspot(25);
    await approve(ids);
    hubspot.fail = () => json(body, status);
    expect((await work()).slept).toEqual([]);
    untouched(hubspot);
    expect(await states()).toEqual({ [`failed:${code}`]: 25 });
  });

  test("a run that dies is picked up, and no date is written twice for nothing", async () => {
    const { ids } = await setUp(60);
    const hubspot = new FakeHubspot(60);
    await approve(ids);
    await work({ stopAfter: 1 });
    expect(await states()).toEqual({ applied: 20, approved: 40 });
    await lockRunsOut();
    await work({ twice: true });
    expect(await states()).toEqual({ applied: 60 });
    expect(hubspot.changes).toHaveLength(60);
  });

  test("a change that left without a note is recognized, and one that didn't isn't sent an hour later", async () => {
    const { ids } = await setUp(2);
    const hubspot = new FakeHubspot(2);
    await approve(ids);
    // The answer to the update is lost, and the run dies right there.
    hubspot.afterUpdate = () => { hubspot.deals.get(idOf(2))!.closedate = oldDate(2); hubspot.fail = () => timeOut(); };
    await work({ stopAfter: 1 });
    await lockRunsOut();
    hubspot.fail = () => {};
    hubspot.afterUpdate = () => {};
    hubspot.changes.length = 0;
    await db.update(proposals).set({ decidedAt: new Date(Date.now() - 2 * 3_600_000) });
    await work();
    untouched(hubspot);
    expect((await all()).map(({ status, errorCode, appliedAt }) => [status, errorCode, appliedAt !== null])).toEqual([["applied", null, true], ["failed", "cleanup_too_old", false]]);
  });

  test("Stop keeps back whatever hasn't left, and says so", async () => {
    const { ids } = await setUp(50);
    const hubspot = new FakeHubspot(50);
    await approve(ids);
    await work({ stopAfter: 1 });
    expect((await ask("POST", "/api/clean-up/stop")).status).toBe(200);
    await lockRunsOut();
    await work();
    expect(await states()).toEqual({ applied: 20, "failed:cleanup_stopped": 30 });
    expect(hubspot.changes).toHaveLength(20);
    // And back on the list, with the day it had.
    const back = (await all()).filter(({ status }) => status === "failed").map(({ id }) => id);
    expect((await ask("POST", "/api/clean-up/proposals", { ids: back, as: "open" })).status).toBe(200);
    const open = await db.select().from(proposals).where(eq(proposals.status, "open"));
    expect([open.length, open.every((row) => row.newValue === null && row.batchId === null && !row.oldValue?.includes("T"))]).toEqual([30, true]);
  });
});

describe("undo", () => {
  test("restores 100 changed records exactly", async () => {
    const { ids } = await setUp(100);
    const hubspot = new FakeHubspot(100);
    const before = hubspot.dates();
    await approve(ids);
    await work();
    expect(hubspot.dates()).not.toEqual(before);
    expect((await undo(ids, "owner")).status).toBe(200);
    await work();
    expect(hubspot.dates()).toEqual(before);
    expect(await states()).toEqual({ undone: 100 });
    const back = await db.select().from(auditEvents).where(eq(auditEvents.action, "cleanup.restore"));
    expect([back.length, back[0]!.actorId]).toEqual([100, "person-owner"]);
  });

  // Five times twenty deals, and three requests for each: look, write, look again. The run dies at every one of
  // them in turn, and at a write both ways: with the change already in HubSpot, and without it.
  const deaths = range(15).flatMap((at): [number, string][] => (at % 3 === 2 ? [[at, "after it arrived"], [at, "before it arrived"]] : [[at, "without an answer"]]));
  test.each(deaths)("restores 100 records exactly when the change died at request %i, %s", async (at, how) => {
    const { ids } = await setUp(100);
    const hubspot = new FakeHubspot(100);
    const before = hubspot.dates();
    await approve(ids);
    let dead = false;
    const die = () => { dead = true; return timeOut(); };
    let requests = 0;
    hubspot.fail = () => { if (++requests === at && how !== "after it arrived") die(); };
    hubspot.afterUpdate = () => { if (requests === at) die(); };
    await work({ stopWhen: () => dead });
    expect(dead).toBe(true);
    const chunk = Math.ceil(at / 3);
    const arrived = how === "after it arrived" || at % 3 === 0 ? chunk : chunk - 1;
    expect(hubspot.changes).toHaveLength(arrived * 20);
    expect(await states()).toEqual({ ...(chunk > 1 && { applied: (chunk - 1) * 20 }), approved: 100 - (chunk - 1) * 20 });

    hubspot.fail = () => {};
    hubspot.afterUpdate = () => {};
    await lockRunsOut();
    const mayHaveLeft = (await all()).filter(({ appliedAt }) => appliedAt !== null).length;
    expect(mayHaveLeft).toBe((at % 3 === 1 ? chunk - 1 : chunk) * 20);
    if (mayHaveLeft === 0) expect((await ask("POST", "/api/clean-up/stop")).status).toBe(200);
    else expect((await undo(ids)).status).toBe(200);
    // The undo dies once too, right after its first write.
    let stopped = false;
    hubspot.afterUpdate = () => { hubspot.afterUpdate = () => {}; stopped = true; timeOut(); };
    await work({ stopWhen: () => stopped });
    await lockRunsOut();
    await work();
    expect(hubspot.dates()).toEqual(before);
    expect(await states()).toEqual({ ...(mayHaveLeft > 0 && { undone: mayHaveLeft }), ...(mayHaveLeft < 100 && { "failed:cleanup_stopped": 100 - mayHaveLeft }) });
  });

  test("never replaces a date that someone changed since, and says so", async () => {
    const { ids } = await setUp(3);
    const hubspot = new FakeHubspot(3);
    await approve(ids);
    await work();
    hubspot.deals.get(idOf(2))!.closedate = "2028-03-03T10:00:00Z";
    await undo(ids);
    await work();
    expect(hubspot.dates()).toEqual({ [idOf(1)]: oldDate(1), [idOf(2)]: "2028-03-03T10:00:00Z", [idOf(3)]: oldDate(3) });
    expect(await states()).toEqual({ undone: 2, "applied:cleanup_changed_since": 1 });
  });

  test("a run that was still changing stops, and what it changed goes back", async () => {
    const { ids } = await setUp(60);
    const hubspot = new FakeHubspot(60);
    const before = hubspot.dates();
    await approve(ids);
    // Someone presses Undo while the second twenty are on their way.
    hubspot.afterUpdate = async () => { if (hubspot.changes.length === 40) await ask("POST", "/api/clean-up/undo", { ids }); };
    await work();
    expect(hubspot.dates()).toEqual(before);
    expect(await states()).toEqual({ undone: 40, "failed:cleanup_stopped": 20 });
  });

  test("needs the permission, like every other change, and something to undo", async () => {
    const { ids } = await setUp(2);
    const hubspot = new FakeHubspot(2);
    expect((await undo(ids)).body.error.code).toBe("cleanup_nothing_to_undo");
    await approve(ids);
    await work();
    await ask("DELETE", "/api/clean-up/writes/s1", undefined, "owner");
    expect((await undo(ids)).body.error.code).toBe("cleanup_off");
    expect(hubspot.changes).toHaveLength(2);
    expect(await states()).toEqual({ applied: 2 });
  });
});

describe("the second key", () => {
  const PASSWORD = "a long made-up password";
  const off = () => db.update(sources).set({ writesOn: false, writeSecretEncrypted: null });
  const turnOn = (key = WRITE_KEY, password = PASSWORD, role: "owner" | "editor" = "owner") => ask("POST", "/api/clean-up/writes/s1", { key, password }, role);
  const source = async () => (await db.select().from(sources))[0]!;
  async function start() {
    await setUp(2);
    await off();
    await db.insert(account).values({ id: "a1", accountId: "person-owner", providerId: "credential", userId: "person-owner", password: await hashPassword(PASSWORD) });
    return new FakeHubspot(2);
  }

  test("goes on with the owner's password and a key that works, and is saved sealed for this connection only", async () => {
    const hubspot = await start();
    expect((await turnOn(WRITE_KEY, PASSWORD, "editor")).status).toBe(403);
    expect((await turnOn(WRITE_KEY, "wrong")).body.error).toMatchObject({ code: "password_wrong", fields: { password: expect.any(String) } });
    expect(hubspot.sent).toEqual([]);
    expect((await turnOn()).status).toBe(200);
    const row = await source();
    expect([row.writesOn, row.writeSecretEncrypted?.includes(WRITE_KEY)]).toEqual([true, false]);
    // The code that reads can't open it, and its own key is as before.
    await expect(openSettings(env, { id: "s1", secretEncrypted: row.writeSecretEncrypted })).rejects.toThrow("decrypt_failed");
    expect((await openSettings(env, row)).key).toBe(READ_KEY);
    untouched(hubspot);
    expect(hubspot.sent.map(({ body }) => body.inputs.length)).toEqual([2, 0]);
    expect((await db.select({ action: auditEvents.action, result: auditEvents.result }).from(auditEvents)).filter(({ action }) => action === "cleanup.writes_on").map(({ result }) => result)).toEqual(["refused", "ok"]);
  });

  test.each<[string, (hubspot: FakeHubspot) => unknown, string, string]>([
    ["the reading key", () => {}, READ_KEY, "cleanup_same_key"],
    ["a key that HubSpot doesn't know", () => {}, "made-up-other-key", "cleanup_key_wrong"],
    ["a key that may only read", (hubspot) => { hubspot.fail = (what) => (what === "update" ? json({ category: "MISSING_SCOPES" }, 403) : undefined); }, WRITE_KEY, "cleanup_key_scope"],
    ["a key of another account", (hubspot) => { hubspot.deals.clear(); }, WRITE_KEY, "cleanup_other_account"],
    ["another account with the same numbers", (hubspot) => { for (const deal of hubspot.deals.values()) deal.createdate = "2025-01-01T00:00:00Z"; }, WRITE_KEY, "cleanup_other_account"],
    ["no answer", (hubspot) => { hubspot.fail = () => json({}, 503); }, WRITE_KEY, "tool_no_answer"],
    ["no deals yet", () => db.delete(deals), WRITE_KEY, "cleanup_no_deals"],
    ["a connection that needs attention", () => db.update(sources).set({ status: "needs_attention" }), WRITE_KEY, "cleanup_no_tool"],
  ])("%s is refused, and nothing is saved", async (_what, spoil, key, code) => {
    const hubspot = await start();
    await spoil(hubspot);
    expect((await turnOn(key)).body.error.code).toBe(code);
    expect(await source()).toMatchObject({ writesOn: false, writeSecretEncrypted: null });
    untouched(hubspot);
  });

  test("ends at once, and only an owner can end it", async () => {
    await setUp(1);
    expect((await ask("DELETE", "/api/clean-up/writes/s1", undefined, "editor")).status).toBe(403);
    expect((await ask("DELETE", "/api/clean-up/writes/s1", undefined, "owner")).status).toBe(200);
    expect(await source()).toMatchObject({ writesOn: false, writeSecretEncrypted: null, status: "connected" });
    expect((await ask("DELETE", "/api/clean-up/writes/nothing", undefined, "owner")).status).toBe(404);
  });
});

test("every code that a record can end with has its own words", async () => {
  const { CLEANUP_ERRORS } = await import("./errors.ts");
  const files = import.meta.glob<string>("./{hubspot,work,routes}.ts", { query: "?raw", import: "default", eager: true });
  const used = new Set([...Object.values(files).join("\n").matchAll(/"(cleanup_[a-z_]+)"/g)].map((match) => match[1]!));
  expect([...used].filter((code) => !(code in CLEANUP_ERRORS) && !["cleanup_lost_lock", "cleanup_too_long"].includes(code))).toEqual([]);
  expect(Object.values(CLEANUP_ERRORS).some(({ what }) => what === ERRORS.internal.what)).toBe(false);
});
