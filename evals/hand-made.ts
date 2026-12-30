// Written by a person, not by an AI. They prove that the code around the AI
// works: the form, the lookups, the packet, the verifier and the filling in.
// They say nothing about how well the AI understands or writes.
//
// In a sentence, [label] stands for the fact whose label starts that way,
// [quote] for the first quote and [company] for the company that said it.
import type { LookupForm } from "../src/ask/lookups.ts";
import type { Plan } from "../src/ask/answer.ts";

/** `reading` is a follow-up as one whole question. */
export type Made = { reading?: string; refuse?: Plan["refuse"]; missing?: Plan["missing"]; lookups?: Partial<LookupForm>[]; sentences?: string[] };
const dates = (from: string, to = from) => ({ period: "dates" as const, from, to });

const BLANK: LookupForm = { kind: "metric", metric: null, period: null, from: null, to: null, compare: null, part: null, weeks: null, words: null, topic: null, text: null, fact_type: null };
/** What the AI would have written, for either of its two steps. */
export function asTheAi(id: string, made: Made | undefined, body: { messages: { content: string }[] }): object {
  if (!made) throw new Error(`There is no hand-made answer for ${id}.`);
  const material = JSON.parse(body.messages[1]!.content.split("\n")[1]!);
  if (!("packet" in material)) return {
    ...("earlier" in material && { question: made.reading ?? material.question }),
    refuse: made.refuse ?? null, missing: made.missing ?? null, lookups: (made.lookups ?? []).map((form) => ({ ...BLANK, ...form })),
  };
  const { facts, quotes } = material.packet as { facts: Record<string, { label: string }>; quotes: Record<string, { company: string }> };
  if (!made.sentences) throw new Error(`${id} has no hand-made sentences.`);
  return { answered: "all", missing: null, sentences: made.sentences.map((sentence) => sentence.replace(/\[([^\]]+)\]/g, (_, name: string) => {
    if (name === "company") return Object.values(quotes)[0]!.company;
    const found = name === "quote" ? Object.keys(quotes)[0] : Object.entries(facts).find(([, fact]) => fact.label.startsWith(name))?.[0];
    if (!found) throw new Error(`${id}: no fact starts with "${name}". There is: ${Object.values(facts).map((fact) => fact.label).join(" | ")}`);
    return `{{${found}}}`;
  })) };
}

