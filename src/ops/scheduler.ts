// Runs jobs at the workspace's local times. Cloudflare's clock is UTC and calls
// this every 15 minutes. Each call works out the latest time each job was due,
// so a missed call makes a job late but never lost, and never run twice.
import { and, eq } from "drizzle-orm";
import { KEEP_RUNS_DAYS, runAutomations } from "../automations/run.ts";
import { BRIEF_TABLES, morningBriefs } from "../accounts/briefs.ts";
import { checkGroups, GROUP_TABLES } from "../groups/check.ts";
import { checkBrain } from "../brain/checks.ts";
import { resumeWork } from "../cleanup/work.ts";
import { copyAgain, resumeCopy } from "../copy-out/run.ts";
import { expireCalls, expireCrmTexts } from "../calls/expire.ts";
import { addDays, clockMinutes, instantOf, localDay, weekdayOf } from "../core/dates.ts";
import { AppError, ERRORS } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { LoadedModule, ModuleJob, Workspace } from "../core/module.ts";
import { dropOldMessages } from "../current/messages.ts";
import { openDb, type Db } from "../db/index.ts";
import { moduleRuns, moduleSettings, workspace } from "../db/schema.ts";
import { retireOldConnections } from "../connectors/index.ts";
import { dropOldFiles } from "../learn/files.ts";
import { modules } from "../modules/index.gen.ts";
import { handleDeadRuns, syncActivity, syncAll, syncCalendars, syncOften, syncSignups } from "../sync/index.ts";
import { checkAlerts, closeAlert, openAlert, sendAlerts } from "./alerts.ts";
import { startBackup } from "./backup.ts";
import { codeOf, recordError } from "./errors.ts";
import { asJob } from "./identity.ts";
import { finishFailed, finishOk, takeLock } from "./locks.ts";
import { MORNING, MORNING_TABLES, sendMorning } from "./morning.ts";
import { tidyUp } from "./tidy.ts";
import { askModel } from "../ai/index.ts";
import { dropOldResults } from "../automations/routine-run.ts";
import { LINK_TABLES, linksInTheMorning } from "../links/look.ts";
import { lookAtNight, NEWS_TABLES } from "../news/look.ts";
import { SITE_TABLES, updateSitePages } from "../site/index.ts";
import { keepHistories } from "../metrics/history.ts";
import { dropOldEvents } from "../events/store.ts";
import { dropLooseLists, dropOldLists } from "../lists/store.ts";
import { saveWeeks } from "../metrics/snapshots.ts";
import { resumeErase } from "../your-data/erase.ts";
import { tidyExports } from "../your-data/export.ts";
import { tidyVectors } from "../voices/vectors.ts";

export type Schedule = NonNullable<ModuleJob<unknown>["schedule"]>;
type Context = { db: Db; env: Env; now: Date; workspace: Workspace };
/** `tables` is all that the job may read or change, in both databases. See identity.ts. */
export type Job = { name: string; schedule: Schedule; tables: readonly string[]; run(context: Context): Promise<void> };

/** Cloudflare stops a scheduled call after 15 minutes, so an older lock belongs to a run that died. */
const LOCK_MINUTES = 20;
const FAILURES_BEFORE_ALERT = 3;

const NIGHTLY = { at: "03:00" } as const;
const MONDAY = { at: "04:00", weekday: 1 } as const;
/** The day whose night is due counts, not the day it is: Sunday's sync may run late, on Monday. */
const isMondaysTurn = ({ now, workspace: { timeZone } }: Context): boolean => weekdayOf(lastDue(NIGHTLY, timeZone, now).key.slice(0, 10)) === MONDAY.weekday;

const SYNC = ["sources", "jobs", "sync_runs", "sync_cursors"];
/** What the Numbers page counts from. */
const NUMBERS = ["workspace", "sources", "sync_runs", "companies", "leads", "pipelines", "stages", "deals", "deal_events", "deal_histories", "deal_steps", "daily_metrics", "campaigns", "changes", "facts", "metric_snapshots"];

