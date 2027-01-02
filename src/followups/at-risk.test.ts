import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { dealsAtRisk } from "../../sample/deal-people-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/index.ts";
import { findProposals } from "../cleanup/find.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { dealEvents, dealPeople, deals, facts, proposals, quotes, sources, utterances, workspace } from "../db/schema.ts";
import { addWorkspace, request } from "../ops/test-helpers.ts";
import { deal as crmDeal, company, type Script } from "../sync/fake-connector.ts";
import { addSource, later, sync } from "../sync/test-kit.ts";
import { listDealsAtRisk } from "./at-risk.ts";
import { add, addCall, addCompany, addDeal, addPerson, addTeam, addToCalendar, as, at, db, NOW } from "./test-kit.ts";
import { followupsRoutes } from "./routes.ts";

const look = async (role: "owner" | "editor" | "reader" = "owner", asked?: string) => listDealsAtRisk(await as(role), asked);
const reasons = async (id = "d-oak") => (await look()).deals.find((one) => one.id === id)?.reasons ?? [];
const kinds = async (id?: string) => (await reasons(id)).map(({ kind }) => kind);
let n = 0;
const happened = (dealId: string, field: "stage" | "close_date", when: string | Date, oldValue: string | null, newValue: string) =>
  db.insert(dealEvents).values({ id: `e${++n}`, sourceId: "crm", externalId: `e${n}`, dealId, field, oldValue, newValue, happenedAt: typeof when === "string" ? at(when) : when, origin: "crm" });
/** A deal that nothing is wrong with. */
async function addHealthy() {
  await addCompany("oak", { created: at("03-01 09:00"), deal: { closeDate: "2027-04-15" } });
  await addPerson("pine", "c-oak");
  await db.insert(dealPeople).values(["p-oak", "p-pine"].map((personId) => ({ id: `dp-${personId}`, dealId: "d-oak", personId, inCrm: true })));
  await add("meeting", "03-12 10:00", "oak");
}
/** Won deals that stayed in "Proposal" for so many days. */
async function addWon(days: number[], more = {}) {
  for (const [i, stay] of days.entries()) {
    const id = `won${++n}-${i}`, from = at("01-05 09:00");
    await addDeal(id, { stage: "Closed won", isOpen: false, isWon: true, createdOn: from, closedAt: at("02-20 09:00"), ...more });
    await happened(`d-${id}`, "stage", new Date(from.getTime() + stay * 86_400_000), "Proposal", "Closed won");
  }
}