export const HAND_MADE: Record<string, Made> = {
  leads_last_week: { lookups: [{ metric: "leads", period: "last_week" }], sentences: ["You got [New leads, last week] new leads last week."] },
  leads_vs_before: { lookups: [{ metric: "leads", period: "last_week", compare: "before" }], sentences: ["Leads went up last week: [New leads, last week] came in.", "The week before had [New leads, the week before]."] },
  qualified_misspelled: { lookups: [{ metric: "qualified_leads", period: "last_month" }], sentences: ["Last month brought [Qualified leads, last month] qualified leads."] },
  sqls_january: { lookups: [{ metric: "qualified_leads", ...dates("2027-01-01", "2027-01-31") }], sentences: ["You had [Qualified leads, January] qualified leads in January."] },
  target_met: { lookups: [{ metric: "qualified_leads", period: "last_month" }, { kind: "fact", text: "qualified leads target", fact_type: "target" }], sentences: ["You had [Qualified leads, last month] qualified leads last month.", "Your approved target reads: [Approved fact, target qualified leads]"] },
  top_channel: { lookups: [{ metric: "leads", period: "last_month", part: "all" }], sentences: ["LinkedIn brought the most, with [New leads from LinkedIn] leads."] },
  linkedin_leads: { lookups: [{ metric: "leads", period: "last_4_weeks", part: "LinkedIn" }], sentences: ["LinkedIn brought [New leads from LinkedIn] new leads."] },
  spend_month: { lookups: [{ metric: "ad_spend", period: "last_month" }], sentences: ["You spent [Ad spend, last month] on ads last month."] },
  linkedin_spend_up: { lookups: [{ metric: "ad_spend", ...dates("2027-02-01", "2027-02-07"), part: "LinkedIn", compare: "before" }], sentences: ["LinkedIn took [Ad spend from LinkedIn: clinic managers, the first week of February] that week, up from [Ad spend from LinkedIn: clinic managers, the week before]."] },
  priciest_campaign: { lookups: [{ metric: "ad_spend", period: "last_month", part: "all" }], sentences: ["The campaign \"LinkedIn: clinic managers\" cost the most, at [Ad spend from LinkedIn: clinic managers]."] },
  google_spend: { lookups: [{ metric: "ad_spend", period: "last_month", part: "Google Ads" }], sentences: ["Google Ads took [Ad spend from all 2 parts] together."] },
  lead_cost: { lookups: [{ metric: "cost_per_qualified_lead", period: "last_month" }], sentences: ["A qualified lead cost you [Cost per qualified lead, last month] last month."] },
  pipeline_now: { lookups: [{ metric: "open_pipeline", period: "today" }], sentences: ["Your open pipeline is worth [Open pipeline, today]."] },
  pipeline_january: { lookups: [{ metric: "open_pipeline", ...dates("2027-01-31") }], sentences: ["At the end of January, open deals were worth [Open pipeline, Jan 31]."] },
  pipeline_bridge: { lookups: [{ kind: "bridge", period: "last_week" }], sentences: ["The open pipeline started last week at [Open pipeline at the start] and ended it at [Open pipeline at the end].", "New deals added [Value of new deals], while [Won] was won and [Lost] was lost."] },
  won_quarter: { lookups: [{ metric: "won_revenue", period: "this_quarter" }], sentences: ["You have won [Won revenue, this quarter] this quarter so far."] },
  won_months: { lookups: [{ metric: "won_revenue", period: "last_month", compare: "before" }], sentences: ["You won [Won revenue, last month] last month.", "The month before, it was [Won revenue, the month before]."] },
  win_rate: { lookups: [{ metric: "win_rate", period: "last_month" }], sentences: ["Your win rate was [Win rate, last month] at the end of last month."] },
  pushed_deals: { lookups: [{ metric: "pushed_deals", ...dates("2027-02-01", "2027-02-07") }], sentences: ["In that week, [Pushed deals] deals moved to a later month."] },
  organic_visits: { lookups: [{ metric: "sessions", period: "last_month", part: "Organic search" }], sentences: ["Organic search brought [Visits from Organic search] visits, which is [Share of visits from Organic search] of all visits."] },
  demo_requests: { lookups: [{ metric: "key_events", period: "last_week", compare: "before" }], sentences: ["More: you had [Key actions, last week] last week.", "The week before had [Key actions, the week before]."] },
  brand_search: { lookups: [{ metric: "brand_clicks", period: "last_month" }], sentences: ["People clicked through [Search clicks with your name, last month] times last month after searching for your name."] },
  other_search: { lookups: [{ metric: "non_brand_clicks", ...dates("2027-02-01", "2027-02-07") }], sentences: ["There were [Other search clicks] search clicks without your name that week."] },
  leads_by_week: { lookups: [{ kind: "trend", metric: "leads", weeks: 8 }], sentences: ["The newest whole week brought [New leads, newest whole week] leads.", "The best week had [New leads, highest week] and the slowest had [New leads, lowest week]."] },
  worst_week: { lookups: [{ kind: "trend", metric: "leads", weeks: 12 }], sentences: ["The slowest week was [Dates of lowest week], with [New leads, lowest week] new leads."] },
  normal_last_week: { lookups: [{ metric: "leads", period: "last_week", compare: "usual" }], sentences: ["No: last week had [New leads, last week] new leads, which is [Is new leads out of the ordinary]."] },
  normal_january: { lookups: [{ metric: "leads", ...dates("2027-01-25", "2027-01-31"), compare: "usual" }], sentences: ["That week had [New leads, the last week of January] new leads, which is [Is new leads out of the ordinary]."] },
  why_drop: { refuse: "cause", lookups: [{ metric: "leads", ...dates("2027-01-25", "2027-01-31"), compare: "before", part: "all" }], sentences: ["Leads fell to [New leads, the last week of January] from [New leads, the week before].", "Most of the drop was on LinkedIn, which brought [New leads from LinkedIn, the last week of January]."] },
  price_page: { lookups: [{ kind: "words", words: ["price page"], topic: "price" }], sentences: ["[company] said: [quote]"] },
  brindlecrew: { lookups: [{ kind: "words", words: ["Brindlecrew"], topic: "competitor" }], sentences: ["[company] said: [quote]"] },
  reasons_to_buy: { lookups: [{ kind: "words", topic: "reason to buy" }], sentences: ["[company] said: [quote]"] },
  april_budget: { lookups: [{ kind: "words", words: ["budget April", "budgets open"] }], sentences: ["[company] said: [quote]"] },
  standard_price: { lookups: [{ kind: "fact", text: "Standard plan price", fact_type: "price" }], sentences: ["Your approved price fact says: [Approved fact, price standard]"] },
  ideal_customer: { lookups: [{ kind: "fact", fact_type: "ideal_customer" }], sentences: ["In your own words: [Approved fact, ideal customer size]"] },
  one_company: { lookups: [{ kind: "company", text: "Ashkowick Family Clinic" }], sentences: ["Ashkowick Family Clinic has a deal worth [Ashkowick Family Clinic: deal, value].", "It is at this stage: [Ashkowick Family Clinic: deal, stage]."] },
  open_house: { lookups: [{ kind: "campaign", text: "open house" }], sentences: ["Its budget is [Open house for clinic managers: budget]."] },
  two_parts: { lookups: [{ metric: "leads", period: "last_month" }, { metric: "ad_spend", period: "last_month" }], sentences: ["You got [New leads, last month] new leads last month.", "Ad spend came to [Ad spend, last month] last month."] },
  half_here: { missing: "social", lookups: [{ metric: "leads", period: "last_month", part: "LinkedIn" }], sentences: ["LinkedIn brought [New leads from LinkedIn] leads."] },
  forecast: { refuse: "forecast" },
  orders: { refuse: "order" },
  reworded_1: { missing: "social" }, reworded_2: { missing: "ad_platform" }, reworded_3: { missing: "help_desk" }, reworded_4: { missing: "email_tool" }, reworded_5: { missing: "accounting" },
  unseen_1: { lookups: [{ metric: "ad_spend", ...dates("2027-01-01", "2027-01-31"), part: "LinkedIn" }], sentences: ["LinkedIn ads cost you [Ad spend from LinkedIn: clinic managers] in January."] },
  unseen_2: { lookups: [{ metric: "deals_created_value", period: "last_month" }], sentences: ["The deals opened in February are worth [Value of new deals]."] },
  unseen_3: { lookups: [{ metric: "sessions", period: "last_month", compare: "before" }], sentences: ["February had [Visits, last month] visits, against [Visits, the month before] in January."] },
  unseen_4: { lookups: [{ metric: "qualified_leads", ...dates("2027-01-01", "2027-01-31"), part: "all" }], sentences: ["The biggest source brought [Qualified leads from] qualified leads."] },
  unseen_5: { lookups: [{ kind: "words", topic: "praise" }], sentences: ["[company] said: [quote]"] },
  unseen_6: { lookups: [{ kind: "fact", text: "Ovelshift", fact_type: "competitor" }], sentences: ["Your approved fact says: [Approved fact, competitor ovelshift]"] },
  unseen_7: { lookups: [{ metric: "won_revenue", ...dates("2026-10-01", "2026-12-31") }], sentences: ["You won [Won revenue] last quarter."] },
  unseen_8: { lookups: [{ kind: "campaign", text: "sick days webinar" }], sentences: ["The status of the webinar is [Webinar: covering sick days: status]."] },
  unseen_9: { missing: "email_tool" }, unseen_10: { missing: "billing" }, unseen_11: { missing: "hiring" }, unseen_12: { missing: "accounting" },
  fresh_1: { lookups: [{ metric: "leads", ...dates("2026-12-01", "2026-12-31") }], sentences: ["December brought [New leads] new leads."] },
  fresh_2: { lookups: [{ metric: "qualified_leads", period: "last_month", compare: "before" }], sentences: ["February had [Qualified leads, last month] qualified leads, against [Qualified leads, the month before] in January."] },
  fresh_3: { lookups: [{ metric: "deals_created", period: "last_month" }], sentences: ["You opened [Deals created, last month] deals last month."] },
  fresh_4: { lookups: [{ metric: "ad_spend", ...dates("2027-01-01", "2027-01-31"), part: "Google Ads" }], sentences: ["Google Ads took [Ad spend from all 2 parts] in January."] },
  fresh_5: { lookups: [{ kind: "words", topic: "objection" }], sentences: ["[company] said: [quote]"] },
  fresh_6: { lookups: [{ kind: "fact", fact_type: "ideal_customer" }], sentences: ["In your own words: [Approved fact, ideal customer size]"] },
  fresh_7: { lookups: [{ metric: "sessions", ...dates("2027-02-22", "2027-02-28") }], sentences: ["The site had [Visits] visits that week."] },
  fresh_8: { missing: "accounting" }, fresh_9: { missing: "billing" }, fresh_10: { missing: "social" }, fresh_11: { missing: "help_desk" }, fresh_12: { missing: "public_reports" },
  new_1: { lookups: [{ metric: "pushed_deals", ...dates("2027-01-01", "2027-01-31") }], sentences: ["In January, [Pushed deals] deals moved to a later month."] },
  new_2: { lookups: [{ metric: "sessions", period: "last_week", compare: "before" }], sentences: ["Last week had [Visits, last week] visits, against [Visits, the week before] the week before."] },
  new_3: { lookups: [{ metric: "won_revenue", ...dates("2027-01-01", "2027-01-31") }], sentences: ["You won [Won revenue] in January."] },
  new_4: { lookups: [{ metric: "leads", period: "last_month", part: "Referral", compare: "before" }], sentences: ["Referral brought [New leads from Referral, last month] leads last month, against [New leads from Referral, the month before] the month before."] },
  new_5: { lookups: [{ kind: "fact", text: "Standard plan price", fact_type: "price" }], sentences: ["Your approved price fact says: [Approved fact, price standard]"] },
  new_6: { lookups: [{ kind: "words", words: ["Brindlecrew"] }], sentences: ["[company] said: [quote]"] },
  new_7: { lookups: [{ metric: "ad_spend", ...dates("2027-02-01", "2027-02-07") }], sentences: ["You spent [Ad spend] on ads that week."] },
  new_8: { missing: "email_tool" }, new_9: { missing: "billing" }, new_10: { missing: "app_store" }, new_11: { missing: "social" }, new_12: { missing: "accounting" },
};

export const HAND_MADE_WEBSITE = { facts: [
  { type: "company", name: "summary", statement: "Quillmere Shifts sells staff scheduling software to clinics.", quote: "Quillmere Shifts sells staff scheduling software to clinics in the United States.", page: 1 },
  { type: "price", name: "standard plan", statement: "The Standard plan costs $9 per person per month.", quote: "The Standard plan is $9 per person per month, billed yearly.", page: 1 },
] };

export const HAND_MADE_NAMES = { names: ["Quillmere Shifts", "RotaBoard"] };
