// One sync of one source, in steps. A step reads one page and saves its rows
// and the next position in one batch, so a stop at any moment loses nothing and
// counts nothing twice. Cloudflare stores what steps return: only counts, ids,
// codes and our own wording.
import { consentGiven } from "../calls/consent.ts";
import { CONFIDENCE } from "../calls/match.ts";
import { saveCalls } from "../calls/save.ts";
import { and, desc, eq, exists, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { newestDays, RELOAD_DAYS, standardReload } from "../connectors/late.ts";
import { openConnector, openSettings, routeOf, type OpenConnector } from "../connectors/index.ts";
import { kindOf } from "../connectors/settings.ts";
import { SEARCH_WEEKS } from "../connectors/searches.ts";
import { afterSync } from "./after.ts";
import { readSyncRules } from "../connectors/sync-rules.ts";
import { readsSheet, TOOLS } from "../connectors/tools.ts";
import { isActivity, MissingRight, TEXT_KINDS, textFlag, TryAgain, type ActivityRecord, type CallRecord, type Connector, type ContactRecord, type ObjectName, type Page, type SourceRow } from "../connectors/types.ts";
import { cleanText } from "../crm-text/clean.ts";
import { crmText, dropAnswers, textsRow, type TextRow } from "../crm-text/store.ts";
import { addDays, dayRange, localDay, localParts, weekdayOf, weekStart } from "../core/dates.ts";
import { ownDomainsOf } from "../core/domains.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { KEEP_MESSAGE_DAYS } from "../current/messages.ts";
import { openDb, type Db } from "../db/index.ts";
import { jobs, sources, syncCursors, syncRuns, user, workspace } from "../db/schema.ts";
import { closeAlert, openAlert } from "../ops/alerts.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock } from "../ops/locks.ts";
import { reportsAfterSync } from "../reports/saved.ts";
import { readRules } from "../signups/shape.ts";
import { closeCursor, countSaved, findGone, forgetTexts, forgetUnchosen, hasEvents, hasTexts, hasUnchosen, removeEvents, removeGone, removeUnchosen, routeRow } from "./gone.ts";
import { startSync } from "./index.ts";
import { LOCK_MINUTES, syncLock, type SyncParams } from "./locks.ts";
import { runDelete } from "./remove.ts";
import { savePage } from "./save.ts";
import { leaveOutForgotten, leaveOutTheirActivity } from "../your-data/forgotten.ts";
import { EXAMPLES, missingText, safeRef, type Outcome } from "./words.ts";

/** How the parts of a run are carried out. The Workflow repeats a failed step, and tests call the work directly. */
export type Steps = {
  run: <T extends Rpc.Serializable<T>>(name: string, work: () => Promise<T>) => Promise<T>;
  sleep(name: string, seconds: number): Promise<void>;
};
export type SyncResult = { status: "ok" | "partial" | "failed" | "stopped" | "deleted" };

const TRIES = 5;
const FIRST_WAIT = 15;
/** If a tool asks for longer than this, the next sync goes on instead. We never come back sooner than asked. */
const MAX_WAIT = 60 * 60;
/** Below Cloudflare's 10,000 steps and 10,000 requests in one Workflow, for all kinds of records together. */
const MAX_PAGES = 1_500;
/** A page that took many more requests than others, such as for the past of each deal, counts as several. */
const REQUESTS_A_PAGE = 6;
/**
 * Transcripts are large, and the free plan of Fireflies answers 500 requests a day:
 * https://docs.fireflies.ai/fundamentals/limits. This leaves room for a second run and for other apps.
 */
const MAX_CALL_PAGES = 300;
/** Of contacts who are new since the night. Whoever is left after that comes in the next night. */
const MAX_NEW_PAGES = 10;
const FIRST_WEEKS = 26;
/** A page of activity takes three requests more than one of records. */
const ACTIVITY_WEIGHT = 2;
/** With the texts, up to four more. */
const TEXT_WEIGHT = 4;
/** A new record can take a moment to show up in HubSpot's search. */
const OVERLAP_HOURS = 1;
/** At night, the whole day once more: its activity may belong to a company or a deal that came in only now. */
const NIGHT_OVERLAP_HOURS = 26;
/** People change what they wrote, and someone may invite the app a few days late. */
const MESSAGE_OVERLAP_DAYS = 7;
const HOUR = 60 * 60_000;
/** What the numbers are made of. The other kinds only add to it, so they don't decide whether the numbers are fresh. */
const RECORDS: readonly ObjectName[] = ["companies", "contacts", "deals", "days", "meetings", "calls", "messages", "signups", "events", "tickets", "subscriptions", "invoices"];
/** Where a source brings nothing else, these are what its state goes by. Next to daily numbers they only add to them. */
const ONLY_IF_ALONE: readonly ObjectName[] = ["searches", "links"];
const decides = (object: ObjectName, all: readonly ObjectName[]): boolean => RECORDS.includes(object) || (ONLY_IF_ALONE.includes(object) && !all.some((one) => RECORDS.includes(one)));
const NIGHTS_BEFORE_STOP = 3;
const MONDAY = 1;

const skippedRecord = z.object({ ref: z.string(), why: z.string() });
/** What `sync_cursors.position` holds while a read is under way. */
const position = z.object({
  /** The route and file it belongs to. A position from another one means nothing here. */
  route: z.enum(["direct", "csv", "sample", "retired"]), file: z.string().nullable(),
  /** The records we have came by another route. */
  rerouted: z.boolean(),
  started: z.iso.datetime(),
  /** Where the next page starts, in the connector's own words. */
  at: z.string().nullable(),
  /** All pages are in, and what is gone at the source still has to be removed. */
  done: z.boolean(),
  from: z.iso.date(), to: z.iso.date(),
  /** For activity: only what changed after this moment. null for a read of everything from the day `from` on. */
  since: z.iso.datetime().nullable().default(null),
  rowsIn: z.number(), skipped: z.number(), examples: z.array(skippedRecord),
  /** Records of people who asked to be forgotten. They are at the tool and not here, which is as it should be. */
  forgotten: z.number().default(0),
  /** For activity: the key may not read what was written. */
  noTexts: z.boolean().default(false),
  /** What this account has no place for. */
  lacks: z.array(z.string()).default([]),
});
type Position = z.output<typeof position>;

type Counts = { started: string; rowsIn: number; skipped: number; forgotten: number; examples: { ref: string; why: string }[]; noTexts?: boolean; lacks?: string[] };
type Waiting = { state: "wait"; code: string; seconds: number; counts: Counts | null };
/** This code never leaves this file. See Outcome.noRight. */
const NO_RIGHT = "no_right";
type Failed = { state: "failed"; code: string; attention: boolean; counts: Counts | null };
type Read = { state: "more" | "read"; counts: Counts; asked?: number };
type Counted = { state: "counted"; gap: boolean };
type Added = { state: "added"; next: string | null };

type Job = { env: Env; db: Db; params: SyncParams; steps: Steps; open: OpenConnector; now: () => Date };

export async function runSync(env: Env, params: SyncParams, steps: Steps, open: OpenConnector = openConnector, now: () => Date = () => new Date()): Promise<SyncResult> {
  if (params.work === "delete") return runDelete(env, params, steps, now);
  const job: Job = { env, db: openDb(env), params, steps, open, now };
  try {
    return await readAll(job);
  } catch (error) {
    const code = codeOf(error);
    if (code !== "sync_lost_lock") throw error;
    // Someone disconnected the tool, or removed it with its data. That is no failure of the tool.
    await steps.run("stopped", async () => {
      await job.db.batch([
        job.db.update(syncRuns).set({ status: "failed", finished: now(), errorPlain: new AppError(code).what }).where(and(eq(syncRuns.id, params.runId), eq(syncRuns.status, "running"))),
        finishFailed(job.db, syncLock(params.sourceId), params.runId, code),
      ]);
      return true;
    });
    return { status: "stopped" };
  }
}

async function readAll(job: Job): Promise<SyncResult> {
  const { steps } = job;
  const plan = await steps.run("plan", () => makePlan(job));
  const outcomes: Outcome[] = [];
  let attention: string | null = plan.code;
  let progress = false;
  let gap: boolean | null = null;
  const before = { rowsIn: 0, skipped: 0 };
  for (let n = 1, more = plan.unchosen; more; n++) {
    more = await steps.run(`not chosen ${n}`, async () => removeUnchosen(job.env, job.params.sourceId, chosenKinds((await load(job)).source)));
  }
  for (let n = 1, more = plan.texts; more; n++) {
    more = await steps.run(`texts not wanted ${n}`, async () => {
      const { source, keepDays } = await load(job);
      await job.env.DB.batch(dropAnswers(job.env));
      return crmText.drop(job.env, { keepDays, now: job.now(), sourceId: source.id });
    });
  }
  for (let n = 1, more = plan.unwantedEvents; more; n++) {
    more = await steps.run(`no daily totals ${n}`, async () => { const { source, dailyTotals } = await load(job); return !dailyTotals && removeEvents(job.env, source.id); });
  }
  if (job.params.only === "activity" && plan.code === null) await readNewContacts(job);
  let pagesLeft = plan.objects.includes("calls") ? MAX_CALL_PAGES : MAX_PAGES;

  for (const object of plan.objects) {
    const weight = isActivity(object) ? (plan.texts ? TEXT_WEIGHT : ACTIVITY_WEIGHT) : 1;
    const read = await readObject(job, object, before, Math.floor(pagesLeft / weight));
    pagesLeft -= read.pages * weight;
    // Only names came in: that alone is no sync that worked.
    progress ||= read.pages > 0 && (decides(object, plan.objects) || job.params.only === "activity");
    attention ??= read.attention;
    const { outcome } = read;
    if (outcome.code === null && !outcome.noRight) {
      try {
        // A file of tickets lists all that are open, so one that isn't in it any more is over.
        // A calendar that is no longer shared takes its meetings along, and a channel its sentences. Of other records, a bad one could still be there.
        outcome.kept = await dropGone(job, object, (plan.listsEverything || object === "searches" || object === "tickets") && (object === "meetings" || object === "messages" || object === "tickets" || outcome.skipped === 0));
      } catch (error) {
        outcome.code = codeOf(error);
        if (outcome.code === "sync_lost_lock") throw error;
      }
    }
    outcomes.push(outcome);
    before.rowsIn += outcome.rowsIn;
    before.skipped += outcome.skipped;
  }

  // The search holds copies of what was changed or deleted above. If it can't be reached, the records are in all the same, and the night does it.
  if (plan.texts) {
    await steps.run("texts search", async () => {
      await load(job);
      return crmText.tidy(job.env).catch(async (error: unknown) => { await recordError(job.db, codeOf(error), "job:sync", job.params.runId); return false; });
    });
  }

  if (plan.compares) {
    for (const { object, code, forgotten } of outcomes) {
      if (code !== null || object === "days" || object === "events" || object === "calls" || !RECORDS.includes(object)) continue;
      const found = await patiently<Counted>(job, `count ${object}`, () => compareCount(job, object, forgotten));
      if (found.state === "counted") gap = (gap ?? false) || found.gap;
      else await steps.run(`count ${object} failed`, async () => { await recordError(job.db, found.code, "job:sync_count", job.params.runId); return true; });
    }
  }

  const failed = outcomes.filter((one) => one.code !== null);
  const status = plan.code || (failed.length > 0 && !progress) ? "failed"
    : failed.length > 0 || outcomes.some((one) => one.skipped > 0 || one.kept) ? "partial" : "ok";
  await steps.run("finish", () => finish(job, { status, outcomes, attention, planCode: plan.code, gap }));
  // The days of the reports are over by then, so what comes in by day is in them after the next night.
  if (progress && job.params.only === undefined) await steps.run("reports", async () => { const kind = await kindFor(job); return kind === null || reportsAfterSync(job.db, kind, job.now(), job.params.runId); });
  // A run that failed would only fail again.
  // This one reads everything, activity too. So it goes first.
  if (job.params.only === undefined && status !== "failed") {
    const objects = outcomes.filter((one) => one.code === null && !one.noRight).map(({ object }) => object);
    await steps.run("after sync", async () => {
      const kind = await kindFor(job), { env, db, params: { sourceId, runId } } = job, now = job.now();
      return kind === null ? 0 : afterSync({ env, db, now }, { sourceId, kind, runId, status, objects, at: now.toISOString() });
    });
  }
  if (job.params.only === undefined) await steps.run("rules since", () => readByNewRules(job, plan.rules));
  if (plan.picks && status !== "failed") await steps.run("picked since", () => readPickedSince(job, plan.objects.filter(isActivity), outcomes.filter((one) => one.code === null && !one.noRight).map(({ object }) => object)));
  return { status };
}

/** An owner can change what comes in while a sync runs. Part of the pages were read by the old rules then, so one more sync starts. */
async function readByNewRules({ env, db, params: { sourceId }, now }: Job, before: string | null): Promise<boolean> {
  const [source] = await db.select().from(sources).where(and(eq(sources.id, sourceId), ne(sources.status, "disconnected")));
  if (!source || (readSyncRules(source.syncRulesJson).rev ?? null) === before) return false;
  try {
    return await startSync(env, db, sourceId, now());
  } catch (error) {
    if (codeOf(error) !== "sync_not_started" && codeOf(error) !== "not_found") throw error;
    return false;
  }
}

/**
 * An owner can pick other activity while a sync runs, and it can't start another one then. The lock is free by now:
 * whoever picks from here on starts a sync, and whoever picked before is seen here. So no choice waits for the night.
 */
async function readPickedSince({ env, db, params: { sourceId }, now }: Job, planned: readonly ObjectName[], read: readonly ObjectName[]): Promise<boolean> {
  const [source] = await db.select().from(sources).where(and(eq(sources.id, sourceId), ne(sources.status, "disconnected")));
  if (!source) return false;
  const same = chosenKinds(source).map((kind) => `activity_${kind}`).join() === planned.join();
  // The text of a kind that was just read, and was turned on too late for this read to bring all of it. Or one that was turned off.
  const texts = chosenTexts(source).filter((kind) => read.includes(`activity_${kind}`));
  const { results } = await env.DB.prepare("SELECT object FROM sync_cursors WHERE source_id = ?1 AND object GLOB 'activity_*:text'").bind(sourceId).all<{ object: string }>();
  const have = new Set(results.map(({ object }) => object));
  const changed = texts.some((kind) => !have.has(textsRow(kind))) || TEXT_KINDS.some((kind) => have.has(textsRow(kind)) && !chosenTexts(source).includes(kind));
  if (same && !changed) return false;
  try {
    return await startSync(env, db, sourceId, now(), "activity");
  } catch (error) {
    // startSync wrote it down. This sync itself is fine, and tonight's brings the choice.
    if (codeOf(error) !== "sync_not_started" && codeOf(error) !== "not_found") throw error;
    return false;
  }
}

/** Every step starts here, so a sync stops as soon as the tool is disconnected or its lock is gone. */
async function load({ db, params, now }: Job): Promise<{ source: SourceRow; zone: string; weekStartsOn: number; ownerEmails: string[]; dailyTotals: boolean; keepDays: number }> {
  if (!(await keepLock(db, syncLock(params.sourceId), params.runId, now(), LOCK_MINUTES))) throw new AppError("sync_lost_lock");
  const [[source], [space], owners] = await db.batch([
    db.select().from(sources).where(and(eq(sources.id, params.sourceId), ne(sources.status, "disconnected"))),
    db.select().from(workspace),
    db.select({ email: user.email }).from(user).where(eq(user.role, "owner")),
  ]);
  if (!source) throw new AppError("sync_lost_lock");
  return { source, zone: space?.timeZone ?? "UTC", weekStartsOn: space?.weekStartsOn ?? MONDAY, ownerEmails: owners.map((one) => one.email), dailyTotals: readRules(space?.signupRulesJson).dailyTotals, keepDays: space?.transcriptDays ?? 180 };
}

/** Only kinds that this version knows. */
const chosenKinds = (source: SourceRow) => (TOOLS[kindOf(source)].activity ?? []).filter((kind) => source.activityKinds?.includes(kind));

/** The kinds whose text is copied too. */
const chosenTexts = (source: SourceRow) => (TOOLS[kindOf(source)].texts ?? []).filter((kind) => chosenKinds(source).includes(kind) && source.activityKinds?.includes(textFlag(kind)));

async function makePlan(job: Job): Promise<{ objects: ObjectName[]; listsEverything: boolean; compares: boolean; unchosen: boolean; unwantedEvents: boolean; /** Is there text to read, or was there any? */ texts: boolean; /** Is there activity to pick from? */ picks: boolean; /** Which version of the owner's rules this run goes by. */ rules: string | null; code: string | null }> {
  const { source, zone, dailyTotals } = await load(job);
  // A sheet follows the rules of a file: one kind of record, and a row that is gone from it stays here.
  const sheet = readsSheet(source), upload = sheet || routeOf(source) === "csv";
  const { only } = job.params;
  const plan = { listsEverything: !upload, unchosen: false, unwantedEvents: false, texts: false, picks: false, compares: !only && !upload && localParts(job.now(), zone).weekday === MONDAY, rules: readSyncRules(source.syncRulesJson).rev ?? null, code: null };
  if (TOOLS[kindOf(source)].objects.includes("calls") && !(await consentGiven(job.db))) return { ...plan, objects: [], code: "calls_no_consent" };
  if (!upload) {
    const { objects: all, activity } = TOOLS[kindOf(source)];
    // Only if an owner wants them.
    const objects = all.filter((object) => object !== "events" || dailyTotals);
    const chosen = chosenKinds(source);
    if (activity) await job.env.DB.batch([forgetUnchosen(job.env, source.id, chosen), forgetTexts(job.env, source.id, chosenTexts(source))]);
    return { ...plan, texts: activity !== undefined && (chosenTexts(source).length > 0 || await hasTexts(job.env, source.id)), unwantedEvents: all.includes("events") && !dailyTotals && await hasEvents(job.env, source.id), picks: activity !== undefined, unchosen: activity !== undefined && await hasUnchosen(job.env, source.id, chosen), objects: [...(only ? [] : objects), ...chosen.map((kind) => `activity_${kind}` as const)] };
  }
  try {
    const settings = await openSettings(job.env, source), from = sheet ? settings.sheet : settings.file;
    return from ? { ...plan, objects: [from.object] } : { ...plan, objects: [], code: sheet ? "tool_choice_missing" : "sync_no_file" };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { ...plan, objects: [], code: error.code };
  }
}

/** Repeats a step for as long as the tool asks us to wait, up to five tries. Waiting is a sleep, so it costs nothing. */
async function patiently<T extends Read | Counted | Added>(job: Job, name: string, work: () => Promise<T | Failed>): Promise<T | Failed> {
  for (let tries = 1; ; tries++) {
    const result: Read | Counted | Added | Failed | Waiting = await job.steps.run(tries === 1 ? name : `${name}, try ${tries}`, async (): Promise<Read | Counted | Added | Failed | Waiting> => {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof Waits)) throw error;
        const { again, counts } = error;
        // Longer each time, and never the same for two syncs that started together.
        const seconds = Math.ceil(again.waitSeconds ?? FIRST_WAIT * 3 ** (tries - 1) * (1 + Math.random() / 2));
        await keepLock(job.db, syncLock(job.params.sourceId), job.params.runId, job.now(), LOCK_MINUTES + Math.min(seconds, MAX_WAIT) / 60);
        return { state: "wait", code: again.code, seconds, counts };
      }
    });
    if (result.state !== "wait") return result as T | Failed;
    if (tries === TRIES || result.seconds > MAX_WAIT) return { state: "failed", code: result.code, attention: false, counts: result.counts };
    await job.steps.sleep(`wait after ${name}, try ${tries}`, result.seconds);
  }
}

