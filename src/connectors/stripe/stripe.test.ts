import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../index.ts";
import { addWorkspace, context, db, json, source, timeOut } from "../test-helpers.ts";
import type { Page } from "../types.ts";
import { STRIPE_VERSION } from "./call.ts";
import { invoicesFrom, stripeConnector } from "./read.ts";
import { coupon, customer, invoice, KEY, onStripe, PLANTED_TEXT, price, refusal, seconds, settings, subscription, world, yearly, type Options, type World } from "./test-fake.ts";

beforeEach(() => addWorkspace({ currency: "USD", timeZone: "America/New_York" }));
afterEach(() => void vi.restoreAllMocks());

const NOW = new Date("2027-01-20T12:00:00Z");
const open = async () => openConnector(context, await source("stripe", "direct", settings));
async function readAll(action: "subscriptions.page" | "invoices.page"): Promise<Page<any>> {
  const all: Page<any> = { records: [], skipped: [], next: null };
  let position: string | null = null, pages = 0;
  do {
    const page: Page<any> = await stripeConnector(db, settings, () => NOW).read(action, { position });
    all.records.push(...page.records);
    all.skipped.push(...page.skipped);
    position = page.next;
    if (++pages > 20) throw new Error("no end");
  } while (position);
  return all;
}
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string; name: string }) => error.code ?? error.name);
const sellsFor = async (given: Parameters<typeof subscription>[1], more: Partial<World> = {}) => {
  onStripe(world({ subscriptions: [subscription("sub_1", given)], ...more }));
  const { records, skipped } = await readAll("subscriptions.page");
  return records[0]?.monthlyAmount ?? skipped[0]?.why;
};

describe("the key", () => {
  test("only a restricted one is taken, and a secret key gets its own answer", () => {
    expect(tidyKey("stripe", ` ${KEY}\n`)).toBe(KEY);
    for (const mode of ["live", "test"]) expect(() => tidyKey("stripe", ["sk", mode, "made0up1".repeat(4)].join("_")), mode).toThrowError(expect.objectContaining({ code: "stripe_full_key" }));
    for (const wrong of ["", "rk_live_", ["pk", "live", "made0up1made0up1"].join("_"), `${KEY} x`, `${KEY}/x`, "whsec_made0up1", "rk_other_made0up1made"]) expect(() => tidyKey("stripe", wrong), wrong).toThrowError(expect.objectContaining({ code: "stripe_key_form" }));
  });

  test("a full key that got in some other way never leaves", async () => {
    const sent = onStripe(world());
    expect(await codeOf(stripeConnector(db, { key: ["sk", "live", "made0up1".repeat(4)].join("_") }).connect())).toBe("tool_signed_out");
    expect(sent).toEqual([]);
  });

  test("it goes only to Stripe, in a header, with the version this was written for, and only to read", async () => {
    const sent = onStripe(world({ subscriptions: [subscription("sub_1")], invoices: [invoice("in_1")] })), connector = await open();
    await connector.connect();
    expect(await connector.status()).toEqual({ state: "connected" });
    await connector.read("subscriptions.page", { position: null });
    await connector.read("invoices.page", { position: null });
    expect(await connector.read("count", { object: "invoices" })).toBeNull();
    expect(sent.every(({ method, url, headers, body }) => method === "GET" && url.origin === "https://api.stripe.com" && body === undefined && headers.get("stripe-version") === STRIPE_VERSION && !url.href.includes(KEY))).toBe(true);
    await connector.disconnect();
  });

  test.each<[string, Options, string]>([
    ["a wrong key", { wrongKey: true }, "stripe_key_wrong"], ["a key that may not read invoices", { hidden: ["invoices"] }, "stripe_no_right"], ["a key that may not read prices", { hidden: ["prices"] }, "stripe_no_right"],
    ["too many requests", { instead: () => refusal(429) }, "tool_slow_down"], ["no answer", { instead: timeOut }, "tool_timeout"], ["a page that isn't JSON", { instead: () => new Response("<html>") }, "tool_bad_answer"], ["another refusal", { instead: () => refusal(400) }, "tool_refused"],
  ])("%s", async (_what, options, expected) => {
    onStripe(world(), options);
    const connector = await open();
    expect(await codeOf(connector.connect())).toBe(expected);
    if (expected.startsWith("stripe_")) expect(await connector.status()).toEqual({ state: "broken", code: expected });
  });
  test("a right that is taken away later stops the read", async () => {
    onStripe(world({ subscriptions: [subscription("sub_1")] }), { hidden: ["products"] });
    expect(await codeOf((await open()).read("subscriptions.page", { position: null }))).toBe("stripe_no_right");
  });
});

