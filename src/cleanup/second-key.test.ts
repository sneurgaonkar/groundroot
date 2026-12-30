import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { openDecision } from "../brain/decisions.ts";
import { buildConnectionRoutes } from "../connectors/routes.ts";
import { keysLeftBehind, switchRoute } from "../connectors/switch.ts";
import { json, answerWith } from "../connectors/test-helpers.ts";
import { openConnector, openSettings, sealSettings } from "../connectors/index.ts";
import { deals, decisions, people, proposals, sources, user, workspace } from "../db/schema.ts";
import { db, freshInstall, makeBackup, request } from "../ops/test-helpers.ts";
import { restoreBackup } from "../ops/restore.ts";
import { startDelete, type SyncParams } from "../sync/index.ts";
import { runDelete } from "../sync/remove.ts";
import { sweep, targetOf } from "../your-data/person.ts";
import { FakeHubspot, setUp, work } from "./test-kit.ts";

// The second key, the one that may change deals, goes with everything that ends or replaces a connection.
const source = async () => (await db.select().from(sources).where(eq(sources.id, "s1")))[0]!;
const gone = async () => expect(await source()).toMatchObject({ writesOn: false, writeSecretEncrypted: null });
const routes = buildConnectionRoutes({ openConnector, startSync: async () => true, startDelete: async () => {}, postNote: async () => false, postChannelNotice: async () => {}, openWarehouse: () => { throw new Error("not here"); }, suggestNames: async () => ({ names: [], note: null }) });
/** Starts the deletion, and hands over what the workflow would get. */
async function deletion(): Promise<SyncParams> {
  const asked: SyncParams[] = [];
  await startDelete({ ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => void asked.push(params) } } as unknown as Env, db, "s1");
  return asked[0]!;
}
afterEach(() => void vi.restoreAllMocks());

test("disconnecting takes it away, and what still waits never leaves", async () => {
  await setUp(3);
  await db.insert(user).values({ id: "person-owner-2", name: "Dev", email: "dev@quillmere.example", role: "owner" });
  await db.update(proposals).set({ status: "approved", batchId: "b1", decidedBy: "person-owner", decidedAt: new Date(), newValue: "2099-01-01T17:00:00.000Z" });
  const hubspot = new FakeHubspot(3);
  expect((await request("DELETE", "/api/connections/s1?data=keep", "owner", {}, env, routes)).status).toBe(200);
  await gone();
  await work();
  expect(hubspot.sent).toEqual([]);
  expect((await db.select().from(proposals)).map(({ status, errorCode }) => [status, errorCode])).toEqual(Array(3).fill(["failed", "cleanup_off"]));
});

test("deleting a tool's data takes it away at once, and its proposals after that", async () => {
  await setUp(3);
  await db.insert(proposals).values({ id: "other", targetTool: "other_crm", recordRef: "x", field: "record", why: "Made up.", status: "open", connectionId: "s2" });
  const params = await deletion();
  await gone();
  await runDelete(env, params, { run: (_name, one) => one(), sleep: async () => {} }, () => new Date());
  expect(await db.select().from(sources)).toEqual([]);
  expect((await db.select().from(proposals)).map(({ id }) => id)).toEqual(["other"]);
});

test("another key or a file ends it, because it may be another account", async () => {
  await setUp(1);
  await switchRoute({ env, db }, await source(), { route: "direct", settings: { key: "another-key" } }, { alongside: [], openConnector });
  await gone();
  // The links went to the old account. They are looked up again.
  answerWith(() => json({ results: [] }));
  expect((await request("POST", "/api/connections", "owner", { body: JSON.stringify({ kind: "hubspot", route: "direct", key: "third-key" }), headers: { "content-type": "application/json" } }, env, routes)).status).toBe(200);
  expect(await openSettings(env, await source())).toEqual({ key: "third-key" });
});

test("a restored backup can't change anything until an owner allows it there", async () => {
  await setUp(1);
  expect((await source()).writesOn).toBe(true);
  const file = await makeBackup();
  await freshInstall();
  await restoreBackup(env, new Blob([file]).stream(), null);
  expect(await db.select().from(workspace)).toHaveLength(1);
  await gone();
  expect((await source()).secretEncrypted).not.toBe(null);
});

test("deleting everything names HubSpot while either key is left", async () => {
  await setUp(1);
  await db.update(sources).set({ secretEncrypted: await sealSettings(env, "s1", {}) });
  expect(await keysLeftBehind({ env, db })).toEqual(["HubSpot"]);
  await db.update(sources).set({ writeSecretEncrypted: null });
  expect(await keysLeftBehind({ env, db })).toEqual([]);
});

test("forgetting a person takes the proposals that point to them, and no other", async () => {
  await setUp(1);
  const email = "ada.quill@quillfold.example";
  await db.insert(people).values([1, 2, 3, 4].map((n) => ({ id: `person-id-${n}`, sourceId: "s1", externalId: `${n}`, name: n < 3 ? "Ada Quill" : "Bo Tern", emailHash: null })));
  const row = { targetTool: "hubspot", field: "record", why: "Made up.", status: "dismissed" as const, kind: "duplicate_contact", connectionId: "s1", recordKind: "contact" };
  await db.insert(proposals).values([{ ...row, id: "one", recordRef: "person-id-2 person-id-1" }, { ...row, id: "two", recordRef: "person-id-4 person-id-3" }]);
  // Picked by hand, because this record holds no email.
  const target = await targetOf(env, { email, name: "Ada Quill", picked: ["person-id-1"] });
  expect(target.records.filter(({ id }) => id === "person-id-1")).toHaveLength(1);
  await sweep(env, target, "America/New_York", true);
  expect((await db.select().from(proposals)).map(({ id }) => id).sort()).toEqual(["proposal-1", "two"]);
});

test("a question that an automation asked about a deal goes with the tool that brought the deal", async () => {
  await setUp(1);
  const [deal] = await db.select().from(deals);
  const asked = (key: string) => openDecision(db, { kind: "automation", about: `automation:${key}`, question: `Is ${key} fine?`, optionA: {}, optionB: {}, evidence: [] });
  await asked(`deal_stale:${deal!.id}:123`);
  await asked(`deal_pushed:${deal!.id}:e1`);
  await asked("standout:leads:2027-02-22");
  await openDecision(db, { kind: "conflict", about: "company.name:x", question: "Other?", optionA: {}, optionB: {}, evidence: [] });
  await runDelete(env, await deletion(), { run: (_name, one) => one(), sleep: async () => {} }, () => new Date());
  expect((await db.select().from(decisions)).map(({ question }) => question).sort()).toEqual(["Is standout:leads:2027-02-22 fine?", "Other?"]);
});