/** The tool asked for time. It carries what the read had so far. */
class Waits extends Error {
  constructor(readonly again: TryAgain, readonly counts: Counts | null) { super(again.code); }
}

const NOTHING = { started: null, rowsIn: 0, skipped: 0, forgotten: 0, examples: [] };

async function readObject(job: Job, object: ObjectName, before: { rowsIn: number; skipped: number }, pagesLeft: number): Promise<{ outcome: Outcome; attention: string | null; pages: number }> {
  let counts: Counts | null = null;
  const end = (code: string | null, attention: boolean, pages: number) => ({ outcome: { object, ...(counts ?? NOTHING), code: code === NO_RIGHT ? null : code, noRight: code === NO_RIGHT, kept: null }, attention: attention ? code : null, pages });
  for (let pages = 0, n = 1; ; pages++, n++) {
    if (pages >= pagesLeft) return end("sync_too_long", false, pages);
    let result: Read | Failed;
    try {
      result = await patiently<Read>(job, `${object} ${n}`, () => readPage(job, object, n === 1, before));
    } catch (error) {
      const code = codeOf(error);
      if (code === "sync_lost_lock") throw error;
      return end(code, false, pages);
    }
    counts = result.counts ?? counts;
    if (result.state !== "failed") pages += Math.floor((result.asked ?? 0) / REQUESTS_A_PAGE);
    if (result.state === "failed") return end(result.code, result.attention, pages);
    if (result.state === "read") return end(null, false, pages + 1);
  }
}

