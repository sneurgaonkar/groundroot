// What customers pay, from Stripe and from files, through the real sync and into the table of months.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { csvFixture } from "../connectors/csv/fixture.ts";
import { load } from "../connectors/csv/store.ts";
import { openConnector } from "../connectors/index.ts";
import { customer, invoice, onStripe, seconds, settings, subscription, world } from "../connectors/stripe/test-fake.ts";
import type { InvoiceRecord, SourceRow, SubscriptionRecord, TableObject } from "../connectors/types.ts";
import { companies } from "../db/schema.ts";
import { addWorkspace } from "../connectors/test-helpers.ts";
import { db } from "../ops/test-helpers.ts";
import { addMonths, monthsFrom } from "./revenue.ts";
import { addSource, count, runOf, sync } from "./test-kit.ts";

beforeEach(async () => {
  await addWorkspace({ currency: "USD", timeZone: "America/New_York" });
  await addSource("s1", { kind: "stripe", label: "Stripe" });
  await addSource("crm");
  await db.insert(companies).values({ id: "brightwave", sourceId: "crm", externalId: "1", updatedAt: new Date(0), name: "Brightwave", domain: "brightwave.example" });
});
afterEach(() => void vi.restoreAllMocks());

const on = (day: string) => new Date(`${day}T08:00:00Z`);
const sub = (id: string, more: Partial<SubscriptionRecord> = {}): SubscriptionRecord => ({
  externalId: id, customerRef: "cus_1", email: "billing@brightwave.example", product: "Team plan", status: "active", monthlyAmount: 10_000, currency: "USD", startedOn: "2026-09-15", paysFrom: "2026-09-15", renewsOn: "2027-02-15", endedOn: null, ...more,
});
const bill = (id: string, more: Partial<InvoiceRecord> = {}): InvoiceRecord => ({ externalId: id, customerRef: "cus_1", email: "billing@brightwave.example", month: "2026-12", currency: "USD", billed: 5_000, paid: 5_000, ...more });
const rows = async (what = "mrr:*") => (await env.DB.prepare("SELECT month, recurring, billed, paid, currency, company_id AS company, customer_ref AS ref FROM revenue_months WHERE external_id GLOB ?1 ORDER BY month, external_id").bind(what).all<{ month: string; recurring: number; billed: number; paid: number; currency: string; company: string | null; ref: string }>()).results;
const recurring = async (what?: string) => (await rows(what)).map(({ month, recurring: amount }) => [month.slice(2), amount]);

test("months are counted over the turn of a year, both ways", () => {
  expect([addMonths("2026-12", 1), addMonths("2027-01", -1), addMonths("2027-03", -36), addMonths("2026-06", 0)]).toEqual(["2027-01", "2026-12", "2024-03", "2026-06"]);
  expect([monthsFrom("2026-11", "2027-02").length, monthsFrom("2027-02", "2027-01")]).toEqual([4, []]);
});

