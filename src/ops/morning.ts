// One message a morning, to Slack, Teams or both, at 8 in the workspace's time zone: the questions
// that wait, the problems, and what is new. While it is on, everything that can
// wait does. It holds counts, titles of our own pages and links, and never the
// name of a person, a company or a deal.
import { and, asc, count, desc, eq, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { HELD } from "../automations/errors.ts";
import { connectedChat, postNote, wasTaken } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import type { When } from "../core/api/automations.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { originOf } from "../core/auth/session.ts";
import { CHAT_TOOLS, chatNames, NO_CHAT } from "../core/chat.ts";
import { API } from "../core/contract.ts";
import { instantOf, localParts } from "../core/dates.ts";
import { defineErrors } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import type { JobContext, Workspace } from "../core/module.ts";
import { getWorkspace } from "../core/settings.ts";
import { openSuggestions } from "../current/count.ts";
import type { Db } from "../db/index.ts";
import { alerts, automationRuns, automations, decisions, libraryItems, moduleRuns, moduleSettings, proposals, proposedChanges, SAMPLE_PREFIX, sources, workspace } from "../db/schema.ts";
import { weekLabel } from "../review/body.ts";
import { reviewsForMorning, reviewsSaid } from "../review/digest.ts";
import { CAN_WAIT, notYetSaid, overAndSaid, SENT, SENT_BOTH, wordsOutside } from "./alerts.ts";
import { codeOf, recordError } from "./errors.ts";

defineErrors({
  morning_no_slack: { status: 409, what: `${NO_CHAT}, so there is nowhere to send a morning message.`, next: "Connect one under Connections, and then turn this on." },
});

/** Its runs, and the row that keeps the address its links start with: only a request knows that, and this runs without one. */
export const MORNING = "morning_note";
export const MORNING_AT = "08:00";
/** If the chat can't be reached until then, it all waits for the next morning. */
const GIVE_UP_AT = "12:00";
const DEAD_MINUTES = 20;
const MOST_LISTED = 5;
const MOST_LETTERS = 2800;
export const MORNING_TABLES = ["workspace", "module_runs", "module_settings", "alerts", "sources", "decisions", "proposed_changes", "facts", "proposals", "outputs", "automations", "automation_runs", "library_items", "attempts"];

/** What an automation's note becomes: how often, and where to look. */
const NOTICED: Record<When, [what: string, page: string]> = {
  standout: ["Unusual numbers last week", "/m/numbers"], sync_failed: ["Tools that stopped syncing", "/m/connections"], deal_stale: ["Large deals without a change for 60 days", "/m/clean-up"], deal_pushed: ["Large deals that moved to a later month", "/m/numbers"],
  page_changed: ["Changes on pages you watch", "/m/signals"], review_approved: ["Weekly reviews that were approved", "/m/weekly-review"], decision_opened: ["New questions", "/m/brain"], proposals_waiting: ["New clean-up suggestions", "/m/clean-up"],
  lead_waiting: ["Times that new leads had waited too long for an answer", "/m/follow-ups"], lead_unowned: ["Times that new leads came in without an owner", "/m/follow-ups/leads"], competitor_named: ["Competitors that came up on an open deal", "/m/accounts"],
  deal_quiet: ["Deals gone quiet", "/m/follow-ups"], deal_no_meeting: ["Deals without a next meeting", "/m/follow-ups/at-risk"], deal_close_passed: ["Deals past their close date", "/m/follow-ups/at-risk"], deal_moved: ["Deals that moved, were won or were lost", "/m/numbers"],
  quiet_list: ["Lists of quiet deals", "/m/follow-ups"], email_waiting: ["Customers' emails without an answer", "/m/follow-ups"], guest_missed: ["Guests who didn't come", "/m/follow-ups"],
  ad_spend_over: ["Campaigns over their planned spend", "/m/campaigns"], campaign_no_leads: ["Campaigns without leads for a week", "/m/campaigns"],
};
/** Which question it is, without its words: those can hold a fact, and a fact can name a customer. */
const QUESTIONS: Record<string, string> = {
  contradiction: "Two of your facts don't agree", review: "A fact is due for a check", data: "Your data doesn't fit a fact", counts: "Two tools count something differently",
  customers: "Customers say something else than a fact", current: "Something new doesn't fit a fact", automation: "An automation asks what to do",
};

type Said = { text: string; ids: string[]; /** Writes down what was said. With `only`, just these. */ mark: (sentAt: Date, only?: readonly string[]) => Parameters<Db["batch"]>[0][number][] };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const notSample = (id: { getSQL(): ReturnType<typeof sql> }) => sql`substr(${id}, 1, ${SAMPLE_PREFIX.length}) <> ${SAMPLE_PREFIX}`;

/** The whole message, or null when nothing is new since the last one. `since` is when that was. */
export async function buildMorning(db: Db, space: Workspace, origin: string, since: Date, now: Date): Promise<Said | null> {
  const waits = and(eq(decisions.status, "open"), lte(decisions.createdAt, now), notSample(decisions.id));
  const open = and(eq(proposals.status, "open"), lte(proposals.createdAt, now), notSample(proposals.id));
  const [questions, [asked], problems, over, held, [suggested], [newSuggestion], [cleanUp], [library], switches] = await db.batch([
    db.select({ id: decisions.id, kind: decisions.kind }).from(decisions).where(waits).orderBy(desc(decisions.createdAt), desc(decisions.id)).limit(MOST_LISTED),
    db.select({ all: count(), fresh: sql<number>`coalesce(sum(${decisions.createdAt} > ${since.getTime()}), 0)` }).from(decisions).where(waits),
    db.select().from(alerts).where(and(inArray(alerts.kind, CAN_WAIT), notYetSaid)).orderBy(desc(alerts.openedAt)).limit(100),
    db.select().from(alerts).where(and(inArray(alerts.kind, CAN_WAIT), overAndSaid)).limit(100),
    db.select({ id: automationRuns.id, when: automations.triggerKind }).from(automationRuns).innerJoin(automations, eq(automations.id, automationRuns.automationId)).where(eq(automationRuns.errorCode, HELD)).orderBy(asc(automationRuns.createdAt)).limit(1000),
    openSuggestions(db),
    db.select({ n: count() }).from(proposedChanges).where(and(eq(proposedChanges.status, "open"), sql`${proposedChanges.createdAt} > ${since.getTime()}`, lte(proposedChanges.createdAt, now), notSample(proposedChanges.id))),
    db.select({ all: count(), fresh: sql<number>`coalesce(sum(${proposals.createdAt} > ${since.getTime()}), 0)` }).from(proposals).where(open),
    db.select({ all: count(), fresh: sql<number>`coalesce(sum(${libraryItems.updatedAt} > ${since.getTime()}), 0)` }).from(libraryItems).where(and(eq(libraryItems.status, "waiting"), lte(libraryItems.updatedAt, now))),
    db.select({ id: moduleSettings.id, on: moduleSettings.enabled }).from(moduleSettings),
  ]);
  const isOff = (module: string) => switches.some(({ id, on }) => id === module && !on);
  const reviews = space.reviewToSlack && !isOff("weekly-review") ? await reviewsForMorning(db, now) : [];
  const words = await wordsOutside(db, [...problems, ...over]);

  const updates: string[] = [
    ...reviews.map(({ id, week }) => `The weekly review of ${weekLabel(week)} is approved. ${origin}/m/weekly-review?review=${encodeURIComponent(id)}`),
    ...(newSuggestion!.n > 0 && !isOff("brain") ? [`${plural(suggested!.rows, "suggested change")} to your facts to decide about. ${origin}/m/brain/keep-current`] : []),
    ...(cleanUp!.fresh > 0 && !isOff("clean-up") ? [`${plural(cleanUp!.all, "clean-up suggestion")} to look at. ${origin}/m/clean-up`] : []),
    ...(library!.fresh > 0 && !isOff("write") ? [`${plural(library!.all, "file")} for the library to approve. ${origin}/m/write/library`] : []),
  ];
  // What stands in the message already isn't told a second time as an automation's note.
  const told = new Set<string>([...(asked!.all > 0 ? ["decision_opened"] : []), ...(reviews.length > 0 ? ["review_approved"] : []), ...(cleanUp!.fresh > 0 ? ["proposals_waiting"] : []), ...(problems.some(({ kind }) => kind.startsWith("sync_")) ? ["sync_failed"] : [])]);
  const times = new Map<string, number>();
  for (const { when } of held) if (!told.has(when)) times.set(when, (times.get(when) ?? 0) + 1);
  for (const [when, n] of times) {
    const [what, page] = Object.hasOwn(NOTICED, when) ? NOTICED[when as When] : ["Things your automations noticed", "/m/automations"];
    updates.push(`${what}: ${n}. ${origin}${page}`);
  }
  if (over.length > 0) updates.push(`${plural(over.length, "earlier problem")} ${over.length === 1 ? "is" : "are"} over. ${origin}/health`);

  if (asked!.fresh === 0 && problems.length + updates.length === 0) return null;
  const counts = [asked!.all > 0 && plural(asked!.all, "question"), problems.length > 0 && plural(problems.length, "problem"), updates.length > 0 && plural(updates.length, "update")].filter(Boolean);
  const more = (all: number, page: string) => (all > MOST_LISTED ? [`And ${all - MOST_LISTED} more: ${origin}${page}`] : []);
  const ids = [...questions.map(({ id }) => id), ...problems.map(({ id }) => id), ...over.map(({ id }) => id), ...held.map(({ id }) => id), ...reviews.map(({ id }) => id)];
  return {
    ids: ids.length > 0 ? ids : ["updates"],
    text: short(origin, [
      `Good morning. ${new Intl.ListFormat("en-US").format(counts as string[])} from Groundroot.`,
      ...(questions.length > 0 ? ["", "Needs your answer", ...questions.map(({ id, kind }, i) => `${i + 1}. ${Object.hasOwn(QUESTIONS, kind) ? QUESTIONS[kind] : "A question about your facts"}. ${origin}/m/brain?question=${encodeURIComponent(id)}`), ...more(asked!.all, "/m/brain")] : []),
      ...(problems.length > 0 ? ["", "Problems", ...problems.slice(0, MOST_LISTED).map((alert) => `• ${words(alert).what} ${origin}${alert.kind.startsWith("sync_") ? "/m/connections" : "/health"}`), ...more(problems.length, "/health")] : []),
      ...(updates.length > 0 ? ["", "Updates", ...updates.slice(0, 2 * MOST_LISTED).map((line) => `• ${line}`)] : []),
    ]),
    mark: (at, only) => {
      const said = (rows: readonly { id: string }[]) => (only ? rows.filter(({ id }) => only.includes(id)) : rows);
      return [
        db.update(alerts).set({ sentTo: SENT, updatedAt: at }).where(inIds(alerts.id, said(problems))),
        db.update(alerts).set({ sentTo: SENT_BOTH, updatedAt: at }).where(inIds(alerts.id, said(over))),
        db.update(automationRuns).set({ errorCode: null }).where(inIds(automationRuns.id, said(held))),
        reviewsSaid(db, said(reviews).map(({ id }) => id), at),
      ];
    },
  };
}
/** A chat cuts off a long note, and half a link leads nowhere. */
function short(origin: string, lines: string[]): string {
  let kept = lines.length;
  while (lines.slice(0, kept).join("\n").length > MOST_LETTERS) kept--;
  return [...lines.slice(0, kept), ...(kept < lines.length ? [`There is more in Groundroot: ${origin}`] : [])].join("\n");
}
const inIds = (column: { getSQL(): ReturnType<typeof sql> }, rows: readonly { id: string }[]) => sql`${column} in (select value from json_each(${JSON.stringify(rows.map(({ id }) => id))}))`;

const NOT_NOTED = "The message is sent, but we couldn't write down what was in it. It comes again tomorrow.";
const notSure = (chat: string) => `${chat} didn't answer in time, so the message may or may not be there. What was in it comes again tomorrow.`;

/**
 * Looks every 15 minutes whether it is time. The run's own row, one for each
 * day, is taken before anything is sent, so two at the same moment, or a
 * second run, send one message. Only a try that surely failed is repeated. If
 * one of two tools took that one, only the other gets the next. What came up
 * in between stays new, so that the first hears of it tomorrow.
 */
export async function sendMorning({ env, db, now, workspace: space }: JobContext, post: typeof postNote = postNote): Promise<void> {
  if (!space.morningNote) {
    // Nobody sends these any more, so nothing may say that they still wait.
    await db.update(automationRuns).set({ status: "failed", errorCode: "automation_morning_off" }).where(eq(automationRuns.errorCode, HELD));
    return;
  }
  const stopped = "It stopped partway, so the message may or may not be in your channel.";
  await db.update(moduleRuns).set({ status: "partial", finished: now, errorPlain: stopped }).where(and(eq(moduleRuns.module, MORNING), eq(moduleRuns.status, "running"), lt(moduleRuns.started, new Date(now.getTime() - DEAD_MINUTES * 60_000))));
  const { day, clock } = localParts(now, space.timeZone);
  if (clock < MORNING_AT || clock >= GIVE_UP_AT) return;
  const [setup] = await db.select({ origin: moduleSettings.recipe, on: moduleSettings.updatedAt }).from(moduleSettings).where(eq(moduleSettings.id, MORNING));
  // Turned on after 8, it starts tomorrow.
  if (!setup?.origin || setup.on > instantOf(day, MORNING_AT, space.timeZone)) return;

  const id = `${MORNING}:${day}`;
  const note = `morning:${day}`;
  const [before] = await db.select({ at: moduleRuns.started, ids: moduleRuns.inputIdsJson }).from(moduleRuns).where(and(eq(moduleRuns.id, id), eq(moduleRuns.status, "failed"))).limit(1);
  /** What one tool has heard already, and when. */
  const heard = before && before.ids.length > 0 ? before : null;
  const [mine] = await db.insert(moduleRuns).values({ id, module: MORNING, started: now, status: "running", inputIdsJson: [] })
    .onConflictDoUpdate({ target: moduleRuns.id, set: { status: "running", started: now, finished: null, errorPlain: null }, setWhere: eq(moduleRuns.status, "failed") }).returning({ id: moduleRuns.id });
  if (!mine) return;
  const finish = (values: Partial<typeof moduleRuns.$inferInsert>) => db.update(moduleRuns).set({ finished: new Date(Math.max(Date.now(), now.getTime())), ...values }).where(eq(moduleRuns.id, id));
  let sent = false;
  let said: Said | null = null;
  try {
    const [last] = await db.select({ at: moduleRuns.started }).from(moduleRuns).where(and(eq(moduleRuns.module, MORNING), eq(moduleRuns.status, "ok"), ne(moduleRuns.inputIdsJson, []))).orderBy(desc(moduleRuns.started)).limit(1);
    said = await buildMorning(db, space, setup.origin, last?.at ?? new Date(0), now);
    if (!said) return void await finish({ status: "ok" });
    if (!(await post({ env, db }, said.text, { note }))) return void await finish({ status: "failed", errorPlain: `${NO_CHAT}, so nothing was sent. Connect one under Connections.` });
    sent = true;
    await db.batch([finish({ status: "ok", inputIdsJson: said.ids, ...(heard && { started: heard.at }) }), ...said.mark(now, heard?.ids)] as Parameters<Db["batch"]>[0]);
  } catch (error) {
    const code = error instanceof TryAgain ? error.code : codeOf(error);
    await recordError(db, code, "job:morning_note");
    // Sent but not written down is no reason to send it twice.
    if (sent) return void await finish({ status: "partial", errorPlain: NOT_NOTED });
    const chat = chatNames(await connectedChat(db), "or");
    if (code === "tool_timeout") return void await finish({ status: "partial", errorPlain: notSure(chat) });
    const half = heard ?? (said && await wasTaken(db, note) ? { at: now, ids: said.ids } : null);
    await finish({ status: "failed", errorPlain: `${chat} didn't take it. It is tried again until noon.`, ...(half && { started: half.at, inputIdsJson: half.ids }) });
  }
}

export const morningRoutes: Route[] = [
  route({ ...API.morningNote, handler: async ({ db, request, actor, body: { on }, ipHash }) => {
    const now = new Date();
    if ((await getWorkspace(db)).morningNote === on) return { ok: true as const };
    const connected = sql`exists (select 1 from ${sources} where ${inArray(sources.kind, CHAT_TOOLS)} and ${sources.route} = 'direct' and ${sources.status} = 'connected')`;
    const row = { enabled: on, recipe: originOf(request), updatedAt: now };
    await changeIf(db, { no_access: isOwner(db, actor.id), ...(on && { morning_no_slack: connected }) }, [
      db.update(workspace).set({ morningNote: on }),
      db.insert(moduleSettings).values({ id: MORNING, ...row }).onConflictDoUpdate({ target: moduleSettings.id, set: row }),
      auditInsert(db, { actorId: actor.id, action: "morning.switch", targetKind: "workspace", targetId: "workspace", result: "ok", ipHash }),
    ]);
    return { ok: true as const };
  } }),
];
