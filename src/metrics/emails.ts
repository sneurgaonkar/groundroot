// Emails that were sent, and the written rules for what to look at first. Every
// rate is a share of the emails that were delivered: one that never arrived
// can't be clicked. The rules are plain code, so the same numbers always give
// the same answer, and there is only ever one.
import { sql } from "drizzle-orm";
import { mailName } from "../connectors/channels.ts";
import { addDays, formatDay, localDay } from "../core/dates.ts";
import { chanceOfLuck } from "./ab.ts";
import { formatValue } from "./format.ts";
import { comesFrom, pickSources, type Picked } from "./sources.ts";
import type { MetricsContext, Period } from "./types.ts";

export const EMAIL_PARTS = ["sent", "delivered", "bounced", "clicks", "replies", "unsubscribes", "complaints", "opens"] as const;
export type EmailPart = (typeof EMAIL_PARTS)[number];
/** null is a number that the file didn't have. That isn't zero. */
export type Counts = Record<EmailPart, number | null>;
export type Send = Counts & { day: string; tool: string; name: string; unsettled: number };

/** One row for each email and day. `cross join` keeps the database on the index by metric and day. */
export const readSends = ({ db }: Pick<MetricsContext, "db">, source: Picked, { from, to }: Period): Promise<Send[]> =>
  db.all<Send>(sql`
  select d.day, d.source as tool, coalesce(d.dimensions_json ->> 'campaign', '') as name, sum(not d.is_final) as unsettled,
    ${sql.join(EMAIL_PARTS.map((part) => sql`sum(case when d.metric = ${`email_${part}`} then d.value end) as ${sql.identifier(part)}`), sql`, `)}
  from json_each(${JSON.stringify(EMAIL_PARTS.map((part) => `email_${part}`))}) m cross join daily_metrics d on d.metric = m.value and d.day >= ${from} and d.day <= ${to}
  where ${comesFrom(source, "d")} group by 1, 2, 3 order by 1, 2, 3`);

/** null if no email has this number. */
export function total(sends: readonly Counts[], part: EmailPart): number | null {
  const known = sends.flatMap((one) => one[part] ?? []);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
}

export type Share = { did: number; base: number };
/** Counts over the emails where both are known. So clicks of an email whose delivered number is missing don't make the others look better. */
export function shareOf(sends: readonly Counts[], part: EmailPart, of: "delivered" | "sent" = "delivered"): Share | null {
  const both = sends.filter((one) => one[part] !== null && one[of] !== null);
  const base = both.reduce((sum, one) => sum + one[of]!, 0);
  return base > 0 ? { did: both.reduce((sum, one) => sum + one[part]!, 0), base } : null;
}
export const rateOf = (share: Share | null): number | null => share && share.did / share.base;

// --- What to look at first ---

/** An email needs this many, or one bounce more or less would decide. */
const ENOUGH = 100, ENOUGH_BAD = 5;
/** Fewer than this many others say little about what is usual here. */
const OTHERS = 3;
/** Our own line. Below it, one in 20 emails never had a chance. */
const ARRIVES = 0.95;
/** Google asks senders never to reach this share of spam reports: https://support.google.com/a/answer/81126 */
const SPAM = 0.003;
/** Lower than the others by at least a quarter, and by more than luck. Several emails are looked at, so this asks for 1 in 100 and not 1 in 20. */
const LOWER = 0.75, LUCK = 0.01;

export type Look = { area: "delivery" | "list" | "message" | "timing"; name: string; title: string; why: string; /** What the rule went by, for this email and for the others. */ what: string; rate: number; others: number | null };
const NAMES: Record<Look["area"], string> = { delivery: "delivery", list: "the list", message: "the message", timing: "the timing" };
export const inWords = ({ area, name }: Look): string => `Look first at ${NAMES[area]} of "${name}".`;