describe("what a subscription brought", () => {
  test("from the month it started until now, for the company with that address", async () => {
    await sync({ subscriptions: [sub("a")] }, { now: on("2027-01-12") });
    expect(await rows()).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].map((month) => ({ month, recurring: 10_000, billed: 0, paid: 0, currency: "USD", company: "brightwave", ref: "cus_1" })));
    expect(JSON.stringify((await env.DB.prepare("SELECT * FROM subscriptions").all()).results)).not.toContain("billing@");
  });

  test("another amount counts from the month we see it, and a month that is over keeps its own", async () => {
    await sync({ subscriptions: [sub("a")] }, { now: on("2026-12-20") });
    await sync({ subscriptions: [sub("a", { monthlyAmount: 12_000 })] }, { now: on("2026-12-31") });
    // The last look of the old month came before its end, so the first one after it sets it right. From then on it stays.
    await sync({ subscriptions: [sub("a", { monthlyAmount: 15_000 })] }, { now: on("2027-01-02") });
    await sync({ subscriptions: [sub("a", { monthlyAmount: 9_000 })] }, { now: on("2027-01-20") });
    expect(await recurring()).toEqual([["26-09", 10_000], ["26-10", 10_000], ["26-11", 10_000], ["26-12", 15_000], ["27-01", 9_000]]);
  });

  test("the month is over at midnight of the workspace", async () => {
    await sync({ subscriptions: [sub("a")] }, { now: new Date("2027-01-01T04:30:00Z") });
    expect((await recurring()).at(-1)).toEqual(["26-12", 10_000]);
    await sync({ subscriptions: [sub("a", { monthlyAmount: 11_000 })] }, { now: new Date("2027-01-01T05:30:00Z") });
    expect((await recurring()).slice(-2)).toEqual([["26-12", 11_000], ["27-01", 11_000]]);
  });

  test("one that ended brings nothing at the end of that month, and one that will end still does", async () => {
    await sync({ subscriptions: [sub("a", { status: "ended", endedOn: "2026-11-20", renewsOn: null }), sub("b", { endedOn: "2027-03-15", renewsOn: null })] }, { now: on("2027-01-12") });
    expect(await recurring("mrr:a:*")).toEqual([["26-09", 10_000], ["26-10", 10_000]]);
    expect(await recurring("mrr:b:*")).toHaveLength(5);
    await sync({ subscriptions: [sub("a", { status: "ended", endedOn: "2026-10-20", renewsOn: null }), sub("b")] }, { now: on("2027-01-13") });
    expect(await recurring("mrr:a:*")).toEqual([["26-09", 10_000]]);
  });

  test("a trial brings nothing, and what follows it does, from its own day", async () => {
    await sync({ subscriptions: [sub("a", { status: "trial", paysFrom: null })] }, { now: on("2026-10-12") });
    expect(await recurring()).toEqual([]);
    await sync({ subscriptions: [sub("a", { paysFrom: "2026-10-20" })] }, { now: on("2026-12-12") });
    expect(await recurring()).toEqual([["26-10", 10_000], ["26-11", 10_000], ["26-12", 10_000]]);
  });

  test("nothing counts while it is paused, and those months stay empty when it goes on", async () => {
    await sync({ subscriptions: [sub("a")] }, { now: on("2026-10-12") });
    await sync({ subscriptions: [sub("a", { status: "paused" })] }, { now: on("2026-11-12") });
    await sync({ subscriptions: [sub("a", { status: "paused" })] }, { now: on("2026-12-12") });
    await sync({ subscriptions: [sub("a")] }, { now: on("2027-01-12") });
    await sync({ subscriptions: [sub("a")] }, { now: on("2027-01-13") });
    expect(await recurring()).toEqual([["26-09", 10_000], ["26-10", 10_000], ["27-01", 10_000]]);
  });

  test("months that no sync saw are filled, and one that started long ago is followed for three years", async () => {
    await sync({ subscriptions: [sub("a"), sub("old", { startedOn: "2019-01-01", paysFrom: "2019-01-01" })] }, { now: on("2026-10-12") });
    await sync({ subscriptions: [sub("a"), sub("old", { startedOn: "2019-01-01", paysFrom: "2019-01-01" })] }, { now: on("2027-01-12") });
    expect(await recurring("mrr:a:*")).toHaveLength(5);
    const long = await recurring("mrr:old:*");
    expect([long[0], long.length]).toEqual([["23-11", 10_000], 39]);
  });

  test("another start moves its months, and only its own", async () => {
    await sync({ subscriptions: [sub("a"), sub("a:2")] }, { now: on("2026-11-12") });
    await sync({ subscriptions: [sub("a", { startedOn: "2026-10-02", paysFrom: "2026-10-02" }), sub("a:2")] }, { now: on("2026-11-13") });
    expect([await recurring("mrr:a:2026*"), await recurring("mrr:a:2:2026*")].map((all) => all.length)).toEqual([2, 3]);
    await sync({ subscriptions: [sub("a", { startedOn: "2026-08-02", paysFrom: "2026-08-02" }), sub("a:2")] }, { now: on("2026-11-14") });
    expect(await recurring("mrr:a:2026*")).toHaveLength(4);
  });

  test("the company can become known later, for the past too", async () => {
    await sync({ subscriptions: [sub("a", { email: "me@fernhill.example" })] }, { now: on("2026-11-12") });
    expect((await rows()).map(({ company }) => company)).toEqual([null, null, null]);
    await db.insert(companies).values({ id: "fernhill", sourceId: "crm", externalId: "2", updatedAt: new Date(0), name: "Fernhill", domain: "fernhill.example" });
    await sync({ subscriptions: [sub("a", { email: "me@fernhill.example" })] }, { now: on("2027-01-12") });
    expect(new Set((await rows()).map(({ company }) => company))).toEqual(new Set(["fernhill"]));
  });

  test("one that is gone at the tool takes its months along, and leaves the invoices", async () => {
    await sync({ subscriptions: [sub("a"), sub("b")], invoices: [bill("i1")] }, { now: on("2027-01-12") });
    await sync({ subscriptions: [sub("b")], invoices: [bill("i1")] }, { now: on("2027-01-13") });
    expect([await count("subscriptions"), await count("revenue_months", "external_id GLOB 'mrr:a:*'"), await count("revenue_months", "external_id GLOB 'mrr:b:*'"), await count("revenue_months", "external_id GLOB 'inv:*'")]).toEqual([1, 0, 5, 1]);
  });

  test("a step that runs twice, and the same night again, leave the same rows", async () => {
    const script = { subscriptions: [sub("a"), sub("b", { currency: "CAD" })], invoices: [bill("i1"), bill("i2")] };
    await sync(script, { now: on("2027-01-12"), twice: true });
    const before = [await rows("*"), await count("subscriptions")];
    await sync(script, { now: on("2027-01-12") });
    expect([await rows("*"), await count("subscriptions")]).toEqual(before);
  });
});

