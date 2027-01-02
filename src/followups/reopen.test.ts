import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { reopenKey } from "../../sample/report-key.ts";
import { API } from "../core/contract.ts";
import type { Role } from "../core/http.ts";
import { auditEvents, calls, deals, facts, followupMarks, moduleSettings, optOuts, outputs, people, quotes, sources, utterances, workspace } from "../db/schema.ts";
import { dateNamed, featuresIn, readReopens } from "../metrics/reopen.ts";
import { request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { markFollowup, oldMarks, unmarkFollowup } from "./list.ts";
import { draftReopen, listReopens } from "./reopen.ts";
import { followupsRoutes } from "./routes.ts";
import { addCompany, addDeal, addLead, addTeam, as, db, NOW } from "./test-kit.ts";

const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const feature = (name: string, state: string, more: Partial<typeof facts.$inferInsert> = {}) => db.insert(facts).values({ id: `f-${name}-${state}`, key: `feature.${name.toLowerCase().replaceAll(" ", "_")}`, type: "feature", statement: `${name}.`, valueJson: { state }, sourceType: "person", sourceRef: "x", status: "approved", version: 1, ...more } as never);
/** A company whose deal was lost some days ago. */
const lose = (name: string, closeReason: string | null, days = 90, more: Partial<typeof deals.$inferInsert> = {}) => addCompany(name, { deal: { isOpen: false, closedAt: ago(days), createdOn: ago(days + 60), closeReason, amount: 900_000, currency: "USD", ...more } });
const list = async (role: Role = "owner") => API.reopens.returns.parse(await listReopens(await as(role)));
const names = async (role: Role = "owner") => (await list(role)).items.map((one) => one.deal.id.slice(2));
const quote = async (id: string, name: string, text: string, topic: string, more: Partial<typeof quotes.$inferInsert> = {}) => {
  await db.insert(calls).values({ id: `k-${id}`, sourceId: "crm", externalId: `k-${id}`, companyId: `c-${name}`, dealId: `d-${name}`, title: "Call", startedAt: ago(100), consentConfirmed: true });
  await db.insert(utterances).values({ id: `u-${id}`, callId: `k-${id}`, position: 1, speakerRef: "p", isCustomer: true, text });
  await db.insert(quotes).values({ id, utteranceId: `u-${id}`, callId: `k-${id}`, companyId: `c-${name}`, topic, text, ...more } as never);
};

describe("what a reason says", () => {
  test.each([
    ["Bad timing: ask again in December 2026", "2026-10-02", "2026-12-01"], ["Ask again in May", "2026-10-02", "2027-05-01"], ["Locked in until Mar 15, 2027", "2026-10-02", "2027-03-15"], ["Budget opens 2027-01-04.", "2026-10-02", "2027-01-04"],
    ["Back in Q2", "2026-10-02", "2027-04-01"], ["Q1 2027 at the earliest", "2026-10-02", "2027-01-01"], ["Not this year, maybe next year", "2026-10-02", "2027-01-01"], ["In six months", "2026-10-02", "2027-04-01"], ["Call in 3 weeks", "2026-10-02", "2026-10-23"],
    ["Signed with them in June 2025, free in June 2027", "2026-10-02", "2027-06-01"],
  ])("%s", (reason, lostOn, day) => expect(dateNamed(reason, lostOn)).toBe(day));
  test.each(["They may come back", "We march on", "Price", "Signed in June 2026", "February 31, 2027 is no day", "24 sites and 2027 people"])("no date: %s", (reason) => expect(dateNamed(reason, "2026-10-02")).toBeNull());

  const known = [{ name: "Shift trades", live: true }, { name: "Payroll", live: false }, { name: "Week view", live: true }];
  test.each([
    ["Missing feature: shift trades", "live"], ["No shift trade", "live"], ["Missing: shift trades and week view", "live"], ["missing feature: payroll", "unknown"], ["Missing feature: shift trades, payroll", "unknown"],
    ["Missing feature: shift trades and a phone app", "unknown"], ["Missing feature", "unknown"], ["Missing feature: single sign-on", "unknown"], ["Went with Ovelshift, they have payroll", "unknown"], ["Price", "other"], ["Bad timing", "other"],
  ])("%s: %s", (reason, state) => expect(featuresIn(reason, known).state).toBe(state));
});

describe("the list", () => {
  beforeEach(addTeam);

  test("a feature that is live now, and never one that isn't, whatever else changed", async () => {
    await feature("Shift trades", "live"); await feature("Payroll", "coming"); await feature("Reports", "live"); await feature("Booking", "live", { audience: "internal" });
    await feature("Reports", "coming", { id: "f-r2", key: "feature.reports_pilot", valueJson: { name: "Reports", state: "coming" }, audience: "internal" });
    await lose("trades", "Missing feature: shift trades");
    await lose("payroll", "Missing feature: payroll, ask again in February 2027"); await lose("sso", "Missing feature: single sign-on. Ask again in February 2027"); await lose("reports", "Missing feature: reports"); await lose("booking", "Missing feature: booking");
    for (let i = 0; i < 6; i++) await addLead(`hot${i}`, "03-09 10:00", { companyId: "c-payroll" });
    await addLead("old", "01-01 10:00", { companyId: "c-sso", createdOn: ago(200) });
    const found = await list();
    expect(found.items).toMatchObject([{ item: "reopen:d-trades", company: { name: "trades Clinic" }, deal: { value: "$9,000" }, reason: "Missing feature: shift trades", changes: [{ kind: "feature", says: "Shift trades is live now, as your Playbook says." }], owner: "Ed Mock" }]);
    expect(found.all).toEqual({ lost: 5, noReason: 0, notLive: 4, optedOut: 0 });
    await db.update(facts).set({ valueJson: { state: "live" } }).where(eq(facts.id, "f-Payroll-coming"));
    await db.update(deals).set({ closeReason: "Missing feature: payroll" }).where(eq(deals.id, "d-payroll"));
    expect((await names()).sort()).toEqual(["payroll", "trades"]);
  });

  test("a date that has come, and a company that got active again", async () => {
    await lose("past", "Bad timing: ask again in March 2027"); await lose("future", "Bad timing: ask again in April 2027"); await lose("price", "Price"); await lose("busy", "Price");
    for (let i = 0; i < 6; i++) await addLead(`hot${i}`, "03-09 10:00", { companyId: "c-busy" });
    await addLead("old", "01-01 10:00", { companyId: "c-price", createdOn: ago(200) });
    const { items } = await list();
    expect(items.map((one) => [one.deal.id, one.changes])).toEqual([
      ["d-busy", [{ kind: "active", says: "They got active again: 6 leads in 7 days. Nothing in the eight weeks before." }]], ["d-past", [{ kind: "date", says: "The time they named has come: Mar 1, 2027." }]],
    ]);
  });

  test("leaves out whoever asked for no contact, a deal lost less than 60 days ago, and a company with a newer deal", async () => {
    await feature("Shift trades", "live");
    const reason = "Missing feature: shift trades";
    for (const name of ["a", "b", "c", "d", "e", "f"]) await lose(name, reason, name === "b" ? 59 : name === "c" ? 60 : 200);
    await db.update(people).set({ optedOutAt: ago(10) }).where(eq(people.id, "p-a"));
    await db.insert(optOuts).values({ id: "o1", emailHash: "hash-d", origin: "results", optedOutAt: ago(5) });
    await addDeal("e2", { companyId: "c-e" });
    await addDeal("f2", { companyId: "c-f", isOpen: false, isWon: true, closedAt: ago(20) });
    await lose("old", reason, 900);
    await lose("gone", reason, 200, { deletedAt: ago(1) });
    expect(await names()).toEqual(["c"]);
    expect((await list()).all).toMatchObject({ lost: 3, optedOut: 2 });
    await db.update(sources).set({ status: "disconnected" });
    expect(await names()).toEqual([]);
  });

  test("without a reason, what they missed on a call stands in, and the last quote is there", async () => {
    await feature("Shift trades", "live"); await feature("Payroll", "coming");
    for (const name of ["one", "two", "three", "four"]) await lose(name, null);
    await quote("q1", "one", "We really need shift trades for the night staff.", "missing feature");
    await quote("q2", "two", "We need shift trades, and hours in payroll.", "missing feature");
    await quote("q3", "three", "I wish it had a phone app.", "missing feature");
    await quote("q4", "four", "It is too dear for us.", "price");
    const { items, all } = await list();
    expect(items).toMatchObject([{ deal: { id: "d-one" }, reason: null, reasonHidden: false, quote: { text: "We really need shift trades for the night staff.", on: "2026-11-30" } }]);
    expect(all).toMatchObject({ noReason: 4, notLive: 2 });
  });

  test("Done is for good until something else changes, Later comes back, and both can be taken back", async () => {
    await feature("Shift trades", "live");
    await lose("a", "Missing feature: shift trades"); await lose("b", "Bad timing: ask again in March 2027");
    const ctx = await as("owner");
    for (let i = 0; i < 2; i++) await markFollowup(ctx, "reopen:d-a", "done", null);
    await markFollowup(ctx, "reopen:d-b", "snooze", "2027-03-20");
    expect(await names()).toEqual([]);
    expect((await db.select().from(followupMarks)).map((one) => one.item).sort()).toEqual(["reopen:d-a", "reopen:d-b"]);
    const then = async (day: string) => (await listReopens(await as("owner", { now: new Date(`${day}T16:00:00Z`) }))).items.map((one) => one.deal.id);
    expect([await then("2027-03-19"), await then("2027-03-20")]).toEqual([[], ["d-b"]]);
    // Long after other marks are deleted, this one still counts. It goes with its deal.
    await oldMarks(db, new Date("2028-03-01T00:00:00Z"));
    expect(await then("2028-03-01")).toEqual(["d-b"]);
    await unmarkFollowup(ctx, "reopen:d-a");
    expect((await names()).sort()).toEqual(["a"]);
    await expect(markFollowup(ctx, "reopen:nothing", "done", null)).rejects.toMatchObject({ code: "followup_gone" });
    // A date that comes after the mark is news.
    await markFollowup(ctx, "reopen:d-a", "done", null);
    await db.update(deals).set({ closeReason: "Missing feature: shift trades" }).where(eq(deals.id, "d-b"));
    await db.update(followupMarks).set({ action: "done" });
    expect(await then("2027-04-02")).toEqual([]);
    await db.update(deals).set({ closeReason: "Ask again in April 2027" }).where(eq(deals.id, "d-b"));
    expect(await then("2027-04-02")).toEqual(["d-b"]);
    await db.delete(deals).where(eq(deals.id, "d-b"));
    await oldMarks(db, NOW);
    expect((await db.select().from(followupMarks)).map((one) => one.item)).toEqual(["reopen:d-a"]);
  });

  test("an editor sees and marks their own, and a reader no reason, no quote that isn't cleared and no buttons", async () => {
    await feature("Shift trades", "live");
    for (const name of ["ed", "rea", "zoe", "none"]) await lose(name, "Missing feature: shift trades", 90, { ownerId: name === "none" ? null : name });
    await quote("q1", "rea", "Dana would love shift trades.", "objection");
    expect((await names()).sort()).toEqual(["ed", "none", "rea", "zoe"]);
    expect(await names("editor")).toEqual(["ed"]);
    expect(await list("editor")).toMatchObject({ all: null, items: [{ owner: null }] });
    await expect(markFollowup(await as("editor"), "reopen:d-zoe", "done", null)).rejects.toMatchObject({ code: "followup_gone" });
    await expect(draftReopen(await as("editor"), "reopen:d-zoe")).rejects.toMatchObject({ code: "followup_gone" });
    expect(await list("reader")).toMatchObject({ canMark: false, items: [{ deal: { id: "d-rea" }, reason: null, reasonHidden: true, quote: null, changes: [{ kind: "feature" }] }] });
    await db.update(quotes).set({ approvedForUse: true });
    expect((await list("reader")).items[0]!.quote?.text).toBe("Dana would love shift trades.");
    await db.update(quotes).set({ approvedForUse: false });
    await db.update(workspace).set({ readersSeeTranscripts: true });
    expect((await list("reader")).items[0]).toMatchObject({ reason: "Missing feature: shift trades", reasonHidden: false, quote: { on: "2026-11-30" } });
    expect(API.reopens.returns.parse(await listReopens(await as("editor", { id: "person-new" })))).toMatchObject({ linked: false, items: [] });
  });

  test("a draft is our outline with what changed beside it, one for each deal, and holds no quote", async () => {
    await feature("Shift trades", "live");
    await lose("a", "Missing feature: shift trades");
    await quote("q1", "a", "We really need this for the night staff.", "objection");
    const ctx = await as("editor");
    const { id } = await draftReopen(ctx, "reopen:d-a");
    expect(await draftReopen(ctx, "reopen:d-a")).toEqual({ id });
    const rows = await db.select().from(outputs);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, module: "write", kind: "draft", status: "draft", subjectRef: "recipe:reopen-a-lost-deal", bodyJson: { notes: ["This is for a Clinic. They said no on Dec 10, 2026. The reason in your CRM: Missing feature: shift trades. What changed: Shift trades is live now, as your Playbook says."] } });
    expect(JSON.stringify(rows)).not.toContain("night staff");
    expect((await db.select().from(auditEvents)).map((one) => [one.action, one.targetId])).toContainEqual(["followup.draft", "d-a"]);
    await db.insert(moduleSettings).values({ id: "write", enabled: false });
    await expect(draftReopen(ctx, "reopen:d-a")).rejects.toMatchObject({ code: "module_off" });
  });

  test("who may ask, and what is refused", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      await feature("Shift trades", "live");
      await lose("a", "Missing feature: shift trades");
      const ask = async (method: string, path: string, role: (typeof ROLES_AND_NOBODY)[number], body?: object) => (await request(method, path, role, body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}, env, followupsRoutes)).status;
      for (const role of ROLES_AND_NOBODY) {
        expect(await ask("GET", "/api/followups/reopen", role)).toBe(role ? 200 : 401);
        expect(await ask("POST", "/api/followups/reopen/draft", role, { item: "reopen:d-a" })).toBe(role === null ? 401 : role === "reader" ? 403 : 200);
      }
      for (const item of ["reopen:", "reopen:a b", "other:d-a", ""]) expect(await ask("POST", "/api/followups/reopen/draft", "owner", { item })).toBe(400);
    } finally { vi.useRealTimers(); }
  });
});

test.each(["2026-12-29", "2027-03-10"])("the sample company on %s: the deals that its key names, and none that missed something else", async (today) => {
  const now = new Date(`${today}T16:00:00Z`), timeZone = "America/New_York";
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone });
  await loadSample(env, { timeZone }, now);
  const key = reopenKey(generateSample(today, timeZone), timeZone, today);
  const { items, lost, optedOut, sample } = await readReopens({ db, now, workspace: (await db.select().from(workspace))[0]! });
  const by = (kind: string) => items.filter((one) => one.changes.some((change) => change.kind === kind)).map((one) => one.deal.id).sort();
  expect([sample, lost, optedOut, by("feature"), by("date")]).toEqual([true, key.lost, key.optedOut.length, key.feature, key.date]);
  expect([key.feature.length > 0, key.date.length > 0, key.optedOut.length > 0, key.never.length > 0]).toEqual([true, true, true, true]);
  for (const id of [...key.never, ...key.optedOut]) expect(items.map((one) => one.deal.id)).not.toContain(id);
  for (const one of items) expect(one.changes.length).toBeGreaterThan(0);
});
