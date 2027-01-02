// Asks Stripe, and turns every refusal into one of our own errors. Stripe has
// no way to leave fields out of an answer. So what it sends about cards,
// addresses, phone numbers and the lines of an invoice isn't named here, and
// is dropped with the answer.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { MissingRight, type ConnectionSettings } from "../types.ts";
import { readStripeKey } from "./key.ts";

/** The version of the API that this was written for: https://docs.stripe.com/api/versioning */
export const STRIPE_VERSION = "2026-12-16.endive";
const ADDRESS = "https://api.stripe.com/v1/";
/** The most that one answer may hold. */
const MOST = 100;

const text = z.string().nullish(), number = z.number().nullish(), decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/).nullish();
const id = z.string().regex(/^\w{1,200}$/), currency = z.string().regex(/^[a-z]{3}$/);
const idOnly = z.union([id, z.object({ id }).transform((one) => one.id)]);

const tier = z.object({ up_to: number, flat_amount_decimal: decimal, unit_amount_decimal: decimal });
export type Tier = z.output<typeof tier>;
const price = z.object({
  id, currency, product: idOnly, billing_scheme: z.enum(["per_unit", "tiered"]), unit_amount_decimal: decimal, tiers_mode: z.enum(["graduated", "volume"]).nullish(), tiers: z.array(tier).nullish(),
  recurring: z.object({ interval: z.enum(["day", "week", "month", "year"]), interval_count: z.number().int().positive(), usage_type: text }).nullish(),
  transform_quantity: z.object({ divide_by: z.number().positive(), round: z.enum(["up", "down"]) }).nullish(),
  currency_options: z.record(z.string(), z.object({ unit_amount_decimal: decimal })).nullish(),
});
export type Price = z.output<typeof price>;
const coupon = z.object({ duration: z.string(), percent_off: number, amount_off: number, currency: text });
const discount = z.union([z.string().transform(() => null), z.object({ source: z.object({ coupon: z.union([coupon, z.string().transform(() => null)]).nullish() }).nullish() })]);
const item = z.object({ price, quantity: number, current_period_end: number, discounts: z.array(z.unknown()).nullish() });
const customer = z.union([id.transform((one) => ({ id: one, email: null })), z.object({ id, email: text })]);
export const subscription = z.object({
  id, customer, currency, status: z.enum(["incomplete", "incomplete_expired", "trialing", "active", "past_due", "canceled", "unpaid", "paused"]), pause_collection: z.looseObject({}).nullish(),
  start_date: z.number(), ended_at: number, cancel_at: number, trial_end: number, discounts: z.array(discount).nullish(), items: z.object({ data: z.array(item), has_more: z.boolean().nullish() }),
});
export type Subscription = z.output<typeof subscription>;
/** The lines, the customer's address and phone number, and how it was paid are in the answer too. None of them is named here. */
export const invoice = z.object({
  id, customer: idOnly.nullish(), customer_email: text, currency, created: z.number(), status: z.enum(["draft", "open", "paid", "uncollectible", "void"]).nullish(),
  total: z.number().int(), total_excluding_tax: number, amount_paid: z.number().int(), pre_payment_credit_notes_amount: number, post_payment_credit_notes_amount: number,
});
export type Invoice = z.output<typeof invoice>;

/** Rows are checked one by one later, so that a strange one doesn't stop the others. */
const list = z.object({ data: z.array(z.unknown()), has_more: z.boolean() });
export type Listed = { rows: unknown[]; next: string | null };
export type StripeApi = ReturnType<typeof stripeApi>;

export function stripeApi({ key }: ConnectionSettings) {
  async function ask(path: string, params: [string, string][]): Promise<unknown> {
    const { status, body, waitSeconds } = await send("stripe", `${ADDRESS}${path}${params.length > 0 ? `?${new URLSearchParams(params)}` : ""}`, { method: "GET", key: readStripeKey(key), stripeVersion: STRIPE_VERSION });
    if (status === 200) return body;
    throwIfBusy(status, waitSeconds);
    if (status === 401) throw new AppError("stripe_key_wrong");
    if (status === 403) throw new MissingRight();
    throw new AppError("tool_refused");
  }
  async function part(path: string, params: [string, string][], after: string | null, limit = MOST): Promise<Listed> {
    const { data, has_more } = expectShape(list, await ask(path, [["limit", String(limit)], ...params, ...(after === null ? [] : [["starting_after", after] as [string, string]])]));
    const last = (data.at(-1) as { id?: unknown } | undefined)?.id;
    if (has_more && (typeof last !== "string" || last === after)) throw new AppError("tool_bad_answer");
    return { rows: data, next: has_more ? last as string : null };
  }
  return {
    /** One of each, to see that the key may read it. */
    may: (what: "customers" | "subscriptions" | "invoices" | "products" | "prices") => part(what, [], null, 1),
    /** All of them, ended ones too. With each comes its customer, for the email address that tells the company, and the coupons on it. */
    subscriptions: (after: string | null) => part("subscriptions", [["status", "all"], ["expand[]", "data.customer"], ["expand[]", "data.discounts.source.coupon"]], after),
    invoices: (after: string | null, from: number) => part("invoices", [["created[gte]", String(from)]], after),
    /** Names of products, by their IDs. */
    products: async (ids: readonly string[]): Promise<Map<string, string>> => {
      const names = new Map<string, string>();
      for (let at = 0; at < ids.length; at += MOST) {
        const { rows } = await part("products", ids.slice(at, at + MOST).map((one) => ["ids[]", one]), null);
        for (const one of expectShape(z.array(z.object({ id, name: z.string() })), rows)) names.set(one.id, one.name);
      }
      return names;
    },
    /** One price with its tiers, and what it costs in other currencies. A list doesn't have them. */
    price: async (one: string): Promise<Price> => expectShape(price, await ask(`prices/${one}`, [["expand[]", "tiers"], ["expand[]", "currency_options"]])),
  };
}
