// What each campaign brought in: the contacts and the ad spend that carry its
// link tag. Contacts come from the CRM and spend from the ad report, as in
// every other number here.
import { leadsFrom } from "./left-out.ts";
import { sql } from "drizzle-orm";
import { channelOf } from "../connectors/channels.ts";
import type { Channel } from "../connectors/tools.ts";
import { addDays } from "../core/dates.ts";
import { tagOf } from "../campaigns/links.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { LONGEST_DAYS, spanOf, today } from "./periods.ts";
import { prepare } from "./read.ts";
import { allOf, comesFrom, coverage, halfSample, type Picked } from "./sources.ts";
import type { MetricsContext, Period } from "./types.ts";

export type PlannedCampaign = { id: string; name: string; linkTag: string | null; matchRules?: readonly string[] | null; startsOn: string | null; endsOn: string | null };
export type CampaignResult = {
  leads: number | null; qualified: number | null;
  /** In minor units of the workspace's currency. null when no ad report names the campaign. */
  spend: number | null; costPerQualified: number | null;
  /** Plain sentences on what is missing and why. */
  notes: string[];
};
/** An ad campaign that spends money and has no plan here. */
export type UnplannedCampaign = { label: string; platform: string; channel: Channel; spend: number; currency: string; firstDay: string; lastDay: string; sample: boolean };
export type CampaignResults = { results: Map<string, CampaignResult>; unplanned: UnplannedCampaign[] };

/** An ad campaign counts as current if it spent in the last four weeks of the ad report. */
const CURRENT_DAYS = 28;
const MOST_UNPLANNED = 20;

type LeadRow = { label: string; created: number; imported: number; qualified: number };
type SpendRow = { label: string; platform: string; currency: string; spend: number; recent: number; firstDay: string; lastDay: string };

/**
 * Finds the campaign a tool's own label belongs to. The tag comes first, as
 * typed; then the tag or the name with only letters and digits compared,
 * because an ad platform writes "Clinics: Spring" where a link says "clinics-spring". Last come the other names that
 * someone gave it here.
 */
export function finder<T extends Pick<PlannedCampaign, "name" | "linkTag" | "matchRules">>(campaigns: readonly T[]): (label: string) => T | undefined {
  const exact = new Map<string, T>(), tags = new Map<string, T>(), names = new Map<string, T>(), others = new Map<string, T>();
  const add = (map: Map<string, T>, key: string, campaign: T) => { if (key && !map.has(key)) map.set(key, campaign); };
  for (const campaign of campaigns) {
    if (campaign.linkTag) { add(exact, campaign.linkTag.toLowerCase(), campaign); add(tags, tagOf(campaign.linkTag), campaign); }
    add(names, tagOf(campaign.name), campaign);
    for (const name of campaign.matchRules ?? []) add(others, tagOf(name), campaign);
  }
  return (label) => exact.get(label.trim().toLowerCase()) ?? tags.get(tagOf(label)) ?? names.get(tagOf(label)) ?? others.get(tagOf(label));
}

const leadsByLabel = ({ db }: MetricsContext, sourceId: string, from: number, to: number) => db.all<LeadRow>(sql`
  select coalesce(campaign, '') as label,
    sum(created_on >= ${from} and created_on < ${to} and not created_by_import) as created, sum(created_on >= ${from} and created_on < ${to} and created_by_import) as imported,
    sum(coalesce(qualified_on >= ${from} and qualified_on < ${to}, 0)) as qualified
  from leads where source_id = ${sourceId} and created_on >= ${leadsFrom(sourceId)} and ((created_on >= ${from} and created_on < ${to}) or (qualified_on >= ${from} and qualified_on < ${to})) group by 1`);

/**
 * How many leads each of these campaigns brought on these days. null where that can't be known: the CRM is another company's, doesn't
 * cover the days, or never says which campaign a contact came from.
 */
export async function readCampaignLeads(ctx: MetricsContext, campaigns: readonly PlannedCampaign[], days: Period): Promise<Map<string, number | null>> {
  const { sources: { leads: crm }, definitions, without } = await prepare(ctx, ["leads"]);
  const span = spanOf(days, ctx.workspace.timeZone);
  const fitting = campaigns.filter(({ id }) => crm !== undefined && (crm.route === "sample") === id.startsWith(SAMPLE_PREFIX));
  if (!crm || fitting.length === 0 || !coverage(ctx, "leads", crm, days, span, without.leads).complete) return new Map(campaigns.map(({ id }) => [id, null]));
  const [rows, [named]] = await Promise.all([leadsByLabel(ctx, crm.id, span.from, span.to), ctx.db.all(sql`select 1 from leads where source_id = ${crm.id} and campaign <> '' limit 1`)]);
  const find = finder(fitting), count = new Map<string, number>();
  for (const row of rows) { const id = find(row.label)?.id; if (id) count.set(id, (count.get(id) ?? 0) + row.created + (definitions.settings.countImports ? row.imported : 0)); }
  return new Map(campaigns.map((one) => [one.id, named && fitting.includes(one) ? count.get(one.id) ?? 0 : null]));
}

const newestOf = (source: Picked): string | null => allOf(source).map((one) => one.lastDay ?? "").sort().at(-1) || null;
const spendByLabel = ({ db, workspace }: MetricsContext, source: Picked, period: Period) => db.all<SpendRow>(sql`
  select coalesce(dimensions_json ->> 'campaign', '') as label, source as platform, coalesce(dimensions_json ->> 'currency', ${workspace.currency}) as currency,
    sum(value) as spend, sum(iif(day > ${addDays(newestOf(source) ?? period.to, -CURRENT_DAYS)}, value, 0)) as recent, min(day) as firstDay, max(day) as lastDay
  from daily_metrics where metric = 'ad_spend' and ${comesFrom(source)} and day >= ${period.from} and day <= ${period.to} and value <> 0 group by 1, 2, 3`);