/**
 * By day, the contacts who are new since the last time all of them were read, ahead of the activity that belongs to them.
 * So a new lead is here within hours. It only adds: who is gone, and what changed on the others, is for the night, and the
 * place where that read stands stays as it is. If it can't be done, the activity is read all the same.
 */
async function readNewContacts(job: Job): Promise<void> {
  const { env, db, params } = job;
  try {
    for (let n = 1, at: string | null = null; n <= MAX_NEW_PAGES; n++) {
      const read: Added | Failed = await patiently<Added>(job, `new contacts ${n}`, async () => {
        const { source, ownerEmails } = await load(job);
        const rows = await db.select().from(syncCursors).where(and(eq(syncCursors.sourceId, source.id), inArray(syncCursors.object, ["contacts", routeRow("contacts")])));
        const cursor = rows.find((row) => row.object === "contacts");
        // Before the first whole read there is nothing to add to. The same if that one came by another route.
        if (!cursor?.updatedThrough || rows.find((row) => row.object === routeRow("contacts"))?.position !== routeOf(source)) return { state: "added", next: null };
        const createdSince = new Date(cursor.updatedThrough.getTime() - OVERLAP_HOURS * HOUR).toISOString();
        let page: Page<ContactRecord>;
        try {
          page = await (await job.open({ env, db }, source)).read("contacts.page", { position: at, createdSince });
        } catch (error) {
          if (error instanceof TryAgain) throw new Waits(error, null);
          if (error instanceof MissingRight) return { state: "failed", code: "hubspot_needs_contacts", attention: false, counts: null };
          if (!(error instanceof AppError)) throw error;
          return { state: "failed", code: error.code, attention: false, counts: null };
        }
        const records = await leaveOutForgotten(env, source.kind, page.records);
        await env.DB.batch([
          stillMine(env, params, "contacts", cursor.position),
          ...(await savePage({ env, sourceId: source.id, tool: source.kind, now: job.now(), ownDomains: ownDomainsOf(ownerEmails), rerouted: false }, "contacts", records)),
        ]);
        return { state: "added", next: page.next };
      });
      if (read.state === "failed") { await job.steps.run("new contacts failed", async () => { await recordError(db, read.code, "job:sync", params.runId); return true; }); return; }
      if (read.next === null) return;
      at = read.next;
    }
  } catch (error) {
    const code = codeOf(error);
    if (code === "sync_lost_lock") throw error;
    await job.steps.run("new contacts failed", async () => { await recordError(db, code, "job:sync", params.runId); return true; });
  }
}