describe("invoices", () => {
  test("each is a row of its own, and one that was taken back goes", async () => {
    await sync({ invoices: [bill("i1"), bill("i2", { paid: 0 })] }, { now: on("2027-01-12") });
    await sync({ invoices: [bill("i2", { paid: 2_000 })] }, { now: on("2027-01-13") });
    expect(await rows("inv:*")).toEqual([{ month: "2026-12", recurring: 0, billed: 5_000, paid: 2_000, currency: "USD", company: "brightwave", ref: "cus_1" }]);
  });

  test("one older than three years stays when it isn't read any more", async () => {
    await sync({ invoices: [bill("i1", { month: "2024-01" }), bill("i2")] }, { now: on("2026-12-12") });
    await sync({ invoices: [bill("i2")] }, { now: on("2027-01-12") });
    expect(await count("revenue_months")).toBe(2);
  });

  test("without an address, the company is the one of the customer's subscription", async () => {
    await sync({ subscriptions: [sub("a")], invoices: [bill("i1", { email: null }), bill("i2", { email: null, customerRef: "cus_9" })] }, { now: on("2027-01-12") });
    expect((await rows("inv:*")).map(({ company }) => company)).toEqual(["brightwave", null]);
  });

  test("an address in place of a customer's ID is kept only as a fingerprint", async () => {
    await sync({ subscriptions: [sub("a", { customerRef: "Maya@Brightwave.example" })], invoices: [bill("i1", { customerRef: "maya@brightwave.example" })] }, { now: on("2027-01-12") });
    const refs = new Set((await rows("*")).map(({ ref }) => ref));
    expect(refs.size).toBe(1);
    expect([...refs][0]).not.toContain("@");
  });
});

test("Stripe from end to end: two customers, three states and a currency of its own", async () => {
  await addSource("stripe", { kind: "stripe" }, settings);
  onStripe(world({
    customers: [customer("cus_brightwave"), customer("cus_fernhill", null)],
    subscriptions: [subscription("sub_1"), subscription("sub_2", { customer: "cus_fernhill", currency: "cad", status: "canceled", ended_at: seconds("2026-12-05T15:00:00Z"), items: [{ price: { ...(subscription("x").items as any).data[0].price, currency: "cad" }, quantity: 2, discounts: [] }] })],
    invoices: [invoice("in_1"), invoice("in_2", { customer: "cus_fernhill", customer_email: null, currency: "cad" })],
  }));
  const ran = await sync({ open: openConnector, reads: [] }, { id: "stripe", now: on("2027-01-12") });
  expect(await runOf(ran.runId)).toMatchObject({ status: "ok", rowsIn: 4, rowsSkipped: 0 });
  expect((await recurring("mrr:sub_1:*")).length).toBe(11);
  expect((await rows("mrr:sub_2:*")).at(-1)).toMatchObject({ month: "2026-11", recurring: 10_000, currency: "CAD", company: null });
  expect((await rows("inv:*")).map(({ currency, billed, company }) => [currency, billed, company])).toEqual([["USD", 10_000, "brightwave"], ["CAD", 10_000, null]]);
});

