import { env } from "cloudflare:workers";
import { eq, like } from "drizzle-orm";
import { afterEach, describe, expect, test, vi } from "vitest";
import { STORIES } from "../../sample/answer-key.ts";
import { loadSample, removeSample } from "../../sample/load.ts";
import { sealSettings } from "../connectors/index.ts";
import { answerWith, json } from "../connectors/test-helpers.ts";
import { emailFingerprint, encryptText } from "../core/crypto.ts";
import type { Workspace } from "../core/module.ts";
import { companies, dealEvents, deals, people, pipelines, proposals, sources, stages, user, workspace } from "../db/schema.ts";
import { addWorkspace, contents, db, request } from "../ops/test-helpers.ts";
import { findProposals } from "./find.ts";
import { readCleanup } from "./read.ts";
import { cleanupRoutes } from "./routes.ts";
import { cleanupBody } from "./shapes.ts";

const NOW = new Date("2027-03-01T15:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const settings = async (): Promise<Workspace> => (await db.select().from(workspace))[0]!;
const find = async (now = NOW) => findProposals({ env, db, workspace: await settings(), now });
const read = async () => cleanupBody.parse(await readCleanup({ db, env, workspace: await settings(), now: NOW, role: "editor" }));
const found = async () => (await db.select().from(proposals).orderBy(proposals.kind, proposals.recordRef)).map(({ kind, recordRef }) => `${kind} ${recordRef}`);
const sort = async (ids: string[], as: "done" | "left_out" | "open") => (await request("POST", "/api/clean-up/proposals", "editor", { body: JSON.stringify({ ids, as }), headers: { "content-type": "application/json" } }, env, cleanupRoutes)).status;
afterEach(() => void vi.restoreAllMocks());

describe("the sample company", () => {
  test.each(["America/New_York", "America/Los_Angeles"])("gives exactly its 15 duplicate contacts and 10 stale deals in %s, and nothing changes", async (timeZone) => {
    await addWorkspace({ timeZone });
    await loadSample(env, { timeZone }, NOW);
    const sent = answerWith(() => json({}, 500));
    const { proposals: _none, ...before } = await contents();
    expect(await find()).toBe(25);
    const rows = await db.select().from(proposals);
    expect(rows.filter(({ kind }) => kind === "duplicate_contact").map(({ recordRef }) => recordRef.split(" ")[0]).sort()).toEqual(STORIES.duplicateContacts.personIds);
    expect(rows.filter(({ kind }) => kind === "stale_deal").map(({ recordRef }) => recordRef).sort()).toEqual(STORIES.staleDeals.dealIds);
    expect(rows).toHaveLength(25);
    const { proposals: _new, ...after } = await contents();
    expect(after).toEqual(before);
    expect(sent).toEqual([]);
    // Each pair shows the older record too, and the sample can't be written to.
    const body = await read();
    expect(body.open.filter(({ kind }) => kind === "duplicate_contact").every(({ records }) => records.length === 2 && records.every(({ name }) => name !== "A record that is gone"))).toBe(true);
    expect(body.open.every(({ sample, canChange }) => sample && !canChange)).toBe(true);
    expect(body.counts).toEqual([{ kind: "stale_deal", n: 10 }, { kind: "duplicate_contact", n: 15 }]);
    // They leave together with the sample.
    await removeSample(env, undefined);
    expect(await db.select().from(proposals)).toEqual([]);
  });
});

/** A connected CRM with a few records that are fine as they are. */
async function crm(values: Partial<typeof sources.$inferInsert> = {}) {
  await addWorkspace();
  await db.insert(user).values({ id: "person-editor", name: "Maya", email: "maya@quillmere.example", role: "editor" });
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Our CRM", status: "connected", allowedActions: [], ...values });
}
const deal = async (n: number, values: Partial<typeof deals.$inferInsert> = {}, quiet = 5) => {
  await db.insert(deals).values({ id: `deal-000${n}`, sourceId: "s1", externalId: `90${n}`, name: `Deal ${n}`, stage: "Contract sent", amount: 100_00 * n, currency: "USD", createdOn: daysAgo(200), closeDate: "2027-05-01", isOpen: true, isWon: false, ...values });
  await db.insert(dealEvents).values({ id: `event-000${n}`, sourceId: "s1", externalId: `e${n}`, dealId: `deal-000${n}`, field: "amount", oldValue: "1", newValue: "2", happenedAt: daysAgo(quiet), origin: "crm" });
};
const contact = async (n: number, name: string | null, email: string | null, companyId: string | null = null, values: Partial<typeof people.$inferInsert> = {}) =>
  void await db.insert(people).values({ id: `person-000${n}`, sourceId: "s1", externalId: `${n}`, name, companyId, emailHash: email && await emailFingerprint(env.ENCRYPTION_SECRET, email), emailEncrypted: email && await encryptText(env.ENCRYPTION_SECRET, `person:person-000${n}`, email), ...values });
const company = (n: number, domain: string | null) => db.insert(companies).values({ id: `company-000${n}`, sourceId: "s1", externalId: `7${n}`, name: `Company ${n}`, domain });

describe("the rules", () => {
  test("open deals: no change for 60 days, a close date that has passed, or none", async () => {
    await crm();
    await deal(1);
    await deal(2, {}, 59);
    await deal(3, {}, 60);
    await deal(4, { closeDate: "2027-02-28" });
    await deal(5, { closeDate: "2027-03-01" }); // today
    await deal(6, { closeDate: null });
    await deal(7, { closeDate: "2027-01-01" }, 90); // both, so only the stronger one
    await deal(8, { closeDate: "2027-01-01", isOpen: false, isWon: true }, 90);
    await deal(9, { deletedAt: daysAgo(1), closeDate: null }, 90);
    await find();
    expect(await found()).toEqual(["late_close_date deal-0004", "no_close_date deal-0006", "stale_deal deal-0003", "stale_deal deal-0007"]);
    const [row] = await db.select().from(proposals).where(eq(proposals.recordRef, "deal-0007"));
    expect(row).toMatchObject({ field: "closedate", oldValue: "2027-01-01", newValue: null, connectionId: "s1", recordKind: "deal", externalId: "907", targetTool: "hubspot", why: "Nothing on this open deal has changed since Dec 1, 2026. It was due to close on Jan 1, 2027." });
  });

  test("a stage that went back, when nearly every other deal goes the other way", async () => {
    await crm();
    const move = (id: string, dealId: string, oldValue: string, newValue: string, days: number) => db.insert(dealEvents).values({ id, sourceId: "s1", externalId: id, dealId, field: "stage", oldValue, newValue, happenedAt: daysAgo(days), origin: "crm" });
    for (let n = 1; n <= 9; n++) { await deal(n, { stage: "Proposal" }); await move(`up-${n}`, `deal-000${n}`, "Demo", "Proposal", 40); }
    await move("back-1", "deal-0001", "Proposal", "Demo", 3);
    await db.update(deals).set({ stage: "Demo" }).where(eq(deals.id, "deal-0001"));
    await find();
    expect(await found()).toEqual([]); // nine deals are too few to know the usual way
    await db.insert(deals).values({ id: "deal-0010", sourceId: "s1", externalId: "910", name: "Deal 10", stage: "Proposal", currency: "USD", createdOn: daysAgo(50), closeDate: "2027-05-01", isOpen: true, isWon: false });
    await move("up-10", "deal-0010", "Demo", "Proposal", 40);
    await find();
    expect(await db.select({ kind: proposals.kind, ref: proposals.recordRef, why: proposals.why }).from(proposals)).toEqual([{ kind: "stage_back", ref: "deal-0001", why: 'On Feb 26, 2027 it went from "Proposal" back to "Demo". Nearly every other deal goes the other way.' }]);
    expect((await read()).open[0]).toMatchObject({ canChange: false, old: null });
  });

  test("a new name for a stage asks nothing again, and neither does knowing it by its ID from now on", async () => {
    await crm();
    await deal(1, {}, 90);
    await find();
    const [first] = await db.select().from(proposals);
    expect(await sort([first!.id], "left_out")).toBe(200);
    // The version that knows stages by ID reads the same deal.
    await db.insert(pipelines).values({ id: "pl1", sourceId: "s1", externalId: "1", name: "Sales", position: 0 });
    await db.insert(stages).values({ id: "st1", sourceId: "s1", externalId: "11", pipelineId: "pl1", name: "Contract sent", position: 0, isOpen: true, isWon: false });
    await db.update(deals).set({ pipelineId: "pl1", stageId: "st1" });
    expect(await find()).toBe(0);
    await deal(2, { pipelineId: "pl1", stageId: "st1" }, 90);
    expect(await find()).toBe(1);
    const second = (await db.select().from(proposals)).find((one) => one.recordRef === "deal-0002")!;
    expect(await sort([second.id], "left_out")).toBe(200);
    await db.update(deals).set({ stage: "Paperwork" }).where(eq(deals.id, "deal-0002"));
    expect(await find()).toBe(0);
    expect((await db.select().from(proposals)).map(({ status }) => status)).toEqual(["dismissed", "dismissed"]);
  });

  test("a move to another pipeline is no way back", async () => {
    await crm();
    await db.insert(pipelines).values([1, 2].map((n) => ({ id: `pl${n}`, sourceId: "s1", externalId: `${n}`, name: `Pipeline ${n}`, position: n })));
    await db.insert(stages).values([["st1", "pl1", "Demo"], ["st2", "pl1", "Proposal"], ["st3", "pl2", "Demo"]].map(([id, pipelineId, name], i) => ({ id: id!, sourceId: "s1", externalId: id!, pipelineId: pipelineId!, name: name!, position: i, isOpen: true, isWon: false })));
    const move = (id: string, dealId: string, oldValue: string, newValue: string, days: number) => db.insert(dealEvents).values({ id, sourceId: "s1", externalId: id, dealId, field: "stage", oldValue, newValue, happenedAt: daysAgo(days), origin: "crm" });
    for (let n = 1; n <= 9; n++) { await deal(n, { stage: "Proposal", pipelineId: "pl1", stageId: "st2" }); await move(`up-${n}`, `deal-000${n}`, "Demo", "Proposal", 40); }
    for (const [id, pipelineId, stageId] of [["deal-0010", "pl1", "st2"], ["deal-0011", "pl1", "st1"], ["deal-0012", "pl2", "st3"]] as const) {
      await db.insert(deals).values({ id, sourceId: "s1", externalId: id, name: id, stage: stageId === "st2" ? "Proposal" : "Demo", pipelineId, stageId, currency: "USD", createdOn: daysAgo(50), closeDate: "2027-05-01", isOpen: true, isWon: false });
      if (stageId === "st2") await move("up-10", id, "Demo", "Proposal", 40);
      else await move(`back-${id}`, id, "Proposal", "Demo", 3);
    }
    await find();
    expect(await found()).toEqual(["stage_back deal-0011"]);
  });

  test("contacts with the same email, or the same full name at the same company", async () => {
    await crm();
    await company(1, "one.example");
    await company(2, "two.example");
    await contact(1, "Ada Quill", "ada@one.example", "company-0001");
    await contact(2, "A. Quill", "ADA@one.example", null);
    await contact(3, "ada  quill", "other@one.example", "company-0001"); // two spaces aren't the same name
    await contact(4, "ADA QUILL", "a.quill@one.example", "company-0001");
    await contact(5, "Ada Quill", "ada@two.example", "company-0002");
    await contact(6, "Bo", "bo@one.example", "company-0001");
    await contact(7, "Bo", "bo2@one.example", "company-0001"); // a first name says nothing
    await contact(8, null, null);
    await contact(9, null, null);
    await find();
    expect(await found()).toEqual(["duplicate_contact person-0002 person-0001", "duplicate_contact person-0004 person-0001"]);
  });

  test("companies with the same website, and a website we can be sure of", async () => {
    await crm();
    await company(1, "one.example");
    await company(2, "WWW.one.example");
    await company(3, null);
    await company(4, null);
    await company(5, "gmail.com");
    await company(6, "gmail.com");
    await company(7, null);
    await contact(1, "Ada Quill", "ada@three.example", "company-0003");
    await contact(2, "Bo Tern", "bo@Three.example", "company-0003");
    await contact(3, "Cy Wren", "cy@four.example", "company-0004"); // one contact isn't enough
    await contact(4, "Di Lark", "di@one.example", "company-0007");
    await contact(5, "Ed Rook", "ed@one.example", "company-0007"); // another company has it
    await find();
    expect(await found()).toEqual(["duplicate_company company-0002 company-0001", "no_domain company-0003"]);
    expect((await read()).open.find(({ kind }) => kind === "no_domain")).toMatchObject({ next: "three.example", canChange: false });
  });

  test("nothing about a tool that is disconnected", async () => {
    await crm({ status: "disconnected" });
    await deal(1, { closeDate: null });
    expect(await find()).toBe(0);
  });
});

describe("the same proposal", () => {
  test("isn't made twice, stays away once left out, and comes back when the record changes", async () => {
    await crm();
    await deal(1, {}, 90);
    expect([await find(), await find()]).toEqual([1, 0]);
    const [first] = await db.select().from(proposals);
    expect(await sort([first!.id], "left_out")).toBe(200);
    expect([await find(), (await read()).open.length]).toEqual([0, 0]);
    expect((await read()).sorted[0]).toMatchObject({ id: first!.id, state: "left_out", by: "Maya" });
    await db.update(deals).set({ amount: 5 });
    expect([await find(), (await read()).open.length]).toEqual([1, 1]);
    // Put back by hand, too.
    expect(await sort([first!.id], "open")).toBe(200);
    expect((await read()).open.map(({ id }) => id)).toContain(first!.id);
  });

  test("goes by itself when it is no longer true, and one that someone decided on stays", async () => {
    await crm();
    await deal(1, { closeDate: null });
    await deal(2, { closeDate: null });
    await find();
    await sort([(await db.select().from(proposals).where(eq(proposals.recordRef, "deal-0002")))[0]!.id], "done");
    await db.update(deals).set({ closeDate: "2027-06-01" });
    await find();
    expect((await db.select().from(proposals)).map(({ recordRef, status }) => [recordRef, status])).toEqual([["deal-0002", "applied"]]);
    const [done] = (await read()).sorted;
    expect(done).toMatchObject({ state: "done", canUndo: false });
  });

  test("a large account stays within what the database takes", async () => {
    await crm();
    await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO deals (id, source_id, external_id, name, stage, amount, currency, created_on, is_open, is_won) SELECT 'deal-' || i, 's1', i, 'Deal ' || i, 'Demo', i, 'USD', ${daysAgo(5).getTime()}, 1, 0 FROM n`).run();
    expect(await find()).toBe(2000);
    expect(await find()).toBe(0);
    const { open, counts } = await read();
    expect([open.length, counts, open[0]!.records[0]!.name]).toEqual([100, [{ kind: "no_close_date", n: 2000 }], "Deal 3000"]);
  });
});

describe("links to HubSpot", () => {
  const url = (address: string) => ({ results: [{ id: "1", properties: {}, url: `${address}/record/0-3/1` }] });
  async function linkWith(address: string) {
    await crm({ secretEncrypted: await sealSettings(env, "s1", { key: "made-up" }) });
    await deal(1, { closeDate: null });
    const sent = answerWith(() => json(url(address)));
    await find();
    await find();
    return { link: (await read()).open[0]!.records[0]!.link, sent };
  }
  test("are made from the account's own address, which is asked for once", async () => {
    const { link, sent } = await linkWith("https://app-na2.hubspot.com/contacts/1234567");
    expect(link).toBe("https://app-na2.hubspot.com/contacts/1234567/record/0-3/901");
    expect(sent).toHaveLength(1);
  });
  test.each(["https://app-na2.hubspot.com.evil.example/contacts/1", "http://app.hubspot.com/contacts/1", "javascript:alert(1)//app.hubspot.com/contacts/1", "https://app.hubspot.com/contacts/1x", "https://evil.example/https://app.hubspot.com/contacts/1"])("are left out for %s", async (address) => {
    expect((await linkWith(address)).link).toBe(null);
  });
  test("a HubSpot that doesn't answer stops nothing", async () => {
    await crm({ secretEncrypted: await sealSettings(env, "s1", { key: "made-up" }) });
    await deal(1, { closeDate: null });
    answerWith(() => json({}, 503));
    expect(await find()).toBe(1);
    expect((await env.DB.prepare("SELECT code FROM app_errors").all()).results).toEqual([{ code: "tool_unavailable" }]);
  });
});

test("no name and no address is saved with a proposal", async () => {
  await crm();
  await contact(1, "Ada Quill", "ada@one.example", null);
  await contact(2, "Ada Quill", "ada@one.example", null);
  await find();
  const rows = JSON.stringify(await db.select().from(proposals).where(like(proposals.kind, "duplicate%")));
  expect(rows).toContain("person-0002 person-0001");
  expect(rows).not.toMatch(/Quill|one\.example/i);
});
