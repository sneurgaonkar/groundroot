// Only for tests: a made-up Stripe that answers the questions we ask. Anything
// else it refuses, as the real one would. What we must not keep is in every
// answer, marked as planted.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";

/** Put together here, so that nothing in the code looks like a real key. */
export const KEY = ["rk", "test", "made0up1".repeat(4)].join("_");
export const settings: ConnectionSettings = { key: KEY };
export const PLANTED_TEXT = "PLANTED";

type Obj = Record<string, unknown>;
export type Row = { id: string } & Obj;
export type World = { customers: Row[]; subscriptions: Row[]; invoices: Row[]; products: Row[]; prices: Row[] };
export const seconds = (at: string): number => Date.parse(at) / 1000;

const address = { line1: `${PLANTED_TEXT} street`, city: PLANTED_TEXT };
export const customer = (id: string, email: string | null = `billing@${id.replace("cus_", "")}.example`): Row => ({ id, object: "customer", email, name: `${PLANTED_TEXT} name`, phone: `${PLANTED_TEXT} phone`, address, default_source: "card_planted", invoice_settings: { default_payment_method: "pm_planted" } });
export const price = (id: string, unit_amount_decimal: string | null, more: Obj = {}): Row => ({ id, object: "price", currency: "usd", product: "prod_1", nickname: PLANTED_TEXT, billing_scheme: "per_unit", unit_amount_decimal, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" }, tiers_mode: null, transform_quantity: null, ...more });
export const yearly = { recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } };
export const coupon = (more: Obj) => ({ id: "di_1", source: { type: "coupon", coupon: { id: "co_1", duration: "forever", percent_off: null, amount_off: null, currency: null, name: PLANTED_TEXT, ...more } } });
/** One item of `quantity` at `of`, unless `items` says otherwise. */
export const subscription = (id: string, { of = price("price_1", "5000"), quantity = 1, items, ...more }: Obj & { of?: Row; quantity?: number; items?: Obj[] } = {}): Row => ({
  id, object: "subscription", customer: "cus_brightwave", currency: "usd", status: "active", start_date: seconds("2026-03-10T15:00:00Z"), ended_at: null, cancel_at: null, trial_end: null, pause_collection: null, discounts: [],
  default_payment_method: "pm_planted", description: PLANTED_TEXT, items: { object: "list", has_more: false, data: items ?? [{ id: "si_1", price: of, quantity, current_period_end: seconds("2027-02-10T15:00:00Z"), discounts: [] }] }, ...more,
});
export const invoice = (id: string, more: Obj = {}): Row => ({
  id, object: "invoice", customer: "cus_brightwave", customer_email: "billing@brightwave.example", customer_name: PLANTED_TEXT, customer_address: address, customer_phone: PLANTED_TEXT, currency: "usd", created: seconds("2026-11-10T15:00:00Z"), status: "paid",
  total: 10_800, total_excluding_tax: 10_000, amount_paid: 10_800, pre_payment_credit_notes_amount: 0, post_payment_credit_notes_amount: 0, lines: { data: [{ description: `${PLANTED_TEXT} line` }] }, hosted_invoice_url: "https://invoice.example/planted", ...more,
});
export const world = (own: Partial<World> = {}): World => ({ customers: [customer("cus_brightwave"), customer("cus_fernhill")], subscriptions: [], invoices: [], products: [{ id: "prod_1", name: "Team plan", description: PLANTED_TEXT }], prices: [], ...own });

export type Options = { wrongKey?: boolean; /** What the key may not read, by the name of its list. */ hidden?: string[]; instead?: (sent: Sent) => Response | undefined | Promise<Response | undefined> };
export const refusal = (status: number): Response => json({ error: { type: "invalid_request_error", message: `${PLANTED_TEXT} message` } }, status);

export function fakeStripe(data: World, { wrongKey = false, hidden = [], instead }: Options = {}): (sent: Sent) => Response | Promise<Response> {
  return async (sent) => {
    const { method, path, url, headers } = sent, asked = url.searchParams;
    if (url.host !== "api.stripe.com" || method !== "GET") return refusal(404);
    if (wrongKey || headers.get("authorization") !== `Bearer ${KEY}`) return refusal(401);
    const own = await instead?.(sent);
    if (own) return own;
    const [, , what = "", id] = path.split("/");
    if (hidden.includes(what)) return refusal(403);
    const opens = asked.getAll("expand[]");
    if (id !== undefined) {
      const one = what === "prices" ? data.prices.find((row) => row.id === id) : undefined;
      return one ? json({ ...one, tiers: opens.includes("tiers") ? one.tiers : undefined, currency_options: opens.includes("currency_options") ? one.currency_options : undefined }) : refusal(404);
    }
    const rows = Object.hasOwn(data, what) ? data[what as keyof World] : null;
    if (!rows) return refusal(404);
    const ids = asked.getAll("ids[]"), since = Number(asked.get("created[gte]") ?? 0), limit = Number(asked.get("limit") ?? 10), after = asked.get("starting_after");
    // Canceled ones are left out unless they are asked for.
    const found = rows.filter((row) => (ids.length === 0 || ids.includes(row.id)) && Number(row.created ?? since) >= since && (what !== "subscriptions" || asked.get("status") === "all" || row.status !== "canceled"));
    const from = after === null ? 0 : found.findIndex((row) => row.id === after) + 1;
    if (after !== null && from === 0) return refusal(400);
    const shown = found.slice(from, from + limit).map((row) => (what !== "subscriptions" ? row : {
      ...row, customer: opens.includes("data.customer") ? data.customers.find((one) => one.id === row.customer) ?? row.customer : row.customer,
      discounts: opens.includes("data.discounts.source.coupon") ? row.discounts : (row.discounts as Row[]).map((one) => one.id),
    }));
    return json({ object: "list", url: path, has_more: from + limit < found.length, data: shown });
  };
}
export const onStripe = (data: World, options?: Options): Sent[] => answerWith(fakeStripe(data, options));
