// Problems the owner should know about, shown as a banner on Home. An alert is
// open once per kind and subject, however often the problem is seen.
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, max, ne, notInArray, or, sql } from "drizzle-orm";
import { limitUsd, spentUsd } from "../ai/limit.ts";
import { postNote, TOOLS, type ToolKind } from "../connectors/index.ts";
import { isSyncLate, LATE_AFTER_HOURS, newestDays } from "../connectors/late.ts";
import { syncs } from "../connectors/tools.ts";
import { TryAgain } from "../connectors/types.ts";
import { COPY, copyIsBehind } from "../copy-out/run.ts";
import { findCopy } from "../copy-out/store.ts";
import { API } from "../core/contract.ts";
import { formatDay } from "../core/dates.ts";
import { route } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { alerts, appErrors, auditEvents, jobs, sources, syncRuns, user, workspace } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { codeOf, recordError } from "./errors.ts";
import { JOBS } from "./job-names.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
export const DATABASE_LIMIT_BYTES = 10_000_000_000; // Cloudflare's limit for one D1 database
/** One missed weekly backup, plus a day. */
const BACKUP_LATE_DAYS = 8;

/** `subject` is what the alert is about, in words the owner knows. */
const KINDS = {
  job_failed: { what: (s) => `The scheduled job "${s}" failed three times in a row.`, next: "Open Health in Settings to see its error code. If it fails again after the next update, report it with that code." },
  backup_failed: { what: () => "The last backup didn't finish.", next: "Open Backups in Settings and start one. If it fails again, open Health and note the error code." },
  transcripts_not_deleted: { what: () => "Old call transcripts, or old text from your CRM, couldn't be deleted last night.", next: "Nothing to do yet: it is tried again tonight. If this note is still here in two days, open Health in Settings and report the error code of this job." },
  repeated_errors: { what: () => "The same error has happened ten or more times, and again in the last day.", next: "Open Health in Settings to see which one. Update Groundroot if there is a new version, or report the error code." },
  database_size: { what: () => "The database is more than 70% full.", next: "Remove tools or calls you no longer need. At 100%, nothing new can be saved." },
  ai_limit: { what: () => "The AI has used more than 80% of this month's spending limit.", next: "At 100% it stops until the first of next month, and the rest keeps working. To raise the limit, change AI_MONTHLY_LIMIT_USD in Cloudflare." },
  upgrade_failed: { what: () => "The last update didn't go through.", next: "In Cloudflare, open this Worker, then its builds, and read the last lines of the newest one. They say what to fix. Then retry the build." },
  new_owner: { urgent: true, what: (s) => `${s} is now an owner.`, next: "If you didn't expect this, open People and change their role. This note goes away after a week." },
  two_step_reset: { urgent: true, what: (s) => `${s}'s two-step sign-in was reset by an owner.`, next: "If you didn't expect this, open the Activity log to see who did it. This note goes away after a week." },
  failed_sign_ins: { urgent: true, what: () => "There were ten or more failed sign-ins within 15 minutes in the last day.", next: "Ask your team if it was one of them. If not, open the Activity log, and have people change weak passwords." },
  sync_failed: { what: (s) => `The last sync of ${s} failed.`, next: "Open Connections, check that it is still connected, and try the sync again." },
  sync_late: { what: (s) => `${s} hasn't synced in more than ${LATE_AFTER_HOURS} hours, so its numbers are out of date.`, next: "Open Connections and check it. It may need to be connected again." },
  sync_no_new_days: { what: (s) => `${s} syncs without an error, but it has brought no new days for longer than usual.`, next: "Look in the tool itself. If it has newer days, press Sync now in Connections. If it has none either, check that it still measures your website. If it was only a quiet time, this note goes away with the next new day." },
  sync_stopped: { what: (s) => `Groundroot can't read ${s} any more, so it stopped syncing it.`, next: "Open Connections to see why and connect it again. Until then, its numbers stay as they are." },
  copy_failed: { what: () => "The copy to your BigQuery is late, or its tables there couldn't be deleted.", next: "Open Connections to see why. Groundroot tries again by itself. Until it works, someone you just forgot may still be in the last copy there." },
  sync_gap: { what: (s) => `${s} says it has a different number of records than Groundroot, by more than 1%.`, next: "Open Connections and see what the last sync left out. If nothing is listed, check that the account you connected can see all records. This is checked again every Monday." },
  backup_restored: { urgent: true, what: (s) => `This install was put back from a backup made on ${formatDay(s.slice(0, 10))}.`, next: "Anyone you asked Groundroot to forget after that day is back. Open Your data in Settings, forget them again, and then mark it as done there. Automations are off, private links are gone, and no call comes in until an owner confirms the consent again." },
} as const satisfies Record<string, { what: (subject: string) => string; next: string; /** Someone may be in who shouldn't be, or people who were forgotten are back. It never waits for the morning message. */ urgent?: true }>;
export type AlertKind = keyof typeof KINDS;
/** After a rollback, the database can hold an alert that this version has no words for. */
const FROM_A_NEWER_VERSION = { what: (_: string) => "A newer version of Groundroot found a problem that this version can't describe.", next: "Open Health in Settings, and update Groundroot again when you can." };