describe("each reason", () => {
  beforeEach(async () => { await addTeam(); await addHealthy(); });

  test("a deal without any isn't listed", async () => {
    expect(await look()).toMatchObject({ open: 1, total: 0, deals: [], meetings: true, competitors: false });
  });
  test("no next meeting: one that was canceled or is over doesn't count, and one in a calendar does", async () => {
    await env.DB.prepare("DELETE FROM activities").run();
    expect(await reasons()).toEqual([{ kind: "no_meeting", day: null, times: null, stay: null, name: null, row: { in: "account", id: "deal-d-oak" } }]);
    await add("meeting", "03-12 10:00", "oak", { outcome: "Canceled" });
    await add("meeting", "03-09 10:00", "oak");
    expect(await kinds()).toEqual(["no_meeting"]);
    await addToCalendar("k1", "03-15 10:00", ["oak"], { companyId: "c-oak" });
    expect(await kinds()).toEqual([]);
  });
  test("without meetings to read, nobody says that none is booked", async () => {
    await env.DB.prepare("DELETE FROM activities").run();
    await db.update(sources).set({ activityKinds: ["email"] }).where(eq(sources.id, "crm"));
    await db.delete(sources).where(eq(sources.id, "cal"));
    expect(await look()).toMatchObject({ meetings: false, deals: [] });
  });
  test("one contact counts, and none at all is unknown", async () => {
    await db.delete(dealPeople).where(eq(dealPeople.personId, "p-pine"));
    await env.DB.prepare("UPDATE activities SET person_id = NULL").run();
    expect(await reasons()).toMatchObject([{ kind: "one_contact", row: { in: "account", id: "involved-d-oak" } }]);
    await db.delete(dealPeople);
    expect(await kinds()).toEqual([]);
  });
  test("a close date that moved to a later day twice, and not one that was set first or moved earlier", async () => {
    await happened("d-oak", "close_date", "03-01 09:00", null, "2027-03-20");
    await happened("d-oak", "close_date", "03-02 09:00", "2027-03-20", "2027-04-01");
    await happened("d-oak", "close_date", "03-03 09:00", "2027-04-01", "2027-03-25");
    expect(await kinds()).toEqual([]);
    await happened("d-oak", "close_date", "03-05 09:00", "2027-03-25", "2027-04-15");
    expect(await reasons()).toMatchObject([{ kind: "moved", times: 2, day: "2027-03-05", row: { id: `entry-e${n}` } }]);
  });
  test("longer in its stage than most won deals were, and only with enough of them", async () => {
    await addWon([2, 3, 4, 30]);
    expect(await kinds()).toEqual([]);
    await addWon([5], { pipelineId: null });
    // Nine days in the stage: longer than four of five.
    expect(await reasons()).toMatchObject([{ kind: "slow", stay: { days: 9, longerThan: 4, won: 5 }, row: { id: "deal-d-oak" } }]);
    await addWon([20, 20]);
    expect(await kinds()).toEqual([]);
  });
  test("a competitor that Brain knows and the customer named on a call that everyone agreed to", async () => {
    await db.insert(facts).values({ id: "f1", key: "competitor.brindlecrew", type: "competitor", statement: "Brindlecrew is one.", valueJson: { name: "Brindlecrew" }, status: "approved" } as never);
    const say = async (id: string, text: string, more = {}, isCustomer = true) => {
      await addCall(id, "03-05 10:00", { companyId: "c-oak", consentConfirmed: true, ...more });
      await db.insert(utterances).values({ id: `u-${id}`, callId: id, position: 1, speakerRef: "one", isCustomer, text } as never);
      await db.insert(quotes).values({ id: `q-${id}`, utteranceId: `u-${id}`, companyId: "c-oak", topic: "competitor", text });
    };
    await say("no", "We also looked at Brindlecrew.", { consentConfirmed: false });
    await say("ours", "Brindlecrew takes three months.", {}, false);
    await say("old", "We know Brindlecrew.", { startedAt: at("02-01 10:00") });
    await say("else", "We also looked at another tool.");
    expect(await look()).toMatchObject({ competitors: true, deals: [] });
    await say("yes", "We also looked at Brindlecrew.");
    expect(await reasons()).toMatchObject([{ kind: "competitor", name: "Brindlecrew", day: "2027-03-05", row: { in: "call", id: "yes" } }]);
    // Someone who may not read calls sees only what an owner cleared.
    await db.update(deals).set({ ownerId: "rea" });
    expect((await look("reader")).deals).toEqual([]);
    await db.update(quotes).set({ approvedForUse: true }).where(eq(quotes.id, "q-yes"));
    expect((await look("reader")).deals[0]!.reasons[0]).toMatchObject({ row: { in: "account", id: "quote-q-yes" } });
    // With two open deals we don't guess which one it was about.
    await addDeal("second", { companyId: "c-oak", createdOn: at("03-01 09:00") });
    expect(await kinds()).toEqual([]);
  });
});

describe("the same rules as in Clean-up", () => {
  test("both find the same passed close dates and the same deals without a change for 60 days", async () => {
    await addTeam();
    const old = new Date(NOW.getTime() - 60 * 86_400_000);
    await addCompany("today", { created: at("03-01 09:00"), deal: { closeDate: "2027-03-10" } });
    await addCompany("passed", { created: at("03-01 09:00"), deal: { closeDate: "2027-03-09" } });
    await addCompany("stale", { created: old, deal: { closeDate: "2027-06-01" } });
    await addCompany("fresh", { created: new Date(old.getTime() + 1), deal: { closeDate: "2027-06-01" } });
    await addCompany("both", { created: old, deal: { closeDate: "2027-03-01" } });
    await findProposals({ env, db, workspace: (await db.select().from(workspace))[0]!, now: NOW });
    const cleanUp = (await db.select().from(proposals)).filter(({ kind }) => kind === "stale_deal" || kind === "late_close_date").map(({ recordRef }) => recordRef).sort();
    const here = (await look()).deals.filter((one) => one.reasons.some(({ kind }) => kind === "stale" || kind === "late")).map(({ id }) => id).sort();
    expect(here).toEqual(["d-both", "d-passed", "d-stale"]);
    expect(cleanUp).toEqual(here);
  });
});

