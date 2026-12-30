// How many companies bring something up on calls. Companies are counted, never
// mentions: a customer who says it nine times is one voice. Few companies talk
// to anyone in a month, so a difference counts as one only when luck alone
// would hardly make it.
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { addDays, daysBetween, instantOf } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { PROMISE, TOPICS, type Topic } from "../voices/topics.ts";
import { formatValue } from "./format.ts";
import type { MetricsContext, Period } from "./types.ts";

export type TopicCount = { topic: Topic; companies: number; before: number; move: "more" | "fewer" | "unclear"; say: string };
export type VoiceCounts = {
  period: Period; before: Period;
  /** Companies on any call we could read, whatever they talked about. */
  heard: number; heardBefore: number;
  /** Calls that count for nobody, because we don't know the company. */
  unmatched: number;
  topics: TopicCount[];
};

/** One company is one voice, however often it says something. */
export const companiesIn = (ids: Iterable<string | null>): number => new Set([...ids].filter((id) => id !== null)).size;

/** The made-up company's calls count only until the first call of your own is here. Never both. */
export const heardFrom = (id: SQL | SQLWrapper): SQL => sql`(${id} glob ${`${SAMPLE_PREFIX}*`}) = ${ONLY_SAMPLE}`;
const ONLY_SAMPLE = sql.raw(`(not exists (select 1 from calls where id not glob '${SAMPLE_PREFIX}*') and not exists (select 1 from quotes where id not glob '${SAMPLE_PREFIX}*'))`);
export const onlySampleHeard = async (db: Db): Promise<boolean> => (await db.all<{ only: number }>(sql`select ${ONLY_SAMPLE} as only`))[0]!.only === 1;

const LUCK = 0.05;
/**
 * Of all companies that brought it up in either period, how likely is a split
 * at least this uneven, if nothing had changed? Each period's share of all
 * companies heard says what "nothing changed" looks like.
 */
export function chanceOfSplit(now: number, before: number, heard: number, heardBefore: number): number {
  const all = now + before;
  if (all === 0 || heard + heardBefore === 0) return 1;
  const share = heard / (heard + heardBefore);
  const seen = Array.from({ length: all + 1 }, (_, k) => chance(all, k, share));
  return Math.min(1, seen.filter((one) => one <= seen[now]! * (1 + 1e-9)).reduce((sum, one) => sum + one, 0));
}
/** Added up as logarithms, because the numbers in between get too large. */
function chance(all: number, k: number, share: number): number {
  if (share === 0 || share === 1) return k === share * all ? 1 : 0;
  let log = k * Math.log(share) + (all - k) * Math.log(1 - share);
  for (let i = 1; i <= k; i++) log += Math.log(all - k + i) - Math.log(i);
  return Math.exp(log);
}

const shown = (value: number) => formatValue(value, "count", null);
const companies = (count: number) => (count === 1 ? "1 company" : `${shown(count)} companies`);

function compare(topic: Topic, now: number, before: number, heard: number, heardBefore: number): TopicCount {
  const uneven = heard > 0 && heardBefore > 0 && chanceOfSplit(now, before, heard, heardBefore) < LUCK;
  const move = !uneven ? "unclear" : now / heard > before / heardBefore ? "more" : "fewer";
  const say = heardBefore === 0 ? "No calls to compare with yet." : `${shown(before)} in the time before.${move === "more" ? " A clear rise." : move === "fewer" ? " A clear drop." : now + before < 6 ? " Too few to call it a change." : " No clear change."}`;
  return { topic, companies: now, before, move, say };
}

/** The period and one of the same length right before it. */
export async function countVoices({ db, workspace: { timeZone } }: Pick<MetricsContext, "db" | "workspace">, period: Period): Promise<VoiceCounts> {
  const before = { from: addDays(period.from, -(daysBetween(period.from, period.to) + 1)), to: addDays(period.from, -1) };
  const at = (day: string) => instantOf(day, "00:00", timeZone).getTime();
  const [start, middle, end] = [at(before.from), at(period.from), at(addDays(period.to, 1))];
  const [said, heard] = await Promise.all([
    db.all<{ topic: string; late: number; companies: number }>(sql`
      select q.topic as topic, coalesce(c.started_at >= ${middle}, q.said_on >= ${period.from}) as late, count(distinct q.company_id) as companies
      from quotes q left join utterances u on u.id = q.utterance_id left join calls c on c.id = coalesce(q.call_id, u.call_id)
      where ${heardFrom(sql`q.id`)} and q.topic <> ${PROMISE} and q.company_id is not null and coalesce(c.consent_confirmed, 1) = 1 and coalesce(u.is_customer, 1) = 1
        and case when c.id is null then q.said_on between ${before.from} and ${period.to} else c.started_at >= ${start} and c.started_at < ${end} end
      group by 1, 2`),
    db.all<{ late: number; companies: number; unmatched: number }>(sql`
      select c.started_at >= ${middle} as late, count(distinct c.company_id) as companies, sum(c.company_id is null) as unmatched
      from calls c where ${heardFrom(sql`c.id`)} and c.consent_confirmed = 1 and c.left_out is null and c.started_at >= ${start} and c.started_at < ${end}
        and (c.transcript_deleted_at is not null or exists (select 1 from utterances u where u.call_id = c.id and u.is_customer = 1))
      group by 1`),
  ]);
  const count = (topic: string, late: number) => said.find((row) => row.topic === topic && row.late === late)?.companies ?? 0;
  const all = (late: number) => heard.find((row) => row.late === late);
  const [now, then] = [all(1)?.companies ?? 0, all(0)?.companies ?? 0];
  const topics = TOPICS.map((topic) => compare(topic, count(topic, 1), count(topic, 0), now, then));
  return { period, before, heard: now, heardBefore: then, unmatched: all(1)?.unmatched ?? 0, topics: topics.toSorted((a, b) => b.companies - a.companies || TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic)) };
}

const ABOUT: Record<Topic, string> = { "reason to buy": "why they want something new", objection: "a doubt or a worry", price: "price", competitor: "a competitor", timing: "timing", "missing feature": "something they miss", praise: "something they like" };

/** The one thing to know first. Null when nobody said anything. */
export function mainVoice({ topics, heard }: VoiceCounts, when: string): { topic: Topic; say: string; detail: string } | null {
  const rising = topics.find((one) => one.move === "more");
  // Praise is good to hear, but nothing to act on. It leads only when there is nothing else.
  const top = rising ?? topics.find((one) => one.companies > 0 && one.topic !== "praise") ?? topics.find((one) => one.companies > 0);
  if (!top) return null;
  return {
    topic: top.topic,
    say: rising ? `More companies talk about ${ABOUT[top.topic]}: ${companies(top.companies)} ${when}.` : `Most often, customers talk about ${ABOUT[top.topic]}: ${companies(top.companies)} ${when}.`,
    detail: `${top.say} ${companies(Math.max(heard, top.companies))} had calls in these weeks.`,
  };
}
