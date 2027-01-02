import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { CONTACTS, MORE_KEY, WRONG_KEY } from "../../sample/customers.ts";
import { generateSample, type SampleRows } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { LEFT, NO_RENEWAL_DATE } from "../../sample/revenue.ts";
import { API } from "../core/contract.ts";
import type { Role } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import { activities, companies, deals, followupMarks, quotes, revenueMonths, signups, sources, subscriptions, syncCursors, tickets, workspace } from "../db/schema.ts";
import { addDays, localDay } from "../core/dates.ts";
import { readCustomers, renewalsDue, type MetricsContext } from "../metrics/index.ts";
import { saysItGrows } from "../metrics/customers.ts";
import { readAccount } from "./account.ts";
import { listCustomers, readRenewalBrief } from "./customers.ts";

const db = openDb(env), zone = "America/New_York", NOW = new Date("2026-12-29T15:00:00Z"), TODAY = "2026-12-29";
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000), day = (days: number) => addDays(TODAY, days);
const open = async (more: Partial<typeof workspace.$inferInsert> = {}): Promise<MetricsContext> => {
  await db.delete(workspace);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: zone, ...more });
  return { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
};
const list = async (role: Role = "owner", ask: Parameters<typeof listCustomers>[1] = {}, more: Partial<typeof workspace.$inferInsert> = {}) => listCustomers({ ...(await open(more)), role }, ask);
const brief = async (id: string, role: Role = "owner") => readRenewalBrief({ ...(await open()), role }, id);

describe("the sample company", () => {
  let rows: SampleRows;
  beforeEach(async () => { await open(); await loadSample(env, { timeZone: zone }, NOW); rows = generateSample(TODAY, zone); });

  test("everyone who bought is there, and a customer without a date is listed as missing one", async () => {
    const won = rows.deals.filter((deal) => deal.isWon).map((deal) => deal.companyId!), paying = rows.subscriptions.filter((one) => one.status !== "ended").map((one) => one.companyId!);
    const wanted = new Set([...won, ...paying].filter((id) => !LEFT.includes(id)));
    const first = await list();
    expect([first.total, first.missing, first.passed]).toEqual([wanted.size, NO_RENEWAL_DATE.length, 0]);
    const missing = await list("owner", { show: "missing" });
    expect(missing.customers.map((one) => one.id).sort()).toEqual([...NO_RENEWAL_DATE].sort());
    for (const one of missing.customers) expect(one.renewal).toEqual({ state: "missing", on: null, inDays: null });
    // Page by page, each customer once.
    const all = [...first.customers, ...(await list("owner", { page: 2 })).customers];
    expect(new Set(all.map((one) => one.id))).toEqual(wanted);
    expect(all).toHaveLength(wanted.size);
  });

  test("the two lists have the planted customers, with the reasons worked out by hand", async () => {
    const { risk, more } = await list();
    const found = Object.fromEntries(risk.customers.map((one) => [one.id, one.reasons.map((reason) => reason.kind)]));
    for (const [n, kinds] of Object.entries(WRONG_KEY)) expect(found[`smp_company_0${n}`], n).toEqual([...kinds]);
    // Who was quiet, counted again from the rows.
    for (const one of risk.customers) {
      const last = [...rows.activities, ...rows.calls.map((call) => ({ ...call, happenedAt: call.startedAt }))].filter((row) => row.companyId === one.id && row.happenedAt <= NOW).map((row) => localDay(row.happenedAt, zone)).sort().at(-1) ?? "";
      const planted = CONTACTS.some(([n, days]) => one.id.endsWith(`0${n}`) && days < 60);
      expect(found[one.id]!.includes("quiet"), one.id).toBe(!planted && last <= day(-60));
    }
    expect(risk.customers.some((one) => one.reasons.some((reason) => reason.kind === "quiet"))).toBe(true);
    for (const one of risk.customers) expect(one.renewal.inDays! >= 0 && one.renewal.inDays! <= 90, one.id).toBe(true);
    expect(more.customers.map((one) => one.id).sort()).toEqual([...MORE_KEY].sort());
  });

  test("each line opens a record that is on the page it leads to", async () => {
    const { risk, more } = await list();
    const ctx = { ...(await open()), role: "owner" as const };
    for (const one of [...risk.customers, ...more.customers]) for (const reason of one.reasons) {
      const [, company, at] = /^\/m\/accounts\?company=([\w-]+)#(.+)$/.exec(reason.link)!;
      expect(company).toBe(one.id);
      if (at === "customer") continue;
      const account = (await readAccount(ctx, one.id))!;
      expect([...account.quotes, ...account.promises].map((quote) => `quote-${quote.id}`)).toContain(at);
    }
  });

  test("the brief for a customer at risk says nothing about selling more, and the other one does", async () => {
    const risky = await brief("smp_company_0181"), calm = await brief("smp_company_0182");
    expect([risky.more, risky.wrong.length]).toEqual([null, 1]);
    expect(risky.steps.join(" ")).not.toMatch(/more of|sell|upgrade|seats/i);
    expect(risky.steps[0]).toContain("problem they named");
    expect([calm.stage, calm.wrong, calm.more?.map((one) => one.kind)]).toEqual(["early", [], ["grows"]]);
    expect(calm.steps.at(-1)).toBe("Ask about what they said they need more of.");
    expect([risky.stage, risky.good[0]!.quote]).toEqual(["late", "The front desk wouldn't want to go back to the old sheet."]);
  });

  test("a reader sees no words from a call, and gets no brief", async () => {
    const words = JSON.stringify(await list("reader"));
    expect(words).not.toContain("reminders came late");
    expect(words).toContain("They named a problem on");
    expect(JSON.stringify(await list("reader", {}, { readersSeeTranscripts: true }))).toContain("reminders came late");
    expect(API.renewalBrief.access).toEqual(["owner", "editor"]);
  });
});

