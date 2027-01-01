import { and, count, desc, eq, inArray, isNull, like, lte, ne, sql } from "drizzle-orm";
import { comingDays } from "../../accounts/briefs.ts";
import { syncs } from "../../connectors/tools.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { defineJob } from "../../core/module.ts";
import { isFor } from "../../core/modules.ts";
import { FOLLOWUP_KEY, METRICS, presetPeriod, readBoard, type MetricId } from "../../metrics/index.ts";
import { alerts, campaigns, changes, decisions, facts, moduleRuns, outputs, sources, user, watchedPages } from "../../db/schema.ts";
import { listReviews } from "../../review/store.ts";
import { openSuggestions } from "../../current/count.ts";
import { CHANGE, MODULE } from "../../signals/store.ts";
import type { Body } from "./output.ts";

/** The few that say how it's going, from first contact to money. */
const SHOWN: readonly MetricId[] = ["leads", "qualified_leads", "open_pipeline", "won_revenue"];
const MOST_CHANGES = 25;

export const job = defineJob<Body>({
  schedule: null,
  async read({ db, now, workspace, role }) {
    // All numbers, because any of them can be the one that stands out.
    const board = () => readBoard({ db, now, workspace }, METRICS, presetPeriod({ now, workspace }, "last_week"));
    const canAct = role !== "reader";
    // One batch, so every part of the page describes the same moment.
    const [[sourceRows, changeRows, runRows, [questions], [newest], [drafts], [defined], [people], [problems], [crm], [signals], [starting], [suggested]], { period, cards, standouts }, reviews, coming] = await Promise.all([db.batch([
      db.select({ id: sources.id, kind: sources.kind, label: sources.label, route: sources.route, status: sources.status, lastOkAt: sources.lastOkAt }).from(sources).orderBy(sources.label).limit(50),
      db.select({ id: changes.id, title: changes.title, kind: changes.kind, channel: changes.channel, happenedOn: changes.happenedOn }).from(changes).orderBy(desc(changes.happenedOn), desc(changes.id)).limit(MOST_CHANGES),
      db.select({ id: moduleRuns.id, module: moduleRuns.module, started: moduleRuns.started, status: moduleRuns.status, errorPlain: moduleRuns.errorPlain }).from(moduleRuns)
        .where(and(ne(moduleRuns.status, "ok"), sql`${moduleRuns.started} = (select max(newer.started) from module_runs newer where newer.module = ${moduleRuns.module})`)).orderBy(desc(moduleRuns.started)).limit(5),
      db.select({ rows: count() }).from(decisions).where(eq(decisions.status, "open")),
      db.select({ question: decisions.question }).from(decisions).where(eq(decisions.status, "open")).orderBy(desc(decisions.createdAt)).limit(1),
      db.select({ rows: count() }).from(facts).where(eq(facts.status, "draft")),
      db.select({ rows: count() }).from(facts).where(and(eq(facts.status, "approved"), like(facts.key, "definition.%"), ne(facts.key, FOLLOWUP_KEY))),
      db.select({ rows: count() }).from(user),
      db.select({ rows: count() }).from(alerts).where(isNull(alerts.closedAt)),
      db.select({ rows: count() }).from(sources).where(and(inArray(sources.kind, ["hubspot", "salesforce", "attio", "pipedrive", "other_crm", "bigquery"]), ne(sources.route, "sample"), eq(sources.status, "connected"))),
      db.select({ rows: count() }).from(outputs).innerJoin(watchedPages, eq(watchedPages.id, outputs.subjectRef)).where(and(eq(outputs.module, MODULE), eq(outputs.kind, CHANGE), eq(outputs.status, "draft"))),
      db.select({ rows: count() }).from(campaigns).where(and(eq(campaigns.status, "planned"), lte(campaigns.startsOn, addDays(localDay(now, workspace.timeZone), 7)))),
      openSuggestions(db),
    ]), board(), canAct ? listReviews(db, true) : [], canAct ? comingDays(db, workspace, now) : null]);
    const review = reviews.find((one) => one.status === "draft");
    // A chat for notes brings no data, and a connection that was never finished hasn't either.
    const feeding = sourceRows.filter((row) => row.route === "sample" || (syncs(row.kind) && !(row.status === "disconnected" && row.lastOkAt === null)));
    const tomorrow = coming?.tomorrow ?? null;
    return {
      empty: feeding.length === 0 && changeRows.length === 0 && questions!.rows === 0 && drafts!.rows === 0,
      standouts,
      numbers: { period, cards: cards.some((card) => card.value !== null) ? cards.filter((card) => SHOWN.includes(card.definition.id)) : [] },
      waiting: {
        review: review ? { id: review.id, from: review.week, to: review.to } : null,
        draftFacts: canAct ? drafts!.rows : 0,
        meetings: tomorrow && tomorrow.meetings > 0 ? tomorrow : null,
        questions: canAct ? { total: questions!.rows, newest: newest?.question ?? null } : { total: 0, newest: null },
        connections: canAct ? sourceRows.filter((row) => row.status === "needs_attention").map(({ id, label }) => ({ id, label })) : [],
        suggestions: canAct ? suggested!.rows : 0,
        signals: canAct ? signals!.rows : 0,
        campaigns: canAct ? starting!.rows : 0,
        problems: role === "owner" ? problems!.rows : null,
      },
      firstSteps: role === "owner" ? { crm: crm!.rows > 0, definitions: defined!.rows > 0, people: people!.rows > 1 } : null,
      changes: changeRows,
      runs: runRows.filter((row) => isFor(role, row.module)).map((row) => ({ ...row, started: row.started.toISOString() })),
    };
  },
});