describe("subscriptions", () => {
  test("one comes with its customer, its product and its days, and nothing else of the answer", async () => {
    onStripe(world({ subscriptions: [subscription("sub_1", { quantity: 3 })] }));
    const page = await readAll("subscriptions.page");
    expect(page).toEqual({ next: null, skipped: [], records: [{
      externalId: "sub_1", customerRef: "cus_brightwave", email: "billing@brightwave.example", product: "Team plan", status: "active", monthlyAmount: 15_000, currency: "USD", startedOn: "2026-03-10", paysFrom: "2026-03-10", renewsOn: "2027-02-10", endedOn: null,
    }] });
    expect(JSON.stringify(page)).not.toContain(PLANTED_TEXT);
  });

  test("what it brings each month, however it is billed", async () => {
    expect(await sellsFor({ of: price("p", "120000", yearly) })).toBe(10_000);
    expect(await sellsFor({ of: price("p", "30000", { recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } }) })).toBe(10_000);
    expect(await sellsFor({ of: price("p", "7000", { recurring: { interval: "week", interval_count: 1, usage_type: "licensed" } }) })).toBe(30_417);
    // Fractions of a cent count until the end.
    expect(await sellsFor({ of: price("p", "0.25"), quantity: 1_001 })).toBe(250);
    // Ten for each package, and a package that isn't full costs the same.
    expect(await sellsFor({ of: price("p", "1000", { transform_quantity: { divide_by: 10, round: "up" } }), quantity: 21 })).toBe(3_000);
    // What is measured isn't known before the month is over, and a fee that is paid once isn't paid again.
    expect(await sellsFor({ items: [{ price: price("p", "5000"), quantity: 1, discounts: [] }, { price: price("m", "9000", { recurring: { interval: "month", interval_count: 1, usage_type: "metered" } }), discounts: [] }, { price: price("once", "70000", { recurring: null }), quantity: 1 }] })).toBe(5_000);
  });

  test("a discount that stays is taken off, and one that ends isn't", async () => {
    expect(await sellsFor({ discounts: [coupon({ percent_off: 25 })] })).toBe(3_750);
    expect(await sellsFor({ discounts: [coupon({ amount_off: 12_000, currency: "usd" })], of: price("p", "120000", yearly) })).toBe(9_000);
    expect(await sellsFor({ discounts: [coupon({ percent_off: 50, duration: "repeating" })] })).toBe(5_000);
    expect(await sellsFor({ discounts: [coupon({ amount_off: 90_000, currency: "usd" })] })).toBe(0);
  });

  test("tiers and another currency come from the price itself", async () => {
    const tiers = [{ up_to: 10, flat_amount_decimal: "1000", unit_amount_decimal: "500" }, { up_to: null, flat_amount_decimal: null, unit_amount_decimal: "300" }];
    const steps = price("p_tiers", null, { billing_scheme: "tiered", tiers_mode: "graduated", tiers });
    expect(await sellsFor({ of: { ...steps, tiers: undefined } as never, quantity: 15 }, { prices: [steps] })).toBe(1_000 + 5_000 + 1_500);
    const volume = { ...steps, tiers_mode: "volume" };
    expect(await sellsFor({ of: { ...volume, tiers: undefined } as never, quantity: 15 }, { prices: [volume] })).toBe(4_500);
    const two = price("p_two", "5000", { currency_options: { eur: { unit_amount_decimal: "4600" } } });
    expect(await sellsFor({ of: two, currency: "eur" }, { prices: [two] })).toBe(4_600);
  });

  test("a currency without cents, and one where Stripe adds them", async () => {
    expect(await sellsFor({ of: price("p", "5000", { currency: "jpy" }), currency: "jpy" })).toBe(5_000);
    expect(await sellsFor({ of: price("p", "500000", { currency: "isk" }), currency: "isk" })).toBe(5_000);
  });

  test("an amount that isn't clear leaves the subscription out, with a reason, and is never guessed", async () => {
    const unclear = "Its amount for each month is missing or can't be read.";
    expect(await sellsFor({ items: [{ price: price("p", "5000"), quantity: 1, discounts: ["di_1"] }] })).toBe(unclear);
    expect(await sellsFor({ of: price("p", null) })).toBe(unclear);
    expect(await sellsFor({ discounts: [coupon({ amount_off: 500, currency: "eur" })] })).toBe(unclear);
    expect(await sellsFor({ discounts: [coupon({ amount_off: 500, currency: "usd" })], items: [{ price: price("p", "5000"), quantity: 1 }, { price: price("y", "5000", yearly), quantity: 1 }] })).toBe(unclear);
    onStripe(world({ subscriptions: [subscription("sub_2", { status: PLANTED_TEXT }), subscription("sub_1")] }));
    const { records, skipped } = await readAll("subscriptions.page");
    expect([records.length, skipped]).toEqual([1, [{ ref: "sub_2", why: "It isn't in a form we can read." }]]);
  });

  test("the state of each in our words, and the days it pays from and ends", async () => {
    const at = seconds("2026-12-05T02:00:00Z");
    onStripe(world({ subscriptions: [
      subscription("trial", { status: "trialing", trial_end: seconds("2027-02-01T15:00:00Z") }), subscription("after", { trial_end: seconds("2026-04-01T15:00:00Z") }), subscription("late", { status: "past_due" }), subscription("unpaid", { status: "unpaid" }),
      subscription("held", { pause_collection: { behavior: "void" } }), subscription("gone", { status: "canceled", ended_at: at }), subscription("leaving", { cancel_at: seconds("2027-03-01T15:00:00Z") }), subscription("never", { status: "incomplete_expired" }),
    ] }));
    const { records, skipped } = await readAll("subscriptions.page");
    expect(skipped).toEqual([]);
    expect(records.map((one) => [one.externalId, one.status, one.paysFrom, one.renewsOn, one.endedOn])).toEqual([
      ["trial", "trial", null, "2027-02-10", null], ["after", "active", "2026-04-01", "2027-02-10", null], ["late", "late", "2026-03-10", "2027-02-10", null], ["unpaid", "paused", "2026-03-10", "2027-02-10", null],
      // In New York it was still the day before.
      ["held", "paused", "2026-03-10", "2027-02-10", null], ["gone", "ended", "2026-03-10", null, "2026-12-04"], ["leaving", "active", "2026-03-10", null, "2027-03-01"],
    ]);
  });

  test("250 of them come once each, page by page, and a saved place works later", async () => {
    const sent = onStripe(world({ subscriptions: Array.from({ length: 250 }, (_, i) => subscription(`sub_${i}`, { customer: i % 2 ? "cus_brightwave" : "cus_nobody" })) }));
    const { records } = await readAll("subscriptions.page");
    expect(new Set(records.map((one) => one.externalId)).size).toBe(250);
    expect(records[0]).toMatchObject({ customerRef: "cus_nobody", email: null });
    // Three pages, and the names of the products with each.
    expect(sent.map(({ path }) => path.slice(4))).toEqual(["subscriptions", "products", "subscriptions", "products", "subscriptions", "products"]);
  });

  test("the same page again and again is an error, not an endless read", async () => {
    onStripe(world(), { instead: ({ path }) => (path.endsWith("/subscriptions") ? json({ data: [subscription("sub_1")], has_more: true }) : undefined) });
    expect(await codeOf((await open()).read("subscriptions.page", { position: "sub_1" }))).toBe("tool_bad_answer");
  });
});

