// Reports: a page read in a minute, and the rows behind it. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { targetView } from "./targets.ts";

const instant = z.iso.datetime();
const day = z.iso.date();
export const reportId = z.enum(["website", "paid", "email", "search", "content", "assistants", "pipeline", "funnel", "win-loss", "revenue", "signups", "events"]);
const unit = z.enum(["count", "money", "rate"]);
const period = z.object({ from: day, to: day });
const state = z.enum(["above", "below", "usual", "too_early", "not_over", "too_short", "too_few", "unknown"]);
/** Which rows a number opens. */
export const opensView = z.object({ show: z.string().max(40), part: z.string().max(800).nullable(), from: day, to: day });

export const reportView = z.object({
  report: reportId, period, /** As many days before. */ before: period, currency: z.string(),
  /** The main point, in one or two sentences made by code. */
  main: z.string(),
  numbers: z.array(z.object({
    id: z.string(), title: z.string(), unit, currency: z.string().nullable(), value: z.number().nullable(), before: z.number().nullable(),
    state, /** Against the usual level. A difference that luck can make is never called a change. */ say: z.string(),
    late: z.boolean(), complete: z.boolean(), sample: z.boolean(), notes: z.array(z.string()), opens: opensView,
  })).max(5),
  trend: z.object({ title: z.string(), note: z.string(), unit, currency: z.string().nullable(), usual: z.number().nullable(), points: z.array(z.object({ weekStart: day, value: z.number().nullable(), complete: z.boolean() })) }).nullable(),
  standouts: z.object({ state: z.enum(["found", "none", "nothing"]), say: z.string(), held: z.array(z.string()), found: z.array(z.object({ id: z.string(), title: z.string(), state: z.enum(["above", "below"]), say: z.string(), where: z.string().nullable() })).max(3) }),
  /** Read when someone looks, like the rows, so that a changed target is never behind. A saved copy has none. */
  targets: z.array(targetView).default([]),
  tables: z.array(z.object({
    id: z.string(), title: z.string(), note: z.string().nullable(), rowTitle: z.string(), bars: z.boolean(), currency: z.string().optional(), columns: z.array(z.object({ title: z.string(), unit: z.enum(["count", "money", "rate", "days", "hours", "place", "change"]) })),
    /** `opens` has one entry for each value. */
    rows: z.array(z.object({ label: z.string(), note: z.string().optional(), link: z.url({ protocol: /^https?$/ }).optional(), total: z.boolean().optional(), values: z.array(z.number().nullable()), opens: z.array(opensView.nullable()) })),
  })),
  notes: z.array(z.string()), asOf: instant.nullable(),
});
export const savedReport = z.object({ report: reportView, builtAt: instant, /** Something new came in since it was made. */ old: z.boolean() });
export const reportRowsView = z.object({
  number: z.object({ id: z.string(), title: z.string(), unit, text: z.string(), version: z.number(), factKey: z.string().nullable() }), period, currency: z.string(),
  rows: z.array(z.object({ id: z.string(), kind: z.enum(["lead", "deal", "day", "company", "signup", "quote"]), title: z.string(), detail: z.string().nullable(), on: day, value: z.number() })),
  total: z.number(), next: z.string().nullable(),
});

export const reportsApi = {
  /** Makes a new copy, unless there is one from the last two minutes or someone else is making it. Then `made` is false. */
  refreshReport: { method: "POST", path: "/api/reports/:report/refresh", access: ["owner", "editor", "reader"], returns: savedReport.extend({ made: z.boolean() }) },
  reportRows: { method: "GET", path: "/api/reports/rows/:show", access: ["owner", "editor", "reader"], query: z.object({ from: day, to: day, part: z.string().max(800).optional(), after: z.string().max(200).optional() }), returns: reportRowsView },
} as const;
