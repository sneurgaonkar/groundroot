// What the reports should show for the sample. For tests only. Worked out
// from the finished rows, row by row, and not with the app's own queries.
import { addDays, clock, localDay, mondayOf } from "./dates.ts";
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

/** What the AI assistants report should show, from the parts by assistant and by page. The channel has to say the same. */
export function assistantsKey(rows: SampleRows, { from, to }: { from: string; to: string }) {
  const by = (metric: string, dimension: string) => { const table: Table = {}; for (const row of rows.dailyMetrics) if (row.day >= from && row.day <= to && row.metric === metric) add(table, row.dimensionsJson[dimension]!, row.value); return table; };
  const { channels, actions } = websiteKey(rows, { from, to });
  return { visits: channels["AI assistants"]!, actions: actions["AI assistants"] ?? 0, assistants: by("ai_sessions", "assistant"), assistantActions: by("ai_key_events", "assistant"), pages: by("ai_page_sessions", "page"), pageActions: by("ai_page_key_events", "page") };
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

/**
 * New leads on these days, how many had an answer by `now`, and the middle wait in whole minutes of work. Only for leads with a company,
 * because the sample's leads have no email address. Every wait is walked through day by day.
 */
export function answersKey(rows: SampleRows, timeZone: string, { from, to }: { from: string; to: string }, now: Date, source?: string) {
  const at = clock(timeZone);
  const waits = rows.leads.filter((lead) => { const day = localDay(lead.createdOn, timeZone); return lead.companyId && !lead.createdByImport && day >= from && day <= to && (!source || lead.source === source); }).map((lead) => {
    const first = [...rows.activities.filter((one) => one.companyId === lead.companyId && (one.kind === "call" || one.kind === "meeting" || (one.kind === "email" && one.direction === "out"))).map((one) => one.happenedAt), ...rows.meetings.filter((one) => one.companyId === lead.companyId).map((one) => one.startsAt)]
      .filter((moment) => moment > lead.createdOn && moment <= now).sort((a, b) => a.getTime() - b.getTime())[0];
    if (!first) return Infinity;
    let minutes = 0;
    for (let day = localDay(lead.createdOn, timeZone); day <= localDay(first, timeZone); day = addDays(day, 1)) {
      if (["Sat", "Sun"].includes(new Date(day).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }))) continue;
      const start = Math.max(at(day, 9 * 60).getTime(), lead.createdOn.getTime()), end = Math.min(at(day, 17 * 60).getTime(), first.getTime());
      minutes += Math.max(0, end - start) / 60_000;
    }
    return minutes;
  }).sort((a, b) => a - b);
  const middle = (waits[Math.floor((waits.length - 1) / 2)]! + waits[Math.ceil((waits.length - 1) / 2)]!) / 2;
  return { leads: waits.length, answered: waits.filter((one) => one < Infinity).length, minutes: middle === Infinity ? null : Math.round(middle) };
}

/** What each of the 40 articles needs, decided by a person who read their numbers and the rules in docs/reports.md. */
export const ARTICLE_KEY = {
  refresh: ["holiday-coverage", "shift-handover", "part-time-nurses", "weekend-rotation", "clinic-opening-hours", "staffing-ratios"],
  merge: ["sick-day-checklist", "on-call-basics", "let-nurses-pick-shifts", "what-is-a-split-shift", "float-nurses"],
  promote: ["rota-software-checklist", "staff-shortage", "new-hire-schedule", "reduce-no-shows", "two-location-scheduling", "text-message-shift-swaps"],
  redirect: ["our-booth-in-denver", "shift-app-roundup", "webinar-recording-spring", "scheduling-survey"],
  remove: ["welcome-to-our-blog", "office-move", "old-release-notes"],
  keep: [
    "shift-planner-template", "nurse-shift-planner", "covering-sick-days", "overtime-rules-for-nurses", "on-call-schedules", "self-scheduling", "split-shifts", "float-pool", // these do well
    "flu-season-staffing", "ten-hour-shifts", "front-desk-coverage", "scheduling-for-pediatrics", // new
    "time-off-requests", "lunch-breaks", // lost clicks, and were changed since
    "schedule-color-codes", "printing-the-schedule", // too few numbers
  ],
} as const;
/** What the search report should find in the last four weeks. */
export const SEARCH_KEY = {
  /** The first is new, and had only one of the weeks before. */
  won: ["/guides/front-desk-coverage", "/guides/on-call-schedules"], lost: ["/guides/holiday-coverage"],
  nextPage: ["clinic scheduling software checklist", "clinic staff shortage", "new nurse orientation schedule", "staff no show policy", "multi location staff scheduling", "shift swap by text"],
  /** One was never clicked much, and the other fell in the last weeks. */
  rarelyClicked: ["holiday staffing clinic", "nurse overtime rules"],
  competing: ["how to cover sick days", "on call schedule clinic", "self scheduling nurses", "split shift schedule", "float pool nursing"],
};