// Finished weeks are saved after the night's syncs.
// Monday's sync has a job of its own, an hour later. Backups run after Sunday's syncs, so they hold the week's last numbers.
export const coreJobs: Job[] = [
  { name: "tidy_up", schedule: { at: "00:15" }, tables: ["attempts", "session", "verification", "invites", "personal_keys", "oauth_clients", "oauth_consents", "oauth_tokens", "outputs", "meetings", "followup_marks", "deals", "activities", "leads", "utterances", "quotes", "chats", "chat_turns", "workspace", "team_messages", "proposed_changes", "decisions"], run: async ({ env, db, now, workspace }) => { await dropOldResults(db, Math.min(KEEP_RUNS_DAYS, workspace.transcriptDays), now); await dropOldMessages(db, now); await tidyUp(db, now); await dropOldFiles(env, now); await dropLooseLists({ env, now }); } },
  { name: "expire_transcripts", schedule: { at: "00:30" }, tables: ["calls", "utterances", "quotes", "proposed_changes", "decisions", "sources", "outputs", "search_text", "vectors"], run: expireCalls },
  // Apart from the calls, so that a mistake in one doesn't keep the other from its turn.
  { name: "expire_crm_texts", schedule: { at: "00:30" }, tables: ["activity_text", "activity_search", "activities", "deals", "deal_events", "sources", "chat_turns", "outputs"], run: expireCrmTexts },
  { name: "sync_sources", schedule: NIGHTLY, tables: SYNC, run: async (context) => { if (!isMondaysTurn(context)) await syncAll(context.env, context.db, context.now); } },
  { name: "sync_sources_monday", schedule: MONDAY, tables: SYNC, run: async (context) => { if (isMondaysTurn(context)) await syncAll(context.env, context.db, context.now); } },
  { name: "save_weeks", schedule: { at: "04:45" }, tables: NUMBERS, run: async (context) => { await saveWeeks(context); } },
  // Nothing happens unless an owner turned it on for a list.
  { name: "company_news", schedule: { at: "04:15" }, tables: NEWS_TABLES, run: async (context) => { await lookAtNight(context, askModel); } },
  { name: "check_facts", schedule: { at: "05:30" }, tables: ["facts", "decisions", "deals", "stages", "leads", "daily_metrics", "sources"], run: ({ db, now, workspace }) => checkBrain(db, workspace, now) },
  // The company's own public pages, for whatever looks at them: the content report, page groups and links between pages.
  { name: "read_own_website", schedule: { at: "05:45" }, tables: SITE_TABLES, run: async ({ env, db, now }) => { await updateSitePages({ env, db, fetcher: (url, init) => fetch(url, init) }, now); } },
  // After the look at the website, so that new pages get their turn the same night.
  { name: "check_page_groups", schedule: { at: "06:00" }, tables: GROUP_TABLES, run: (context) => checkGroups(context) },
  // Right after the list of pages, on which it looks.
  { name: "links_between_pages", schedule: { at: "06:00" }, tables: LINK_TABLES, run: (context) => linksInTheMorning(context, askModel) },
  // After the night's syncs and saved weeks. Nothing happens unless an owner turned it on.
  { name: "start_copy", schedule: { at: "06:30" }, tables: ["sources", "jobs"], run: ({ env, db, now }) => copyAgain(env, db, now) },
  { name: "morning_briefs", schedule: { at: "06:15" }, tables: BRIEF_TABLES, run: morningBriefs },
  // Half an hour before the evening's briefs, so that they know today's new meetings.
  { name: "sync_calendars", schedule: { at: "17:30" }, tables: SYNC, run: ({ env, db, now }) => syncCalendars(env, db, now) },
  // Every few hours while people work. The nights read it too, together with the records it belongs to.
  ...(["07:10", "11:10", "15:10", "19:10"] as const).map((at): Job => ({ name: `sync_activity_${at.slice(0, 2)}`, schedule: { at }, tables: SYNC, run: async ({ env, db, now }) => { await Promise.all([syncActivity(env, db, now), syncSignups(env, db, now)]); } })),
  // After new calls were read. Ask searches by meaning too, so it goes on when the Voices page is off.
  { name: "search_by_meaning", schedule: { at: "05:15" }, tables: ["quotes", "utterances", "vectors", "ai_runs", "workspace"], run: async ({ env, db, now }) => { await tidyVectors({ env, db, now }); } },
  { name: "start_backup", schedule: { at: "05:00", weekday: 0 }, tables: ["jobs", "audit_events", "alerts"], run: async ({ db, env, now }) => { await startBackup(env, db, { actorId: null, ipHash: null }, now); } },
];