describe("invoices", () => {
  test("without tax, less what was credited, and nothing of what else the answer holds", async () => {
    onStripe(world({ invoices: [
      invoice("in_1"), invoice("in_open", { status: "open", amount_paid: 0 }), invoice("in_part", { status: "open", amount_paid: 5_400 }), invoice("in_credit", { post_payment_credit_notes_amount: 5_400 }), invoice("in_less", { status: "open", amount_paid: 0, pre_payment_credit_notes_amount: 2_160 }),
      invoice("in_yen", { currency: "jpy", total: 11_000, total_excluding_tax: 10_000, amount_paid: 11_000 }), invoice("in_zero", { total: 0, total_excluding_tax: 0, amount_paid: 0 }), invoice("in_late", { created: seconds("2026-12-01T03:00:00Z"), customer_email: null }),
    ] }));
    const page = await readAll("invoices.page");
    expect(page.records.map((one) => [one.externalId, one.month, one.currency, one.billed, one.paid])).toEqual([
      ["in_1", "2026-11", "USD", 10_000, 10_000], ["in_open", "2026-11", "USD", 10_000, 0], ["in_part", "2026-11", "USD", 10_000, 5_000], ["in_credit", "2026-11", "USD", 5_000, 5_000], ["in_less", "2026-11", "USD", 8_000, 0],
      // At 3 in the morning in London it was still November in New York.
      ["in_yen", "2026-11", "JPY", 10_000, 10_000], ["in_zero", "2026-11", "USD", 0, 0], ["in_late", "2026-11", "USD", 10_000, 10_000],
    ]);
    expect(Object.keys(page.records[0])).toEqual(["externalId", "customerRef", "email", "month", "currency", "billed", "paid"]);
    expect(JSON.stringify(page)).not.toContain(PLANTED_TEXT);
  });

  test("drafts, void ones and invoices to nobody don't count, and a strange one is named", async () => {
    onStripe(world({ invoices: [invoice("in_draft", { status: "draft" }), invoice("in_void", { status: "void" }), invoice("in_nobody", { customer: null }), invoice("in_bad", { status: "uncollectible", amount_paid: 0 }), invoice("in_odd", { total: PLANTED_TEXT })] }));
    const { records, skipped } = await readAll("invoices.page");
    expect(records).toMatchObject([{ externalId: "in_bad", billed: 10_000, paid: 0 }]);
    expect(skipped).toEqual([{ ref: "in_odd", why: "It isn't in a form we can read." }]);
  });

  test("three years are asked for, from the first day of a month", async () => {
    expect(invoicesFrom("2027-01-20")).toBe("2024-02-01");
    const sent = onStripe(world({ customers: [customer("cus_brightwave")], invoices: [invoice("in_old", { created: seconds("2024-01-31T15:00:00Z") }), invoice("in_first", { created: seconds("2024-02-01T15:00:00Z") })] }));
    expect((await readAll("invoices.page")).records.map((one) => one.externalId)).toEqual(["in_first"]);
    expect(sent[0]!.url.searchParams.get("created[gte]")).toBe(String(seconds("2024-02-01T05:00:00Z")));
  });
});
