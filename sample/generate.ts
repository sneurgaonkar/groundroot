// Makes Quillmere Shifts, the made-up company. The same day and time zone
// always give the same rows. Weeks run from 1 to 26, and week 26 is the last
// whole week before today. Chance only picks details: weekly totals follow
// STEADY, so that an ordinary week never looks like news and a planted one does.
import type { activities, aiAnswers, aiQuestions, calls, campaigns, changes, companies, dailyMetrics, dealEvents, deals, documents, emailResults, facts, factSources, forms, leads, linkSuggestions, meetings, outputs, owners, pageGroups, people, pipelines, quotes, searchRows, settingsSnapshots, sitePages, sources, stages, utterances, watchedPages } from "../src/db/schema.ts";
import { COLD_SERIES, coldResults, eventLists, OPTED_OUT } from "./people-lists.ts";
import { PLACES } from "../src/campaigns/links.ts";
import { addArticles } from "./articles.ts";
import { answersFor } from "./answers.ts";
import { linksFor } from "./links.ts";
import { addDays, clock, mondayOf } from "./dates.ts";
import { ACTIVITY, CLINIC_KINDS, COMPETITOR_PAGE, COMPETITORS, CUSTOMER, DOCUMENTS, FACTS, FIRST_NAMES, FORMS, JOBS, LAST_NAMES, LEFT_OUT, LIBRARY, PAGE_CHANGE, PIPELINES, PLANTED, REP, STAGES, STEM_ENDS, STEM_STARTS, WITH_A_NAME, type Line, type Topic } from "./text.ts";
import { addAccountLists, type AccountListRows } from "./account-lists.ts";
import { addAds, platformLeads, type AdDay } from "./ads.ts";
import { addDealPeople, type DealPeopleRows } from "./deal-people.ts";
import { ticketsFor } from "./tickets.ts";
import { addEmails } from "./email.ts";
import { addOutcomes } from "./outcomes.ts";
import { addRevenue, type RevenueRows } from "./revenue.ts";
import { addWeb, type WebDay } from "./web.ts";

export const SOURCE_ID = "smp_source";
export const WEEKS = 26;
const LAST_DAY = WEEKS * 7;

type Row<T extends { $inferInsert: unknown }> = T["$inferInsert"];
/** The words of an email. load.ts turns them into a fingerprint and encrypted text. */
export type PersonRow = Omit<Row<typeof people>, "emailHash" | "emailEncrypted"> & { email: string };
/** The same for an owner, without the encrypted text: only the fingerprint is kept. */
export type OwnerRow = Omit<Row<typeof owners>, "emailHash"> & { email: string };
export type MeetingRow = Omit<Row<typeof meetings>, "guestsHashJson"> & { guests: string[] };
export type SampleRows = {
  sources: Row<typeof sources>[]; companies: Row<typeof companies>[]; people: PersonRow[]; campaigns: Row<typeof campaigns>[];
  leads: Row<typeof leads>[]; deals: Row<typeof deals>[]; dealEvents: Row<typeof dealEvents>[]; dailyMetrics: Row<typeof dailyMetrics>[]; settingsSnapshots: Row<typeof settingsSnapshots>[];
  calls: Row<typeof calls>[]; utterances: Row<typeof utterances>[]; meetings: MeetingRow[]; eventPeople: ({ id: string } & ReturnType<typeof eventLists>[number])[]; emailResults: (Omit<Row<typeof emailResults>, "emailHash"> & { email: string })[]; changes: Row<typeof changes>[];
  watchedPages: Row<typeof watchedPages>[]; outputs: Row<typeof outputs>[]; facts: Row<typeof facts>[]; factSources: Row<typeof factSources>[];
  documents: Row<typeof documents>[]; quotes: Row<typeof quotes>[];
  searchRows: Row<typeof searchRows>[]; sitePages: Row<typeof sitePages>[]; pageGroups: Row<typeof pageGroups>[];
  owners: OwnerRow[]; pipelines: Row<typeof pipelines>[]; stages: Row<typeof stages>[]; forms: Row<typeof forms>[]; activities: Row<typeof activities>[];
  aiQuestions: Row<typeof aiQuestions>[]; aiAnswers: Row<typeof aiAnswers>[]; linkSuggestions: Row<typeof linkSuggestions>[];
  tickets: ReturnType<typeof ticketsFor>;
} & DealPeopleRows & AccountListRows & RevenueRows;

// --- Chance, always the same ---

/** Each part of the sample has its own stream, so changing one part leaves the others alone. */
function chance(part: string) {
  let state = 0x51a7;
  for (const char of part) state = Math.imul(state ^ char.charCodeAt(0), 0x01000193) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!;
  return { next, int, pick };
}
type Chance = ReturnType<typeof chance>;

/** Small swings, in percent. Never more than 6 apart from the middle, and never all near it. */
const STEADY = [5, -5, 4, -6, 6, -4, 5, -5];
const steady = (value: number, week: number, shift: number) => value * (1 + STEADY[(week + shift) % 8]! / 100);

/** Splits a whole number by weight. The parts always add up to it. */
function split(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let before = 0;
  let given = 0;
  return weights.map((weight) => {
    before += weight;
    const part = Math.round((total * before) / sum) - given;
    given += part;
    return part;
  });
}

const id = (kind: string, n: number | string, digits = 4) => `smp_${kind}_${String(n).padStart(digits, "0")}`;
const synced = (rowId: string) => ({ id: rowId, sourceId: SOURCE_ID, externalId: rowId.slice(4) });
/** Day 0 is the Monday of week 1. */
const monday = (week: number) => (week - 1) * 7;
const toWeekday = (day: number) => { const n = ((day % 7) + 7) % 7; return n > 4 ? day - (n - 4) : day; };
const slug = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

// --- Deals: decided week by week first, turned into rows afterwards ---

type Deal = {
  created: number; amount: number; changes: { day: number; amount: number }[];
  closed?: { day: number; won: boolean }; push?: number; kind: "usual" | "big" | "late" | "stale";
};

