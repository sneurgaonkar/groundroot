// What came up in a week's calls, counted by company, because one talkative
// customer is one voice. Only customers' words, and only from calls whose
// recording was agreed to.
import { sql } from "drizzle-orm";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { spanOf, weeksUpTo } from "./periods.ts";
import type { MetricsContext, Period } from "./types.ts";
import { middle, USUAL_WEEKS } from "./usual.ts";

/** A topic counts as news when this many companies raise it in one week, and at least twice as many as usual. */
const COMPANIES = 4;
/** One company that says a name this often is loud. That isn't a trend. */
const LOUD = 5;
const LINES = 2_000;

export type HeardTopic = { topic: string; companies: number; usual: number; quotes: string[] };
export type LoudVoice = { name: string; mentions: number; companies: number };
export type Heard = { topics: HeardTopic[]; loud: LoudVoice[] };

/** The quotes of these days that may be used, with their company. A quote whose transcript is gone still knows its call and day. */
const quotesIn = (from: number, to: number, days: Period, sample: boolean) => sql`
  select q.id, q.topic, q.company_id as company from quotes q
  left join utterances u on u.id = q.utterance_id left join calls c on c.id = coalesce(u.call_id, q.call_id)
  where q.company_id is not null and (q.id glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0} and coalesce(c.consent_confirmed, 1) = 1 and coalesce(u.is_customer, 1) = 1
    and case when c.id is null then q.said_on between ${days.from} and ${days.to} else c.started_at >= ${from} and c.started_at < ${to} end`;

export async function readHeard(ctx: MetricsContext, week: Period, names: readonly string[], sample: boolean): Promise<Heard> {
  const weeks = weeksUpTo(week.from, USUAL_WEEKS + 1);
  const [now, ...before] = await Promise.all(weeks.toReversed().map((days) => {
    const span = spanOf(days, ctx.workspace.timeZone);
    return ctx.db.all<{ id: string; topic: string; company: string }>(quotesIn(span.from, span.to, days, sample));
  }));
  const count = (rows: { topic: string; company: string }[], topic: string) => new Set(rows.filter((row) => row.topic === topic).map((row) => row.company)).size;
  const topics = [...new Set(now!.map((row) => row.topic))].map((topic) => ({
    topic, companies: count(now!, topic), usual: middle(before.map((rows) => count(rows, topic))),
    // One quote for each company.
    quotes: [...new Map(now!.filter((row) => row.topic === topic).map((row) => [row.company, row.id])).values()],
  })).filter((one) => one.companies >= COMPANIES && one.companies >= 2 * one.usual).sort((a, b) => b.companies - a.companies || (a.topic < b.topic ? -1 : 1));
  return { topics, loud: await loudVoices(ctx, week, names, sample) };
}

async function loudVoices(ctx: MetricsContext, week: Period, names: readonly string[], sample: boolean): Promise<LoudVoice[]> {
  const wanted = [...new Set(names.map((name) => name.trim().toLowerCase()))].filter((name) => name.length >= 3);
  if (wanted.length === 0) return [];
  const span = spanOf(week, ctx.workspace.timeZone);
  const lines = await ctx.db.all<{ company: string; text: string }>(sql`
    select c.company_id as company, u.text from calls c join utterances u on u.call_id = c.id
    where c.started_at >= ${span.from} and c.started_at < ${span.to} and c.consent_confirmed = 1 and c.company_id is not null and u.is_customer = 1 and (c.id glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0}
      and exists (select 1 from json_each(${JSON.stringify(wanted)}) n where instr(lower(u.text), n.value) > 0) limit ${LINES}`);
  return names.flatMap((name): LoudVoice[] => {
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
    const found = lines.map((line) => ({ company: line.company, times: line.text.match(word)?.length ?? 0 })).filter((line) => line.times > 0);
    const mentions = found.reduce((sum, line) => sum + line.times, 0);
    const companies = new Set(found.map((line) => line.company)).size;
    return companies === 1 && mentions >= LOUD ? [{ name: name.trim(), mentions, companies }] : [];
  });
}
