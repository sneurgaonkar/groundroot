// Reads Stripe page by page, the newest first. All of it each night: a
// subscription can change in many ways, and Stripe has no list of what did.
import { z } from "zod";
import { instantOf, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { getWorkspace } from "../../core/settings.ts";
import type { Db } from "../../db/index.ts";
import { reader } from "../reader.ts";
import { collect } from "../records.ts";
import { stateOf } from "../status.ts";
import { invoiceRecord, MissingRight, REVENUE_MONTHS, subscriptionRecord, type Connector, type ConnectionSettings } from "../types.ts";
import { invoice, stripeApi, subscription, type Price } from "./call.ts";
import { counts, needsMore, neverBegan, toInvoice, toSubscription } from "./map.ts";

const refOf = (item: unknown): string | null => { const id = (item as { id?: unknown } | null)?.id; return typeof id === "string" ? id : null; };
/** The ones that have a form we know, and the others as they came, so that they are named as left out. */
const split = <T extends z.ZodType>(rows: readonly unknown[], schema: T): { known: z.output<T>[]; strange: unknown[] } => {
  const known: z.output<T>[] = [], strange: unknown[] = [];
  for (const row of rows) { const read = schema.safeParse(row); if (read.success) known.push(read.data); else strange.push(row); }
  return { known, strange };
};
/** The first day whose invoices are read. */
export const invoicesFrom = (today: string): string => { const month = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); month.setUTCMonth(month.getUTCMonth() - REVENUE_MONTHS + 1); return month.toISOString().slice(0, 10); };

export function stripeConnector(db: Db, settings: ConnectionSettings, now: () => Date = () => new Date()): Omit<Connector, "describeAccess"> {
  const api = stripeApi(settings);
  let workspace: ReturnType<typeof getWorkspace> | undefined;
  const zone = async () => (await (workspace ??= getWorkspace(db))).timeZone;
  /** All five belong together: without one of them, a number would be wrong and not only missing. */
  async function needed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MissingRight) throw new AppError("stripe_no_right");
      throw error;
    }
  }
  const check = () => needed(async () => { for (const what of ["subscriptions", "customers", "invoices", "products", "prices"] as const) await api.may(what); });

  return {
    connect: check,
    status: () => stateOf(check),
    read: reader({
      "subscriptions.page": async ({ position }) => {
        const { rows, next } = await needed(() => api.subscriptions(position)), timeZone = await zone();
        const { known, strange } = split(rows, subscription), begun = known.filter((one) => !neverBegan(one.status));
        const products = await needed(() => api.products([...new Set(begun.flatMap((one) => one.items.data.map(({ price }) => price.product)))]));
        const full = new Map<string, Price>();
        for (const one of begun) for (const { price } of one.items.data) if (!full.has(price.id) && needsMore(price, one.currency)) full.set(price.id, await needed(() => api.price(price.id)));
        const { records, skipped } = collect([...begun, ...strange], subscriptionRecord, (item) => (strange.includes(item) ? null : toSubscription(item as (typeof begun)[number], full, products, timeZone)), refOf);
        return { records, skipped, next, asked: 2 + full.size };
      },
      "invoices.page": async ({ position }) => {
        const timeZone = await zone(), from = instantOf(invoicesFrom(localDay(now(), timeZone)), "00:00", timeZone);
        const { rows, next } = await needed(() => api.invoices(position, from.getTime() / 1000));
        const { known, strange } = split(rows, invoice);
        return { ...collect([...known.filter(counts), ...strange], invoiceRecord, (item) => (strange.includes(item) ? null : toInvoice(item as (typeof known)[number], timeZone)), refOf), next };
      },
      // Stripe doesn't say how many it has.
      count: async () => null,
    }),
    disconnect: async () => {},
  };
}
