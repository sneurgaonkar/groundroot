// The customers: the whole list, the two short ones with their reasons, and the
// half page before a renewal. What counts is decided in
// src/metrics/customers.ts. Here it gets its words, and a role sees only what
// it may. No AI has a part in it.
import type { z } from "zod";
import type { accountsApi, customersView, renewalBriefView } from "../core/api/accounts.ts";
import { addDays, formatDay } from "../core/dates.ts";
import { defineErrors, AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { atRisk, formatValue, isComing, readCustomers, readyForMore, soonest, type Customer, type CustomerReason, type Customers, type QuoteAt } from "../metrics/index.ts";
import { seesCalls } from "../voices/page.ts";

export type CustomersView = z.output<typeof customersView>;
export type RenewalBrief = z.output<typeof renewalBriefView>;
type Row = NonNullable<z.output<typeof accountsApi.account.returns>["customer"]>;
type Line = RenewalBrief["wrong"][number];
type Context = { db: Db; workspace: Workspace; role: Role; now: Date };
const PAGE = 25;
/** The short lists stay short. The total says how many there are. */
const MOST_LISTED = 10;
const MOST_LINES = 3;

defineErrors({
  no_renewal: { status: 404, what: "There is no renewal to get ready for here. The company isn't a customer, has no renewal date, or renews later than in 90 days.", next: "Look at the date on the company's page. It comes from your CRM." },
});

const many = (n: number, one: string, more = `${one}s`) => `${formatValue(n, "count", null)} ${n === 1 ? one : more}`;
const page = (id: string, at: string) => `/m/accounts?${new URLSearchParams({ company: id })}#${at}`;

/** What a reason says. The words of a customer stand apart from it. */
function says({ kind, on, count, before }: CustomerReason): string {
  const day = on === null ? "" : formatDay(on);
  if (kind === "ticket") return count === 1 ? `An urgent ticket has been open since ${day}.` : `${many(count, "urgent ticket")} are open, the oldest since ${day}.`;
  if (kind === "unpaid") return "A payment is late.";
  if (kind === "quiet") return on === null ? "We see no contact with them at all." : `No contact since ${day}.`;
  if (kind === "unused") return `Nobody there has used the product since ${day}.`;
  if (kind === "complaint") return `They named a problem on ${day}${count > 1 ? `, and ${many(count - 1, "more time", "more times")} in the last 90 days` : ""}.`;
  if (kind === "competitor") return `They talked about a competitor on ${day}.`;
  if (kind === "promise") return count === 1 ? `A promise from ${day} isn't ticked off.` : `${many(count, "promise", "promises")} aren't ticked off, the oldest from ${day}.`;
  if (kind === "grows") return `They talked about a new place or team on ${day}.`;
  return `${many(count, "new person", "new people")} there signed up in the last 30 days, and ${formatValue(before ?? 0, "count", null)} in the 30 before.`;
}
/** Each line opens what it stands on: the sentence, or the part of the company's page that shows the record. */
const fromQuote = (id: string, kind: string, text: string, quote: QuoteAt, all: boolean): Line =>
  (all || quote.cleared ? { kind, text, quote: quote.text, link: page(id, `quote-${quote.id}`), callId: all ? quote.call : null } : { kind, text, quote: null, link: page(id, "customer"), callId: null });
const lineOf = (id: string, reason: CustomerReason, all: boolean): Line => (reason.quote ? fromQuote(id, reason.kind, says(reason), reason.quote, all) : { kind: reason.kind, text: says(reason), quote: null, link: page(id, "customer"), callId: null });

export function rowOf(one: Customer): Row {
  const { id, name, since, renewsOn: on, renewsIn: inDays, lastContact, openPromises, urgentTickets, urgentSince, use } = one;
  return {
    id, name, since, openPromises, urgentTickets, urgentSince, late: one.wrong.some(({ kind }) => kind === "unpaid"), brief: isComing(one),
    bought: one.bought.map(({ from, name: what, amount, currency }) => [what, amount === null ? null : `${formatValue(amount, "money", currency)}${from === "subscription" ? " a month" : ""}`].filter(Boolean).join(", ") || "A subscription"),
    renewal: { state: inDays === null ? "missing" : inDays < 0 ? "passed" : "coming", on, inDays },
    lastContact: lastContact && { on: lastContact.on, kind: lastContact.kind },
    use: use && [
      use.lastOn === null ? `${many(use.people, "person", "people")} signed up` : `${formatValue(use.active, "count", null)} of ${many(use.people, "person", "people")} active in 4 weeks`,
      use.lastOn !== null && use.active === 0 && `the last one on ${formatDay(use.lastOn)}`, use.fresh > 0 && `${formatValue(use.fresh, "count", null)} new in 30 days`,
    ].filter(Boolean).join(", "),
  };
}
const contactOf = ({ knowledge: { state, late } }: Customers) => ({ state, late });

export async function listCustomers(ctx: Context, { show, page: at = 1 }: { show?: "missing" | "passed"; page?: number }): Promise<CustomersView> {
  const found = await readCustomers(ctx), all = seesCalls(ctx.role, ctx.workspace), { customers } = found;
  const risk = atRisk(customers), more = readyForMore(customers), rows = customers.map((one) => ({ one, row: rowOf(one) }));
  const state = (wanted: Row["renewal"]["state"]) => rows.filter(({ row }) => row.renewal.state === wanted);
  const listed = (show ? state(show) : rows).sort((a, b) => soonest(a.one, b.one)).map(({ row }) => row), from = (at - 1) * PAGE;
  const withReasons = (list: readonly Customer[], of: "wrong" | "more") => list.slice(0, MOST_LISTED).map((one) => ({ ...rowOf(one), reasons: one[of].map((reason) => lineOf(one.id, reason, all)) }));
  return {
    total: customers.length, missing: state("missing").length, passed: state("passed").length,
    risk: { total: risk.length, coming: customers.filter(isComing).length, customers: withReasons(risk, "wrong") }, more: { total: more.length, customers: withReasons(more, "more") },
    customers: listed.slice(from, from + PAGE), page: at, hasMore: listed.length > from + PAGE, contact: contactOf(found), knowsUse: customers.some((one) => one.use !== null),
  };
}

/** What to do about each thing that is wrong, in the order of the reasons. */
const FIX: Record<string, string> = {
  ticket: "Find out where the urgent ticket stands, and tell them yourself before you talk about the renewal.", unpaid: "Ask who can clear up the late payment. It may only be an old card.",
  quiet: "Write to them or call this week. Ask how it is going, and don't start with the contract.", unused: "Ask what keeps them from using it, and offer to go through it together.",
  complaint: "Go back to the problem they named, and say what has happened since.", competitor: "Ask what they are comparing, and what they miss.", promise: "Keep the open promise, or tell them when you will.",
};

/** Half a page. null if they aren't a customer, or don't renew in the next 90 days. */
export async function readRenewalBrief(ctx: Context, id: string): Promise<RenewalBrief> {
  const found = await readCustomers(ctx, id), [one] = found.customers;
  if (!one || !isComing(one)) throw new AppError("no_renewal");
  const all = seesCalls(ctx.role, ctx.workspace), line = (reason: CustomerReason) => lineOf(id, reason, all), late = one.renewsIn! <= 30, risky = one.wrong.length > 0;
  const use = one.use && one.use.lastOn !== null && one.use.active > 0 && !one.wrong.some((reason) => reason.kind === "unused") ? [{ kind: "use", text: `${rowOf(one).use!}.`, quote: null, link: page(id, "customer"), callId: null }] : [];
  const steps = one.wrong.flatMap(({ kind }) => FIX[kind] ?? []);
  return {
    customer: rowOf(one), stage: late ? "late" : "early", contact: contactOf(found),
    wrong: one.wrong.map(line), promises: one.promises.slice(0, MOST_LINES).map((quote) => fromQuote(id, "promise", `Said on ${formatDay(quote.on)}.`, quote, all)),
    good: [...use, ...one.praise.slice(0, MOST_LINES).map((quote) => fromQuote(id, "praise", `Said on ${formatDay(quote.on)}.`, quote, all))],
    steps: [
      ...steps,
      late ? `Agree on the terms before ${formatDay(one.renewsOn!)}, and ask who signs.` : `Set a date for a talk about the year, at the latest by ${formatDay(addDays(one.renewsOn!, -30))}.`,
      late ? "Check in your CRM if the contract has a date by which someone has to give notice." : "Ask what has to be true for them to stay, and write it down.",
      // Someone with an open problem isn't sold anything.
      ...(risky || one.more.length === 0 ? [] : ["Ask about what they said they need more of."]),
    ],
    more: risky ? null : one.more.map(line),
  };
}