/** Everything with the campaign's tag so far, up to two years back. */
export async function readCampaignResults(ctx: MetricsContext, campaigns: readonly PlannedCampaign[]): Promise<CampaignResults> {
  const setup = await prepare(ctx, ["cost_per_qualified_lead"]);
  const { leads: crm, spend: ads } = setup.sources;
  const { currency, timeZone } = ctx.workspace;
  const now = today(ctx);
  const period = { from: addDays(now, 1 - LONGEST_DAYS), to: now };
  const span = spanOf(period, timeZone);
  const [leadRows, spendRows] = await Promise.all([crm ? leadsByLabel(ctx, crm.id, span.from, span.to) : [], ads ? spendByLabel(ctx, ads, period) : []]);

  const isSample = (campaign: Pick<PlannedCampaign, "id">) => campaign.id.startsWith(SAMPLE_PREFIX);
  /** The sample's campaigns are counted with the sample's rows only, and real ones with real rows. */
  const fits = (campaign: Pick<PlannedCampaign, "id">, source: Picked | undefined) => source !== undefined && (source.route === "sample") === isSample(campaign);
  /** The rows of each campaign. Under null, the rows that belong to none. */
  const share = <T extends { label: string }>(rows: readonly T[], source: Picked | undefined) => {
    const find = finder(campaigns.filter((campaign) => fits(campaign, source)));
    const shared = new Map<string | null, T[]>();
    for (const row of rows) { const id = find(row.label)?.id ?? null; shared.set(id, [...(shared.get(id) ?? []), row]); }
    return shared;
  };
  const [leadsOf, spendOf] = [share(leadRows, crm), share(spendRows, ads)];
  const named = leadRows.some((row) => row.label !== "");
  const imports = setup.definitions.settings.countImports;
  const half = halfSample(setup.sources, ["leads", "spend"]);

  const results = campaigns.map((campaign): [string, CampaignResult] => {
    const started = campaign.startsOn && campaign.startsOn <= now ? campaign.startsOn : now;
    const ended = campaign.endsOn && campaign.endsOn < now && campaign.endsOn >= started ? campaign.endsOn : now;
    const days = { from: started, to: ended };
    const upTo = { from: spanOf(days, timeZone).from, to: Math.min(spanOf(days, timeZone).to, ctx.now.getTime()) };
    const notes: string[] = [];

    let leads: number | null = null, qualified: number | null = null;
    if (!fits(campaign, crm)) notes.push(crm && isSample(campaign) ? "This campaign belongs to the sample company, and your own CRM's contacts can't answer for it." : coverage(ctx, "leads", undefined, days, upTo, setup.without.leads).notes[0]!);
    else if (!named) notes.push(`None of the contacts in ${crm!.label} say which campaign they came from, so leads can't be counted by campaign.`);
    else {
      const own = leadsOf.get(campaign.id) ?? [];
      const cover = coverage(ctx, "leads", crm, days, upTo);
      notes.push(...cover.notes);
      if (cover.known) {
        leads = own.reduce((sum, row) => sum + row.created + (imports ? row.imported : 0), 0);
        qualified = own.reduce((sum, row) => sum + row.qualified, 0);
      }
    }

    let spend: number | null = null, costPerQualified: number | null = null;
    const paid = fits(campaign, ads) ? spendOf.get(campaign.id) ?? [] : [];
    const same = paid.filter((row) => row.currency === currency);
    if (same.length > 0) {
      spend = Math.round(same.reduce((sum, row) => sum + row.spend, 0));
      notes.push(...coverage(ctx, "spend", ads, days, upTo).notes);
    } else if (paid.length === 0) notes.push(fits(campaign, ads) ? `${new Intl.ListFormat("en-US").format(allOf(ads).map((one) => one.label))} ${ads!.also ? "have" : "has"} no ad spend under this campaign's tag or name.` : "No ad spend is connected, so there is no cost per lead.");
    const others = [...new Set(paid.filter((row) => row.currency !== currency).map((row) => row.currency))].sort();
    if (others.length > 0) notes.push(`Spend in ${new Intl.ListFormat("en-US").format(others)} is left out, because amounts in different currencies can't be added up.`);
    // Part of the money over all of the leads would look too cheap.
    if (spend && qualified && !half && others.length === 0) costPerQualified = Math.round(spend / qualified);
    else if (spend && qualified === 0) notes.push("No qualified lead yet, so there is no cost per lead.");
    return [campaign.id, { leads, qualified, spend, costPerQualified, notes: [...new Set(notes)] }];
  });

  const unplanned = (spendOf.get(null) ?? []).filter((row) => row.label !== "" && row.recent > 0).sort((a, b) => b.recent - a.recent || (a.label < b.label ? -1 : 1)).slice(0, MOST_UNPLANNED)
    .map((row): UnplannedCampaign => ({ label: row.label, platform: row.platform, channel: channelOf(row.platform) ?? "Other ads", spend: Math.round(row.spend), currency: row.currency, firstDay: row.firstDay, lastDay: row.lastDay, sample: ads!.route === "sample" }));
  return { results: new Map(results), unplanned };
}
