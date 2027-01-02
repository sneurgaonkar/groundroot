// Makes, keeps and shows the briefs. One brief belongs to one meeting, and its
// row has an ID made from the meeting's, so making it twice changes nothing.
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { aiState, askModel, type AskModel } from "../ai/index.ts";
import { recipeOf } from "../ask/answer.ts";
import { listed } from "../brain/facts.ts";
import { auditInsert } from "../core/audit.ts";
import { fingerprint } from "../core/crypto.ts";
import { addDays, dayRange, localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { companies, deals, meetings, moduleSettings, outputs, people } from "../db/schema.ts";
import { recordsAgainst, type RivalRecord } from "../metrics/deal-rivals.ts";
import { readRivals } from "../metrics/said-on-deals.ts";
import { readAccount } from "./account.ts";
import { BRIEF_RULES, checkedFor, draftBrief, inputsOf, materialOf, showBrief, written, type Brief, type Draft, type Meeting } from "./brief.ts";
import { isSample } from "./plans.ts";

defineErrors({
  meeting_no_company: { status: 409, what: "We don't know which company this meeting is with, so we made no brief.", next: "Add the guest's company to your CRM, with its website. After the next update from your calendar, try again." },
});

export const MODULE = "accounts";
const KIND = "brief";
/** All that making briefs reads and changes, for the two jobs that do it. */
export const BRIEF_TABLES = ["meetings", "outputs", "companies", "people", "deals", "deal_events", "leads", "calls", "utterances", "quotes", "followup_marks", "facts", "decisions", "module_settings", "ai_runs", "workspace", "sources", "activities", "activity_text", "tickets", "company_news", "account_lists", "account_list_companies"];
/** What is stored. `inputs` is a fingerprint of the facts it was written from. `words` is null when the AI had no part in it. */
const stored = z.object({ inputs: z.string(), words: written.nullable(), ai: z.enum(["written", "nothing", "off", "limit", "failed"]) });
type Stored = z.output<typeof stored>;

const NOTES: Record<Stored["ai"], string | null> = {
  written: null,
  nothing: "There's too little about this company yet for a summary or questions.",
  off: "The AI is switched off here, so there's no summary and no questions. The facts are complete.",
  limit: "The AI limit is used up, so there's no summary and no questions. The facts are complete.",
  failed: "The AI didn't give an answer that passed our checks, so there's no summary and no questions. The facts are complete.",
};
const CHANGED = "Something changed since this brief was written. These are the facts as they are now. Make it again for a new summary and questions.";

export type BriefContext = { env: Env; db: Db; workspace: Workspace; now: Date; ask?: AskModel; timeoutMs?: number };
type Person = { id: string; ipHash: string };

/** One day shows this many at most. */
export const MOST_A_DAY = 40;
/** One run writes this many. Each takes 20 to 25 of the 1,000 questions that D1 answers in one run, which other jobs share. */
const MOST_A_RUN = 30;
const AT_ONCE = 4;
/** Cloudflare stops a scheduled call after 15 minutes. */
const NO_MORE_AFTER_MS = 9 * 60_000;

const briefId = (meetingId: string) => `${meetingId}-${KIND}`;

/** Meetings with a known company, in order. Only those can have a brief. */
const knownMeetings = (db: Db) => db.select({ id: meetings.id, startsAt: meetings.startsAt, title: meetings.title, guests: meetings.guestsHashJson, companyId: companies.id, company: companies.name })
  .from(meetings).innerJoin(companies, eq(companies.id, meetings.companyId));
type Known = Meeting & { guests: string[] };
const onDay = (day: string, zone: string) => { const { from, to } = dayRange(day, zone); return and(gte(meetings.startsAt, from), lt(meetings.startsAt, to)); };

async function draft(ctx: BriefContext, meeting: Known): Promise<{ made: Draft; inputs: string }> {
  // Only owners and editors get here, and a scheduled brief is only for them too.
  const account = await readAccount({ ...ctx, role: "editor" }, meeting.companyId);
  if (!account) throw new AppError("not_found");
  const known = await ctx.db.select({ id: people.id, name: people.name, email: people.emailHash }).from(people)
    .where(and(inArray(people.emailHash, listed(meeting.guests)), eq(people.isInternal, false))).orderBy(sql`${people.name} IS NULL`, asc(people.name), asc(people.id)).limit(100);
  // Someone can be in the CRM twice.
  const guests = known.filter((one, i) => known.findIndex((other) => other.email === one.email) === i);
  const made = draftBrief(meeting, account, { known: guests, count: Math.max(guests.length, new Set(meeting.guests).size) }, account.plans.length > 0 ? await recordsOnce(ctx, account.plans[0]!.dealId) : undefined);
  return { made, inputs: await fingerprint(ctx.env.ENCRYPTION_SECRET, "brief", inputsOf(meeting, made)) };
}

const recordsKept = new WeakMap<BriefContext, Map<boolean, Promise<Map<string, string>>>>();
/** Your record against each competitor, in a few words. It is the same for all briefs of one run, so it is counted once. */
function recordsOnce(ctx: BriefContext, dealId: string): Promise<Map<string, string>> {
  const kept = recordsKept.get(ctx) ?? new Map<boolean, Promise<Map<string, string>>>(), sample = isSample(dealId);
  recordsKept.set(ctx, kept);
  const known = kept.get(sample);
  if (known) return known;
  const counted = (async () => {
    const [rivals, [deal]] = await Promise.all([readRivals(ctx.db, sample), ctx.db.select({ sourceId: deals.sourceId }).from(deals).where(eq(deals.id, dealId))]);
    const records = deal ? await recordsAgainst(ctx, deal.sourceId, rivals) : new Map<string, RivalRecord>();
    return new Map([...records].map(([key, one]) => [key, one.won + one.lost === 0 ? "none yet" : `won ${one.won} of ${one.won + one.lost}`]));
  })();
  kept.set(sample, counted);
  return counted;
}

type Row = Pick<typeof outputs.$inferSelect, "bodyJson" | "updatedAt">;
function present(meeting: Known, { made, inputs }: Awaited<ReturnType<typeof draft>>, row: Row | undefined): Brief {
  const body = row && stored.parse(row.bodyJson);
  if (!body) return showBrief(meeting, made, "none", null, null, null);
  const fits = body.inputs === inputs;
  return showBrief(meeting, made, fits ? "ready" : "changed", row.updatedAt, fits ? body.words : null, fits ? NOTES[body.ai] : CHANGED);
}

/** Works through a list a few at a time. */
async function eachOf<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE) results.push(...await Promise.all(items.slice(i, i + AT_ONCE).map(work)));
  return results;
}