/** Clicks and views of one page, one search or both on these days, added up from the rows. Every row is one whole week. */
export function searchSum(rows: SampleRows, page: string, query: string, { from, to }: { from: string; to: string }) {
  const found = rows.searchRows.filter((row) => row.page === page && row.query === query && row.weekStart >= from && row.weekStart <= to);
  return { clicks: found.reduce((sum, row) => sum + row.clicks, 0), views: found.reduce((sum, row) => sum + row.impressions, 0) };
}

/** What the Email report should show, added up from the rows one by one. Leads are the CRM's, from the channel Email. */
export function emailKey(rows: SampleRows, timeZone: string, { from, to }: { from: string; to: string }) {
  const emails: Record<string, Table> = {};
  for (const row of rows.dailyMetrics) if (row.metric.startsWith("email_") && row.day >= from && row.day <= to) add((emails[row.dimensionsJson.campaign!] ??= {}), row.metric.slice("email_".length), row.value);
  const all: Table = {};
  for (const one of Object.values(emails)) for (const [what, value] of Object.entries(one)) add(all, what, value);
  const on = (instant: Date | null | undefined) => { const day = instant ? localDay(instant, timeZone) : ""; return day >= from && day <= to; };
  const leads = rows.leads.filter((lead) => lead.source === "Email" && !lead.createdByImport && on(lead.createdOn));
  return { emails, all, leads: leads.length, newsletterLeads: leads.filter((lead) => lead.campaign === "newsletter").length, qualified: rows.leads.filter((lead) => lead.source === "Email" && on(lead.qualifiedOn)).length };
}
/** Of the last four weeks, a person who read the numbers would look at this email first, and at its words: it arrived like the others, as few people left, and a third as many clicked. */
export const EMAIL_LOOK = { email: "Shift tips: A word about our new logo", title: "The message" };