/** What waits for the morning message while that is on. A kind that this version doesn't know isn't in it, so it goes out at once. */
export const CAN_WAIT = (Object.keys(KINDS) as AlertKind[]).filter((kind) => !("urgent" in KINDS[kind]));

/** Both return a statement that hasn't run, so it can go in the same batch() as the change. `subject` is an id, never a name. */
export const openAlert = (db: Db, kind: AlertKind, subject = "", now = new Date()) =>
  db.insert(alerts).values({ id: newId(), kind, subject, openedAt: now }).onConflictDoNothing();
export const closeAlert = (db: Db, kind: AlertKind, subject = "", now = new Date()) =>
  db.update(alerts).set({ closedAt: now }).where(and(eq(alerts.kind, kind), eq(alerts.subject, subject), isNull(alerts.closedAt)));

const connectedTools = and(notInArray(sources.route, ["sample", "csv"]), ne(sources.status, "disconnected"));

/** Alerts that are true or false at any moment. The check below opens and closes them. */
const CHECKED: AlertKind[] = ["backup_failed", "transcripts_not_deleted", "repeated_errors", "database_size", "ai_limit", "failed_sign_ins", "sync_failed", "sync_late", "sync_no_new_days", "sync_stopped", "copy_failed"];

/** News about a person, not a problem that ends. It goes away by itself after a week. */
const NEWS: AlertKind[] = ["new_owner", "two_step_reset"];