export async function readBriefs(ctx: BriefContext, day: string): Promise<{ day: string; briefs: Brief[]; unmatched: number; more: boolean }> {
  const { db, workspace } = ctx;
  const when = onDay(day, workspace.timeZone);
  const [found, [without]] = await Promise.all([
    knownMeetings(db).where(when).orderBy(meetings.startsAt, meetings.id).limit(MOST_A_DAY + 1),
    db.select({ rows: count() }).from(meetings).where(and(when, isNull(meetings.companyId))),
  ]);
  const shown = found.slice(0, MOST_A_DAY);
  const rows = await db.select({ id: outputs.id, bodyJson: outputs.bodyJson, updatedAt: outputs.updatedAt }).from(outputs).where(inArray(outputs.id, listed(shown.map((one) => briefId(one.id)))));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { day, briefs: await eachOf(shown, async (meeting) => present(meeting, await draft(ctx, meeting), byId.get(briefId(meeting.id)))), unmatched: without!.rows, more: found.length > MOST_A_DAY };
}

/** Writes the brief of one meeting, unless the one it has still fits. With a person, it goes into the activity log. */
export async function makeBrief(ctx: BriefContext, meetingId: string, person: Person | null): Promise<Brief> {
  const { db } = ctx;
  const [meeting] = await knownMeetings(db).where(eq(meetings.id, meetingId));
  if (!meeting) {
    const [there] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.id, meetingId));
    throw new AppError(there ? "meeting_no_company" : "not_found");
  }
  const now = await draft(ctx, meeting);
  const [old] = await db.select({ bodyJson: outputs.bodyJson, updatedAt: outputs.updatedAt }).from(outputs).where(eq(outputs.id, briefId(meetingId)));
  const before = old && stored.parse(old.bodyJson);
  // One without the AI's part is tried again once the AI is back.
  const done = before?.inputs === now.inputs && (before.ai === "written" || before.ai === "nothing" || (await aiState(ctx.env, db, ctx.now)) !== "on");
  const log = person ? [auditInsert(db, { actorId: person.id, action: "brief.make", targetKind: "meeting", targetId: meetingId, result: "ok", ipHash: person.ipHash })] : [];
  if (done) {
    if (log[0]) await db.batch([log[0]]);
    return present(meeting, now, old);
  }
  const body: Stored = { inputs: now.inputs, ...await write(ctx, meeting, now.made) };
  const at = new Date();
  // The meeting can be gone by now: canceled, or deleted with its calendar.
  const save = db.insert(outputs).select(sql`SELECT ${briefId(meetingId)}, ${at.getTime()}, ${at.getTime()}, ${MODULE}, ${KIND}, ${meetingId}, ${JSON.stringify(body)}, ${JSON.stringify(now.made.uses)}, 'draft', NULL, NULL, ${person?.id ?? null}, NULL, NULL WHERE EXISTS (SELECT 1 FROM meetings WHERE id = ${meetingId})`)
    .onConflictDoUpdate({ target: outputs.id, set: { bodyJson: body, sourcesJson: now.made.uses, updatedAt: at } });
  await db.batch([save, ...log]);
  return present(meeting, now, { bodyJson: body, updatedAt: at });
}