async function readPage(job: Job, object: ObjectName, first: boolean, before: { rowsIn: number; skipped: number }): Promise<Read | Failed> {
  const { env, db, params } = job;
  const { source, zone, weekStartsOn, ownerEmails, keepDays } = await load(job);
  const texts = TEXT_KINDS.find((kind) => object === `activity_${kind}` && chosenTexts(source).includes(kind)) ?? null;
  const rows = await db.select().from(syncCursors).where(and(eq(syncCursors.sourceId, source.id), inArray(syncCursors.object, [object, routeRow(object), ...(texts ? [textsRow(texts)] : [])])));
  const cursor = rows.find((row) => row.object === object);
  const lastRoute = rows.find((row) => row.object === routeRow(object))?.position;
  const textsRead = texts && rows.find((row) => row.object === textsRow(texts))?.position;
  // Once the key may read the texts, all of them have to come in. A sync by day leaves that to the night, or to "Sync now".
  const textsAreIn = textsRead === "all" || (textsRead === "refused" && params.only !== undefined);
  const now = job.now();
  const route = routeOf(source);
  const upload = route === "csv" || readsSheet(source);
  const file = route === "csv" ? (await openSettings(env, source)).file?.id ?? null : null;
  const saved = readPosition(cursor?.position ?? null, route, file);
  // Days that a tool held back come in with the next sync that has them, however long that took.
  const newest = (object === "days" || object === "events") && !upload ? (await newestDays(db)).get(source.id)?.day ?? null : null;
  // A finished read that an earlier run didn't close is old by now, so this run starts a new one.
  const resumed = saved && !(first && saved.done) ? saved : null;
  const here: Position = resumed ?? { route, file, rerouted: !!lastRoute && lastRoute !== route, started: now.toISOString(), at: null, done: false, since: isActivity(object) && !(texts && !textsAreIn) ? changedSince(cursor?.updatedThrough ?? null, now, zone, params.only !== undefined) : null, ...daysToRead(object, upload, localDay(now, zone), cursor?.updatedThrough && !(object === "calls" && await customersCameLater(env, params)) && !(object === "days" && !upload && await visitorsAreNew(env, source)) && !(object === "searches" && await weeksMoved(env, source.id, weekStartsOn)) ? localDay(cursor.updatedThrough, zone) : null, weekStartsOn, newest, object === "days" ? source.reloadDays ?? standardReload(source.kind) : RELOAD_DAYS.standard), rowsIn: 0, skipped: 0, forgotten: 0, examples: [], noTexts: textsAreIn && textsRead === "refused", lacks: [] };
  if (here.done) return { state: "read", counts: countsOf(here) }; // this step was saved before, and is being repeated

  let page: Page<unknown>;
  let connector: Connector | null = null;
  try {
    connector = await job.open({ env, db }, source);
    const range = { position: here.at, from: here.from, to: here.to };
    page = object === "days" ? await connector.read("days.page", { ...range, ...(source.kind === "google_analytics" && !upload && { assistantsFrom: await assistantsFrom(env, source.id, here.from, localDay(now, zone), weekStartsOn) }) }) : object === "searches" ? await connector.read("searches.page", range) : object === "meetings" ? await connector.read("meetings.page", range)
      : object === "messages" ? await connector.read("messages.page", range) : object === "signups" ? await connector.read("signups.page", range) : object === "events" ? await connector.read("events.page", range)
      // Up to the end of today, so that "Sync now" brings this morning's call.
      : object === "calls" ? await connector.read("calls.page", { position: here.at, from: dayRange(here.from, zone).from.toISOString(), to: dayRange(addDays(here.to, 1), zone).to.toISOString() })
      : isActivity(object) ? await connector.read(`${object}.page`, { position: here.at, from: here.from, since: here.since, ...(texts && { texts: true }) })
      : await connector.read(`${object}.page`, { position: here.at });
    if (page.next !== null && page.next === here.at) throw new AppError("sync_same_page");
  } catch (error) {
    if (error instanceof TryAgain) throw new Waits(error, resumed && countsOf(resumed));
    if (error instanceof MissingRight) return { state: "failed", code: NO_RIGHT, attention: false, counts: null };
    if (!(error instanceof AppError)) throw error;
    const attention = await isBroken(connector);
    // An old position that the tool no longer takes would fail every night, so the next sync starts over.
    if (first && here.at !== null && !attention) await db.update(syncCursors).set({ position: null }).where(and(eq(syncCursors.sourceId, source.id), eq(syncCursors.object, object)));
    return { state: "failed", code: error.code, attention, counts: resumed && countsOf(resumed) };
  }

  const records = object === "contacts" ? await leaveOutForgotten(env, source.kind, page.records as ContactRecord[])
    : isActivity(object) ? await leaveOutTheirActivity(env, source.kind, page.records as ActivityRecord[]) : page.records;
  const written = texts && !page.textsRefused ? textRows(records as ActivityRecord[], page as Page<ActivityRecord>, texts) : [];
  const calls = object === "calls" ? await saveCalls({ env, sourceId: source.id, tool: source.kind, now }, page.records as CallRecord[]) : null;
  const skipped = [...page.skipped, ...(calls?.skipped ?? [])];
  const after: Position = {
    ...here, at: page.next, done: page.next === null, rowsIn: here.rowsIn + (calls?.kept ?? page.records.length), skipped: here.skipped + skipped.length,
    forgotten: here.forgotten + page.records.length - records.length, noTexts: here.noTexts || page.textsRefused === true, lacks: [...new Set([...here.lacks, ...(page.lacks ?? [])])],
    examples: [...here.examples, ...skipped.map(({ ref, why }) => ({ ref: safeRef(ref), why: why.slice(0, 200) }))].slice(0, EXAMPLES),
  };
  // Never before the start of the read, or a slow clock would make a record look gone.
  const seen = new Date(Math.max(now.getTime(), Date.parse(here.started)));
  await env.DB.batch([
    stillMine(env, params, object, cursor?.position ?? null),
    ...(calls ? calls.statements : await savePage({ env, sourceId: source.id, tool: source.kind, now: seen, ownDomains: ownDomainsOf(ownerEmails), rerouted: here.rerouted }, object, records, page)),
    ...(written.length > 0 ? await crmText.save({ env, sourceId: source.id, tool: source.kind, keepDays, now }, written) : []),
    ...(texts ? noteTexts(env, source.id, texts, { starts: !resumed && here.since === null, started: here.started}) : []),
    env.DB.prepare(`INSERT INTO sync_cursors (id, source_id, object, position, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (source_id, object) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at`).bind(newId(), source.id, object, JSON.stringify(after), now.getTime()),
    // Set once here, for a read that never gets to its end. After that, only a complete read changes it.
    env.DB.prepare("INSERT INTO sync_cursors (id, source_id, object, position) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (source_id, object) DO NOTHING").bind(newId(), source.id, routeRow(object), route),
    env.DB.prepare("UPDATE sync_runs SET rows_in = ?2, rows_skipped = ?3, updated_at = ?4 WHERE id = ?1").bind(params.runId, before.rowsIn + after.rowsIn, before.skipped + after.skipped, now.getTime()),
  ]);
  return { state: after.done ? "read" : "more", counts: countsOf(after), ...(page.asked && { asked: page.asked }) };
}