const percent = (value: number) => formatValue(value, "rate", null), count = (value: number) => formatValue(value, "count", null);
const weekday = (day: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const lower = (one: Share | null, other: Share | null): boolean => one !== null && other !== null && rateOf(one)! <= LOWER * rateOf(other)! && chanceOfLuck(one, other) < LUCK;
const higher = (one: Share | null, other: Share | null): boolean => one !== null && other !== null && rateOf(one)! > rateOf(other)! && chanceOfLuck(one, other) < LUCK;

/**
 * One thing, and never a list. The order is that of an email's own way: first
 * it has to arrive, then it has to reach people who want it, then it has to
 * say something to them, and only then does the day matter. Of several emails
 * with the same trouble, the newest one is named. `all` has the emails of the
 * last months too, because they say what is usual here.
 */
export function lookFirst(all: readonly Send[], period: Period, nameOf: (name: string) => string = (name) => name): Look | null {
  const names = new Map<string, Send[]>();
  for (const send of all.filter((one) => one.day >= period.from && one.day <= period.to)) names.set(nameOf(send.name), [...(names.get(nameOf(send.name)) ?? []), send]);
  const emails = [...names].map(([name, sends]) => ({ name, sends, last: sends.at(-1)!.day, others: all.filter((one) => nameOf(one.name) !== name) })).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.name < b.name ? -1 : 1));

  for (const { name, sends, others } of emails) {
    const arrived = shareOf(sends, "delivered", "sent");
    if (!arrived || arrived.base < ENOUGH || arrived.base - arrived.did < ENOUGH_BAD || rateOf(arrived)! >= ARRIVES) continue;
    return {
      area: "delivery", name, title: "Delivery", what: "Arrived", rate: rateOf(arrived)!, others: rateOf(shareOf(others, "delivered", "sent")),
      why: `${count(arrived.did)} of ${count(arrived.base)} arrived. Below ${percent(ARRIVES)}, this comes before everything else. Take the addresses that bounced off your list, and check that your email tool says your domain is set up for sending.`,
    };
  }
  for (const { name, sends, others } of emails) {
    const spam = shareOf(sends, "complaints"), left = shareOf(sends, "unsubscribes"), usual = shareOf(others, "unsubscribes");
    if (spam && spam.did >= ENOUGH_BAD && rateOf(spam)! >= SPAM) return {
      area: "list", name, title: "The list", what: "Marked as spam", rate: rateOf(spam)!, others: rateOf(shareOf(others, "complaints")),
      why: `${count(spam.did)} of ${count(spam.base)} people who got it marked it as spam. Google asks senders to stay below ${percent(SPAM)}, or later emails land in spam too. Send only to people who asked for it, and leave out those who haven't clicked for a long time.`,
    };
    if (left && left.did >= ENOUGH_BAD && others.length >= OTHERS && higher(left, usual)) return {
      area: "list", name, title: "The list", what: "Unsubscribed", rate: rateOf(left)!, others: rateOf(usual),
      why: `${count(left.did)} of ${count(left.base)} people who got it unsubscribed, which is more than after your other emails. It arrived, so look at who got it: was this group right for it, and did they ask for it?`,
    };
  }
  for (const part of ["clicks", "replies"] as const) {
    const title = part === "clicks" ? "Clicked" : "Replied", verb = part === "clicks" ? "clicked" : "replied";
    for (const { name, sends, others } of emails) {
      const own = shareOf(sends, part), usual = shareOf(others, part);
      if (others.length < OTHERS || !lower(own, usual)) continue;
      const on = new Set(sends.map((one) => weekday(one.day))), [day] = on;
      const sameDay = others.filter((one) => weekday(one.day) === day), otherDays = others.filter((one) => weekday(one.day) !== day);
      // If all emails of this weekday do worse, and this one as well as they do, the words aren't what differs.
      const byDay = on.size === 1 && sameDay.length >= OTHERS && otherDays.length >= OTHERS && lower(shareOf(sameDay, part), shareOf(otherDays, part)) && !lower(own, shareOf(sameDay, part));
      const shared = { name, what: title, rate: rateOf(own)!, others: rateOf(usual) };
      // Only what the file says: without a column for unsubscribes, nobody knows who stayed.
      const found = `${shareOf(sends, "unsubscribes") ? "It arrived, and people stayed on the list" : "It arrived"}. ${count(own!.did)} of ${count(own!.base)} ${verb}.`;
      return byDay
        ? { ...shared, area: "timing", title: "The timing", why: `${found} Your other emails on a ${day} did no better: ${percent(rateOf(shareOf(sameDay, part))!)} ${verb}, and ${percent(rateOf(shareOf(otherDays, part))!)} on other days. Send the next one on another day.` }
        : { ...shared, area: "message", title: "The message", why: `${found} That is fewer than luck explains. Change one thing, such as the first lines or what you ask people to do, and test it against this version.` };
    }
  }
  return null;
}

/** "Mar 2, 2027, Mailchimp", or how often it was sent. */
export function whenSent(sends: readonly Send[]): string {
  const days = [...new Set(sends.map((one) => one.day))].sort(), tools = [...new Set(sends.map((one) => mailName(one.tool)))].sort();
  return `${days.length === 1 ? formatDay(days[0]!) : `${days.length} times, last on ${formatDay(days.at(-1)!)}`}, ${new Intl.ListFormat("en-US").format(tools)}`;
}

/** One email as a result of a test: how many got it, and how many clicked, or replied if the tool knows no clicks. */
export type TestEmail = { id: string; name: string; day: string; tool: string; delivered: number; did: number; what: "clicks" | "replies" };
const TEST_DAYS = 182, MOST_TESTED = 100;
/** The newest emails that can be put into an A/B test. */
export async function emailsToTest(ctx: MetricsContext): Promise<TestEmail[]> {
  const { sources: { emails: source } } = await pickSources(ctx, ["emails"]);
  if (!source) return [];
  const to = localDay(ctx.now, ctx.workspace.timeZone);
  const sends = await readSends(ctx, source, { from: addDays(to, -TEST_DAYS), to });
  return sends.flatMap(({ day, tool, name, delivered, clicks, replies }): TestEmail[] => {
    const did = clicks ?? replies;
    return delivered === null || delivered === 0 || did === null || name === "" ? [] : [{ id: JSON.stringify([day, tool, name]), name, day, tool: mailName(tool), delivered, did, what: clicks === null ? "replies" : "clicks" }];
  }).reverse().slice(0, MOST_TESTED);
}