// --- Files ---

const NOW = on("2027-01-12");
const fromFile = async (object: TableObject, lines: string[], into?: SourceRow, fixed?: Record<string, string>) => {
  const { source, fileId } = await csvFixture("billing_files", object, lines.join("\n"), NOW, fixed, into);
  const ran = await sync({ open: openConnector, reads: [] }, { id: source.id, now: NOW });
  return { source, left: (await load(env, source.id, fileId, "rejected")).rows, ran: await runOf(ran.runId) };
};

test("a file of subscriptions, as Stripe's own export names its columns", async () => {
  const { left, ran } = await fromFile("subscriptions", [
    "id,Customer ID,Customer Email,Plan,Quantity,Currency,Interval,Amount,Status,Start Date (UTC),Current Period End (UTC),Ended At (UTC)",
    "s1,c1,billing@brightwave.example,Team,1,usd,month,100.00,active,2026-11-02 10:00,2027-02-02 10:00,", "s2,c2,,Team,1,usd,year,1200.00,canceled,2026-10-02 10:00,,2026-12-10 09:00", "s3,c3,,Team,1,eur,3 months,300.00,past_due,2026-12-02 10:00,2027-03-02 10:00,",
    "s4,c4,,Team,1,usd,month,100.00,trialing,2027-01-02 10:00,2027-02-02 10:00,", "s5,c5,,Team,1,usd,month,100.00,incomplete_expired,2027-01-02 10:00,,", "s6,c6,,Team,1,usd,fortnight,100.00,active,2027-01-02 10:00,,", "s7,c7,,Team,1,usd,month,100.00,canceled,2026-10-02 10:00,,",
  ]);
  expect((await env.DB.prepare("SELECT external_id AS id, status, monthly_amount AS amount, currency, company_id AS company, renews_on AS renews, ended_on AS ended FROM subscriptions ORDER BY external_id").all()).results).toEqual([
    { id: "s1", status: "active", amount: 10_000, currency: "USD", company: "brightwave", renews: "2027-02-02", ended: null }, { id: "s2", status: "ended", amount: 10_000, currency: "USD", company: null, renews: null, ended: "2026-12-10" },
    { id: "s3", status: "late", amount: 10_000, currency: "EUR", company: null, renews: "2027-03-02", ended: null }, { id: "s4", status: "trial", amount: 10_000, currency: "USD", company: null, renews: "2027-02-02", ended: null },
  ]);
  expect(left.map(({ ref, why }) => `${ref} ${why}`)).toEqual([
    "Row 7 Billed every: we couldn't read how often this is paid. Use Month, Quarter or Year.", "Row 8 Ended on: this subscription ended, but nothing says when.", "Row 6 Status: this subscription never began, so the row was left out.",
  ]);
  expect(ran).toMatchObject({ rowsIn: 4, rowsSkipped: 2 });
  expect(await recurring("mrr:s2:*")).toEqual([["26-10", 10_000], ["26-11", 10_000]]);
});

test("a file of invoices beside it, with and without a paid amount", async () => {
  const { source } = await fromFile("subscriptions", ["Subscription ID,Customer ID,Customer email,Amount,Billed every,Started on", "s1,c1,billing@brightwave.example,$50.00,Month,2026-11-02"]);
  const { left } = await fromFile("invoices", [
    "Invoice ID,Customer ID,Invoice date,Net amount,Paid amount,Status", "i1,c1,2026-11-02,100.00,119.00,Paid", "i2,c1,2026-12-02,100.00,,Open", "i3,c1,2026-12-03,100.00,,Paid", "i4,c1,2026-12-04,100.00,,Draft", "i5,c1,2026-12-05,-20.00,,Paid", "i6,c1,2026-12-06,100.00,,",
  ], source);
  expect((await rows("inv:*")).map(({ month, billed, paid, company }) => [month, billed, paid, company])).toEqual([["2026-11", 10_000, 10_000, "brightwave"], ["2026-12", 10_000, 0, "brightwave"], ["2026-12", 10_000, 10_000, "brightwave"], ["2026-12", -2_000, 0, "brightwave"]]);
  expect(left.map(({ ref }) => ref)).toEqual(["Row 7", "Row 5"]);
  expect(await recurring("mrr:s1:*")).toHaveLength(3);
});
