// What was written in the CRM: how it comes in, and every way it goes again.
import { env } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { crmText } from "../crm-text/store.ts";
import { activities, activityText, jobs, sources, syncCursors } from "../db/schema.ts";
import { checkAlerts } from "../ops/alerts.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { runDueJobs, coreJobs } from "../ops/scheduler.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { activity, company, contact, deal, fakeConnector, type Script } from "./fake-connector.ts";
import { runSync } from "./run.ts";
import { addSource, count, later, measured, noted, range, runOf, sourceOf, sync, syncUntil } from "./test-kit.ts";

beforeEach(async () => { await addWorkspace(); });

const ALL = ["note", "email", "note_text", "email_text"];
const TEXTS = { "note:1": "<p>They need <b>SSO</b> first.</p>", "note:2": "Budget is approved.", "email:3": "Please send the contract.", "email:4": "PRIVATE lunch" };
const crm = (values: Partial<Script> = {}): Script => ({
  companies: [company(1), company(2)], contacts: [contact(1), contact(2)], deals: [deal(1)],
  activity: [
    activity(1, { externalId: "note:1", kind: "note" }), activity(2, { externalId: "note:2", kind: "note", dealExternalId: null }),
    activity(3, { externalId: "email:3", companyExternalId: "c1", dealExternalId: "d1", contactExternalIds: ["p1"] }), activity(4, { externalId: "email:4", dealExternalId: null, companyExternalId: "c1", contactExternalIds: ["p1"] }),
  ],
  texts: TEXTS, ...values,
});
const stored = async () => Object.fromEntries((await db.select({ ref: activities.externalId, text: activityText.text }).from(activityText).innerJoin(activities, eq(activities.id, activityText.activityId)).orderBy(asc(activities.externalId))).map(({ ref, text }) => [ref, text]));
const marks = async () => Object.fromEntries((await db.select().from(syncCursors)).filter(({ object }) => object.endsWith(":text")).map(({ object, position }) => [object, position]));
const choose = (kinds: string[]) => db.update(sources).set({ activityKinds: kinds });
const copies = () => env.SEARCH.prepare("SELECT count(*) AS n FROM activity_search").first<number>("n");
const OWN = { "email:3": "Please send the contract.", "note:1": "They need SSO first.", "note:2": "Budget is approved." };

test("nothing that was written is asked for or kept until an owner turns it on", async () => {
  await addSource("s1", { activityKinds: ["note", "email", "call", "meeting", "task"] });
  const tool = fakeConnector(crm());
  await sync(tool);
  expect(await count("activities")).toBe(4);
  expect([await count("activity_text"), await copies(), tool.reads.some((one) => one.texts)]).toEqual([0, 0, false]);
});

test("it comes in clean, for the kinds that are on, an email only with a deal, and every step can be repeated", async () => {
  await addSource("s1", { activityKinds: ALL });
  const tool = fakeConnector(crm());
  expect((await sync(tool, { twice: true })).status).toBe("ok");
  expect(await stored()).toEqual(OWN);
  expect(await copies()).toBe(3);
  expect(await marks()).toEqual({ "activity_note:text": "all", "activity_email:text": "all" });
  expect(await db.select({ at: activities.happenedAt, until: activityText.expiresAt }).from(activityText).innerJoin(activities, eq(activities.id, activityText.activityId)).then((rows) => rows.map(({ at, until }) => (until.getTime() - at.getTime()) / 86_400_000))).toEqual([180, 180, 180]);
  // The next sync asks only for what changed, and a changed text takes the place of the old one.
  const next = fakeConnector(crm({ texts: { ...TEXTS, "note:1": "They need SSO and an audit log." }, activity: [activity(1, { externalId: "note:1", kind: "note", changedAt: later(1).toISOString() })] }));
  await sync(next, { now: later(1), twice: true });
  expect(next.reads.find((one) => one.action === "activity_note.page")).toMatchObject({ texts: true, since: expect.any(String) });
  expect(await stored()).toEqual({ ...OWN, "note:1": "They need SSO and an audit log." });
  expect(await copies()).toBe(3);
});

test("turned on later, it brings the texts of what is here already, once", async () => {
  await addSource("s1", { activityKinds: ["note", "email"] });
  await sync(crm());
  await choose(["note", "email", "note_text"]);
  const tool = fakeConnector(crm());
  await sync(tool, { now: later(1), only: "activity" });
  expect(await stored()).toEqual({ "note:1": OWN["note:1"], "note:2": OWN["note:2"] });
  expect(tool.reads.filter(({ action }) => action.startsWith("activity_")).map(({ action, since, texts }) => [action, since === null, texts ?? false])).toEqual([["activity_email.page", false, false], ["activity_note.page", true, true]]);
  const next = fakeConnector(crm());
  await sync(next, { now: later(2), only: "activity" });
  expect(next.reads.filter(({ action }) => action.startsWith("activity_")).map(({ since }) => since === null)).toEqual([false, false]);
});

test("a sync that stopped halfway goes on, and all texts are there in the end", async () => {
  await addSource("s1", { activityKinds: ALL });
  const script = crm({ pageSize: 1 });
  const { steps } = await sync(crm({ pageSize: 1, activity: [] }));
  await syncUntil(steps.length - 1, script, { now: later(1) });
  expect((await sync(script, { now: later(2) })).status).toBe("ok");
  expect(await stored()).toEqual(OWN);
  expect(await marks()).toEqual({ "activity_note:text": "all", "activity_email:text": "all" });
});