const countsOf = ({ started, rowsIn, skipped, forgotten, examples, noTexts, lacks }: Position): Counts => ({ started, rowsIn, skipped, forgotten, examples, ...(noTexts && { noTexts }), ...(lacks.length > 0 && { lacks }) });

/**
 * What to keep of the texts, for each record of a page. If someone on the list of forgotten people took part in it, it
 * comes without them, and what was written may be theirs or about them. So it is left out.
 */
function textRows(records: readonly ActivityRecord[], page: Page<ActivityRecord>, kind: (typeof TEXT_KINDS)[number]): TextRow[] {
  const whole = new Map(page.records.map((one) => [one.externalId, one.contactExternalIds.length]));
  const texts = new Map((page.texts ?? []).map((one) => [one.externalId, one]));
  return records.map(({ externalId, contactExternalIds }) => {
    const found = contactExternalIds.length === whole.get(externalId) ? texts.get(externalId) : undefined;
    return { externalId, text: found ? cleanText(found.text, { kind, html: found.html }) : null };
  });
}

/** Notes that a whole read of a kind and its texts began. At its end this becomes "all", or "refused" if the key may not read them. */
const noteTexts = ({ DB }: Env, sourceId: string, kind: (typeof TEXT_KINDS)[number], { starts, started }: { starts: boolean; started: string }): D1PreparedStatement[] =>
  (starts ? [DB.prepare("INSERT INTO sync_cursors (id, source_id, object, position) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (source_id, object) DO UPDATE SET position = excluded.position").bind(newId(), sourceId, textsRow(kind), started)] : []);