export async function checkAlerts(env: Env, db: Db, now: Date): Promise<void> {
  const dayAgo = new Date(now.getTime() - DAY);
  const [connected, failedRuns, [errors], [backup], [copy], [expiry], [setUp], [burst], size, spent, days, copyRow] = await Promise.all([
    db.select().from(sources).where(connectedTools),
    db.select({ sourceId: syncRuns.sourceId }).from(syncRuns)
      .where(and(eq(syncRuns.status, "failed"), sql`${syncRuns.started} = (select max(later.started) from sync_runs later where later.source_id = ${syncRuns.sourceId} and later.status <> 'running')`)),
    db.select({ id: appErrors.id }).from(appErrors).where(and(gte(appErrors.lastSeen, dayAgo), gte(appErrors.times, 10))).limit(1),
    db.select().from(jobs).where(eq(jobs.name, "backup")),
    db.select().from(jobs).where(eq(jobs.name, COPY)),
    db.select({ failures: max(jobs.failuresInARow) }).from(jobs).where(inArray(jobs.name, ["expire_transcripts", "expire_crm_texts"])),
    db.select({ createdAt: workspace.createdAt }).from(workspace),
    db.all<{ found: number }>(sql`select 1 as found from (
      select happened_at, lag(happened_at, 9) over (order by happened_at) as ninth_before from ${auditEvents}
      where happened_at >= ${dayAgo.getTime()} and action = 'sign_in' and result = 'refused'
    ) where happened_at - ninth_before <= ${15 * 60_000} limit 1`),
    databaseBytes(db),
    spentUsd(db, now),
    newestDays(db),
    findCopy(db),
  ]);
  if (!setUp) return;

  const wanted: { kind: AlertKind; subject: string }[] = [];
  const failed = new Set(failedRuns.map((run) => run.sourceId));
  // One alert per source, the one that says the most: a sync that failed also makes a source late.
  for (const source of connected.filter((one) => syncs(one.kind))) {
    const kind = source.status === "needs_attention" ? "sync_stopped" : failed.has(source.id) ? "sync_failed" : isSyncLate(source, now) ? "sync_late" : days.get(source.id)?.stopped ? "sync_no_new_days" : null;
    if (kind) wanted.push({ kind, subject: source.id });
  }
  if (copyIsBehind(copyRow, copy, now)) wanted.push({ kind: "copy_failed", subject: "" });
  const lastBackup = Math.max((backup?.lastOkAt ?? setUp.createdAt).getTime(), setUp.createdAt.getTime());
  if ((backup?.failuresInARow ?? 0) > 0 || now.getTime() - lastBackup > BACKUP_LATE_DAYS * DAY) wanted.push({ kind: "backup_failed", subject: "" });
  if ((expiry?.failures ?? 0) > 0) wanted.push({ kind: "transcripts_not_deleted", subject: "" });
  if (errors) wanted.push({ kind: "repeated_errors", subject: "" });
  if (burst) wanted.push({ kind: "failed_sign_ins", subject: "" });
  if (size >= 0.7 * DATABASE_LIMIT_BYTES) wanted.push({ kind: "database_size", subject: "" });
  const limit = limitUsd(env);
  if (limit > 0 && spent >= 0.8 * limit) wanted.push({ kind: "ai_limit", subject: "" });

  const open = await db.select().from(alerts).where(and(isNull(alerts.closedAt), inArray(alerts.kind, [...CHECKED, ...NEWS])));
  const over = open.filter((alert) => NEWS.includes(alert.kind as AlertKind)
    ? now.getTime() - alert.openedAt.getTime() > 7 * DAY
    : !wanted.some((want) => want.kind === alert.kind && want.subject === alert.subject));
  for (const { kind, subject } of wanted) await openAlert(db, kind, subject, now);
  for (const { kind, subject } of over) {
    await closeAlert(db, kind as AlertKind, subject, now);
    // Another alert took its place, so nobody should hear that the problem is over.
    if (wanted.some((want) => want.subject === subject && subject !== "")) await db.update(alerts).set({ sentTo: REPLACED }).where(and(eq(alerts.kind, kind), eq(alerts.subject, subject), eq(alerts.closedAt, now)));
  }
}

/** What `sent_to` holds: empty until the first note is out. "slack" stands for the team's chat, whichever tool that is. */
export const SENT = "slack";
/** The team's chat didn't answer in time, so the note may have arrived. It is sent once more, and not for ever. */
export const MAYBE_SENT = "slack, not sure";
export const SENT_BOTH = "slack, closed";
/** Nobody hears that this one is over. */
export const REPLACED = "replaced";
const NOTES_AT_ONCE = 20;

/** Open, and the team's chat hasn't heard of it for sure. */
export const notYetSaid = and(isNull(alerts.closedAt), or(isNull(alerts.sentTo), eq(alerts.sentTo, MAYBE_SENT)));
/** Over, and the chat only knows that it began. */
export const overAndSaid = and(isNotNull(alerts.closedAt), inArray(alerts.sentTo, [SENT, MAYBE_SENT]), notInArray(alerts.kind, [...NEWS, "backup_restored"]));

