// What the reports should show for the sample. For tests only. Worked out
// from the finished rows, row by row, and not with the app's own queries.
import { addDays, localDay, mondayOf } from "./dates.ts";
import type { SampleRows } from "./generate.ts";

type Table = Record<string, number>;
const add = (table: Table, key: string, value: number) => { table[key] = (table[key] ?? 0) + value; };

/** The last four whole weeks, and the four before them. */
export function reportWeeks(today: string) {
  const to = addDays(mondayOf(today), -1);
  return { period: { from: addDays(to, -27), to }, before: { from: addDays(to, -55), to: addDays(to, -28) } };
}

export function websiteKey(rows: SampleRows, { from, to }: { from: string; to: string }) {
  const within = rows.dailyMetrics.filter((row) => row.day >= from && row.day <= to);
  const by = (metric: string, dimension: string) => { const table: Table = {}; for (const row of within) if (row.metric === metric) add(table, row.dimensionsJson[dimension]!, row.value); return table; };
  return {
    visitors: rows.dailyMetrics.find((row) => row.metric === "visitors_28_days" && row.day === to)?.value ?? null,
    channels: by("sessions", "channel"), actions: by("key_events", "channel"), pages: by("page_sessions", "page"), pageActions: by("page_key_events", "page"), devices: by("device_sessions", "device"),
  };
}

const CHANNEL_OF: Record<string, string> = { linkedin_ads: "LinkedIn", google_ads: "Google Ads" };
/** Spend, clicks, people, cost for each and the platforms' own leads, by platform and by the campaign's tag. */
export function paidKey(rows: SampleRows, timeZone: string, { from, to }: { from: string; to: string }) {
  type Sum = [spend: number, clicks: number, people: number, cost: number | null, platform: number];
  const within = rows.dailyMetrics.filter((row) => row.day >= from && row.day <= to);
  const leads = rows.leads.filter((lead) => { const day = localDay(lead.createdOn, timeZone); return !lead.createdByImport && Object.values(CHANNEL_OF).includes(lead.source ?? "") && day >= from && day <= to; });
  const sum = (metrics: typeof within, people: number): Sum => {
    const of = (metric: string) => metrics.filter((row) => row.metric === metric).reduce((all, row) => all + row.value, 0);
    return [of("ad_spend"), of("ad_clicks"), people, people > 0 ? Math.round(of("ad_spend") / people) : null, of("ad_leads")];
  };
  const parts = (metric: string, dimension: string) => { const table: Table = {}; for (const row of within) if (row.metric === metric) add(table, row.dimensionsJson[dimension]!, row.value); return table; };
  return {
    all: sum(within, leads.length),
    platforms: Object.fromEntries(Object.entries(CHANNEL_OF).map(([source, channel]) => [source, sum(within.filter((row) => row.source === source), leads.filter((lead) => lead.source === channel).length)])),
    campaigns: Object.fromEntries([...new Set(leads.map((lead) => lead.campaign!))].map((tag) => [tag, sum(within.filter((row) => row.dimensionsJson.campaign === tag), leads.filter((lead) => lead.campaign === tag).length)])),
    keywords: parts("ad_keyword_spend", "keyword"), terms: parts("ad_term_spend", "search"), pages: parts("ad_page_spend", "page"),
  };
}

/** Open deals at the end of a day: "pipeline: stage" to how many, what they are worth and the middle number of whole days in it. */
export function stagesKey(rows: SampleRows, day: string, timeZone: string) {
  const end = rows.dealEvents.filter((event) => localDay(event.happenedAt, timeZone) <= day);
  const midnight = (instant: Date) => localDay(instant, timeZone) > day;
  // The first moment of the next day, found by trying each minute from noon.
  let moment = Date.parse(`${day}T12:00:00Z`);
  while (!midnight(new Date(moment))) moment += 60_000;
  const found: Record<string, { value: number; days: number[] }> = {};
  for (const deal of rows.deals) {
    let stage = "", amount = 0, since = 0;
    for (const event of end.filter((one) => one.dealId === deal.id).sort((a, b) => a.happenedAt.getTime() - b.happenedAt.getTime())) {
      if (event.field === "stage") { stage = event.newValue!; since = event.happenedAt.getTime(); }
      if (event.field === "amount") amount = Number(event.newValue);
    }
    if (stage === "" || stage.startsWith("Closed")) continue;
    const one = (found[`${rows.pipelines.find((pipeline) => pipeline.id === deal.pipelineId)!.name}: ${stage}`] ??= { value: 0, days: [] });
    one.value += amount;
    one.days.push(Math.floor((moment - since) / 86_400_000));
  }
  return Object.fromEntries(Object.entries(found).map(([label, { value, days }]) => {
    const sorted = days.sort((a, b) => a - b), n = sorted.length;
    return [label, { value, deals: n, days: n % 2 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2 }];
  }));
}

/** The first day each company got to each step, in the workspace's time zone. */
export function funnelKey(rows: SampleRows, timeZone: string) {
  const steps = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const reach = (step: number, company: string | null | undefined, instant: Date | null | undefined) => {
    if (!company || !instant) return;
    const day = localDay(instant, timeZone), known = steps[step]!.get(company);
    if (known === undefined || day < known) steps[step]!.set(company, day);
  };
  for (const lead of rows.leads) { if (!lead.createdByImport) reach(0, lead.companyId, lead.createdOn); reach(1, lead.companyId, lead.qualifiedOn); }
  for (const deal of rows.deals) { reach(2, deal.companyId, deal.createdOn); if (deal.stage === "Closed won") reach(3, deal.companyId, deal.closedAt); }
  return {
    between: (from: string, to: string) => steps.map((step) => [...step.values()].filter((day) => day >= from && day <= to).length),
    /** Of the companies that became a lead on these days, how many got to each step on that day or later. */
    reached: (from: string, to: string) => { const born = [...steps[0]!].filter(([, day]) => day >= from && day <= to); return steps.map((step) => born.filter(([company, day]) => (step.get(company) ?? "") >= day).length); },
  };
}