describe("made-up customers", () => {
  let n = 0;
  const add = (id: string, more: Partial<typeof companies.$inferInsert> = {}) => db.insert(companies).values({ id, sourceId: "crm", externalId: id, name: `Company ${id}`, ...more });
  const win = (companyId: string, closedAt: Date, more: Partial<typeof deals.$inferInsert> = {}) => db.insert(deals).values({ id: `d${++n}`, sourceId: "crm", externalId: `d${n}`, companyId, name: "First year", amount: 1_200_000, currency: "USD", stage: "Won", pipeline: "Sales", isOpen: false, isWon: true, createdOn: closedAt, closedAt, ...more } as typeof deals.$inferInsert);
  const pays = (companyId: string, more: Partial<typeof subscriptions.$inferInsert> = {}) => db.insert(subscriptions).values({ id: `s${++n}`, sourceId: "stripe", externalId: `s${n}`, customerRef: `c${n}`, companyId, product: "Team", status: "active", monthlyAmount: 10_000, currency: "USD", startedOn: day(-400), ...more });
  const say = (companyId: string, topic: string, text: string, saidOn: string, more: Partial<typeof quotes.$inferInsert> = {}) => db.insert(quotes).values({ id: `q${++n}`, companyId, topic, text, saidOn, ...more });
  const mail = (companyId: string, happenedAt: Date, subject = "Hello") => db.insert(activities).values({ id: `a${++n}`, sourceId: "crm", externalId: `a${n}`, kind: "email", direction: "out", happenedAt, companyId, subject });
  const wrongOf = async (id: string) => (await readCustomers(await open(), id)).customers[0]?.wrong.map((one) => one.kind) ?? null;
  const moreOf = async (id: string) => (await readCustomers(await open(), id)).customers[0]?.more.map((one) => one.kind) ?? null;
  beforeEach(async () => {
    const source = { route: "direct" as const, status: "connected" as const, allowedActions: [], lastOkAt: NOW };
    await db.insert(sources).values([{ ...source, id: "crm", kind: "hubspot", label: "HubSpot", activityKinds: ["email", "call", "meeting"] }, { ...source, id: "stripe", kind: "stripe", label: "Stripe" }, { ...source, id: "product", kind: "posthog", label: "PostHog" }, { ...source, id: "help", kind: "other_crm", label: "Help desk" }]);
    // A billing tool counts once it has a month, as each sync writes one.
    await db.insert(revenueMonths).values({ id: "month", externalId: "month", sourceId: "stripe", customerRef: "someone", month: "2026-12", currency: "USD", recurring: 100, billed: 0, paid: 0 });
    for (const kind of ["email", "call", "meeting"]) await db.insert(syncCursors).values({ id: `cur-${kind}`, sourceId: "crm", object: `activity_${kind}`, updatedThrough: NOW });
  });

  test("who is a customer: a won deal, a contract or a running subscription, and nobody who left", async () => {
    for (const id of ["won", "contract", "renews", "pays", "left", "trial", "lead"]) await add(id, id === "contract" ? { contractStartsOn: day(-500) } : id === "renews" ? { renewsOn: day(20) } : {});
    await win("won", ago(40)); await win("won", ago(300)); await win("left", ago(500)); await win("lead", ago(5), { deletedAt: new Date(0) });
    await pays("pays"); await pays("left", { status: "ended", endedOn: day(-3) }); await pays("trial", { status: "trial" });
    const { customers } = await readCustomers(await open());
    expect(Object.fromEntries(customers.map((one) => [one.id, one.since]))).toEqual({ won: day(-300), contract: day(-500), renews: null, pays: day(-400) });
  });

  test("a renewal date is never made up, not even from the end of a billing period", async () => {
    await add("a"); await pays("a", { renewsOn: day(12) });
    await add("b", { renewsOn: day(-3) }); await add("c", { renewsOn: day(0) });
    const found = await list();
    expect(Object.fromEntries(found.customers.map((one) => [one.id, one.renewal]))).toEqual({ a: { state: "missing", on: null, inDays: null }, b: { state: "passed", on: day(-3), inDays: -3 }, c: { state: "coming", on: TODAY, inDays: 0 } });
    expect(found.customers.map((one) => one.id)).toEqual(["c", "b", "a"]);
    await expect(brief("a")).rejects.toMatchObject({ code: "no_renewal" });
    await expect(brief("b")).rejects.toMatchObject({ code: "no_renewal" });
    await expect(brief("nobody")).rejects.toMatchObject({ code: "no_renewal" });
  });

  test("quiet: 60 days without contact, only where the tools can tell, and not for a new customer", async () => {
    await add("a"); await win("a", ago(200)); await mail("a", ago(59));
    expect(await wrongOf("a")).toEqual([]);
    await db.delete(activities); await mail("a", ago(60)); await mail("a", ago(2), "Automatic reply: Hello");
    expect(await wrongOf("a")).toEqual(["quiet"]);
    await add("new"); await win("new", ago(20));
    expect(await wrongOf("new")).toEqual([]);
    await add("shared", { domain: "gmail.com" }); await win("shared", ago(200));
    expect(await wrongOf("shared")).toEqual([]);
    await db.update(sources).set({ activityKinds: ["call"] });
    expect(await wrongOf("a")).toEqual([]);
    expect((await list()).contact.state).toBe("off");
  });

  test("an urgent ticket counts while it's open, and an empty table says nothing", async () => {
    await add("a"); await win("a", ago(20));
    expect(await wrongOf("a")).toEqual([]);
    const ticket = { sourceId: "help", companyId: "a", openedAt: ago(4) };
    await db.insert(tickets).values([{ ...ticket, id: "t1", externalId: "1", state: "closed", isUrgent: true }, { ...ticket, id: "t2", externalId: "2", state: "open", isUrgent: false }]);
    expect(await wrongOf("a")).toEqual([]);
    await db.insert(tickets).values({ ...ticket, id: "t3", externalId: "3", state: "waiting", isUrgent: true });
    expect(await wrongOf("a")).toEqual(["ticket"]);
  });

  test("words from calls: only since they bought, and only the newest 90 days", async () => {
    await add("a"); await win("a", ago(50));
    await say("a", "objection", "It's too slow.", day(-51));
    expect(await wrongOf("a")).toEqual([]);
    await say("a", "objection", "It's too slow.", day(-10)); await say("a", "competitor", "We looked at Pellorota.", day(-10));
    expect(await wrongOf("a")).toEqual(["complaint", "competitor"]);
    await add("b"); await win("b", ago(300)); await mail("b", ago(1)); await say("b", "missing feature", "It can't print.", day(-91));
    expect(await wrongOf("b")).toEqual([]);
  });

  test("a promise counts after two weeks, until someone ticks it off", async () => {
    await add("a"); await win("a", ago(50)); await say("a", "promise", "I'll send the guide.", day(-13));
    expect(await wrongOf("a")).toEqual([]);
    await say("a", "promise", "I'll ask about the export.", day(-14), { id: "old" });
    expect(await wrongOf("a")).toEqual(["promise"]);
    await db.insert(followupMarks).values({ id: "m", item: "promise:old", action: "done", userId: null } as typeof followupMarks.$inferInsert);
    expect(await wrongOf("a")).toEqual([]);
  });

  test("product use: nobody there for 30 days, or many new people", async () => {
    await add("a"); await win("a", ago(50));
    const person = (signedUpAt: Date, lastSeenAt: Date | null, more = {}) => db.insert(signups).values({ id: `g${++n}`, sourceId: "product", externalId: `g${n}`, companyId: "a", signedUpAt, lastSeenAt, stepsJson: {}, ...more });
    await person(ago(100), ago(30));
    expect(await wrongOf("a")).toEqual(["unused"]);
    expect((await list()).customers[0]!.use).toBe("0 of 1 person active in 4 weeks, the last one on Nov 29, 2026");
    await person(ago(10), ago(1)); await person(ago(10), ago(1)); await person(ago(10), ago(1), { leftOut: "staff" });
    expect([await wrongOf("a"), await moreOf("a")]).toEqual([[], []]);
    await person(ago(9), ago(1)); await person(ago(40), ago(1));
    expect(await moreOf("a")).toEqual(["people"]);
    await person(ago(41), ago(1));
    expect(await moreOf("a")).toEqual([]);
  });

  test("nobody with an open problem is called ready for more, whenever they renew", async () => {
    await add("a"); await win("a", ago(50)); await say("a", "timing", "We're opening a second site in May.", day(-5));
    expect((await list()).more.customers.map((one) => one.id)).toEqual(["a"]);
    await pays("a", { status: "late" });
    expect((await list()).more.total).toBe(0);
  });

  test("renewals that come near are found once for each mark, for automations", async () => {
    await add("a", { renewsOn: day(30) }); await add("b", { renewsOn: day(89) }); await add("c", { renewsOn: day(91) }); await add("d", { renewsOn: day(-60) });
    const { customers } = await readCustomers(await open());
    expect(renewalsDue(customers, day(-1), TODAY).map((one) => one.key)).toEqual([`renewal:a:${day(30)}:30`]);
    expect(renewalsDue(customers, day(-2), TODAY).map((one) => one.key)).toEqual([`renewal:a:${day(30)}:30`, `renewal:b:${day(89)}:90`]);
    expect(renewalsDue(customers, TODAY, TODAY)).toEqual([]);
  });
});

test.each([["We're opening a second site in May.", true], ["The new marketing team starts soon.", true], ["We expand into Canada.", true], ["Another region wants it too.", true], ["The team likes it.", false], ["We closed the second site.", false], ["There are no new offices.", false], ["I'm opening the app each morning.", false]])("%s grows: %s", (text, grows) => expect(saysItGrows(text)).toBe(grows));