function readPosition(text: string | null, route: Position["route"], file: string | null): Position | null {
  if (text === null) return null;
  const parsed = position.safeParse(JSON.parse(text));
  return parsed.success && parsed.data.route === route && parsed.data.file === file ? parsed.data : null;
}

/**
 * A page that was read before the sync was stopped, or before the choice of
 * website changed, must not be saved after it. D1 has no way to leave a batch,
 * so this makes one fail as a whole: json() refuses a word that isn't JSON.
 */
const stillMine = (env: Env, { sourceId, runId }: SyncParams, object: ObjectName, before: string | null): D1PreparedStatement =>
  env.DB.prepare(`SELECT json(CASE WHEN EXISTS (SELECT 1 FROM jobs WHERE name = ?1 AND lock_token = ?2)
    AND (SELECT position FROM sync_cursors WHERE source_id = ?3 AND object = ?4) IS ?5 THEN '1' ELSE 'stop' END)`).bind(syncLock(sourceId), runId, sourceId, object, before);

/** The part of a calendar that is read. */
export const meetingDays = (today: string) => ({ from: addDays(today, -7), to: addDays(today, 14) });

/** Has a CRM been read for the first time since these calls were? Then the calls without a company are worth another look, all of them, once. */
const customersCameLater = async ({ DB }: Env, { sourceId, runId }: SyncParams): Promise<boolean> =>
  (await DB.prepare(`SELECT EXISTS (SELECT 1 FROM calls WHERE source_id = ?1 AND company_id IS NULL AND match_confidence < ${CONFIDENCE.person}) AND EXISTS (
    SELECT 1 FROM sync_runs r JOIN sources s ON s.id = r.source_id WHERE s.route <> 'sample' AND s.kind IN (SELECT value FROM json_each(?3)) AND r.status IN ('ok', 'partial') GROUP BY r.source_id
    HAVING min(r.finished) > (SELECT max(started) FROM sync_runs WHERE source_id = ?1 AND id <> ?2 AND status IN ('ok', 'partial'))) AS yes`)
    .bind(sourceId, runId, JSON.stringify(Object.entries(TOOLS).filter(([, tool]) => tool.objects.includes("companies")).map(([kind]) => kind))).first<number>("yes")) === 1;