/** The words of alerts for a text that leaves Groundroot: the tool's own name, not the label someone typed, and no person's name. */
export async function wordsOutside(db: Db, list: readonly { subject: string }[]): Promise<(alert: { kind: string; subject: string }) => { what: string; next: string }> {
  const names = jobNames();
  const tools = await db.select({ id: sources.id, kind: sources.kind }).from(sources).where(inArray(sources.id, list.map((alert) => alert.subject)));
  for (const { id, kind } of tools) if (Object.hasOwn(TOOLS, kind)) names.set(id, TOOLS[kind as ToolKind].title);
  return (alert) => {
    if (alert.kind.startsWith("sync_") && !names.has(alert.subject)) names.set(alert.subject, "A tool");
    return wordsFor(alert, names);
  };
}

/** Tells the team's channel, in Slack, Teams or both, about each problem once, and once when it is over. With the morning message on, only what is urgent. */
export async function sendAlerts(env: Env, db: Db, now: Date, post: typeof postNote = postNote): Promise<void> {
  const [space] = await db.select({ morning: workspace.morningNote }).from(workspace).limit(1);
  const waiting = await db.select().from(alerts)
    // News about a person goes away by itself, and the note about a backup is closed by hand. Neither is news.
    .where(and(space?.morning ? notInArray(alerts.kind, CAN_WAIT) : undefined, or(notYetSaid, overAndSaid)))
    .orderBy(asc(alerts.openedAt)).limit(NOTES_AT_ONCE);
  if (waiting.length === 0) return;
  const words = await wordsOutside(db, waiting);
  const mark = async (id: string, sentTo: string) => void await db.update(alerts).set({ sentTo, updatedAt: now }).where(eq(alerts.id, id));
  for (const alert of waiting) {
    const { what, next } = words(alert);
    try {
      if (!(await post({ env, db }, alert.closedAt ? `No longer a problem: ${what}` : `${what} ${next}`, { note: `alert:${alert.id}:${alert.closedAt ? "over" : "open"}` }))) return; // no channel is set
      await mark(alert.id, alert.closedAt ? SENT_BOTH : SENT);
    } catch (error) {
      const late = error instanceof TryAgain && error.code === "tool_timeout";
      await recordError(db, error instanceof TryAgain ? error.code : codeOf(error), "job:send_alerts", alert.id);
      // After any other error it stays unsent, so the next call tries again.
      if (late) await mark(alert.id, alert.closedAt ? SENT_BOTH : alert.sentTo === MAYBE_SENT ? SENT : MAYBE_SENT);
    }
  }
}

const jobNames = () => new Map<string, string>([...Object.entries(JOBS).map(([name, { title }]) => [name, title] as const), ...modules.map(({ manifest }) => [`module:${manifest.name}`, manifest.title] as const)]);

function wordsFor(alert: { kind: string; subject: string }, names: Map<string, string>): { subject: string; what: string; next: string } {
  const words = Object.hasOwn(KINDS, alert.kind) ? KINDS[alert.kind as AlertKind] : FROM_A_NEWER_VERSION;
  const subject = names.get(alert.subject) ?? (NEWS.includes(alert.kind as AlertKind) ? "Someone" : alert.subject);
  return { subject, what: words.what(subject), next: words.next };
}

/** D1 reports its size and place with every answer. */
export const askDatabase = async (db: Db) => (await db.run(sql`select 1`)).meta;
export const databaseBytes = async (db: Db): Promise<number> => (await askDatabase(db)).size_after;

const listAlerts = route({
  ...API.alerts,
  handler: async ({ db }) => {
    const open = await db.select().from(alerts).where(isNull(alerts.closedAt)).orderBy(desc(alerts.openedAt)).limit(50);
    const ids = open.map((alert) => alert.subject);
    const names = jobNames();
    if (ids.length > 0) {
      const [tools, people] = await db.batch([
        db.select({ id: sources.id, name: sources.label }).from(sources).where(inArray(sources.id, ids)),
        db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)),
      ]);
      for (const { id, name } of [...tools, ...people]) names.set(id, name);
    }
    return {
      alerts: open.map((alert) => ({ id: alert.id, kind: alert.kind, ...wordsFor(alert, names), openedAt: alert.openedAt.toISOString() })),
    };
  },
});
export const alertRoutes = [listAlerts];
