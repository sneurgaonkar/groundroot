// What each number is, in code, and what the company's approved facts change
// about it. A fact can replace the wording and a few settings. Settings we
// can't use never pass silently: the number says that it fell back.
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { z } from "zod";
import { facts } from "../db/schema.ts";
import { METRICS, type Definition, type MetricId, type MetricsContext, type Unit } from "./types.ts";

/** Which kind of data a number is made from. One source fills each kind, so nothing counts twice. */
export type Family = "leads" | "deals" | "visits" | "search" | "spend";

type Plain = {
  title: string; unit: Unit; text: string; splitBy: Definition["splitBy"]; better: Definition["better"];
  families: Family[];
  /** The fact whose words replace `text`. */
  key: string;
  /** Other facts that change how it is counted. */
  also?: string[];
  /** Raise it by one when the code starts to count differently. */
  version: number;
};

const own = (id: MetricId) => `definition.${id}`;
const QUALIFIED = "definition.qualified_lead";
const BRAND = "definition.brand_search_terms";

export const CATALOG: Record<MetricId, Plain> = {
  leads: { title: "New leads", unit: "count", text: "Contacts created in your CRM. Contacts that came from an import are left out.", splitBy: "channel", better: "up", families: ["leads"], key: "definition.lead", version: 1 },
  qualified_leads: { title: "Qualified leads", unit: "count", text: "Contacts that sales accepted, counted on the day their stage first became qualified.", splitBy: "channel", better: "up", families: ["leads"], key: QUALIFIED, version: 1 },
  deals_created: { title: "Deals created", unit: "count", text: "New deals, counted on the day they were created.", splitBy: "channel", better: "up", families: ["deals"], key: own("deals_created"), version: 1 },
  deals_created_value: { title: "Value of new deals", unit: "money", text: "The first amount each deal was given, counted on the day it got it.", splitBy: "channel", better: "up", families: ["deals"], key: own("deals_created_value"), version: 1 },
  open_pipeline: { title: "Open pipeline", unit: "money", text: "The value of every deal that was open at the end of the period.", splitBy: "channel", better: "up", families: ["deals"], key: own("open_pipeline"), version: 1 },
  pushed_deals: { title: "Pushed deals", unit: "count", text: "Open deals whose close date moved to a later month.", splitBy: "channel", better: "down", families: ["deals"], key: own("pushed_deals"), version: 1 },
  pushed_value: { title: "Value of pushed deals", unit: "money", text: "The value of open deals whose close date moved to a later month.", splitBy: "channel", better: "down", families: ["deals"], key: own("pushed_value"), version: 1 },
  won_revenue: { title: "Won revenue", unit: "money", text: "The value of deals on the day they were won.", splitBy: "channel", better: "up", families: ["deals"], key: "definition.won", version: 1 },
  win_rate: { title: "Win rate", unit: "rate", text: "Deals won as a share of all deals won or lost, over the 90 days that end with the period.", splitBy: null, better: "up", families: ["deals"], key: own("win_rate"), also: ["definition.won", "definition.lost"], version: 1 },
  sessions: { title: "Visits", unit: "count", text: "Visits to your website, as your analytics tool counts them.", splitBy: "channel", better: "up", families: ["visits"], key: own("sessions"), version: 1 },
  key_events: { title: "Key actions", unit: "count", text: "Actions on your website that you marked as important in your analytics tool, such as a demo request.", splitBy: "channel", better: "up", families: ["visits"], key: own("key_events"), version: 1 },
  brand_clicks: { title: "Search clicks with your name", unit: "count", text: "Clicks from Google search where the search had your company or product name in it.", splitBy: "query", better: "up", families: ["search"], key: BRAND, version: 1 },
  non_brand_clicks: { title: "Other search clicks", unit: "count", text: "Clicks from Google search where the search didn't have your name in it.", splitBy: "query", better: "up", families: ["search"], key: BRAND, version: 1 },
  ad_spend: { title: "Ad spend", unit: "money", text: "What you spent on ads, as the ad platforms report it.", splitBy: "campaign", better: null, families: ["spend"], key: own("ad_spend"), version: 1 },
  cost_per_qualified_lead: { title: "Cost per qualified lead", unit: "money", text: "Ad spend divided by the qualified leads from the same channels. Channels without spend are left out.", splitBy: null, better: "down", families: ["spend", "leads"], key: own("cost_per_qualified_lead"), also: [QUALIFIED], version: 1 },
};