/** Was this website read before we kept its visitors, pages and devices? Then its first weeks are read again, once. */
const visitorsAreNew = async ({ DB }: Env, { id, kind }: SourceRow): Promise<boolean> =>
  kind === "google_analytics" && (await DB.prepare("SELECT EXISTS (SELECT 1 FROM daily_metrics WHERE source_id = ?1 AND metric = 'sessions') AND NOT EXISTS (SELECT 1 FROM daily_metrics WHERE source_id = ?1 AND metric = 'device_sessions') AS yes").bind(id).first<number>("yes")) === 1;

/**
 * The first day on which visits from AI assistants have a channel of their own. A website that is
 * new here has it from its first day. One that was read before gets it with the first whole week from
 * now on, so that its old weeks stay as they were. Once a day has it, that day is found again here.
 */
async function assistantsFrom({ DB }: Env, sourceId: string, from: string, today: string, weekStartsOn: number): Promise<string> {
  const days = await DB.prepare("SELECT (SELECT min(day) FROM daily_metrics WHERE source_id = ?1 AND metric = 'ai_sessions') AS split, EXISTS (SELECT 1 FROM daily_metrics WHERE source_id = ?1 AND metric = 'sessions') AS known")
    .bind(sourceId).first<{ split: string | null; known: number }>();
  if (days?.split) return days.split;
  if (!days?.known) return from;
  const earliest = [from, addDays(today, -6)].sort()[1]!;
  const start = weekStart(earliest, weekStartsOn);
  return start === earliest ? start : addDays(start, 7);
}

/** Does a saved week start on another day than weeks do now? Then none of them fits, and all are read again. */
const weeksMoved = async ({ DB }: Env, sourceId: string, weekStartsOn: number): Promise<boolean> =>
  (await DB.prepare("SELECT EXISTS (SELECT 1 FROM search_rows WHERE source_id = ?1 AND strftime('%w', week_start) <> ?2) AS yes").bind(sourceId, String(weekStartsOn % 7)).first<number>("yes")) === 1;

/** On Monday night everything is read again, because a search can't say what was deleted. Otherwise only what is new. */
function changedSince(lastRead: Date | null, now: Date, zone: string, byDay: boolean): string | null {
  if (!lastRead || (!byDay && localParts(now, zone).weekday === MONDAY)) return null;
  return new Date(lastRead.getTime() - (byDay ? OVERLAP_HOURS : NIGHT_OVERLAP_HOURS) * HOUR).toISOString();
}

/** Whole days only, up to yesterday. After nights without a sync or without new days it goes back further, so no day is left half counted. */
function daysToRead(object: ObjectName, upload: boolean, today: string, lastRead: string | null, weekStartsOn: number, newest: string | null, reload: number): { from: string; to: string } {
  if (object === "meetings") return meetingDays(today);
  // Once a week all that we keep, so that a message that was deleted at the tool goes here too.
  if (object === "messages") return { from: addDays(lastRead === null || weekdayOf(today) === MONDAY ? today : lastRead, lastRead === null || weekdayOf(today) === MONDAY ? -KEEP_MESSAGE_DAYS : -MESSAGE_OVERLAP_DAYS), to: today };
  if (object === "searches") {
    const now = weekStart(today, weekStartsOn), first = addDays(now, -7 * SEARCH_WEEKS);
    const from = lastRead === null || upload ? first : weekStart(addDays(lastRead < today ? addDays(lastRead, 1) : today, -reload), weekStartsOn);
    return { from: from < first ? first : from, to: addDays(now, -1) };
  }
  if (upload) return { from: "2000-01-01", to: addDays(today, 1) };
  if (isActivity(object)) return { from: addDays(weekStart(today, weekStartsOn), -7 * FIRST_WEEKS), to: today };
  // Every time all of them, because a step can come weeks after the signup.
  if (object === "signups") return { from: addDays(weekStart(today, weekStartsOn), -7 * FIRST_WEEKS), to: today };
  const to = addDays(today, -1);
  const first = addDays(weekStart(today, weekStartsOn), -7 * FIRST_WEEKS);
  if (lastRead === null) return { from: first, to };
  const next = [today, addDays(lastRead, 1), ...(newest ? [addDays(newest < first ? first : newest, 1)] : [])].sort()[0]!;
  return { from: addDays(next, -reload), to };
}

/** After a final error: is it the connection itself? If the connector couldn't even be opened, its key or settings are the problem. */
async function isBroken(connector: Connector | null): Promise<boolean> {
  if (!connector) return true;
  try {
    return (await connector.status()).state !== "connected";
  } catch (error) {
    // It can't say right now. The read's own error is recorded, and the next sync asks again.
    if (error instanceof TryAgain || error instanceof AppError) return false;
    throw error;
  }
}

/** Removes what is no longer in the tool, and ends the read. Returns numbers if too much would go at once. */
async function dropGone(job: Job, object: ObjectName, removes: boolean): Promise<Outcome["kept"]> {
  const { env, steps, params } = job;
  const step = <T extends Rpc.Serializable<T>>(name: string, work: (read: Position) => Promise<T>) => steps.run(name, async () => {
    await load(job);
    const text = await env.DB.prepare("SELECT position FROM sync_cursors WHERE source_id = ?1 AND object = ?2").bind(params.sourceId, object).first<string>("position");
    // Empty means that this step was already done, or that someone asked to start over.
    const found = text === null ? null : position.parse(JSON.parse(text));
    return found?.done ? work(found) : null;
  });
  let kept: Outcome["kept"] = null;
  if (removes) {
    // A read of only what is new has seen nothing of the rest.
    const gone = await step(`${object} gone`, async (read) => (read.since === null ? findGone(env, params.sourceId, object, read) : null));
    if (gone?.tooMany) kept = { missing: gone.missing, total: gone.total };
    else if (gone) {
      let left = gone.missing;
      for (let n = 1; left > 0; n++) left = (await step(`${object} remove ${n}`, (read) => removeGone(env, params.sourceId, object, read, job.now()))) ?? 0;
    }
  }
  await step(`${object} close`, async (read) => { await closeCursor(env, params.sourceId, object, read, job.now());
    // Only if nothing took the note away meanwhile, such as an owner who turned the texts off and on, or someone who was forgotten.
    if (isActivity(object) && read.since === null) await env.DB.prepare("UPDATE sync_cursors SET position = ?4 WHERE source_id = ?1 AND object = ?2 AND position = ?3").bind(params.sourceId, `${object}:text`, read.started, read.noTexts ? "refused" : "all").run();
    return true;
  });
  return kept;
}

