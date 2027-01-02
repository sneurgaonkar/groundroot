// What a subscription brings each month, and what an invoice comes to. Follows
// how Stripe itself counts recurring revenue:
// https://docs.stripe.com/billing/subscriptions/analytics
import { localDay } from "../../core/dates.ts";
import { digitsOf } from "../../metrics/format.ts";
import { shortText } from "../records.ts";
import type { InvoiceRecord, SubscriptionRecord } from "../types.ts";
import type { Invoice, Price, Subscription, Tier } from "./call.ts";

/** Stripe counts these in whole units. All others have two decimals there, even ISK and UGX, or three. https://docs.stripe.com/currencies */
const WHOLE = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "vnd", "vuv", "xaf", "xof", "xpf"]);
const THREE = new Set(["bhd", "jod", "kwd", "omr", "tnd"]);
/** From Stripe's smallest unit to the one we keep. */
const factor = (currency: string): number => 10 ** (digitsOf(currency.toUpperCase()) - (WHOLE.has(currency) ? 0 : THREE.has(currency) ? 3 : 2));
const whole = (amount: number): number => { const rounded = Math.round(amount); return rounded === 0 ? 0 : rounded; };

const MONTHS = { day: 12 / 365, week: 12 * 7 / 365, month: 1, year: 12 } as const;
const isMetered = (price: Price) => price.recurring?.usage_type === "metered";
/** Its amount isn't in the list of subscriptions, so the price is asked for by itself. */
export const needsMore = (price: Price, currency: string): boolean => !isMetered(price) && !!price.recurring && (price.billing_scheme === "tiered" || price.currency !== currency);

function tiered(tiers: readonly Tier[], mode: Price["tiers_mode"], quantity: number): number | null {
  const of = (tier: Tier, units: number) => Number(tier.flat_amount_decimal ?? 0) + Number(tier.unit_amount_decimal ?? 0) * units;
  if (mode === "volume") { const tier = tiers.find((one) => one.up_to == null || quantity <= one.up_to); return tier ? of(tier, quantity) : null; }
  let total = 0, from = 0;
  for (const tier of tiers) {
    const upTo = tier.up_to ?? Infinity;
    if (quantity > from || from === 0) total += of(tier, Math.max(0, Math.min(quantity, upTo) - from));
    if (quantity <= upTo) return total;
    from = upTo;
  }
  return null;
}

/** For one billing period, in Stripe's unit. null if Stripe doesn't say. */
function priceOf(price: Price, currency: string, quantity: number, full: ReadonlyMap<string, Price>): number | null {
  const one = full.get(price.id) ?? price;
  const split = one.transform_quantity, units = split ? Math[split.round === "up" ? "ceil" : "floor"](quantity / split.divide_by) : quantity;
  // The tiers of another currency than the price's own aren't in the answer.
  if (one.billing_scheme === "tiered") return one.currency === currency && one.tiers ? tiered(one.tiers, one.tiers_mode, units) : null;
  const each = one.currency === currency ? one.unit_amount_decimal : one.currency_options?.[currency]?.unit_amount_decimal;
  return each == null ? null : Number(each) * units;
}

/** Each month, in our unit. Metered prices count as nothing, because nobody knows them before the month is over. null if a part of it isn't known. */
export function monthlyOf({ items, currency, discounts }: Subscription, full: ReadonlyMap<string, Price>): number | null {
  if (items.has_more) return null;
  let total = 0;
  const periods = new Set<number>();
  for (const { price, quantity, discounts: own } of items.data) {
    if (!price.recurring || isMetered(price)) continue;
    // A discount on one line alone is named only by its ID here.
    if (own && own.length > 0) return null;
    const amount = priceOf(price, currency, quantity ?? 1, full);
    if (amount === null) return null;
    const months = MONTHS[price.recurring.interval] * price.recurring.interval_count;
    periods.add(months);
    total += amount / months;
  }
  for (const one of discounts ?? []) {
    const coupon = one?.source?.coupon;
    if (!coupon) return null;
    // One that ends by itself changes what is paid for a while, and not what the subscription brings.
    if (coupon.duration !== "forever") continue;
    if (coupon.percent_off != null) total *= 1 - coupon.percent_off / 100;
    // So much off each invoice. With two rhythms, or named in another currency, it isn't clear what that is in a month.
    else if (coupon.amount_off == null || coupon.currency !== currency || periods.size > 1) return null;
    else total -= coupon.amount_off / ([...periods][0] ?? 1);
  }
  return Math.max(0, whole(total * factor(currency)));
}

const STATUS = { trialing: "trial", active: "active", past_due: "late", unpaid: "paused", paused: "paused", canceled: "ended" } as const;
/** It never began: the first payment failed. */
export const neverBegan = (status: Subscription["status"]): status is "incomplete" | "incomplete_expired" => status === "incomplete" || status === "incomplete_expired";

export function toSubscription(one: Subscription, full: ReadonlyMap<string, Price>, products: ReadonlyMap<string, string>, zone: string): { [K in keyof SubscriptionRecord]: unknown } {
  const day = (seconds: number | null | undefined) => (seconds == null ? null : localDay(new Date(seconds * 1000), zone));
  const status = neverBegan(one.status) ? null : one.pause_collection && (one.status === "active" || one.status === "past_due") ? "paused" : STATUS[one.status];
  const ends = one.ended_at ?? one.cancel_at, next = Math.min(...one.items.data.flatMap((item) => item.current_period_end ?? []));
  const paysFrom = one.trial_end != null && one.trial_end > one.start_date ? one.trial_end : one.start_date;
  const names = [...new Set(one.items.data.flatMap(({ price }) => products.get(price.product) ?? []))];
  return {
    externalId: one.id, customerRef: one.customer.id, email: emailOf(one.customer.email), product: shortText(names.join(", ")), status, monthlyAmount: monthlyOf(one, full), currency: one.currency.toUpperCase(),
    startedOn: day(one.start_date), paysFrom: status === "trial" ? null : day(paysFrom), endedOn: day(ends),
    // One that was canceled ends on that day, and doesn't renew.
    renewsOn: ends == null && status !== "ended" && Number.isFinite(next) ? day(next) : null,
  };
}
const emailOf = (email: string | null | undefined): string | null => (email && email.length <= 254 ? email : null);

/** Drafts were never sent, and void ones were taken back. */
export const counts = ({ status, customer }: Invoice): boolean => !!customer && (status === "open" || status === "paid" || status === "uncollectible");

/** Without tax, and less what was credited later. Tax is the state's money. */
export function toInvoice(one: Invoice, zone: string): { [K in keyof InvoiceRecord]: unknown } {
  const net = one.total_excluding_tax ?? one.total, credited = (one.pre_payment_credit_notes_amount ?? 0) + (one.post_payment_credit_notes_amount ?? 0);
  // Stripe names what was credited and paid with tax, so the same share of each is taken.
  const share = one.total === 0 ? 0 : net / one.total, scale = factor(one.currency), billed = one.total > 0 ? Math.max(0, one.total - credited) : one.total;
  const paid = Math.max(0, one.amount_paid - (one.post_payment_credit_notes_amount ?? 0));
  return {
    externalId: one.id, customerRef: one.customer, email: emailOf(one.customer_email), month: localDay(new Date(one.created * 1000), zone).slice(0, 7), currency: one.currency.toUpperCase(),
    billed: whole(billed * share * scale), paid: whole(Math.min(paid, Math.max(0, billed)) * share * scale),
  };
}