export type Settings = {
  countImports: boolean;
  /** null: nobody said which words are ours. */
  brandTerms: string[] | null;
};
const DEFAULTS: Settings = { countImports: false, brandTerms: null };

/** The settings we can follow. Anything else in a fact's value, even one unknown word, is refused as a whole. */
const VALUES: Record<string, z.ZodType<Partial<Settings>>> = {
  "definition.lead": z.strictObject({ crm_field: z.literal("createdate").optional(), leave_out: z.enum(["imports", "nothing"]) }).transform((value) => ({ countImports: value.leave_out === "nothing" })),
  [QUALIFIED]: z.strictObject({ crm_field: z.literal("lifecycle_stage"), equals: z.literal("sales_qualified") }).transform(() => ({})),
  "definition.won": z.strictObject({ crm_field: z.literal("deal_stage"), equals: z.string().regex(/^closed won$/i) }).transform(() => ({})),
  "definition.lost": z.strictObject({ crm_field: z.literal("deal_stage"), equals: z.string().regex(/^closed lost$/i) }).transform(() => ({})),
  [BRAND]: z.strictObject({ contains: z.array(z.string().trim().min(1).max(100)).min(1).max(20) }).transform((value) => ({ brandTerms: value.contains })),
};

type FactRow = { key: string; statement: string; valueJson: unknown; status: string; supersedesId: string | null };

/**
 * How often the approved wording of a key has changed: once for each approval,
 * and once for each time it stood without an approved fact in between. Facts
 * are kept when they are replaced, so the number only ever goes up.
 */
export function changesOf(rows: readonly Pick<FactRow, "status" | "supersedesId">[]): number {
  if (rows.length === 0) return 0;
  const startedOver = rows.filter((row) => row.supersedesId === null).length - 1;
  const standsWithout = rows.every((row) => row.status !== "approved");
  return rows.length + Math.max(0, startedOver) + (standsWithout ? 1 : 0);
}

export type Defined = { definition: Definition; notes: string[] };
export type Definitions = { all: Record<MetricId, Defined>; settings: Settings };

export async function loadDefinitions({ db }: Pick<MetricsContext, "db">): Promise<Definitions> {
  const keys = [...new Set(METRICS.flatMap((id) => [CATALOG[id].key, ...(CATALOG[id].also ?? [])]))];
  const rows: FactRow[] = await db
    .select({ key: facts.key, statement: facts.statement, valueJson: facts.valueJson, status: facts.status, supersedesId: facts.supersedesId })
    .from(facts)
    .where(and(inArray(facts.key, keys), or(eq(facts.status, "approved"), and(eq(facts.status, "retired"), isNotNull(facts.approvedAt)))));

  const settings = { ...DEFAULTS };
  const ignored = new Set<string>();
  const approved = new Map(rows.filter((row) => row.status === "approved").map((row) => [row.key, row]));
  for (const [key, fact] of approved) {
    const value = VALUES[key]?.safeParse(fact.valueJson);
    if (value?.success) Object.assign(settings, value.data);
    else ignored.add(key);
  }
  const define = (id: MetricId): Defined => {
    const { title, unit, text, splitBy, better, key, also = [], version } = CATALOG[id];
    const fact = approved.get(key);
    const notes = [key, ...also].filter((one) => ignored.has(one)).map((one) =>
      `The approved fact "${one}" has no counting rule that Groundroot can follow, so this is counted the standard way: ${CATALOG[one === key ? id : one === QUALIFIED ? "qualified_leads" : "won_revenue"].text}`);
    return {
      definition: {
        id, title, unit, splitBy, better,
        version: version + [key, ...also].reduce((sum, one) => sum + changesOf(rows.filter((row) => row.key === one)), 0),
        text: fact?.statement ?? text, factKey: fact ? key : null,
      },
      notes,
    };
  };
  return { all: Object.fromEntries(METRICS.map((id) => [id, define(id)])) as Record<MetricId, Defined>, settings };
}
