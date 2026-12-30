import { and, count, desc, eq, inArray, isNull, like, ne } from "drizzle-orm";
import { syncs } from "../../connectors/tools.ts";
import { defineJob } from "../../core/module.ts";
import { presetPeriod, readBoard, type MetricId } from "../../metrics/index.ts";
import { alerts, calls, campaigns, changes, companies, deals, decisions, facts, leads, meetings, moduleRuns, sources, user } from "../../db/schema.ts";
import type { Body } from "./output.ts";

/** The few that say how it's going, from first contact to money. */
const SHOWN: MetricId[] = ["leads", "qualified_leads", "open_pipeline", "won_revenue"];

export const job = defineJob<Body>({
  schedule: null,
  async read({ db, now, workspace, role }) {
    const board = readBoard({ db, now, workspace }, SHOWN, presetPeriod({ now, workspace }, "last_week"));
    // One batch, so every part of the page describes the same moment.
    const [sourceRows, decisionRows, [openTotal], changeRows, runRows, ...counts] = await db.batch([
      db.select({ id: sources.id, kind: sources.kind, label: sources.label, route: sources.route, status: sources.status, lastOkAt: sources.lastOkAt }).from(sources).orderBy(sources.label).limit(50),
      db.select({ id: decisions.id, question: decisions.question, askedAt: decisions.createdAt }).from(decisions).where(eq(decisions.status, "open")).orderBy(desc(decisions.createdAt)).limit(5),
      db.select({ rows: count() }).from(decisions).where(eq(decisions.status, "open")),
      db.select({ id: changes.id, title: changes.title, kind: changes.kind, channel: changes.channel, happenedOn: changes.happenedOn }).from(changes).orderBy(desc(changes.happenedOn), desc(changes.id)).limit(8),
      db.select({ id: moduleRuns.id, module: moduleRuns.module, started: moduleRuns.started, status: moduleRuns.status, errorPlain: moduleRuns.errorPlain }).from(moduleRuns).orderBy(desc(moduleRuns.started)).limit(5),
      db.select({ rows: count() }).from(companies),
      db.select({ rows: count() }).from(leads),
      db.select({ rows: count() }).from(deals).where(isNull(deals.deletedAt)),
      db.select({ rows: count() }).from(calls),
      db.select({ rows: count() }).from(meetings),
      db.select({ rows: count() }).from(campaigns),
    ]);
    const [[drafts], [defined], [people], [problems], attention, [crm]] = await db.batch([
      db.select({ rows: count() }).from(facts).where(eq(facts.status, "draft")),
      db.select({ rows: count() }).from(facts).where(and(eq(facts.status, "approved"), like(facts.key, "definition.%"))),
      db.select({ rows: count() }).from(user),
      db.select({ rows: count() }).from(alerts).where(isNull(alerts.closedAt)),
      db.select({ id: sources.id, label: sources.label }).from(sources).where(eq(sources.status, "needs_attention")).orderBy(sources.label).limit(20),
      db.select({ rows: count() }).from(sources).where(and(inArray(sources.kind, ["hubspot", "other_crm"]), ne(sources.route, "sample"), eq(sources.status, "connected"))),
    ]);
    const { period, cards } = await board;
    const kinds = ["companies", "leads", "deals", "calls", "meetings", "campaigns"] as const;
    return {
      numbers: { period, cards: cards.some((card) => card.value !== null) ? cards : [] },
      waiting: { draftFacts: drafts!.rows, connections: attention, problems: role === "owner" ? problems!.rows : null },
      firstSteps: role === "owner" ? { crm: crm!.rows > 0, definitions: defined!.rows > 0, people: people!.rows > 1 } : null,
      // Slack brings no data, and a sign-in that was never finished hasn't either.
      sources: sourceRows.filter((row) => row.route === "sample" || (syncs(row.kind) && !(row.status === "disconnected" && row.lastOkAt === null))).map(({ kind: _kind, ...row }) => ({ ...row, lastOkAt: row.lastOkAt?.toISOString() ?? null })),
      openDecisions: { total: openTotal?.rows ?? 0, newest: decisionRows.map((row) => ({ ...row, askedAt: row.askedAt.toISOString() })) },
      changes: changeRows,
      runs: runRows.map((row) => ({ ...row, started: row.started.toISOString() })),
      stored: kinds.map((kind, i) => ({ kind, rows: counts[i]?.[0]?.rows ?? 0 })).filter((item) => item.rows > 0),
    };
  },
});