async function write(ctx: BriefContext, meeting: Meeting, made: Draft): Promise<Pick<Stored, "words" | "ai">> {
  if (Object.keys(made.packet.facts).length + Object.keys(made.packet.quotes).length === 0) return { words: null, ai: "nothing" };
  try {
    const words = await (ctx.ask ?? askModel)({ env: ctx.env, db: ctx.db, now: ctx.now, timeoutMs: ctx.timeoutMs }, {
      job: "accounts.brief", module: MODULE, instruction: `${await recipeOf(ctx.db, MODULE)}\n${BRIEF_RULES}`, material: materialOf(meeting, made), schema: checkedFor(ctx.db, made),
    });
    return { words, ai: "written" };
  } catch (error) {
    // The facts are right without the AI, so the brief is still worth having. It says what is missing.
    const why = error instanceof AppError ? ({ ai_off: "off", ai_limit: "limit", ai_unavailable: "failed", ai_unreadable: "failed" } as const)[error.code as "ai_off"] : undefined;
    if (!why) throw error;
    return { words: null, ai: why };
  }
}

/** Makes or refreshes the briefs of one day. Safe to run again: a brief that still fits is left alone. */
export async function makeBriefsFor(ctx: BriefContext, day: string): Promise<{ status: "ok" | "partial"; inputIds: string[] }> {
  const started = Date.now();
  const found = await ctx.db.select({ id: meetings.id }).from(meetings).where(and(onDay(day, ctx.workspace.timeZone), isNotNull(meetings.companyId)))
    // The ones without a brief first, so that the morning writes what the evening had no room for.
    .orderBy(sql`exists (select 1 from outputs o where o.id = meetings.id || ${`-${KIND}`})`, meetings.startsAt, meetings.id).limit(MOST_A_RUN + 1);
  const made = await eachOf(found.slice(0, MOST_A_RUN), async ({ id }) => {
    if (Date.now() - started > NO_MORE_AFTER_MS) return null;
    try {
      await makeBrief(ctx, id, null);
      return id;
    } catch (error) {
      // Canceled, or its company deleted, while this ran.
      if (error instanceof AppError && ["not_found", "meeting_no_company"].includes(error.code)) return id;
      throw error;
    }
  });
  const inputIds = made.filter((id) => id !== null);
  return { status: inputIds.length === found.length ? "ok" : "partial", inputIds };
}

/** 6 PM: tomorrow's. */
export const eveningBriefs = (ctx: BriefContext) => makeBriefsFor(ctx, addDays(localDay(ctx.now, ctx.workspace.timeZone), 1));

/** Early morning: today's again, where the night brought something new. Does nothing while the page is switched off. */
export async function morningBriefs(ctx: BriefContext): Promise<void> {
  const [setting] = await ctx.db.select({ enabled: moduleSettings.enabled }).from(moduleSettings).where(eq(moduleSettings.id, MODULE));
  if (setting?.enabled !== false) await makeBriefsFor(ctx, localDay(ctx.now, ctx.workspace.timeZone));
}

const KEEP_DAYS = 30;
/** Briefs whose meeting is long over, or gone. */
export const oldBriefs = (db: Db, now: Date) => db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, KIND),
  sql`NOT EXISTS (SELECT 1 FROM meetings m WHERE m.id = ${outputs.subjectRef} AND m.starts_at >= ${now.getTime() - KEEP_DAYS * 24 * 60 * 60_000})`));

export type Coming = { day: string; meetings: number };
/** Today, tomorrow and, if neither has a meeting with a known company, the next day that does. For the page's one main button. */
export async function comingDays(db: Db, workspace: Workspace, now: Date): Promise<{ today: Coming; tomorrow: Coming; next: string | null }> {
  const today = localDay(now, workspace.timeZone), tomorrow = addDays(today, 1);
  const on = (day: string) => db.select({ rows: count() }).from(meetings).where(and(onDay(day, workspace.timeZone), isNotNull(meetings.companyId)));
  const [[a], [b], [later]] = await db.batch([on(today), on(tomorrow),
    db.select({ startsAt: meetings.startsAt }).from(meetings).where(and(gte(meetings.startsAt, dayRange(tomorrow, workspace.timeZone).to), isNotNull(meetings.companyId))).orderBy(meetings.startsAt).limit(1)]);
  return { today: { day: today, meetings: a!.rows }, tomorrow: { day: tomorrow, meetings: b!.rows }, next: later ? localDay(later.startsAt, workspace.timeZone) : null };
}