describe("who sees what", () => {
  test("each person sees their own deals, and only an owner sees more", async () => {
    await addTeam();
    for (const [name, owner] of [["harbor", "ed"], ["field", "rea"], ["lake", "zoe"], ["nobody", null]] as const) await addCompany(name, { owner });
    const names = async (...asked: Parameters<typeof look>) => (await look(...asked)).deals.map(({ id }) => id).sort();
    for (const asked of [undefined, "all", "zoe"]) expect(await names("editor", asked)).toEqual(["d-harbor"]);
    expect(await names("reader", "all")).toEqual(["d-field"]);
    expect(await names("owner")).toEqual(["d-field", "d-harbor", "d-lake", "d-nobody"]);
    expect(await names("owner", "zoe")).toEqual(["d-lake"]);
    expect(await look("editor")).toMatchObject({ people: null, deals: [{ owner: null }] });
    expect((await look("owner", "all")).deals.map(({ owner }) => owner).sort()).toEqual(["Ed Mock", "Rea Mock", "Zoe Mock", null]);
  });
  test("the route needs someone signed in", async () => {
    await addWorkspace();
    for (const [role, status] of [["owner", 200], ["editor", 200], ["reader", 200], [null, 401]] as const) expect((await request("GET", "/api/followups/at-risk", role, {}, env, followupsRoutes)).status).toBe(status);
  });
});

test("a reason that no longer holds is gone after the next sync", async () => {
  await addWorkspace();
  await addSource();
  const seen = async (now: Date) => (await listDealsAtRisk({ env, db, workspace: (await db.select().from(workspace))[0]!, now, person: { id: "person-owner", role: "owner", ipHash: "ip" } }, "all")).deals.map((one) => one.reasons.map(({ kind }) => kind));
  const crm = (closeDate: string): Script => ({ companies: [company(1)], deals: [crmDeal(1, { closeDate })] });
  await sync(crm("2027-01-11"));
  expect(await seen(later(0))).toEqual([["late"]]);
  await sync(crm("2027-03-01"), { now: later(1) });
  expect(await seen(later(1))).toEqual([]);
});

test("the sample matches its answer key, and every reason leads to a record", async () => {
  await addTeam();
  const { workspace: settings } = await as("owner"), now = new Date();
  await loadSample(env, settings, now, { actorId: "person-owner" });
  const today = localDay(now, settings.timeZone), key = dealsAtRisk(generateSample(today, settings.timeZone), today, now);
  const view = await listDealsAtRisk({ ...(await as("owner")), now }, "all");
  for (const kind of ["late", "competitor", "no_meeting", "one_contact", "moved", "slow", "stale"]) expect(key.some((one) => one.kinds.includes(kind)), kind).toBe(true);
  expect(view.open).toBeGreaterThan(view.total);
  const sorted = <T extends { deal: string }>(all: T[]) => all.sort((a, b) => (a.deal < b.deal ? -1 : 1));
  expect(sorted(view.deals.map(({ id, reasons: why }) => { const stay = why.find((one) => one.stay)?.stay; return { deal: id, kinds: why.map(({ kind }) => kind as string).sort(), ...(stay && { stay: [stay.longerThan, stay.won] }) }; }))).toEqual(sorted(key));
  expect(view.total).toBe(key.length);
  expect(view.deals.flatMap((one) => one.reasons).every(({ row }) => row !== null)).toBe(true);
  expect(() => API.dealsAtRisk.returns.parse(view)).not.toThrow();
});