function planDeals(): Deal[] {
  const dice = chance("deals");
  const deals: Deal[] = [];
  const add = (created: number, amount: number, kind: Deal["kind"] = "usual") => {
    const deal: Deal = { created: toWeekday(created), amount, changes: [], kind };
    deals.push(deal);
    return deal;
  };
  /** What the deal is worth after everything planned so far. */
  const amountOn = (deal: Deal) => deal.changes.at(-1)?.amount ?? deal.amount;
  const hundreds = (value: number) => Math.round(value / 100) * 100;

  for (let i = 0; i < 30; i++) add(dice.int(-70, -10), dice.int(120, 300) * 100, i % 8 === 0 ? "stale" : "usual");

  for (let week = 1; week <= WEEKS; week++) {
    const start = monday(week);
    const free = deals.filter((deal) => deal.kind === "usual" && !deal.closed && deal.created <= start - 9 && (deal.push === undefined || deal.push <= start - 33));

    // New deals. Their total stays steady, even in the two weeks with a big one.
    const planted: [number, Deal["kind"]][] = [];
    if (week === 8) planted.push([14_000, "late"]);
    if (week === 15) planted.push([72_000, "big"]);
    if (week === 16) planted.push([64_000, "big"]);
    if ([1, 2, 4, 5, 6, 7].includes(week)) planted.push([dice.int(120, 260) * 100, "stale"]);
    for (const [amount, kind] of planted) add(start + 2, amount, kind);
    const count = 5 - planted.length;
    const rest = steady(100_000, week, 2) - planted.reduce((sum, [amount]) => sum + amount, 0);
    for (const part of split(Math.round(rest / 100), Array.from({ length: count }, () => dice.int(60, 140)))) add(start + dice.int(0, 4), part * 100);

    // Deals that close: those whose total comes nearest to the target.
    const close = (target: number, won: boolean, picked: Deal[]) => {
      for (const deal of picked) deal.closed ??= { day: start + dice.int(1, 4), won };
      return target - picked.reduce((sum, deal) => sum + amountOn(deal), 0);
    };
    const nearest = (size: 1 | 2, target: number): Deal[] => {
      const open = free.filter((deal) => !deal.closed);
      const sets = open.flatMap((one, i) => (size === 1 ? [[one]] : open.slice(i + 1).map((other) => [one, other])));
      const away = (set: Deal[]) => Math.abs(set.reduce((sum, deal) => sum + amountOn(deal), 0) - target);
      return sets.reduce((best, set) => (away(set) < away(best) ? set : best));
    };
    const late = deals.find((deal) => deal.kind === "late");
    if (week === 18) {
      // Signed on the Sunday night before this week. See how the rows are made below.
      late!.closed = { day: start - 1, won: true };
      close(0, true, nearest(1, 28_000));
    } else {
      close(0, true, week % 2 ? nearest(1, steady(22_000, week, 4)) : nearest(2, steady(42_000, week, 4)));
    }
    // Two or three lost deals, in turn. Week 1 loses only two, so that the 90-day win rate starts near its usual level.
    const three = week % 2 === 1 && week > 1;
    const lost = steady(three ? 60_000 : 42_000, week, 6);
    close(0, false, nearest(2, three ? close(lost, false, [dice.pick(free.filter((deal) => !deal.closed))]) : lost));

    // One deal is pushed, always a small one. It then stays open for at least 33 days.
    const target = week % 2 ? 17_000 : 24_000;
    const pushed = free.filter((deal) => !deal.closed && deal.push === undefined).sort((a, b) => Math.abs(amountOn(a) - target) - Math.abs(amountOn(b) - target))[0]!;
    pushed.push = start + 2;

    // One deal grows a little and another shrinks a little.
    const staying = free.filter((deal) => !deal.closed && deal !== pushed);
    const grows = dice.pick(staying);
    const shrinks = dice.pick(staying.filter((deal) => deal !== grows));
    grows.changes.push({ day: start + dice.int(0, 3), amount: hundreds(amountOn(grows) + steady(3_600, week, 2)) });
    shrinks.changes.push({ day: start + dice.int(0, 3), amount: hundreds(amountOn(shrinks) - steady(2_400, week, 5)) });
  }

  // In week 22 the two big deals are pushed too.
  deals.filter((deal) => deal.kind === "big").forEach((deal, i) => { deal.push = monday(22) + 1 + i * 2; });

  // The planted deals get the first numbers, so the answer key can name them.
  const order = ["big", "late", "stale", "usual"];
  return deals.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.created - b.created);
}

/**
 * Whose leads they are. A company with a deal wrote to us in the weeks before it, and as many new companies come in one
 * week as in the next. Everyone else is a colleague at a company we already know. A lead keeps the segment it had, so
 * that no week has more of one segment than was planned.
 */
function placeLeads(leads: { companyId?: string | null; createdOn: Date; qualifiedOn?: Date | null; day: number }[], deals: { company: string; day: number }[], companies: { id: string; segment?: string | null }[], lastDay: number, dice: Chance): void {
  const segments = new Map(companies.map((company) => [company.id, company.segment]));
  const had = new Map(leads.map((lead) => [lead, segments.get(lead.companyId ?? "")]));
  const free = new Set(leads.filter((lead) => lead.companyId !== null));
  /** Each company and the day of its first contact. Those with a deal from before the sample's first weeks were here already. */
  const here = new Map(deals.filter((deal) => deal.day < 14).map((deal) => [deal.company, -1]));
  const take = (company: string, from: number, to: number, ready: boolean) => {
    const found = [...free].filter((lead) => lead.day >= from && lead.day <= to && (!ready || !!lead.qualifiedOn) && had.get(lead) === segments.get(company));
    const lead = found.length > 0 ? dice.pick(found) : null;
    if (!lead) return false;
    lead.companyId = company;
    here.set(company, lead.day);
    return free.delete(lead);
  };
  const others = companies.map((company) => company.id).filter((company) => !deals.some((deal) => deal.company === company));
  for (const deal of deals.filter((one) => one.day >= 14)) if (!take(deal.company, deal.day - 21, deal.day - 3, true)) take(deal.company, deal.day - 21, deal.day - 1, false);
  others.forEach((company, i) => { const start = Math.floor((i * lastDay) / others.length / 7) * 7; take(company, start, start + 6, false); });
  for (const lead of free) {
    const known = [...here].filter(([company, day]) => day <= lead.day && segments.get(company) === had.get(lead));
    if (known.length > 0) lead.companyId = dice.pick(known)[0];
    else here.set(lead.companyId!, lead.day); // The first of its segment stays where it was.
  }
}

// --- Everything else ---

