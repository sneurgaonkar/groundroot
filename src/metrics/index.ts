// The only door to the numbers.
import { AppError } from "../core/errors.ts";
import { withCopyNote } from "./board.ts";
import { loadDefinitions } from "./definitions.ts";
import { checkPeriod, daysIn, lastWeekStart, weekFrom, weeksUpTo } from "./periods.ts";
import { prepare, readAll, readWithBridge, type Setup } from "./read.ts";
import { rowsBehind, rowsBehindBridge } from "./rows.ts";
import { copiesOf, fitting, savedWeek, unsaved, weekPoint } from "./snapshots.ts";
import { METRICS, type Bridge, type BridgePart, type Definition, type MetricId, type MetricsContext, type MetricValue, type Period, type RowPage, type WeekPoint } from "./types.ts";

export * from "./types.ts";
export { formatValue } from "./format.ts";
export { readTargets, type Target } from "./targets.ts";
export { checkPeriod, presetPeriod, today, PRESETS, type Preset } from "./periods.ts";
export { readCampaignResults, readCampaignLeads, type CampaignResult, type CampaignResults, type PlannedCampaign, type UnplannedCampaign } from "./campaigns.ts";
export { readCampaignReport, type CampaignReport } from "./campaign-report.ts";
export { eventDay, keptId, readEventPeople, readEventSums, type EventCounts, type EventPerson, type EventSums, type KeptSums } from "./event.ts";
export { readOutreach, type Outreach } from "./outreach.ts";
export { ACTIVE_RULE, readActivity, type ActiveAccount, type Activity } from "./activity.ts";
export { LIST_WEEKS, readAccountList, type ListCompany, type ListNumbers, type ListWeek } from "./account-lists.ts";
export { readNewsWatch, type NewsWatch } from "./company-news.ts";
export { LEAST_ALIKE, readSimilar, type Similar, type Trait } from "./similar.ts";
export { readBoard, type Board, type Card, type Comparison } from "./board.ts";
export { finishedWeeks, readMoves, wordsOf, type DataProblem, type RealMove, type Split, type WeekMoves } from "./moves.ts";
export { settingChanges, type SettingChange } from "./settings.ts";
export { emailsToTest } from "./emails.ts";
export { buildReport, feeding, REPORT_VERSION, reportRows, REPORTS, reportsWith, type Report, type ReportId } from "./reports/index.ts";
export { NO_CHANNEL } from "./read.ts";
export { type Action } from "./content/rules.ts";
export { type Judged as JudgedArticle } from "./content/articles.ts";
export { readArticles, wordsOfVerdict } from "./reports/content.ts";
export { membersOf, readGroup, readGroups, resultFor, sitesFor, type Group, type GroupDetail } from "./groups/read.ts";
export { readSearchGaps, type SearchGap } from "./reports/search.ts";
export { readRule } from "./groups/rule.ts";
export { USUAL_WEEKS } from "./usual.ts";
export { CONTACT_KINDS, onlySample, readKnowledge, type ContactKind, type Knowledge } from "./contact.ts";
export { readDealPeople, type DealPerson } from "./deal-people.ts";
export { MOVED_OFTEN, readDealsAtRisk, type RiskReason } from "./deals-at-risk.ts";
export { isPastClose, LAST_CHANGE, LIVE, STALE_DAYS, staleBefore } from "./open-deals.ts";
export { readOwnerlessLeads, type OwnerlessLead } from "./ownerless.ts";
export { atRisk, BRIEF_DAYS, isComing, readCustomers, readyForMore, RENEWAL_DAYS, renewalsDue, soonest, type Customer, type CustomerReason, type Customers, type QuoteAt, type RenewalDue } from "./customers.ts";
export { FOLLOWUP_KEY, knowsAnswers, lastContacts, LOOK_BACK_DAYS, readFollowupRules, readFollowups, readWaiting, STANDARD_RULES, type Followup, type FollowupRules, type Followups, type OpenDeal, type Waiting } from "./followups.ts";
export { LEAST_PEOPLE, readOwnActivity, readTeamActivity, type OwnActivity, type TeamActivity } from "./team-activity.ts";
export { nextWorkTime } from "./work-hours.ts";
export { readHeard, type Heard } from "./heard.ts";
export { type PartMove, type Standout, type Standouts } from "./standouts.ts";

