// The report of one campaign, from the ad to the deal, made from its row and
// nothing else. A person or a deal "came from" the campaign only where the CRM
// says so: the contact carries the campaign's name, and it was the first one
// of that person, or of that company for a deal. Everything else is named as
// not counted, never guessed.
import { sql, type SQL } from "drizzle-orm";
import { SAMPLE_PREFIX, campaigns } from "../db/schema.ts";
import { addDays, daysBetween, formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { finder } from "./campaigns.ts";
import { formatValue } from "./format.ts";
import { readEventReport, type EventSums } from "./event.ts";
import { readOutreach, type Outreach } from "./outreach.ts";
import { LONGEST_DAYS, spanOf, today } from "./periods.ts";
import { firstContacts } from "./people.ts";
import { prepare } from "./read.ts";
import { allOf, comesFrom, coverage, halfSample, isLate, lastOkOf, type Picked } from "./sources.ts";
import type { MetricsContext, Unit } from "./types.ts";

/** `value` is null when it isn't known, and `say` tells why. */
type Known = { value: number | null; say: string };
export type PlanRow = Known & { id: "spend" | "leads" | "cost" | "time"; title: string; unit: Unit | "days"; planned: number | null; /** Out of 1, of what was planned. */ share: number | null };
export type StepRow = Known & { id: "clicks" | "visits" | "form" | "people" | "talked" | "demo" | "deal" | "won"; title: string; /** Out of 1, of the people who left their details. */ share: number | null };
export type Waiting = { id: string; company: string | null; employees: number | null; segment: string | null; person: string | null; since: string; days: number };
export type CampaignDeal = { id: string; name: string; company: string | null; stage: string; state: "open" | "won" | "lost"; amount: number | null; currency: string; on: string };
export type CampaignReport = {
  id: string; name: string; currency: string; plan: PlanRow[]; steps: StepRow[];
  /** People without a meeting or a call so far, the longest waiting first. null when no meetings are known at all. */
  waiting: { total: number; rows: Waiting[] } | null; waitingSay: string;
  sizes: { label: string; people: number }[];
  deals: { total: number; open: number; won: number; rows: CampaignDeal[] } | null;
  more: MoreSteps[];
  notes: string[]; asOf: string | null; late: boolean;
};
/** Steps that only some campaigns have, such as the emails of a cold email. */
export type MoreSteps = { id: "emails" | "event"; title: string; note: string; rows: (Known & { id: string; title: string; unit: "count" | "money" })[] };

const MOST_ROWS = 50;
const SIZES: [label: string, most: number][] = [["1 to 10 people", 10], ["11 to 50 people", 50], ["51 to 200 people", 200], ["201 to 1,000 people", 1_000], ["More than 1,000 people", Infinity]];
const list = (words: readonly string[]) => new Intl.ListFormat("en-US").format(words);
const plural = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString("en-US")} ${many === 1 ? one : more}`;
const named = (labels: readonly string[]): SQL => sql`(select value from json_each(${JSON.stringify(labels)}))`;

/** A page's address the way Google Analytics writes it: only the path. */
function pathOf(url: string): string | null {
  try { return new URL(url).pathname.replace(/(.)\/+$/, "$1"); } catch { return null; } // A link that isn't an address has no page.
}

/** One question for each way to know someone. As one question with "in", the database would go through every talk for every person. */
const since = (day: "last" | "demo"): SQL =>
  sql.raw(`(${["company_id", "person", "email_hash"].map((key) => `exists (select 1 from talks t where t.key = s.${key} and t.${day} >= s.day)`).join(" or ")})`);

/**
 * Whom the campaign brought, and how far each of them got. A meeting or call counts from the local day of the first
 * contact on, because people often book before the CRM has them. `talks` is one row a company or a person.
 */
const journeys = (crm: string, imports: boolean, labels: readonly string[], span: { from: number; to: number }, offset: number): SQL => sql`
  ${firstContacts({ sourceId: crm, imports, campaigns: labels }, span)},
  start as materialized (select n.*, (n.at + ${sql.raw(String(offset))}) / 86400000 * 86400000 - ${sql.raw(String(offset))} as day from new_people n),
  ours as materialized (select distinct company_id from start where company_id is not null),
  events as materialized (
    select company_id, null as person_id, null as hash, starts_at as at, title from meetings where company_id in (select company_id from ours)
    union all select null, null, g.value, m.starts_at, m.title from meetings m join json_each(m.guests_hash_json) g where g.value in (select email_hash from start where email_hash is not null)
    union all select company_id, person_id, null, happened_at, coalesce(subject, '') from activities where kind in ('meeting', 'call') and (company_id in (select company_id from ours) or person_id in (select person from start))
    union all select company_id, null, null, started_at, title from calls where company_id in (select company_id from ours)),
  talks as materialized (
    select key, max(at) as last, max(iif(lower(title) like '%demo%', at, null)) as demo from (
      select company_id as key, at, title from events where company_id is not null union all select person_id, at, title from events where person_id is not null union all select hash, at, title from events where hash is not null) group by key),
  -- The company was new to the CRM with this contact. If it was there before, nobody can say that this campaign brought its deal.
  firsts as materialized (
    select o.company_id, min(s.day) as day from ours o join start s on s.company_id = o.company_id
    where not exists (select 1 from leads e where e.company_id = o.company_id and +e.source_id = ${crm} and e.created_on < (select min(day) from start x where x.company_id = o.company_id))
      and not exists (select 1 from deals e where e.company_id = o.company_id and +e.source_id = ${crm} and e.created_on < (select min(day) from start x where x.company_id = o.company_id))
    group by 1),
  brought as materialized (
    select d.* from firsts f cross join deals d on d.company_id = f.company_id and d.created_on >= f.day where +d.source_id = ${crm} and d.deleted_at is null),
  reached as materialized (
    select s.*, ${since("last")} as talked,
      ${since("demo")} or exists (select 1 from brought w where w.company_id = s.company_id and lower(w.stage) like '%demo%') as demo,
      exists (select 1 from brought w where w.company_id = s.company_id) as deal, exists (select 1 from brought w where w.company_id = s.company_id and w.is_won and not w.is_open) as customer
    from start s)`;

function emailSteps({ people, notes }: Outreach): MoreSteps {
  const row = (id: string, title: string, value: number, say: string, unit: "count" | "money" = "count") => ({ id, title, value, say, unit });
  return { id: "emails", title: "From the email to the deal", note: "Counted from the results that someone loaded for this campaign. Each person counts once.", rows: [
    row("delivered", "People reached", people.delivered, "At least one email arrived."), row("replied", "Replied", people.replied, notes[0] ?? "To any of the emails."), row("opted_out", "Opted out", people.optedOut, "Every list that is checked from now on leaves them out."),
    row("met", "Had a meeting or a call", people.met, "After they replied."), row("deals", "Deals of their companies", people.deals, "Made after they replied. Another campaign may have helped too."), ...(people.deals > 0 ? [row("amount", "Worth", people.amount, "Open, won and lost together.", "money")] : []),
  ] };
}

function eventSteps({ sums, on }: { sums: EventSums; on: string | null }, { budget, endsOn, startsOn }: Pick<typeof campaigns.$inferSelect, "budget" | "endsOn" | "startsOn">, currency: string | null): MoreSteps {
  const day = endsOn ?? startsOn, since = day ? `After ${formatDay(day)}, the last day in the plan.` : "The plan has no day, so we can't tell what came after it.";
  const cost = currency !== null && budget && sums.met > 0 ? Math.round(budget / sums.met) : null;
  const row = (id: string, title: string, value: number | null, say: string, unit: "count" | "money" = "count") => ({ id, title, value, say, unit });
  return { id: "event", title: "From the invitation to the deal", note: on ? `The people on the lists are deleted, as an owner set. These are the numbers of ${formatDay(on)}.` : "Counted from the lists that someone loaded for this event. Each person counts once.", rows: [
    row("invited", "Invited", sums.invited, "On a list of people who got an invitation."), row("signed_up", "Signed up", sums.signedUp, "On a list of sign-ups."), row("came", "Came", sums.came, "Only people of whom a list says so, with or without a sign-up."), row("talked_there", "Talked to you there", sums.talked, "On a list of people you talked to."),
    row("met", "Then had a meeting or a call", day ? sums.met : null, `Of those who came, with them or their company. ${since}`),
    row("cost", "Cost per meeting", day ? cost : null, cost !== null && day ? "The budget in the plan, divided by those people." : !budget ? "The plan has no budget to divide." : currency === null ? "The budget is in another currency." : "No meeting followed yet.", "money"),
    row("deals", "Deals that followed", day ? sums.deals : null, `Of companies that came, made later. ${sums.won > 0 ? `${sums.won.toLocaleString("en-US")} won so far. ` : ""}Something else may have helped too.`),
    ...(sums.deals > 0 && day ? [row("amount", "Worth", sums.amount, sums.other > 0 ? `${plural(sums.other, "deal")} in another currency left out.` : "Open, won and lost together.", "money")] : []),
  ] };
}

type Totals = { people: number; talked: number; demo: number; deal: number; customer: number; known: number };

/** `names`: may this reader see who the contacts are? */
export async function readCampaignReport(ctx: MetricsContext, id: string, names: boolean): Promise<CampaignReport> {
  const { db, workspace: { currency, timeZone } } = ctx;
  const all = await db.select().from(campaigns).orderBy(campaigns.id);
  const row = all.find((one) => one.id === id);
  if (!row) throw new AppError("not_found");
  const isSample = id.startsWith(SAMPLE_PREFIX);
  const { sources, without, definitions } = await prepare(ctx, ["cost_per_qualified_lead", "sessions"]);
  /** The sample's campaigns are counted with the sample's rows only, and real ones with real rows. */
  const fits = (source: Picked | undefined): source is Picked => source !== undefined && (source.route === "sample") === isSample;
  const crm = fits(sources.leads) ? sources.leads : undefined, ads = fits(sources.spend) ? sources.spend : undefined, web = fits(sources.visits) ? sources.visits : undefined;
  const half = halfSample(sources, ["leads", "spend"]);

  const now = today(ctx), period = { from: addDays(now, 1 - LONGEST_DAYS), to: now }, span = { ...spanOf(period, timeZone), to: ctx.now.getTime() + 1 };
  const find = finder(all.filter((one) => one.id.startsWith(SAMPLE_PREFIX) === isSample));
  const [labels, adLabels] = await Promise.all([
    crm ? db.all<{ label: string }>(sql`select distinct campaign as label from leads where source_id = ${crm.id} and campaign is not null`) : [],
    ads ? db.all<{ label: string }>(sql`select distinct dimensions_json ->> 'campaign' as label from daily_metrics where metric in ('ad_spend', 'ad_clicks') and ${comesFrom(ads)} and day >= ${period.from} and dimensions_json ->> 'campaign' is not null`) : [],
  ]);
  const mine = (from: readonly { label: string }[]) => from.map((one) => one.label).filter((label) => find(label)?.id === id);
  const crmNames = mine(labels), adNames = mine(adLabels);
  const paths = [...new Set((row.linksJson ?? []).flatMap((link) => pathOf(link.url) ?? []))];
  const formIds = row.formIds ?? [];

  // The zone's distance from UTC today. Around a clock change a day may start an hour off, which moves no meeting to another day.
  const offset = Date.parse(`${now}T00:00:00Z`) - spanOf({ from: now, to: now }, timeZone).from;
  const steps = crm && journeys(crm.id, definitions.settings.countImports, crmNames, span, offset);
  const start = row.startsOn && row.startsOn <= now ? row.startsOn : period.from;
  const [adSums, visits, forms, talkers, totals, waiting, deals, dealRows, sizes, before, outreach, event] = await Promise.all([
    ads ? db.all<{ metric: string; currency: string; value: number }>(sql`select metric, coalesce(dimensions_json ->> 'currency', ${currency}) as currency, sum(value) as value from daily_metrics
      where metric in ('ad_spend', 'ad_clicks') and ${comesFrom(ads)} and day >= ${period.from} and day <= ${period.to} and dimensions_json ->> 'campaign' in ${named(adNames)} group by 1, 2`) : [],
    web && paths.length > 0 ? db.get<{ value: number | null }>(sql`select sum(value) as value from daily_metrics where metric = 'page_sessions' and source_id = ${web.id} and day >= ${start} and day <= ${period.to} and dimensions_json ->> 'page' in ${named(paths)}`) : null,
    formIds.length > 0 ? db.all<{ name: string }>(sql`select name from forms where id in ${named(formIds)} order by name`) : [],
    // Is there any calendar, recorder or activity at all? Without one, "no meeting yet" would be a guess.
    db.get<{ first: number | null }>(sql`select min(at) as first from (
      select min(starts_at) as at from meetings where (id like ${`${SAMPLE_PREFIX}%`}) = ${isSample ? 1 : 0}
      union all select min(happened_at) from activities where kind in ('meeting', 'call') and (id like ${`${SAMPLE_PREFIX}%`}) = ${isSample ? 1 : 0}
      union all select min(started_at) from calls where (id like ${`${SAMPLE_PREFIX}%`}) = ${isSample ? 1 : 0})`),
    steps ? db.get<Totals>(sql`with ${steps} select count(*) as people, coalesce(sum(talked), 0) as talked, coalesce(sum(demo), 0) as demo, coalesce(sum(deal), 0) as deal, coalesce(sum(customer), 0) as customer, count(company_id) as known from reached`) : null,
    steps ? db.all<{ id: string; at: number; company: string | null; employees: number | null; segment: string | null; person: string | null; total: number }>(sql`with ${steps}, open as (select * from reached where not talked and not demo and not deal)
      select o.id, o.at, c.name as company, c.employees, c.segment, ${names ? sql`p.name` : sql`null`} as person, (select count(*) from open) as total
      from open o left join companies c on c.id = o.company_id left join people p on p.id = o.person order by o.at, o.id limit ${MOST_ROWS}`) : [],
    steps ? db.get<{ total: number; open: number; won: number; other: number }>(sql`with ${steps} select count(*) as total, coalesce(sum(iif(is_open and currency = ${currency}, amount, 0)), 0) as open, coalesce(sum(iif(is_won and not is_open and currency = ${currency}, amount, 0)), 0) as won, coalesce(sum(currency <> ${currency}), 0) as other from brought`) : null,
    steps ? db.all<{ id: string; name: string; company: string; stage: string; isOpen: number; isWon: number; amount: number | null; currency: string; at: number }>(sql`with ${steps}
      select w.id, w.name, c.name as company, w.stage, w.is_open as isOpen, w.is_won as isWon, w.amount, w.currency, w.created_on as at from brought w join companies c on c.id = w.company_id order by w.created_on desc, w.id limit ${MOST_ROWS}`) : [],
    steps ? db.all<{ employees: number | null; people: number }>(sql`with ${steps} select c.employees, count(*) as people from reached r left join companies c on c.id = r.company_id group by 1`) : [],
    steps ? db.get<{ companies: number }>(sql`with ${steps} select count(*) as companies from ours where company_id not in (select company_id from firsts) and exists (select 1 from deals d where d.company_id = ours.company_id and +d.source_id = ${crm!.id} and d.deleted_at is null and d.created_on >= (select min(day) from start s where s.company_id = ours.company_id))`) : null,
    readOutreach(ctx, id), readEventReport(ctx, row),
  ]);

  const notes: string[] = [];
  const anyNames = labels.some((one) => one.label !== "");
  const noCrm = !crm ? (sources.leads && isSample ? "This campaign belongs to the sample company, and your own CRM can't answer for it." : coverage(ctx, "leads", undefined, period, span, without.leads).notes[0]!) : !anyNames ? `None of the contacts in ${crm.label} say which campaign they came from.` : null;
  const known = noCrm === null;
  if (crm) notes.push(...coverage(ctx, "leads", crm, { from: start, to: now }, { ...spanOf({ from: start, to: now }, timeZone), to: ctx.now.getTime() }).notes);
  if (ads) notes.push(...coverage(ctx, "spend", ads, { from: start, to: now }, spanOf({ from: start, to: now }, timeZone)).notes);

  const spends = adSums.filter((one) => one.metric === "ad_spend"), clicks = adSums.filter((one) => one.metric === "ad_clicks");
  const other = [...new Set(spends.filter((one) => one.currency !== currency && one.value > 0).map((one) => one.currency))].sort();
  const same = spends.filter((one) => one.currency === currency);
  const spend = same.length > 0 ? Math.round(same.reduce((sum, one) => sum + one.value, 0)) : null;
  if (other.length > 0) notes.push(`Spend in ${list(other)} is left out, because amounts in different currencies can't be added up.`);
  const noAds = !ads ? "No ad spend is connected." : `${list(allOf(ads).map((one) => one.label))} ${ads.also ? "have" : "has"} no spend under this campaign's names.`;

  const money = (value: number) => formatValue(value, "money", currency);
  const people = known ? totals!.people : null;
  // A budget in another currency than the workspace's can't be set against its spend.
  const budget = row.currency === currency ? row.budget : null;
  const cost = spend && people && !half && other.length === 0 ? Math.round(spend / people) : null;
  const target = budget && row.plannedLeads ? Math.round(budget / row.plannedLeads) : null;
  const of = (value: number | null, planned: number | null) => (value !== null && planned ? value / planned : null);
  const length = row.startsOn && row.endsOn && row.endsOn >= row.startsOn ? daysBetween(row.startsOn, row.endsOn) + 1 : null;
  const passed = !row.startsOn || row.startsOn > now ? null : daysBetween(row.startsOn, row.endsOn && row.endsOn < now ? row.endsOn : now) + 1;
  const plan: PlanRow[] = [
    { id: "time", title: "Days", unit: "days", planned: length, value: passed, share: of(passed, length), say: !row.startsOn ? "The plan has no first day." : row.startsOn > now ? `It starts on ${formatDay(row.startsOn)}.` : row.endsOn ? `${formatDay(row.startsOn)} to ${formatDay(row.endsOn)}.` : `Since ${formatDay(row.startsOn)}. The plan has no last day.` },
    { id: "spend", title: "Spend", unit: "money", planned: budget, value: spend, share: of(spend, budget), say: row.budget !== null && row.currency !== currency ? `The budget is in ${row.currency}, so it can't be compared.` : spend === null ? noAds : budget === null ? "The plan has no budget." : spend > budget ? `${money(spend - budget)} over the budget.` : `${money(budget - spend)} of the budget is left.` },
    { id: "leads", title: "Leads", unit: "count", planned: row.plannedLeads, value: people, share: of(people, row.plannedLeads), say: noCrm ?? (row.plannedLeads === null ? "The plan has no number of leads." : people! >= row.plannedLeads ? "The plan is reached." : `${plural(row.plannedLeads - people!, "lead")} to go.`) },
    { id: "cost", title: "Cost per lead", unit: "money", planned: target, value: cost, share: of(cost, target), say: cost !== null ? (target === null ? "The plan needs a budget and a number of leads to have a target." : cost > target ? `${money(cost - target)} more than planned.` : cost < target ? `${money(target - cost)} less than planned.` : "As planned.") : spend === null ? "There is no spend to divide." : other.length > 0 ? "Part of the spend is in another currency." : noCrm ?? "Nobody came from it yet." },
  ];

  const firstTalk = talkers?.first ?? null;
  const noTalks = "Connect a calendar, call recordings or your CRM's activity to see who had a meeting.";
  const step = (id: StepRow["id"], title: string, value: number | null, say: string, base = true): StepRow => ({ id, title, value, say, share: base && people && value !== null ? value / people : null });
  const got = (value: keyof Totals) => (known ? totals![value] : null);
  const steps_: StepRow[] = [
    step("clicks", "Clicked an ad", clicks.length > 0 ? clicks.reduce((sum, one) => sum + one.value, 0) : null, clicks.length > 0 ? "Clicks as the ad platforms count them, not people." : ads ? "The ad data has no clicks under this campaign's names." : "No ad data is connected.", false),
    step("visits", "Visits to its pages", visits?.value ?? null, paths.length === 0 ? "Add a tagged link, and visits to that page show here." : !web ? "Connect Google Analytics to see visits." : visits?.value == null ? "Google Analytics doesn't list this page on its own, or nobody came yet." : `Visits that started on ${list(paths)} from anywhere, not only from this campaign.`, false),
    step("form", "Sent a form", null, forms.length === 0 ? "The CRM doesn't say which form a contact sent, so forms aren't counted. The next line has everyone who left their details." : `${list(forms.map((one) => one.name))}. The CRM doesn't say which form a contact sent, so it isn't counted here.`, false),
    step("people", "Left their details", people, noCrm ?? "New people in the CRM with this campaign's name. Each counts once, however many forms they sent."),
    step("talked", "Had a meeting or a call", firstTalk === null ? null : got("talked"), firstTalk === null ? noTalks : noCrm ?? "With them or their company, since the day they came."),
    step("demo", "Had a demo", got("demo"), noCrm ?? "A meeting, a call or a deal's stage with the word “demo” in its name."),
    step("deal", "Their company got a deal", got("deal"), noCrm ?? "Only companies that were new to the CRM with this campaign."),
    step("won", "Became a customer", got("customer"), noCrm ?? "A deal of theirs was won."),
  ];
  if (known && totals!.people > totals!.known) notes.push(`${plural(totals!.people - totals!.known, "person has", "people have")} no company in the CRM, so a deal can't be linked to them.`);
  if (before && before.companies > 0) notes.push(`${plural(before.companies, "company", "companies")} got a deal, but ${before.companies === 1 ? "was" : "were"} in the CRM before this campaign. So ${before.companies === 1 ? "it isn't" : "they aren't"} counted as coming from it.`);
  if (deals && deals.other > 0) notes.push(`${plural(deals.other, "deal")} in another currency ${deals.other === 1 ? "is" : "are"} in the list, but not in the sums.`);
  if (known && firstTalk !== null && firstTalk > span.from && row.startsOn && localDay(new Date(firstTalk), timeZone) > row.startsOn) notes.push(`The first meeting or call that Groundroot knows is from ${formatDay(localDay(new Date(firstTalk), timeZone))}. An earlier one can't show here.`);

  const bySize = new Map<string, number>();
  for (const { employees, people: many } of sizes) { const label = employees === null ? "Size not known" : SIZES.find(([, most]) => employees <= most)![0]; bySize.set(label, (bySize.get(label) ?? 0) + many); }
  const from = [ads, crm].flatMap(allOf), asOf = lastOkOf(from);
  return {
    id, name: row.name, currency, plan, steps: steps_,
    waiting: known && firstTalk !== null ? { total: waiting[0]?.total ?? 0, rows: waiting.map((one) => { const since = localDay(new Date(one.at), timeZone); return { id: one.id, company: one.company, employees: one.employees, segment: one.segment, person: one.person, since, days: daysBetween(since, now) }; }) } : null,
    waitingSay: noCrm ?? noTalks,
    sizes: known ? [...SIZES.map(([label]) => label), "Size not known"].flatMap((label) => (bySize.has(label) ? [{ label, people: bySize.get(label)! }] : [])) : [],
    deals: known ? { total: deals!.total, open: deals!.open, won: deals!.won, rows: dealRows.map((one) => ({ id: one.id, name: one.name, company: one.company, stage: one.stage, state: one.isOpen ? "open" : one.isWon ? "won" : "lost", amount: one.amount, currency: one.currency, on: localDay(new Date(one.at), timeZone) })) } : null,
    more: [...(outreach ? [emailSteps(outreach)] : []), ...(event ? [eventSteps(event, row, row.currency === currency ? currency : null)] : [])],
    notes: [...new Set(notes)], asOf: asOf === null ? null : new Date(asOf).toISOString(), late: from.some((one) => isLate(one, ctx.now)),
  };
}
