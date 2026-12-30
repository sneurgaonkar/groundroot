// Everything the Voices page shows. The words come from the database, the counts
// from src/metrics, and the AI has no part in it.
import { and, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { aiState } from "../ai/index.ts";
import { customersOnly, duringPeriod, itsCall, searchWords, unsafe } from "../ask/words.ts";
import type { callLine, quoteView, voiceQuery, voicesView } from "../core/api/voices.ts";
import { addDays, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { ReadContext as PageContext, Workspace } from "../core/module.ts";
import type { Role } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, quotes, SAMPLE_PREFIX, utterances } from "../db/schema.ts";
import { countVoices, heardFrom, mainVoice, onlySampleHeard } from "../metrics/voices.ts";
import { countWaiting, TRY_AGAIN_DAYS } from "./read.ts";
import { PROMISE } from "./topics.ts";

export type View = z.output<typeof voicesView>;
type QuoteView = z.output<typeof quoteView>;
export type Filters = z.output<typeof voiceQuery>;

const PAGE = 10;
const MOST_COMPANIES = 500;
const LISTED_CALLS = 20;
const DAYS = { "4w": 28, "13w": 91, "26w": 182 } as const;
const IN_WORDS = { "4w": "in the last 4 weeks", "13w": "in the last 13 weeks", "26w": "in the last 26 weeks" } as const;

/** Readers see calls only if an owner allows it, and otherwise the quotes that someone marked safe to use. */
export const seesCalls = (role: Role, workspace: Pick<Workspace, "readersSeeTranscripts">): boolean => role !== "reader" || workspace.readersSeeTranscripts;

export async function readVoices(ctx: Pick<PageContext, "db" | "env" | "now" | "workspace" | "role">, { topic, company, when = "4w", words = "", after }: Filters): Promise<View> {
  const { db, env, now, workspace, role } = ctx;
  const today = localDay(now, workspace.timeZone);
  const period = { from: addDays(today, 1 - DAYS[when]), to: today };
  const open = seesCalls(role, workspace);
  const from = Number(after ?? 0);
  // Our own side's promises are not in the search for customers' words, so they come as a plain list.
  const isSample = words === "" ? false : await onlySampleHeard(db);
  const ofOurs = ({ quoteId, utteranceId }: { quoteId: string | null; utteranceId: string | null }) => (quoteId ?? utteranceId ?? "").startsWith(SAMPLE_PREFIX) === isSample;
  const list = words !== "" && topic !== PROMISE
    ? searchWords({ env, db, now, workspace, role, phrases: [words], topic: topic ?? null, period, companyId: company ?? null })
        .then((all) => ({ ...all, said: all.said.filter(ofOurs) })).then((found) => ({ ...found, meaning: found.meaning as View["meaning"], more: found.said.length > from + PAGE, quotes: found.said.slice(from, from + PAGE).map(({ quoteId, utteranceId, cleared, startedAt: _startedAt, topic: about, ...said }): QuoteView => ({ ...said, id: quoteId, lineId: utteranceId, topic: about as QuoteView["topic"], safe: cleared })) }))
    : listQuotes(ctx, { topic, company, period, from, open }).then((found) => ({ ...found, leftOut: 0, finished: true, meaning: "none" as const }));
  const [counts, { quotes: shown, more, hidden, leftOut, finished, meaning }, named, reading] = await Promise.all([
    countVoices(ctx, period), list, withQuotes(db, open), role === "reader" ? null : readReading(ctx),
  ]);
  return {
    canEdit: role !== "reader", canOpen: open, when, period, main: mainVoice(counts, IN_WORDS[when]),
    topics: counts.topics.map(({ before: _before, ...one }) => one), unmatched: counts.unmatched,
    companies: named, quotes: shown, more, hidden, leftOut, finished, meaning, reading,
  };
}

async function listQuotes({ db, workspace: { timeZone } }: Pick<PageContext, "db" | "workspace">, { topic, company, period, from, open }: { topic?: Filters["topic"]; company?: string; period: { from: string; to: string }; from: number; open: boolean }): Promise<{ quotes: QuoteView[]; more: boolean; hidden: boolean }> {
  const ours = topic === PROMISE;
  const wanted = and(
    heardFrom(quotes.id),
    topic ? eq(quotes.topic, topic) : undefined, company ? eq(quotes.companyId, company) : undefined,
    ours ? sql`coalesce(${calls.consentConfirmed}, 1) = 1` : customersOnly, ...duringPeriod(period, timeZone),
  );
  const rows = () => db
    .select({ id: quotes.id, lineId: quotes.utteranceId, topic: quotes.topic, text: quotes.text, summary: quotes.summary, companyId: companies.id, company: companies.name, callTitle: calls.title, startedAt: calls.startedAt, saidOn: quotes.saidOn, second: quotes.startSecond, safe: quotes.approvedForUse })
    .from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, itsCall).leftJoin(companies, eq(companies.id, quotes.companyId));
  const [found, [held]] = await Promise.all([
    rows().where(and(wanted, open ? undefined : eq(quotes.approvedForUse, true))).orderBy(sql`coalesce(${calls.startedAt}, unixepoch(${quotes.saidOn}) * 1000) desc`, desc(calls.id), quotes.startSecond, quotes.id).limit(PAGE + 1).offset(from),
    open ? [] : rows().where(and(wanted, eq(quotes.approvedForUse, false))).limit(1),
  ]);
  return {
    more: found.length > PAGE, hidden: held !== undefined,
    quotes: found.slice(0, PAGE).map(({ startedAt, saidOn, company: name, callTitle, topic: about, ...quote }) => ({
      ...quote, topic: about as QuoteView["topic"], company: name ?? "A customer we couldn't match", callTitle: open ? callTitle : null, day: startedAt ? localDay(startedAt, timeZone) : saidOn,
    })),
  };
}