/** Do leads and deals come from the sample company alone? With one real tool, only what isn't marked as sample counts. */
export async function isSampleOnly(ctx: MetricsContext): Promise<boolean> {
  const used = Object.values((await prepare(ctx, ["leads", "open_pipeline"])).sources);
  return used.length > 0 && used.every((source) => source.route === "sample");
}

/** Any days up to today, two years at most. */
export async function readMetric(ctx: MetricsContext, id: MetricId, period: Period): Promise<MetricValue> {
  checkPeriod(ctx, period);
  const [setup, copies] = await Promise.all([prepare(ctx, [id]), copyOf(ctx, id, period)]);
  return withSavedCopy(ctx, setup, (await readAll(ctx, setup, [id], [period])).get(id)![0]!, copies);
}
/** Only whole weeks have copies. */
const copyOf = (ctx: MetricsContext, id: MetricId, period: Period) => copiesOf(ctx, [id], daysIn(period) === 7 ? [period.from] : []);
const withSavedCopy = (ctx: MetricsContext, setup: Setup, number: MetricValue, copies: Awaited<ReturnType<typeof copiesOf>>): MetricValue =>
  withCopyNote(number, savedWeek(fitting(ctx, setup, copies), number.period.from, number.definition.id));

/** The last `weeks` whole weeks, oldest first. All are counted by today's definition. */
export async function readWeeks(ctx: MetricsContext, id: MetricId, weeks: number): Promise<WeekPoint[]> {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 104) throw new AppError("period_not_usable");
  const starts = weeksUpTo(lastWeekStart(ctx), weeks).map((week) => week.from);
  const [setup, copies] = await Promise.all([prepare(ctx, [id]), copiesOf(ctx, [id], starts)]);
  const saved = fitting(ctx, setup, copies);
  const missing = unsaved(saved, [id], starts);
  const live = (await readAll(ctx, setup, [id], missing.map(weekFrom))).get(id)!;
  return starts.map((start) => weekPoint(setup, saved, id, start, live[missing.indexOf(start)]));
}

/** `part` is the label of one of the number's parts. */
export async function readRows(ctx: MetricsContext, id: MetricId, period: Period, page?: { part?: string; after?: string }): Promise<RowPage> {
  return rowsBehind(ctx, id, checkPeriod(ctx, period), page);
}

/** The bridge, with the open pipeline it ends at. Both come from one read, because the history of deals is the slow part. */
export async function readPipeline(ctx: MetricsContext, period: Period): Promise<{ bridge: Bridge; open: MetricValue }> {
  checkPeriod(ctx, period);
  const [setup, copies] = await Promise.all([prepare(ctx, ["open_pipeline"]), copyOf(ctx, "open_pipeline", period)]);
  const { numbers, bridge } = await readWithBridge(ctx, setup, ["open_pipeline"], [period]);
  if (!bridge) throw new AppError("no_deals_yet");
  return { bridge, open: withSavedCopy(ctx, setup, numbers.get("open_pipeline")![0]!, copies) };
}
export const readBridge = async (ctx: MetricsContext, period: Period): Promise<Bridge> => (await readPipeline(ctx, period)).bridge;
export async function readBridgeRows(ctx: MetricsContext, part: BridgePart | "pushed", period: Period, page?: { after?: string }): Promise<RowPage> {
  return rowsBehindBridge(ctx, part, checkPeriod(ctx, period), page?.after);
}

export async function definitions(ctx: Pick<MetricsContext, "db">): Promise<Definition[]> {
  const { all } = await loadDefinitions(ctx);
  return METRICS.map((id) => all[id].definition);
}