/** On every call: a night is too long to wait to hear about a break-in attempt. */
export const constantJobs: (Omit<Job, "schedule"> & { /** Only while this module is on. */ module?: string })[] = [
  { name: "old_connections", tables: ["sources"], run: retireOldConnections },
  { name: "old_lists", tables: ["checked_lists"], run: dropOldLists },
  { name: "old_events", tables: ["event_people", "campaigns", "people", "companies", "deals", "meetings", "calls", "activities", "outputs"], run: dropOldEvents },
  { name: "old_exports", tables: ["jobs"], run: ({ env, db, now }) => tidyExports(env, db, now) },
  { name: "dead_syncs", tables: SYNC, run: ({ env, db, now }) => handleDeadRuns(env, db, now) },
  // Only for tools that an owner set to every hour or every few hours.
  { name: "sync_often", tables: SYNC, run: ({ env, db, now }) => syncOften(env, db, now) },
  { name: "resume_cleanup", tables: ["proposals", "jobs"], run: ({ env, db, now }) => resumeWork(env, db, now) },
  { name: "resume_copy", tables: ["sources", "jobs"], run: ({ env, db, now }) => resumeCopy(env, db, now) },
  { name: "check_alerts", tables: ["alerts", "sources", "sync_runs", "jobs", "workspace", "audit_events", "ai_runs", "daily_metrics"], run: ({ env, db, now }) => checkAlerts(env, db, now) },
  { name: "send_alerts", tables: ["alerts", "sources", "workspace", "attempts"], run: ({ env, db, now }) => sendAlerts(env, db, now) },
  // Mostly it was made right after the sync, and this only sees that it holds. It is for all other changes: a clean-up, the sample, a restore, a new version.
  { name: "deal_history", tables: ["workspace", "sources", "deals", "deal_events", "stages", "deal_histories", "deal_steps"], run: async (context) => { await keepHistories(context); } },
  // After the alerts, because a tool that stopped syncing can set one off.
  { name: "automations", module: "automations", tables: [...NUMBERS, "activities", "activity_text", "calls", "utterances", "quotes", "meetings", "people", "followup_marks", "sync_cursors", "automations", "automation_runs", "alerts", "outputs", "decisions", "proposals", "module_settings", "forgotten", "owners", "user", "companies", "pipelines", "stages", "campaigns", "leads", "attempts", "automation_waits", "automation_mutes", "notes_waiting", "ai_runs", "search_text", "vectors", "facts", "changes", "search_rows", "signups", "tickets", "company_news", "account_lists", "account_list_companies", "subscriptions", "revenue_months"], run: (context) => runAutomations(context) },
  // Last, so that it knows all of this morning's news.
  { name: MORNING, tables: MORNING_TABLES, run: (context) => sendMorning(context) },
];

/** When US clocks change, the hour from 2 to 3 AM is skipped and the hour from 1 to 2 AM happens twice. */
export function isAllowed(schedule: Schedule): boolean {
  try {
    const minutes = clockMinutes(schedule.at);
    return minutes < 60 || minutes >= 3 * 60;
  } catch {
    return false;
  }
}

/** The latest due time that has passed. The key sorts by time, so an older one can be told from a newer one. */
export function lastDue(schedule: Schedule, zone: string, now: Date): { key: string; at: Date } {
  const minutes = clockMinutes(schedule.at);
  const clock = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  let day = localDay(now, zone);
  while ((schedule.weekday !== undefined && weekdayOf(day) !== schedule.weekday) || instantOf(day, clock, zone) > now) day = addDays(day, -1);
  return { key: `${day}T${clock}`, at: instantOf(day, clock, zone) };
}

type Installed = { core: Job[]; modules: LoadedModule[] };

export async function runDueJobs(env: Env, now: Date, installed: Installed = { core: coreJobs, modules }): Promise<void> {
  const db = openDb(env);
  try {
    await runAll(db, env, now, installed);
  } catch (error) {
    // Cloudflare logs whatever is thrown here, so throw only a code.
    const code = codeOf(error);
    await recordError(db, code, "job:scheduler");
    throw new Error(code);
  }
}