/** Six months of whole weeks, as the Win and loss report covers them. */
export const halfYear = (today: string) => { const to = addDays(mondayOf(today), -1); return { from: addDays(to, 1 - 26 * 7), to }; };
type Outcome = { deals: number; won: number; lost: number; rate: number | null; size: number | null; days: number | null; quotes: number };
const half = (values: number[]) => { const all = values.sort((a, b) => a - b), n = all.length; return n === 0 ? null : Math.round(n % 2 ? all[(n - 1) / 2]! : (all[n / 2 - 1]! + all[n / 2]!) / 2); };
/** What became of the deals that ended in these days, in every group the Win and loss report shows. Found by walking through the rows one by one. */
export function winLossKey(rows: SampleRows, timeZone: string, { from, to }: { from: string; to: string }) {
  const ended = rows.deals.filter((deal) => !deal.isOpen && localDay(deal.closedAt!, timeZone) >= from && localDay(deal.closedAt!, timeZone) <= to);
  const before = (deal: (typeof ended)[number]) => rows.calls.filter((call) => call.dealId === deal.id && call.consentConfirmed && !call.leftOut && call.startedAt <= deal.closedAt!);
  const said = (deal: (typeof ended)[number]) => before(deal).flatMap((call) => rows.utterances.filter((line) => line.callId === call.id && line.isCustomer));
  const quotes = (deal: (typeof ended)[number]) => { const lines = new Set(said(deal).map((line) => line.id)); return rows.quotes.filter((quote) => lines.has(quote.utteranceId!) && quote.topic !== "promise"); };
  const sum = (deals: typeof ended, topic?: string): Outcome => {
    const won = deals.filter((deal) => deal.isWon).length, few = deals.length < 10;
    return {
      deals: deals.length, won, lost: deals.length - won, rate: few ? null : won / deals.length,
      size: half(deals.map((deal) => deal.amount!)), days: half(deals.map((deal) => Math.round((deal.closedAt!.getTime() - deal.createdOn.getTime()) / 86_400_000))),
      quotes: deals.flatMap(quotes).filter((quote) => topic === undefined || quote.topic === topic).length,
    };
  };
  const by = (groups: (deal: (typeof ended)[number]) => string[], among = ended) => Object.fromEntries([...new Set(among.flatMap(groups))].map((group) => [group, sum(among.filter((deal) => groups(deal).includes(group)))]));
  const company = (deal: (typeof ended)[number]) => rows.companies.find((one) => one.id === deal.companyId)!;
  const size = (people: number) => (people < 50 ? "Under 50 people" : people < 100 ? "50 to 99 people" : people < 250 ? "100 to 249 people" : people < 1_000 ? "250 to 999 people" : "1,000 people or more");
  const named = (deal: (typeof ended)[number]) => ["Brindlecrew", "Ovelshift", "Pellorota"].filter((name) => said(deal).some((line) => line.text.includes(name)) || deal.closeReason?.includes(name));
  const heard = ended.filter((deal) => said(deal).length > 0), times = (deal: (typeof ended)[number]) => ended.filter((one) => one.closeReason === deal.closeReason).length;
  return {
    all: sum(ended), heard: heard.length,
    reasons: by((deal) => [deal.closeReason === null || deal.closeReason === undefined ? "No reason given" : times(deal) < 3 ? "Rarer reasons" : deal.closeReason]),
    industries: by((deal) => [company(deal).segment!]), sizes: by((deal) => [size(company(deal).employees!)]), sources: by((deal) => [deal.source!]),
    competitors: by((deal) => (named(deal).length > 0 ? named(deal) : ["No competitor named"]), ended.filter((deal) => heard.includes(deal) || named(deal).length > 0)),
    topics: Object.fromEntries([...new Set(heard.flatMap((deal) => quotes(deal).map((quote) => quote.topic)))].map((topic) => [topic, sum(heard.filter((deal) => quotes(deal).some((quote) => quote.topic === topic)), topic)])),
    /** The only groups that stand out. They were planted in outcomes.ts. */
    verdicts: ["Do more: 50 to 99 people", "Stop, or change how you sell: 100 to 249 people"],
  };
}

/** Lost deals that are worth another look on a day, by what they missed and by the month they named. Shift trades are the one missed feature that is live. */
export function reopenKey(rows: SampleRows, timeZone: string, today: string) {
  const lost = rows.deals.filter((deal) => !deal.isOpen && !deal.isWon && localDay(deal.closedAt!, timeZone) <= addDays(today, -60)
    && !rows.deals.some((other) => other.companyId === deal.companyId && other.id !== deal.id && (other.isOpen || other.closedAt! > deal.closedAt!)));
  const quiet = new Set(rows.people.filter((person) => person.optedOutAt).map((person) => person.companyId));
  const ids = (deals: typeof lost) => deals.map((deal) => deal.id!).sort();
  const asked = lost.filter((deal) => !quiet.has(deal.companyId));
  return {
    lost: lost.length, optedOut: ids(lost.filter((deal) => quiet.has(deal.companyId))),
    feature: ids(asked.filter((deal) => deal.closeReason === "Missing feature: shift trades")),
    never: ids(asked.filter((deal) => /payroll|Spanish/.test(deal.closeReason ?? ""))),
    date: ids(asked.filter((deal) => { const named = deal.closeReason?.match(/ask again in (\w+ \d{4})$/); return !!named && new Date(`1 ${named[1]} UTC`).toISOString().slice(0, 10) <= today; })),
  };
}