export const CAMPAIGNS = [
  { id: "smp_campaign_1", name: "LinkedIn: clinic managers", goal: "Demo requests from clinic managers", channel: "LinkedIn", linkTag: "linkedin-clinic-managers", plannedLeads: 400, formIds: ["smp_form_1"] as string[] | null, budget: 9_600_000, starts: 0, ends: null, status: "running", audience: "Clinic managers with 20 to 200 people", steps: null, page: { place: "linkedin_ad", path: "clinics" } },
  { id: "smp_campaign_2", name: "Google: our own name", goal: "Catch people who already search for us", channel: "Google Ads", linkTag: "google-brand", plannedLeads: 110, formIds: null as string[] | null, budget: 1_400_000, starts: 0, ends: null, status: "running", audience: null, steps: null, page: null },
  { id: "smp_campaign_3", name: "Google: staff scheduling", goal: "Demo requests from people comparing tools", channel: "Google Ads", linkTag: "google-scheduling", plannedLeads: 90, formIds: ["smp_form_1"] as string[] | null, budget: 4_600_000, starts: 0, ends: null, status: "running", audience: "People who compare scheduling tools", steps: null, page: { place: "google_ad", path: "scheduling" } },
  { id: "smp_campaign_4", name: "Monthly newsletter", goal: "Bring back clinics that went quiet", channel: "Email", linkTag: "newsletter", plannedLeads: null, formIds: null as string[] | null, budget: 0, starts: 0, ends: null, status: "running", audience: "Clinics that asked once and went quiet", steps: null, page: { place: "email", path: "whats-new" } },
  { id: "smp_campaign_5", name: "Webinar: covering sick days", goal: "80 sign-ups from office managers", channel: "Events", linkTag: "webinar-sick-days", plannedLeads: 80, formIds: ["smp_form_2"] as string[] | null, budget: 350_000, starts: 56, ends: 97, status: "ended", audience: null, steps: null, page: null },
  { id: "smp_campaign_6", name: "Open house for clinic managers", goal: "25 visitors in Columbus", channel: "Events", linkTag: "open-house", plannedLeads: 25, formIds: null as string[] | null, budget: 600_000, starts: LAST_DAY + 35, ends: LAST_DAY + 36, status: "planned", audience: "Clinic managers near Columbus",
    steps: [["Book the room", true], ["Invite the clinics on our list", true], ["The sign-up form works, and a test lead shows up in the CRM", false], ["Sales knows it's coming and what to say", false]] as [string, boolean][],
    page: { place: "partner", path: "open-house" } },
  { id: "smp_campaign_7", name: "Winter: clinics with more than one site", goal: "10 calls with office managers", channel: "Cold email", linkTag: "winter-clinics", plannedLeads: null, formIds: null as string[] | null, budget: null, starts: LAST_DAY - 27, ends: null, status: "running", audience: "Office managers at clinics with more than one site", steps: null, page: null },
] as const;

/** Leads per week by channel. The small changes stay well inside the noise rules. */
function leadPlan(week: number): Record<string, number> {
  if (week === 21) return { LinkedIn: 1, "Google Ads": 8, "Organic search": 6, Referral: 2, Email: 2, Events: 2 };
  if (week === 26) return { LinkedIn: 22, "Google Ads": 12, "Organic search": 9, Referral: 3, Email: 4, Events: 3 };
  if (week === 20) return { LinkedIn: 15, "Google Ads": 8, "Organic search": 6, Referral: 2, Email: 2, Events: 2 };
  return { LinkedIn: [14, 16, 15][week % 3]!, "Google Ads": [8, 7, 9, 8][week % 4]!, "Organic search": [6, 5, 7][(week + 1) % 3]!, Referral: 2, Email: [2, 3][week % 2]!, Events: [2, 1, 2][week % 3]! };
}
const QUALIFIED = { LinkedIn: () => 4, "Google Ads": () => 3, "Organic search": () => 2, Referral: (week: number) => (week % 3 === 0 ? 1 : 0), Email: (week: number) => (week % 3 === 1 ? 1 : 0), Events: (week: number) => (week % 3 === 2 ? 1 : 0) };

const SESSIONS = { LinkedIn: 520, "Google Ads": 910, "Organic search": 2_100, Referral: 380, Email: 290, Direct: 880 };
const SEARCHES = { quillmere: 260, "quillmere shifts": 170, "clinic staff scheduling": 240, "nurse shift planner": 190, "medical office schedule template": 210, "staff scheduling software": 120 };
/** What Google names of a common search. The rest of its clicks came with longer searches that hold the same words. */
const NAMED = 0.4, OTHERS = "All other searches";
/** Cents and clicks a week, and the budget for a day in cents. */
const ADS = [
  { campaign: "linkedin-clinic-managers", source: "linkedin_ads", spend: 360_000, clicks: 430, budget: 60_000 },
  { campaign: "google-brand", source: "google_ads", spend: 52_000, clicks: 310, budget: 10_000 },
  { campaign: "google-scheduling", source: "google_ads", spend: 171_000, clicks: 520, budget: 30_000 },
];
const WEB_DAYS = [17, 19, 18, 17, 15, 7, 7];
const AD_DAYS = [16, 16, 16, 16, 16, 10, 10];