test("turned on while a sync runs, another one starts right after it, and only one", async () => {
  await addSource("s1", { activityKinds: ["note"] });
  const { env: using, started } = noted();
  await sync({ ...crm(), before: async ({ action }) => { if (action === "activity_note.page") await choose(["note", "note_text"]); } }, { using });
  expect(started).toMatchObject([{ sourceId: "s1", only: "activity" }]);
  await runSync(using, started[0]!, { run: async (_name, work) => work(), sleep: async () => {} }, fakeConnector(crm()).open, () => later(0, 5));
  expect(await stored()).toEqual({ "note:1": OWN["note:1"], "note:2": OWN["note:2"] });
  expect(started).toHaveLength(1);
});

test("turning a kind off deletes its texts and their copies, and the record that something took place stays", async () => {
  await addSource("s1", { activityKinds: ALL });
  await sync(crm());
  await choose(["note", "email", "email_text"]);
  await sync(crm(), { now: later(0, 30), only: "activity", twice: true });
  expect(await stored()).toEqual({ "email:3": OWN["email:3"] });
  expect([await count("activities"), await copies()]).toEqual([4, 1]);
  expect(await marks()).toEqual({ "activity_email:text": "all" });
  // The whole kind, and then on again.
  await choose(["note"]);
  await sync(crm(), { now: later(0, 60), only: "activity" });
  expect([await count("activity_text"), await copies(), await count("activities")]).toEqual([0, 0, 2]);
  await choose(ALL);
  await sync(crm(), { now: later(0, 90), only: "activity" });
  expect(await stored()).toEqual(OWN);
});

test("a key that may not read them: the records come in, the page names what is missing, and once it may, all come in", async () => {
  await addSource("s1", { activityKinds: ALL });
  await sync(crm({ texts: "refused" }), { twice: true });
  expect([await count("activities"), await count("activity_text")]).toEqual([4, 0]);
  expect((await sourceOf()).missingRights).toEqual(["text_email", "text_note"]);
  // By day nothing changed, which doesn't mean that nothing is missing.
  const quiet = { ...crm({ texts: "refused" }), activity: [] };
  await sync(quiet, { now: later(0, 240), only: "activity" });
  expect((await sourceOf()).missingRights).toEqual(["text_email", "text_note"]);
  await sync(crm(), { now: later(1) });
  expect(await stored()).toEqual(OWN);
  expect((await sourceOf()).missingRights).toBeNull();
  // Texts that are here stay when the key loses the right.
  await sync(crm({ texts: "refused" }), { now: later(2) });
  expect(await stored()).toEqual(OWN);
});

test("what someone wrote who was forgotten stays away, also beside others and when it happens during the sync", async () => {
  await addSource("s1", { activityKinds: ALL });
  const shared = crm({ activity: [activity(1, { externalId: "note:1", kind: "note", contactExternalIds: ["p1", "p2"] }), activity(2, { externalId: "note:2", kind: "note", contactExternalIds: ["p2"] })] });
  const list = async (table: "contacts" | "activity_text", ref: string) => void await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "hubspot", table, ref)]));
  await list("contacts", "p1");
  await sync(shared);
  expect([await stored(), await count("activities")]).toEqual([{ "note:2": OWN["note:2"] }, 2]);
  await list("activity_text", "note:2");
  await sync(shared, { now: later(1), twice: true });
  expect(await stored()).toEqual({});
});

test("a big CRM with long texts stays inside what the database takes in one go", async () => {
  await addSource("s1", { activityKinds: ALL });
  const { using, most } = measured();
  const many = range(250, (n) => activity(n, { externalId: `note:${n}`, kind: "note" }));
  await sync(crm({ pageSize: 200, activity: many, texts: Object.fromEntries(many.map(({ externalId }) => [externalId, `é${"word ".repeat(2_000)}`])) }), { using });
  expect(await count("activity_text")).toBe(250);
  expect(most.valueBytes).toBeLessThan(2_000_000);
  expect(most.bound).toBeLessThanOrEqual(100);
  expect(await copies()).toBe(250);
}, 60_000);

test("if the search can't be reached, the records are in all the same, and the night adds the copies", async () => {
  await addSource("s1", { activityKinds: ALL });
  const down = { prepare: () => { throw new Error("down"); }, batch: () => { throw new Error("down"); } };
  const { runId, status } = await sync(crm(), { using: { ...env, SEARCH: down } as unknown as Env });
  expect([status, (await runOf(runId)).errorPlain, await stored(), await copies()]).toEqual(["ok", null, OWN, 0]);
  await crmText.tidy(env);
  expect(await copies()).toBe(3);
});

test("a night that couldn't delete them puts the red note on Home, as for transcripts", async () => {
  await db.insert(jobs).values([{ id: "j1", name: "expire_transcripts", failuresInARow: 0 }, { id: "j2", name: "expire_crm_texts", failuresInARow: 1 }]);
  await checkAlerts(env, db, later(1));
  expect(await count("alerts", "kind = 'transcripts_not_deleted' AND closed_at IS NULL")).toBe(1);
});

test("the nightly job deletes what has run out and what was turned off, with their copies", async () => {
  expect(coreJobs.find(({ name }) => name === "expire_crm_texts")!.schedule).toEqual(coreJobs.find(({ name }) => name === "expire_transcripts")!.schedule);
  await addSource("s1", { activityKinds: ALL });
  await sync(crm());
  await db.update(activities).set({ happenedAt: later(-181) }).where(eq(activities.externalId, "note:1"));
  await choose(["note", "email", "note_text"]);
  await runDueJobs(noted().env, new Date("2027-01-13T05:30:00Z")); // 0:30 in New York
  expect([await stored(), await copies()]).toEqual([{ "note:2": OWN["note:2"] }, 1]);
});