/** Once a week: does the tool say it has as many records as we do? */
async function compareCount(job: Job, object: ObjectName, forgotten: number): Promise<Counted | Failed> {
  const { source } = await load(job);
  try {
    const theirs = await (await job.open({ env: job.env, db: job.db }, source)).read("count", { object });
    if (theirs === null) return { state: "counted", gap: false };
    const ours = await countSaved(job.env, source.id, object);
    return { state: "counted", gap: Math.abs(theirs - ours - forgotten) > 0.01 * theirs };
  } catch (error) {
    if (error instanceof TryAgain) throw new Waits(error, null);
    if (!(error instanceof AppError)) throw error;
    return { state: "failed", code: error.code, attention: false, counts: null };
  }
}

type Ending = { status: "ok" | "partial" | "failed"; outcomes: Outcome[]; attention: string | null; planCode: string | null; gap: boolean | null };

async function finish(job: Job, { status, outcomes, attention, planCode, gap }: Ending): Promise<true> {
  const { db, params: { sourceId, runId } } = job;
  // Saved before, and only the answer got lost: the lock is free by now, and nobody took it from us.
  if ((await db.select({ status: syncRuns.status }).from(syncRuns).where(eq(syncRuns.id, runId)))[0]?.status === status) return true;
  const { source, zone } = await load(job);
  const now = job.now();
  const code = attention ?? outcomes.find((one) => one.code !== null)?.code ?? null;
  for (const one of new Set(outcomes.flatMap((outcome) => outcome.code ?? []))) await recordError(db, one, "job:sync", runId);
  if (planCode) await recordError(db, planCode, "job:sync", runId);

  const byDay = job.params.only !== undefined;
  // One more try in the day says nothing about the nights.
  const stop = attention !== null || (!byDay && status === "failed" && (await failedNights(db, sourceId, runId, zone, now)) >= NIGHTS_BEFORE_STOP);
  // A run that left out a bad record still read everything else, so its numbers are fresh. One that didn't get to
  // the end isn't. The numbers are as old as the start of the oldest read, which may lie in an earlier run.
  const main = outcomes.filter(({ object }, _i, all) => decides(object, all.map((one) => one.object)));
  const complete = main.length > 0 && main.every((one) => one.code === null);
  const asOf = complete ? new Date(Math.min(...main.map((one) => Date.parse(one.started!)))) : null;
  const tried = new Map(outcomes.map((one) => [one.object as string, one.noRight]));
  const refused = outcomes.flatMap(({ object, noTexts }) => (noTexts ? [object.replace("activity_", "text_")] : []));
  // By day, only activity is tried, and new contacts next to it. What was found about the rest at night stays.
  const missingRights = [...(job.params.only ? source.missingRights ?? [] : []).filter((object) => !tried.has(object) && !isActivity(object) && !object.startsWith("text_")), ...refused, ...outcomes.flatMap((one) => one.lacks ?? []), ...[...tried].filter(([, missing]) => missing).map(([object]) => object)];
  const errorPlain = planCode ? `${new AppError(planCode).what} ${new AppError(planCode).next}` : missingText(kindOf(source), outcomes);
  const mine = exists(db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.name, syncLock(sourceId)), eq(jobs.lockToken, runId))));
  await db.batch([
    db.update(syncRuns).set({ status, finished: now, errorPlain, rowsIn: sum(outcomes, "rowsIn"), rowsSkipped: sum(outcomes, "skipped") }).where(eq(syncRuns.id, runId)),
    db.update(sources).set({ ...(stop ? { status: "needs_attention" as const } : status !== "failed" && { status: "connected" as const }), ...(asOf && { lastOkAt: asOf }), missingRights: missingRights.length > 0 ? missingRights : null, updatedAt: now })
      .where(and(eq(sources.id, sourceId), ne(sources.status, "disconnected"), mine)),
    ...(stop ? [openAlert(db, "sync_stopped", sourceId, now)] : status !== "failed" ? [closeAlert(db, "sync_stopped", sourceId, now)] : []),
    ...(gap === null ? [] : [(gap ? openAlert : closeAlert)(db, "sync_gap", sourceId, now)]),
    status === "failed" || stop ? finishFailed(db, syncLock(sourceId), runId, code ?? "internal") : finishOk(db, syncLock(sourceId), runId, now),
  ]);
  return true;
}

/** null once the tool was disconnected: then the reports stay as they are until someone looks. */
const kindFor = async ({ db, params }: Job): Promise<string | null> =>
  (await db.select({ kind: sources.kind }).from(sources).where(and(eq(sources.id, params.sourceId), ne(sources.status, "disconnected"))))[0]?.kind ?? null;

const sum = (outcomes: Outcome[], key: "rowsIn" | "skipped") => outcomes.reduce((total, one) => total + one[key], 0);

/** On how many different days, tonight included, did every sync fail since the last one that brought something? */
async function failedNights(db: Db, sourceId: string, runId: string, zone: string, now: Date): Promise<number> {
  const nights = new Set([localDay(now, zone)]);
  const earlier = await db.select({ status: syncRuns.status, started: syncRuns.started }).from(syncRuns).where(and(eq(syncRuns.sourceId, sourceId), ne(syncRuns.id, runId))).orderBy(desc(syncRuns.started)).limit(50);
  for (const run of earlier) {
    if (run.status !== "failed") break;
    nights.add(localDay(run.started, zone));
  }
  return nights.size;
}