async function runAll(db: Db, env: Env, now: Date, installed: Installed): Promise<void> {
  const [current] = await db.select().from(workspace).limit(1);
  if (!current) {
    const job = asJob({ db, env }, "resume_erase", ["jobs"]);
    return resumeErase(job.env, job.db, now);
  }
  const context: Context = { db, env, now, workspace: current };

  const switches = new Map((await db.select().from(moduleSettings)).map((row) => [row.id, row.enabled]));
  const isOn = ({ name, switchedWith, enabledByDefault }: LoadedModule["manifest"]) => switches.get(name) ?? (switchedWith ? switches.get(switchedWith) : undefined) ?? enabledByDefault;
  const moduleJobs = installed.modules
    .filter(({ manifest }) => isOn(manifest))
    .flatMap(({ manifest, job }) => (job.schedule && job.run ? [{ name: `module:${manifest.name}`, schedule: job.schedule, tables: ["module_runs", ...(job.tables ?? [])], run: (c: Context) => runModule(c, manifest.name, job) }] : []));

  for (const job of [...installed.core, ...moduleJobs]) {
    try {
      await runIfDue(context, job);
    } catch (error) {
      // The job table itself failed. The other jobs still get their turn.
      await recordError(db, codeOf(error), `job:${job.name}`);
    }
  }
  // Each one works without the others.
  for (const { name, tables, module, run } of constantJobs) {
    if (module && !installed.modules.some(({ manifest }) => manifest.name === module && isOn(manifest))) continue;
    try {
      await run(asJob(context, name, tables));
    } catch (error) {
      await recordError(db, codeOf(error), `job:${name}`);
    }
  }
}

async function runIfDue(context: Context, job: Job): Promise<void> {
  const { db, now } = context;
  if (!isAllowed(job.schedule)) throw new AppError("job_bad_schedule");
  const due = lastDue(job.schedule, context.workspace.timeZone, now);
  if (due.at <= context.workspace.createdAt) return; // was due before this install existed
  const token = newId();
  const lock = await takeLock(db, job.name, token, now, LOCK_MINUTES, due.key);
  if (!lock) return;

  let code: string | null = null;
  if (lock.crashed && lock.failures >= FAILURES_BEFORE_ALERT) {
    code = "job_crashed"; // It keeps dying partway. Leave it until the next due time.
  } else {
    try {
      await job.run(asJob(context, job.name, job.tables));
    } catch (error) {
      code = codeOf(error);
    }
  }
  // The run took time, so the clock is read again.
  const finished = new Date(Math.max(Date.now(), now.getTime()));
  if (code === null) {
    await db.batch([finishOk(db, job.name, token, finished, due.key), closeAlert(db, "job_failed", job.name, finished)]);
    return;
  }
  await recordError(db, code, `job:${job.name}`);
  const [row] = await finishFailed(db, job.name, token, code, due.key);
  if (row && row.failures >= FAILURES_BEFORE_ALERT) await openAlert(db, "job_failed", job.name, finished);
}

async function runModule(context: Context, module: string, job: ModuleJob<unknown>): Promise<void> {
  const { db, now } = context;
  const id = newId();
  // This run holds the lock, so an earlier one that still says "running" died.
  await db.batch([
    db.update(moduleRuns).set({ status: "failed", finished: now, errorPlain: "It stopped partway." }).where(and(eq(moduleRuns.module, module), eq(moduleRuns.status, "running"))),
    db.insert(moduleRuns).values({ id, module, started: now, status: "running", inputIdsJson: [] }),
  ]);
  const finish = (values: Partial<typeof moduleRuns.$inferInsert>) =>
    db.update(moduleRuns).set({ finished: new Date(Math.max(Date.now(), now.getTime())), ...values }).where(eq(moduleRuns.id, id));
  try {
    const { status, inputIds } = await job.run!(context);
    await finish({ status, inputIdsJson: inputIds });
  } catch (error) {
    // Only our own wording is kept: another error's text could hold customer data.
    await finish({ status: "failed", errorPlain: error instanceof AppError ? error.what : ERRORS.internal.what });
    throw error;
  }
}