/** Rows of the sample for a workspace whose local day is `today`. */
export function generateSample(today: string, timeZone: string): SampleRows {
  const firstDay = addDays(mondayOf(today), -LAST_DAY);
  const dayText = (day: number) => addDays(firstDay, day);
  const at = clock(timeZone);
  const time = (day: number, minutes: number) => at(dayText(day), minutes);
  const inWorkHours = (dice: Chance) => dice.int(9 * 60, 16 * 60);

  // Companies and people
  const companyRows = Array.from({ length: 220 }, (_, i) => {
    const dice = chance(`company${i}`);
    const n = (i * 57) % 220;
    const name = `${STEM_STARTS[n % 20]}${STEM_ENDS[Math.floor(n / 20)]} ${CLINIC_KINDS[i % 8]}`;
    const employees = i < 2 ? 640 + i * 70 : dice.pick([dice.int(14, 49), dice.int(50, 240), dice.int(50, 240)]);
    return { ...synced(id("company", i + 1)), name, domain: `${slug(name)}.example`, employees, segment: employees < 50 ? "Single clinic" : employees <= 250 ? "Clinic group" : "Regional network" };
  });
  const personName = (n: number) => { const k = (n * 487) % 1280; return [FIRST_NAMES[k % 32]!, LAST_NAMES[Math.floor(k / 32)]!] as const; };
  const person = (rowId: string, n: number, company: number | null, email?: (first: string, last: string, domain: string) => string): PersonRow => {
    const [first, last] = personName(n);
    const domain = company === null ? "quillmere.example" : companyRows[company]!.domain;
    return { ...synced(rowId), companyId: company === null ? null : companyRows[company]!.id, name: `${first} ${last}`, email: email ? email(first, last, domain) : `${slug(first)}.${slug(last)}@${domain}`, isInternal: company === null };
  };
  const staff = Array.from({ length: 45 }, (_, i) => person(id("staff", i + 1, 2), 400 + i, null));
  const contacts = Array.from({ length: 250 }, (_, i) => person(id("person", i + 1), i, i < 220 ? i : i - 220));
  // 15 people entered twice: ten with the same email typed differently, five with a second email.
  const duplicates = Array.from({ length: 15 }, (_, i) => person(id("person", 251 + i), 40 + i, 40 + i, (first, last, domain) =>
    i < 10 ? `${first}.${last}@${domain}` : `${first[0]!.toLowerCase()}${slug(last)}@${domain}`));

  // Deals
  const plans = planDeals();
  const dealRows: SampleRows["deals"] = [];
  const events: SampleRows["dealEvents"] = [];
  const reps = staff.slice(0, 8);
  const ownerRows = reps.map((rep, i): OwnerRow => ({ ...synced(id("owner", i + 1, 2)), name: rep.name, email: rep.email, isActive: true }));
  const pipelineRows = PIPELINES.map((name, i) => ({ ...synced(id("pipeline", i + 1, 1)), name, position: i, isActive: true }));
  // Both have stages with the same names, as two pipelines often do. Only the ID tells them apart.
  const stageRows = pipelineRows.flatMap((pipeline) => STAGES.map((name, i) => ({ ...synced(`${pipeline.id.replace("pipeline", "stage")}_${i + 1}`), pipelineId: pipeline.id, name, position: i, isOpen: !name.startsWith("Closed"), isWon: name === "Closed won", isActive: true })));
  plans.forEach((plan, i) => {
    const dice = chance(`deal${i}`);
    const dealId = id("deal", i + 1);
    const company = companyRows[i]!;
    const owner = ownerRows[i % reps.length]!;
    const pipeline = pipelineRows[company.segment === "Single clinic" ? 0 : 1]!;
    // April is when both buyers say their budgets open. Take the first one that is a later month.
    const april = () => { const pushedOn = dayText(plan.push!); const year = Number(pushedOn.slice(0, 4)); return addDays(pushedOn, 33) <= `${year}-04-15` ? `${year}-04-15` : `${year + 1}-04-15`; };
    const planned = plan.kind === "stale" ? dayText(plan.created + dice.int(30, 45))
      : plan.kind === "big" ? april()
      : dayText(plan.closed ? plan.closed.day + dice.int(-1, 9) : LAST_DAY + dice.int(plan.push === undefined ? 8 : 35, 70));

    type Step = { field: "created" | "stage" | "amount" | "close_date" | "owner"; value: string | null; when: Date };
    const steps: Step[] = [];
    const created = time(plan.created, dice.int(9 * 60, 11 * 60));
    // Until it is pushed, a deal is due within days, so the new date is always in a later month.
    const firstDate = plan.push === undefined ? planned : dayText(plan.push + 2);
    const start: [Step["field"], string | null][] = [["created", null], ["stage", "Discovery"], ["amount", String(plan.amount * 100)], ["close_date", firstDate], ["owner", owner.name!]];
    for (const [field, value] of start) steps.push({ field, value, when: created });
    for (const change of plan.changes) steps.push({ field: "amount", value: String(change.amount * 100), when: time(change.day, dice.int(12 * 60, 14 * 60)) });
    if (plan.push !== undefined) steps.push({ field: "close_date", value: planned, when: time(plan.push, 15 * 60) });

    const end = plan.closed?.day ?? (plan.kind === "stale" ? plan.created + 21 : LAST_DAY - 2);
    const stageDays = new Set<number>();
    for (let n = dice.int(1, 3); n > 0; n--) stageDays.add(toWeekday(dice.int(plan.created + 3, end - 1)));
    // An open deal that isn't stale was touched in the last few weeks.
    if (!plan.closed && plan.kind !== "stale" && plan.created < 140) stageDays.add(toWeekday(dice.int(LAST_DAY - 28, LAST_DAY - 3)));
    [...stageDays].filter((day) => day > plan.created && day < end).sort((a, b) => a - b).slice(-3)
      .forEach((day, n) => steps.push({ field: "stage", value: ["Demo", "Proposal", "Contract"][n]!, when: time(day, inWorkHours(dice)) }));
    if (plan.closed) {
      // The late one is signed at 11:30 PM in Los Angeles on a Sunday, which is already Monday in the East.
      const when = plan.kind === "late" ? clock("America/Los_Angeles")(dayText(plan.closed.day), 23 * 60 + 30) : time(plan.closed.day, dice.int(16 * 60 + 30, 17 * 60 + 30));
      steps.push({ field: "stage", value: plan.closed.won ? "Closed won" : "Closed lost", when });
    }

    // The deal's current state is what its events add up to, never a second story.
    const state = new Map<string, string | null>();
    steps.sort((a, b) => a.when.getTime() - b.when.getTime()).forEach(({ field, value, when }, n) => {
      events.push({ ...synced(`${dealId}_${String(n + 1).padStart(2, "0")}`), dealId, field, oldValue: state.get(field) ?? null, newValue: value, happenedAt: when, origin: "crm" });
      state.set(field, value);
    });
    const stage = state.get("stage")!;
    dealRows.push({
      ...synced(dealId), companyId: company.id, name: `${company.name}: ${company.segment === "Single clinic" ? "one site" : "all sites"}`, ownerRef: owner.name, ownerId: owner.id, stage,
      pipelineId: pipeline.id, stageId: stageRows.find((one) => one.pipelineId === pipeline.id && one.name === stage)!.id,
      amount: Number(state.get("amount")), currency: "USD", createdOn: created, closedAt: plan.closed ? steps.at(-1)!.when : null, closeDate: state.get("close_date")!,
      source: dice.pick(["LinkedIn", "LinkedIn", "Google Ads", "Organic search", "Referral", "Events"]), isOpen: !plan.closed, isWon: stage === "Closed won",
    });
  });

  // Leads
  type Lead = SampleRows["leads"][number] & { day: number };
  const leadRows: Lead[] = [];
  const leadDice = chance("leads");
  const tagFor = (channel: string, day: number) => {
    if (channel === "Google Ads") return leadDice.next() < 0.35 ? "google-brand" : "google-scheduling";
    if (channel === "Events") return day >= 56 && day <= 97 ? "webinar-sick-days" : null;
    return channel === "LinkedIn" ? "linkedin-clinic-managers" : channel === "Email" ? "newsletter" : null;
  };
  for (let week = 1; week <= WEEKS; week++) {
    for (const [channel, count] of Object.entries(leadPlan(week))) {
      for (let n = 0; n < count; n++) {
        const paused = week === 21 && channel === "LinkedIn";
        const day = paused ? monday(21) : monday(week) + leadDice.pick([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6]);
        leadRows.push({ ...synced(id("lead", leadRows.length + 1)), companyId: leadDice.next() < 0.6 ? leadDice.pick(companyRows).id : null, createdOn: time(day, paused ? 8 * 60 + 10 : leadDice.int(8 * 60, 20 * 60)), qualifiedOn: null, source: channel, campaign: tagFor(channel, day), createdByImport: false, day });
      }
    }
    for (const [channel, count] of Object.entries(QUALIFIED)) {
      for (let n = count(week); n > 0; n--) {
        const day = monday(week) + (week === 1 ? 4 : leadDice.int(0, 4));
        const ready = leadRows.filter((lead) => lead.source === channel && !lead.qualifiedOn && lead.day <= day - 2 && lead.day >= day - 20);
        if (ready.length > 0) leadDice.pick(ready).qualifiedOn = time(day, inWorkHours(leadDice));
      }
    }
  }
  placeLeads(leadRows, dealRows.map((deal, i) => ({ company: deal.companyId!, day: plans[i]!.created })), companyRows, monday(WEEKS + 1), chance("whose lead"));
  const imported = Array.from({ length: 300 }, (_, i): SampleRows["leads"][number] => ({
    ...synced(id("lead", 1001 + i)), companyId: null, createdOn: new Date(time(monday(23) + 2, 14 * 60 + 10).getTime() + i * 1_000), qualifiedOn: null, source: "Import", campaign: null, createdByImport: true,
  }));

  // Web, search and ad numbers, one row per day
  const metrics: SampleRows["dailyMetrics"] = [];
  const settings: SampleRows["settingsSnapshots"] = [];
  const web: WebDay[] = [];
  const ads: AdDay[] = [];
  const measure = (day: number, source: string, metric: string, dimensions: Record<string, string>, value: number, zeros = false) => {
    const date = dayText(day);
    if (value > 0 || zeros) metrics.push({ ...synced(`smp_m_${date}_${metric}_${Object.values(dimensions).map(slug).join("_")}`), day: date, source, metric, dimensionsJson: dimensions, value, isFinal: source !== "search_console" || addDays(date, 3) <= today });
  };
  for (let week = 1; week <= WEEKS; week++) {
    const start = monday(week);
    const growth = 1 + week * 0.004;
    const eachDay = (total: number, weights: number[], save: (day: number, value: number) => void) => split(Math.round(total), weights).forEach((value, n) => save(start + n, value));
    const paused = week === 21;
    Object.entries(SESSIONS).forEach(([channel, usual], n) => {
      const total = paused && channel === "LinkedIn" ? 46 : steady(usual, week, n) * growth;
      const visits = (day: number, from: string, value: number) => { measure(day, "google_analytics", "sessions", { channel: from }, value); web.push({ day, metric: "sessions", channel: from, value }); };
      eachDay(total, WEB_DAYS, (day, value) => {
        // More of them every week: a fifth of what other websites send at first, and close to half in the end.
        const fromAi = channel === "Referral" ? Math.round(value * (0.2 + week * 0.01)) : 0;
        visits(day, channel, value - fromAi);
        if (fromAi > 0) visits(day, "AI assistants", fromAi);
      });
    });
    const others = new Map<number, number>();
    Object.entries(SEARCHES).forEach(([query, usual], n) => {
      eachDay(steady(usual, week, n) * growth, WEB_DAYS, (day, value) => {
        const isBrand = query.includes("quillmere"), named = isBrand ? value : Math.round(value * NAMED);
        measure(day, "search_console", "search_clicks", { query }, named);
        measure(day, "search_console", "search_impressions", { query }, named * (isBrand ? 3 : 24) + (day % 5));
        if (!isBrand) others.set(day, (others.get(day) ?? 0) + value - named);
      });
    });
    others.forEach((value, day) => { measure(day, "search_console", "search_clicks", { query: OTHERS }, value); measure(day, "search_console", "search_impressions", { query: OTHERS }, value * 24); });
    ADS.forEach(({ campaign, source, spend, clicks, budget }) => {
      const off = paused && source === "linkedin_ads";
      for (let n = 0; n < 7; n++) {
        const day = dayText(start + n);
        settings.push({ ...synced(`smp_set_${day}_${campaign}`), day, campaignRef: `${source}|${campaign}`, name: CAMPAIGNS.find((one) => one.linkTag === campaign)!.name, status: off ? "paused" : "running", budget, currency: "USD" });
      }
      const days = off ? [1, 0, 0, 0, 0, 0, 0] : AD_DAYS;
      eachDay(off ? 18_400 : steady(spend, week, 0), days, (day, value) => { measure(day, source, "ad_spend", { campaign, currency: "USD" }, value); ads.push({ day, source, campaign, what: "spend", value }); });
      eachDay(off ? 22 : steady(clicks, week, 3), days, (day, value) => { measure(day, source, "ad_clicks", { campaign }, value); ads.push({ day, source, campaign, what: "clicks", value }); });
    });
  }
  // Every lead from a web channel filled in the demo form, so both tools agree. Events happen offline.
  const forms = new Map<string, number>();
  for (const lead of leadRows) if (lead.source !== "Events") forms.set(`${lead.day}|${lead.source}`, (forms.get(`${lead.day}|${lead.source}`) ?? 0) + 1);
  let referred = 0;
  // The CRM has one name for everyone another website sent. The analytics tool knows which of them came from an AI assistant: every third one.
  for (const [key, count] of forms) { const [day, source] = key.split("|"), channel = source === "Referral" && ++referred % 3 === 0 ? "AI assistants" : source; measure(Number(day), "google_analytics", "key_events", { channel: channel!, event: "demo_request" }, count); web.push({ day: Number(day), metric: "key_events", channel: channel!, value: count }); }
  addWeb(web, LAST_DAY, measure, split);
  addAds([...ads, ...platformLeads(leadRows, ADS)], LAST_DAY, measure, split);
  addEmails(WEEKS, monday, measure);

  const website = addArticles({ weeks: WEEKS, sourceId: SOURCE_ID, today, dayText, time, daily: metrics, steady });

  // Calls
  const callRows: SampleRows["calls"] = [];
  const lines: SampleRows["utterances"] = [];
  const quoteRows: SampleRows["quotes"] = [];
  const addCall = (deal: number, day: number, minutes: number, title: string, script: Line[] | null, seconds = 0) => {
    const callId = id("call", callRows.length + 1);
    const company = companyRows[deal]!;
    let second = 4;
    const startedAt = time(day, minutes);
    /** The customer's job, if one of their lines in this call says it. */
    const job = JOBS.find(({ says }) => script?.some(([isCustomer, text]) => isCustomer && text === says))?.group ?? null;
    const { closedAt, isWon } = dealRows[deal]!;
    script?.forEach(([isCustomer, text, topic, from], n) => {
      const lineId = `${callId}_${String(n + 1).padStart(2, "0")}`;
      lines.push({ id: lineId, callId, position: n + 1, speakerRef: isCustomer ? contacts[deal]!.id : reps[deal % reps.length]!.id, isCustomer, startSecond: second, text });
      if (topic) quoteRows.push({
        id: id("quote", quoteRows.length + 1), utteranceId: lineId, companyId: company.id, topic, text, startSecond: second, approvedForUse: false,
        theme: LIBRARY[from ?? text]?.theme ?? null, isStrong: LIBRARY[from ?? text]?.strong ?? false, exact: true, speakerRoleGroup: job,
        companyType: company.segment, callType: isWon && closedAt! <= startedAt ? "customer" : "sales",
      });
      second += 3 + Math.round(text.split(" ").length / 2.4);
    });
    callRows.push({ ...synced(callId), companyId: company.id, dealId: dealRows[deal]!.id, title: `${title} with ${company.name}`, startedAt, minutes: Math.ceil((script ? second : seconds) / 60), readState: script ? "read" : null, consentConfirmed: script !== null, matchConfidence: 1, fileKey: null });
  };
  /** Deals a call could be about on that day, leaving out the planted ones. */
  const alive = (day: number) => plans.flatMap((plan, i) => (plan.kind === "usual" && plan.created < day && (!plan.closed || plan.closed.day > day) ? [i] : []));

  addCall(0, plans[0]!.push!, 14 * 60, "Contract review", PLANTED.april[0]!);
  addCall(1, plans[1]!.push!, 14 * 60, "Contract review", PLANTED.april[1]!);
  // The other planted calls each belong to a different company, so that one never counts twice.
  const stillOpen = plans.flatMap((plan, i) => (plan.kind === "usual" && !plan.closed && plan.created < monday(24) ? [i] : []));
  PLANTED.pricePage.forEach((script, n) => addCall(stillOpen[n]!, monday(25) + n, 11 * 60, "Pricing call", script));
  addCall(stillOpen[4]!, monday(24) + 1, 13 * 60, "Demo", PLANTED.competitor);
  addCall(stillOpen[5]!, monday(24) + 3, 10 * 60, "Follow-up call", null, 1_260);
  addCall(alive(monday(16) + 1)[0]!, monday(16) + 1, 15 * 60, "First call", PLANTED.orders);
  addCall(plans.findIndex((plan) => plan.closed?.won && plan.kind === "usual" && plan.closed.day < monday(9)), monday(12) + 2, 10 * 60, "Check-in", PLANTED.overtime);

  const callDice = chance("calls");
  // Each list is used in turn, so that the same words come back as late as possible.
  const turns = new Map<readonly string[], number>();
  const fromList = (list: readonly string[]) => { const turn = turns.get(list) ?? 0; turns.set(list, turn + 1); return list[turn % list.length]!; };
  const topics = Object.keys(CUSTOMER.topics) as Topic[];
  for (let n = 0; n < 111; n++) {
    const week = (n % WEEKS) + 1;
    const day = monday(week) + callDice.int(0, 4);
    const deal = callDice.pick(alive(day).filter((i) => !stillOpen.slice(0, 6).includes(i)));
    const say = (topic: Topic): Line => {
      const from = fromList(CUSTOMER.topics[topic]);
      return [true, from.replace("{n}", String(companyRows[deal]!.employees)).replace("{rival}", COMPETITORS[1 + (n % 2)]!), topic, from];
    };
    const rep = (list: string[]): Line => [false, callDice.pick(list)];
    const first = topics[n % topics.length]!;
    const second = topics[(n + 1 + (n % 5)) % topics.length]!;
    addCall(deal, day, inWorkHours(callDice), callDice.pick(["First call", "Demo", "Follow-up call"]), [
      rep(REP.open), [true, fromList(CUSTOMER.now).replace("{n}", String(companyRows[deal]!.employees))], rep(REP.dig), say(first), rep(REP.react),
      ...(second === first ? [] : [say(second), rep(REP.dig), [true, callDice.pick(["That's most of it.", "Honestly, it depends on the week.", "I'd have to ask the rest of the team.", "More than I'd like."])] as Line]),
      rep(REP.close), [true, callDice.pick(CUSTOMER.end)],
      // By company, so that the same person never has two jobs.
      ...(deal % 5 < JOBS.length ? [[false, "One more thing for my notes. What is your role there?"], [true, JOBS[deal % 5]!.says]] as Line[] : []),
    ]);
  }
  // A few kind words were cleared for use in public. The overtime number was not.
  quoteRows.filter((quote) => quote.topic === "praise" && !/\d/.test(quote.text)).slice(0, 6).forEach((quote) => { quote.approvedForUse = true; });

  // Five colleagues at one company ask for a demo in the last week, days around a call. The list of accounts that got active finds it.
  // Only who they work for is changed, so that no number moves.
  const busy = callRows.findLast((call) => call.startedAt >= time(monday(WEEKS), 0))!.companyId!;
  leadRows.filter((lead) => lead.day >= monday(WEEKS) && lead.companyId === null).slice(0, 5).forEach((lead) => { lead.companyId = busy; });

  // The customer who cut overtime also praises one of our people by name. Last in line, so that no other quote gets another ID.
  const praised = callRows.find((call) => call.title.startsWith("Check-in"))!;
  const theirs = lines.filter((line) => line.callId === praised.id);
  const first = quoteRows.find((quote) => quote.utteranceId === theirs[1]!.id)!;
  WITH_A_NAME.forEach(([isCustomer, words, topic], n) => {
    const [who, by] = [theirs[isCustomer ? 1 : 0]!, reps.find((rep) => rep.id === theirs[0]!.speakerRef)!.name!.split(" ")[0]!];
    const line = { ...who, id: `${praised.id}_${String(theirs.length + n + 1).padStart(2, "0")}`, position: theirs.length + n + 1, startSecond: 58 + n * 5, text: words.replace("{rep}", by) };
    lines.push(line);
    if (topic) quoteRows.push({ ...first, id: id("quote", quoteRows.length + 1), utteranceId: line.id, topic, text: words.replace("{rep}", "[name]"), startSecond: line.startSecond, theme: null, isStrong: false, exact: false });
  });
  // Four calls that no quote comes from, each for its own reason. The other calls were read as usual.
  LEFT_OUT.forEach(({ why, title, script }, n) => {
    const deal = stillOpen[6 + n]!;
    addCall(deal, monday(25) + n, 16 * 60, title, script.map(([who, words]) => [who === "customer" || who === "nobody knows", words]));
    const call = callRows.at(-1)!;
    call.leftOut = why;
    lines.filter((line) => line.callId === call.id).forEach((line, i) => { if (script[i]![0] === "other rep") line.speakerRef = reps[(deal + 1) % reps.length]!.id; else if (script[i]![0] === "nobody knows") line.speakerRef = "Unknown speaker"; });
  });

  // Meetings: two on each of the next ten business days
  const meetingRows: MeetingRow[] = [];
  const openDeals = [0, 1, ...plans.flatMap((plan, i) => (plan.kind === "usual" && !plan.closed ? [i] : []))];
  for (let date = addDays(today, 1); meetingRows.length < 20; date = addDays(date, 1)) {
    if ([0, 6].includes(new Date(date).getUTCDay())) continue;
    for (const minutes of [10 * 60, 14 * 60 + 30]) {
      const i = openDeals[meetingRows.length]!;
      const what = { Discovery: "Intro call", Demo: "Demo", Proposal: "Proposal review", Contract: "Contract questions" }[dealRows[i]!.stage] ?? "Call";
      meetingRows.push({ ...synced(id("meeting", meetingRows.length + 1, 2)), companyId: companyRows[i]!.id, startsAt: at(date, minutes), title: `${what} with ${companyRows[i]!.name}`, guests: [contacts[i]!.email, reps[i % reps.length]!.email] });
    }
  }

  // What the CRM noted about each deal: the calls above, a meeting on the day of each new stage, and emails, tasks and
  // calls that nobody picked up in between. Whoever writes to us gets an answer the same day, except once.
  const activityRows: SampleRows["activities"] = [];
  plans.forEach((plan, i) => {
    const dice = chance(`activity${i}`);
    const deal = dealRows[i]!;
    const found: Pick<Row<typeof activities>, "kind" | "direction" | "happenedAt" | "outcome" | "subject">[] = [];
    const note = (kind: (typeof found)[number]["kind"], direction: "in" | "out" | null, happenedAt: Date, outcome: string | null, subject: string | null) => found.push({ kind, direction, happenedAt, outcome, subject });
    for (const call of callRows.filter((one) => one.dealId === deal.id)) {
      note("call", "out", call.startedAt, "Connected", call.title);
      if (!call.leftOut && dice.next() < 0.6) note("note", null, new Date(call.startedAt.getTime() + 45 * 60_000), null, null);
    }
    for (const event of events.filter((one) => one.dealId === deal.id && one.field === "stage" && one.oldValue !== null && one.happenedAt >= time(0, 0) && !one.newValue!.startsWith("Closed"))) {
      note("meeting", null, new Date(event.happenedAt.getTime() - 60 * 60_000), "Completed", `${event.newValue === "Demo" ? "Demo" : `${event.newValue} review`} with ${companyRows[i]!.name}`);
    }
    const end = plan.closed?.day ?? (plan.kind === "stale" ? plan.created + 21 : LAST_DAY - 2);
    for (let next = plan.created + dice.int(1, 3); next < end; next += dice.int(6, 12)) {
      const day = toWeekday(next);
      if (day < 0 || day <= plan.created) continue;
      if (dice.next() < 0.5) note("email", "in", time(day, dice.int(9 * 60, 11 * 60)), null, dice.pick(ACTIVITY.in));
      note("email", "out", time(day, dice.int(13 * 60, 16 * 60)), null, dice.pick(ACTIVITY.out));
      if (dice.next() < 0.3) note("call", "out", time(day, dice.int(11 * 60 + 30, 12 * 60 + 30)), dice.pick(["No answer", "Left voicemail"]), "Quick call");
      if (dice.next() < 0.3) note("task", null, time(day, 12 * 60 + 45), "Completed", dice.pick(ACTIVITY.tasks));
    }
    if (i === 0) note("email", "in", time(LAST_DAY - 2, 17 * 60), null, ACTIVITY.unanswered);
    found.sort((a, b) => a.happenedAt.getTime() - b.happenedAt.getTime()).forEach((one, n) => activityRows.push({
      ...synced(`${id("activity", i + 1)}_${String(n + 1).padStart(2, "0")}`), ...one, ownerId: deal.ownerId, companyId: deal.companyId, dealId: deal.id, personId: contacts[i]!.id,
    }));
  });

  // Most new leads hear from us, the quick ones within minutes and the slow ones after days. A few never do. The stale deals stay
  // quiet, and so does the customer whose email waits for an answer. Two guests didn't come to their first meeting.
  const hello = chance("first answers");
  const quiet = new Set(plans.flatMap((plan, i) => (plan.kind === "stale" || i === 0 ? [companyRows[i]!.id] : [])));
  const withDeal = new Set(dealRows.map((deal) => deal.companyId));
  const firsts = new Map<string, { at: Date; outcome: string | null; kind: "email" | "meeting"; subject: string }[]>();
  const newest = new Map<string, number>();
  for (const lead of [...leadRows].sort((a, b) => a.createdOn.getTime() - b.createdOn.getTime())) {
    if (!lead.companyId || quiet.has(lead.companyId)) continue;
    newest.set(lead.companyId, lead.day);
    let wait = hello.pick([6, 12, 20, 35, 50, 75, 110, 160, 230, 330, 560, 1_100]);
    if (hello.next() < 0.08) continue;
    // Only time between 9 and 5 on a weekday is work.
    let day = lead.day, minute = Math.round((lead.createdOn.getTime() - time(day, 12 * 60).getTime()) / 60_000) + 12 * 60;
    while (toWeekday(day) !== day || minute >= 17 * 60 || Math.max(minute, 9 * 60) + wait >= 17 * 60) {
      if (toWeekday(day) === day && minute < 17 * 60) wait -= 17 * 60 - Math.max(minute, 9 * 60);
      day++; minute = 0;
    }
    if (day >= monday(WEEKS + 1)) continue;
    firsts.set(lead.companyId, [...firsts.get(lead.companyId) ?? [], { kind: "email", at: time(day, Math.max(minute, 9 * 60) + wait), outcome: null, subject: hello.pick(ACTIVITY.hello) }]);
  }
  const friday = monday(WEEKS) + 4;
  [...firsts].filter(([company, all]) => !withDeal.has(company) && newest.get(company)! >= friday - 20 && newest.get(company)! <= friday - 7 && all.at(-1)!.at < time(friday - 3, 0)).slice(0, 2).forEach(([, all], n) =>
    all.push({ kind: "meeting", at: time(friday - 1 + n, 11 * 60), outcome: "No show", subject: "First call" }));
  for (const [company, all] of firsts) {
    const i = companyRows.findIndex((one) => one.id === company);
    all.sort((a, b) => a.at.getTime() - b.at.getTime()).forEach(({ kind, at: happenedAt, outcome, subject }, n) => activityRows.push({
      ...synced(`${id("activity", 501 + i)}_${String(n + 1).padStart(2, "0")}`), kind, direction: kind === "email" ? "out" : null, happenedAt, outcome, subject, ownerId: ownerRows[i % reps.length]!.id, companyId: company, dealId: null, personId: contacts[i]!.id,
    }));
  }

  // The log of changes. Weeks 20, 25 and 26 are left empty on purpose.
  const change = (day: number, kind: string, title: string, channel: string | null, origin: string) => ({ day, kind, title, channel, origin });
  const changeRows = [
    change(1, "website", "New home page headline went live", null, "manual"),
    change(17, "campaign", "Rewrote the ads in \"Google: staff scheduling\"", "Google Ads", "google_ads"),
    change(31, "product", "Shift trades by text message released", null, "manual"),
    change(45, "website", "Added three customer stories to the site", null, "manual"),
    change(56, "campaign", "\"Webinar: covering sick days\" opened for sign-ups", "Events", "manual"),
    change(72, "sales", "Two new sales people started", null, "manual"),
    change(97, "campaign", "\"Webinar: covering sick days\" ended", "Events", "manual"),
    change(108, "product", "License checks released", null, "manual"),
    change(122, "website", "New price page went live", null, "manual"),
    change(monday(21), "campaign", "\"LinkedIn: clinic managers\" was paused because the card on file expired", "LinkedIn", "linkedin_ads"),
    change(monday(22), "campaign", "\"LinkedIn: clinic managers\" was turned back on", "LinkedIn", "linkedin_ads"),
    change(monday(23) + 2, "import", "300 old contacts were imported from a file", null, "crm"),
    change(monday(24) + 2, "sales", "New follow-up email for clinics that went quiet", "Email", "manual"),
  ].map(({ day, ...rest }, i) => ({ id: id("change", i + 1, 2), happenedOn: dayText(day), link: null, ...rest }));

  // Brain
  const approvedOn = time(4, 10 * 60);
  const documentRows: SampleRows["documents"] = DOCUMENTS.map((doc, i) => ({
    id: id("document", i + 1, 2), slug: doc.slug, title: doc.title, version: 1, editedBy: null,
    markdown: [`# ${doc.title}`, ...FACTS.filter((fact) => !fact.draft && !fact.internal && doc.types.includes(fact.type)).map((fact) => fact.statement)].join("\n\n"),
  }));
  documentRows.push({ id: id("document", 6, 2), slug: COMPETITOR_PAGE.slug, title: COMPETITOR_PAGE.title, markdown: COMPETITOR_PAGE.markdown, version: 1, editedBy: null });
  const overtime = quoteRows.find((quote) => quote.text.includes("31 percent"))!;
  const factRows: SampleRows["facts"] = [];
  const factSourceRows: SampleRows["factSources"] = [];
  FACTS.forEach((fact, i) => {
    const factId = id("fact", i + 1, 2);
    const owner = staff[8 + (i % 4)]!.id;
    factRows.push({ id: factId, key: fact.key, type: fact.type, statement: fact.statement, valueJson: fact.dueIn ? { ...(fact.value as object), expected: addDays(today, fact.dueIn) } : fact.value ?? null, audience: fact.internal ? "internal" : "public", sayLine: fact.say ?? null, status: fact.draft ? "draft" : "approved", ownerId: owner, approvedBy: fact.draft ? null : staff[8]!.id, approvedAt: fact.draft ? null : approvedOn, reviewBy: fact.draft ? null : addDays(today, 60 + i * 5) });
    const doc = DOCUMENTS.findIndex((one) => !fact.internal && one.types.includes(fact.type));
    factSourceRows.push({ id: id("factsource", i + 1, 2), factId, ...(fact.key === "proof.overtime"
      ? { kind: "call", ref: overtime.utteranceId!, quote: overtime.text, seenAt: time(monday(12) + 3, 9 * 60) }
      : doc < 0 ? { kind: "person", ref: owner, quote: null, seenAt: approvedOn }
      : fact.draft ? { kind: "person", ref: owner, quote: null, seenAt: time(monday(19), 9 * 60) }
      : { kind: "document", ref: documentRows[doc]!.id!, quote: fact.statement, seenAt: approvedOn }) });
  });

  const everyone = [...staff, ...contacts, ...duplicates];
  addOutcomes({ deals: dealRows, companies: companyRows, people: everyone, calls: callRows, lines });
  const revenue = addRevenue({ deals: dealRows, companies: companyRows, today, timeZone, sourceId: SOURCE_ID });

  return addAccountLists(addDealPeople({
    sources: [{ id: SOURCE_ID, kind: "sample", route: "sample", label: "Sample data", status: "connected", allowedActions: [] }],
    companies: companyRows, people: everyone.map((one) => (OPTED_OUT.includes(one.id!) ? { ...one, optedOutAt: time(monday(20), 10 * 60) } : { ...one, optedOutAt: one.optedOutAt ?? null })),
    campaigns: CAMPAIGNS.map(({ starts, ends, steps, page, ...campaign }) => ({
      ...campaign, currency: "USD", startsOn: dayText(starts), endsOn: ends === null ? null : dayText(ends),
      checklistJson: steps && steps.map(([text, done], i) => ({ id: `step_${i + 1}`, text, done })),
      linksJson: page && [{ id: "link_1", label: PLACES[page.place].label, url: `https://quillmere.example/${page.path}?utm_source=${PLACES[page.place].source}&utm_medium=${PLACES[page.place].medium}&utm_campaign=${campaign.linkTag}` }],
    })),
    leads: [...leadRows.map(({ day: _day, ...lead }) => lead), ...imported], deals: dealRows, dealEvents: events, dailyMetrics: metrics, settingsSnapshots: settings,
    calls: callRows, utterances: lines, meetings: meetingRows, changes: changeRows,
    watchedPages: [{ id: "smp_page_1", url: COMPETITOR_PAGE.url, kind: "competitor", title: "Brindlecrew pricing", lastHash: null, lastSeenAt: time(LAST_DAY, 6 * 60 + 45), misses: 0, lastState: "ok", addedBy: null }],
    // No program can visit a made-up page, so what it changed is written down here.
    outputs: [{ id: "smp_campaign_7_series", module: "campaigns", kind: "email_series", subjectRef: "smp_campaign_7", bodyJson: { series: COLD_SERIES, signed: null, savedAt: time(LAST_DAY - 28, 15 * 60).toISOString(), savedBy: "" }, sourcesJson: {}, status: "draft", createdAt: time(LAST_DAY - 28, 15 * 60) }, { id: "smp_signal_1", module: "signals", kind: "page_change", subjectRef: "smp_page_1", bodyJson: { url: COMPETITOR_PAGE.url, ...PAGE_CHANGE }, sourcesJson: [{ kind: "website", ref: COMPETITOR_PAGE.url }], status: "draft", createdAt: time(monday(WEEKS) + 2, 6 * 60 + 45) }],
    eventPeople: eventLists({ people: contacts, companies: companyRows, deals: dealRows }).map((one, i) => ({ id: id("eventperson", i + 1, 3), ...one })),
    emailResults: coldResults({ people: contacts, deals: dealRows }, (after) => dayText(LAST_DAY - 27 + after)).map((one, i) => ({ id: id("emailresult", i + 1, 3), campaignId: "smp_campaign_7", ...one })),
    linkSuggestions: linksFor(at(today, 6 * 60)),
    ...answersFor(today, (day) => at(day, 6 * 60 + 45), (key) => factRows.find((row) => row.key === key)!.id!),
    facts: factRows, factSources: factSourceRows, documents: documentRows, quotes: quoteRows,
    owners: ownerRows, pipelines: pipelineRows, stages: stageRows, activities: activityRows,
    ...website,
    tickets: ticketsFor(companyRows, SOURCE_ID, time(LAST_DAY - 1, 18 * 60)), ...revenue,
    forms: FORMS.map(([name, isActive], i) => ({ ...synced(id("form", i + 1, 1)), name, kind: "hubspot", isActive })),
  }, personName), time(LAST_DAY - 20, 10 * 60), time(LAST_DAY - 2, 4 * 60 + 15));
}