/** For the filter. Someone who sees only cleared quotes learns only about those companies. */
const withQuotes = (db: Db, open: boolean): Promise<View["companies"]> =>
  db.select({ id: companies.id, name: companies.name }).from(companies)
    .where(sql`exists (select 1 from quotes q where q.company_id = ${companies.id} and ${heardFrom(sql`q.id`)} and q.topic <> ${PROMISE}${open ? sql`` : sql` and q.approved_for_use = 1`})`).orderBy(sql`lower(${companies.name})`).limit(MOST_COMPANIES);

async function readReading({ db, env, now, workspace: { timeZone } }: Pick<PageContext, "db" | "env" | "now" | "workspace">): Promise<NonNullable<View["reading"]>> {
  const isFailed = and(eq(calls.readState, "failed"), eq(calls.consentConfirmed, true));
  const [ai, waiting, [failed], rows] = await Promise.all([
    aiState(env, db, now), countWaiting(env),
    db.select({ n: sql<number>`count(*)` }).from(calls).where(isFailed),
    db.select({ id: calls.id, title: calls.title, company: companies.name, startedAt: calls.startedAt, readAt: calls.readAt }).from(calls).leftJoin(companies, eq(companies.id, calls.companyId)).where(isFailed).orderBy(desc(calls.startedAt)).limit(LISTED_CALLS),
  ]);
  return {
    ai, waiting, failed: failed!.n,
    calls: rows.map(({ startedAt, readAt, ...call }) => ({ ...call, day: localDay(startedAt, timeZone), again: readAt !== null && now.getTime() - readAt.getTime() < TRY_AGAIN_DAYS * 24 * 60 * 60_000 })),
  };
}

const AROUND = 4;
/** The lines before and after one line of a call, both sides. */
export async function linesAround(env: Pick<Env, "DB">, lineId: string): Promise<z.output<typeof callLine>[]> {
  const { results } = await env.DB.prepare(`SELECT u.id, u.is_customer AS isCustomer, u.text, u.start_second AS second FROM utterances it JOIN calls c ON c.id = it.call_id JOIN utterances u ON u.call_id = it.call_id
    WHERE it.id = ?1 AND c.consent_confirmed = 1
      AND (u.position = it.position
        OR u.position IN (SELECT b.position FROM utterances b WHERE b.call_id = it.call_id AND b.position < it.position ORDER BY b.position DESC LIMIT ${AROUND})
        OR u.position IN (SELECT a.position FROM utterances a WHERE a.call_id = it.call_id AND a.position > it.position ORDER BY a.position LIMIT ${AROUND}))
    ORDER BY u.position`).bind(lineId).all<{ id: string; isCustomer: number; text: string; second: number | null }>();
  if (results.length === 0) throw new AppError("lines_gone");
  return results.map(({ isCustomer, ...line }) => ({ ...line, who: isCustomer ? "customer" as const : "us" as const, isIt: line.id === lineId }));
}

/** A quote with a contact detail or an order in it never leaves as a quote, whoever saved it. */
export const mayBeUsed = (text: string): boolean => !unsafe(text);
