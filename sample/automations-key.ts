// What each ready-made automation should act on in the sample, for tests only.
// Worked out from the rows, by walking through each deal the way a person
// would, and not with the code that the app uses.
import { CAMPAIGNS, type SampleRows } from "./generate.ts";
import { minutesWorked, REAL_MOVES } from "./answer-key.ts";
import { addDays, daysBetween, localDay, mondayOf } from "./dates.ts";

const ORDER = ["Discovery", "Demo", "Proposal", "Contract"];
const LARGE = 25_000_00;
/** By the name of the ready-made one: the IDs of the records that set it off in the last 30 days. */
export function setOff(rows: SampleRows, timeZone: string, now: Date): Record<string, string[]> {
  const day = (at: Date) => localDay(at, timeZone), today = day(now), first = addDays(today, -30);
  /** What becomes true on this day did so within the 30 days. */
  const isNews = (on: string) => on > first && on <= today;
  const open = rows.deals.filter((deal) => deal.isOpen);
  const ofCompany = (id: string | null | undefined) => rows.activities.filter((one) => one.companyId === id && ["email", "call", "meeting"].includes(one.kind) && one.happenedAt <= now);
  const isBooked = (id: string | null | undefined) => rows.meetings.some((one) => one.companyId === id && one.startsAt > now);
  const latest = (times: readonly Date[], start: Date) => times.reduce((a, b) => (a > b ? a : b), start);
  const deals = (fits: (deal: SampleRows["deals"][number]) => boolean) => open.filter(fits).map(({ id }) => id!);
  const lastContact = (deal: SampleRows["deals"][number]) => day(latest(ofCompany(deal.companyId).filter((one) => one.outcome !== "No show").map((one) => one.happenedAt), deal.createdOn));
  const lastMeeting = (deal: SampleRows["deals"][number]) => day(latest(ofCompany(deal.companyId).filter((one) => one.kind === "meeting" && one.outcome !== "No show").map((one) => one.happenedAt), deal.createdOn));
  const moves = (fits: (from: string, to: string) => boolean) => rows.deals.filter((deal) => deal.amount! >= LARGE && rows.dealEvents.filter((one) => one.dealId === deal.id && one.field === "stage").sort((a, b) => a.happenedAt.getTime() - b.happenedAt.getTime())
    .slice(-1).some((one) => one.oldValue && one.happenedAt.getTime() > now.getTime() - 30 * 86_400_000 && fits(one.oldValue, one.newValue!))).map(({ id }) => id!);
  const unanswered = (at: Date, id: string | null | undefined) => !ofCompany(id).some((one) => one.direction !== "in" && one.outcome !== "No show" && one.happenedAt > at);
  const isRecent = (at: Date) => now.getTime() - at.getTime() < 30 * 86_400_000;
  /** For each open deal, once for each competitor: when a customer first named it, on a call about the deal or only about the company. */
  const firstNamed = open.flatMap((deal) => ["Brindlecrew", "Ovelshift", "Pellorota"].flatMap((name) => {
    const calls = rows.calls.filter((call) => call.consentConfirmed && !call.leftOut && call.startedAt <= now && (call.dealId === deal.id || (!call.dealId && call.companyId === deal.companyId && call.startedAt >= deal.createdOn))
      && rows.utterances.some((line) => line.callId === call.id && line.isCustomer && line.text.includes(name)));
    return calls.length === 0 ? [] : [{ id: deal.id!, at: new Date(Math.min(...calls.map((call) => call.startedAt.getTime()))) }];
  }));
  const week = { from: addDays(today, -7), to: addDays(today, -1) };
  const running = CAMPAIGNS.filter((one) => one.status === "running").map(({ id }) => rows.campaigns.find((one) => one.id === id)!);
  return {
    quiet: deals((deal) => deal.amount! >= 10_000_00 && !isBooked(deal.companyId) && isNews(addDays(lastContact(deal), 14))),
    "close-passed": deals((deal) => isNews(addDays(deal.closeDate!, 1))),
    "no-meeting": deals((deal) => !isBooked(deal.companyId) && isNews(addDays(lastMeeting(deal), 7))),
    "large-forward": moves((from, to) => ORDER.includes(to) && ORDER.indexOf(to) > ORDER.indexOf(from)),
    "large-back": moves((from, to) => ORDER.includes(to) && ORDER.indexOf(to) < ORDER.indexOf(from)),
    "large-won": moves((_from, to) => to === "Closed won"),
    "large-lost": moves((_from, to) => to === "Closed lost"),
    // Only where the CRM names the company: nobody can tell who has written to the others. Late after four working hours.
    lead: rows.leads.filter((one) => one.companyId && !one.createdByImport && one.createdOn <= now && minutesWorked(one.createdOn, new Date(now.getTime() - 30 * 86_400_000), timeZone, 240) < 240 && !isBooked(one.companyId) && unanswered(one.createdOn, one.companyId) && minutesWorked(one.createdOn, now, timeZone, 240) >= 240
      && !rows.deals.some((deal) => deal.companyId === one.companyId && !deal.isOpen && deal.closedAt! > one.createdOn)).map(({ id }) => id!),
    // By the hour in which they came, and only once that hour is over.
    "no-owner": [...new Set(rows.leads.filter((one) => !one.ownerId && !one.createdByImport && one.createdOn <= now && isRecent(one.createdOn)).map((one) => Math.floor(one.createdOn.getTime() / 3_600_000)))].filter((hour) => (hour + 1) * 3_600_000 <= now.getTime()).map(String),
    competitor: firstNamed.filter((one) => isRecent(one.at)).map(({ id }) => id),
    guest: rows.activities.filter((one) => one.outcome === "No show" && isRecent(one.happenedAt) && day(one.happenedAt) < today && !isBooked(one.companyId) && !ofCompany(one.companyId).some((next) => next.happenedAt > one.happenedAt)).map(({ id }) => id!),
    email: rows.activities.filter((one) => one.kind === "email" && one.direction === "in" && isRecent(one.happenedAt) && !ofCompany(one.companyId).some((next) => next.happenedAt > one.happenedAt)
      && Array.from({ length: Math.max(0, daysBetween(day(one.happenedAt), today) - 1) }, (_, i) => new Date(addDays(day(one.happenedAt), i + 1)).getUTCDay()).some((n) => n !== 0 && n !== 6)).map(({ id }) => id!),
    "ad-spend": running.filter((one) => one.budget !== null && rows.dailyMetrics.filter((row) => row.metric === "ad_spend" && row.dimensionsJson.campaign === one.linkTag).reduce((sum, row) => sum + row.value, 0) > one.budget!).map(({ id }) => id!),
    "no-leads": running.filter((one) => one.startsOn! <= week.from && !rows.leads.some((lead) => lead.campaign === one.linkTag && !lead.createdByImport && day(lead.createdOn) >= week.from && day(lead.createdOn) <= week.to)).map(({ id }) => id!),
    unusual: Object.keys(REAL_MOVES[26]!).map((metric) => `${metric}:${addDays(mondayOf(today), -7)}`),
    // For each owner the deals on their list. It looks at Monday's list, as of now.
    "weekly-list": [...new Set(deals((deal) => !isBooked(deal.companyId) && daysBetween(lastContact(deal), today) >= 14).map((id) => rows.deals.find((deal) => deal.id === id)!.ownerId!))],
  };
}
