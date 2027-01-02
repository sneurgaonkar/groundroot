// The Runs page: each piece of work that Groundroot did, newest first. Titles
// and reasons are our own words, so nothing of a customer's can show here.
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { HELD } from "../automations/errors.ts";
import { TOOLS, type ToolKind } from "../connectors/index.ts";
import { COPY } from "../copy-out/run.ts";
import { API, type Returns } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { automationRuns, automations, jobs, moduleRuns, sources, syncRuns, workspace } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { JOBS, MODULE_JOBS } from "./job-names.ts";
import { MORNING } from "./morning.ts";

const PAGE = 50;
const HOUR = 60 * 60_000;
/** Scheduled work runs every night, so a longer silence means that nothing starts it. */
const LATE_HOURS = 26;
/** Longer than any call of the scheduler can take. */
const DEAD_MS = 20 * 60_000;
/** A copy of large tables waits for BigQuery in between. */
const COPY_DEAD_MS = 6 * 60 * 60_000;
const deadAfter = (module: string) => (module === COPY ? COPY_DEAD_MS : DEAD_MS);
type Run = Returns<"runs">["runs"][number];
const plural = (n: number, one: string) => `${new Intl.NumberFormat("en-US").format(n)} ${one}${n === 1 ? "" : "s"}`;

async function readRuns(db: Db, before: { time: number; id: string } | null, problems: boolean, now: Date): Promise<(Run & { time: number })[]> {
  const page = (time: SQL.Aliased | { getSQL(): SQL }, id: { getSQL(): SQL }) => (before ? sql`(${time}, ${id}) < (${before.time}, ${before.id})` : undefined);
  const died = and(eq(moduleRuns.status, "running"), sql`${moduleRuns.started} < ${now.getTime()} - iif(${moduleRuns.module} = ${COPY}, ${COPY_DEAD_MS}, ${DEAD_MS})`);
  const [syncs, pages, acts] = await db.batch([
    db.select({ run: syncRuns, kind: sources.kind, route: sources.route }).from(syncRuns).leftJoin(sources, eq(sources.id, syncRuns.sourceId))
      .where(and(page(syncRuns.started, syncRuns.id), problems ? inArray(syncRuns.status, ["failed", "partial"]) : undefined)).orderBy(desc(syncRuns.started), desc(syncRuns.id)).limit(PAGE + 1),
    db.select().from(moduleRuns)
      .where(and(page(moduleRuns.started, moduleRuns.id), problems ? sql`(${inArray(moduleRuns.status, ["failed", "partial"])} or ${died})` : undefined)).orderBy(desc(moduleRuns.started), desc(moduleRuns.id)).limit(PAGE + 1),
    db.select({ run: automationRuns, title: automations.name }).from(automationRuns).innerJoin(automations, eq(automations.id, automationRuns.automationId))
      .where(and(page(automationRuns.createdAt, automationRuns.id), problems ? eq(automationRuns.status, "failed") : undefined)).orderBy(desc(automationRuns.createdAt), desc(automationRuns.id)).limit(PAGE + 1),
  ]);
  const times = (started: Date, finished: Date | null) => ({ time: started.getTime(), startedAt: started.toISOString(), finishedAt: finished?.toISOString() ?? null });
  return [
    ...syncs.map(({ run, kind, route: how }) => ({
      id: run.id, kind: "sync" as const, ...times(run.started, run.finished), state: run.status, problem: run.errorPlain,
      title: how === "sample" ? "Sample company" : kind && Object.hasOwn(TOOLS, kind) ? `Sync of ${TOOLS[kind as ToolKind].title}` : "Sync of a tool that was removed",
      does: how === "sample" ? "Adds made-up data to try Groundroot with." : "Copies what is new. It reads the tool and changes nothing there.",
      counts: run.status === "running" ? null : `${plural(run.rowsIn, "record")} came in${run.rowsSkipped > 0 ? `, ${plural(run.rowsSkipped, "record")} left out` : ""}`,
    })),
    ...pages.map((run) => {
      const morning = run.module === MORNING, copy = run.module === COPY;
      const dead = run.status === "running" && now.getTime() - run.started.getTime() > deadAfter(run.module);
      return {
        id: run.id, kind: morning ? "morning" as const : "page" as const, ...times(run.started, run.finished), state: dead ? "partial" as const : run.status, problem: dead ? "It stopped partway." : run.errorPlain,
        title: morning ? "Morning message" : copy ? JOBS[COPY]!.title : modules.find(({ manifest }) => manifest.name === run.module)?.manifest.title ?? "A page that isn't here any more",
        does: morning ? "Sends one message to your team's chat with what waits for them." : copy ? JOBS[COPY]!.does : Object.hasOwn(MODULE_JOBS, run.module) ? MODULE_JOBS[run.module]! : "Work that this page does by itself.",
        counts: run.status === "running" ? null : morning && run.status === "ok" ? (run.inputIdsJson.length === 0 ? "Nothing to say, so nothing was sent" : "Sent") : run.inputIdsJson.length > 0 ? copy ? `${plural(run.inputIdsJson.length, "table")} copied` : `Worked on ${plural(run.inputIdsJson.length, "item")}` : null,
      };
    }),
    ...acts.map(({ run, title }) => ({
      id: run.id, kind: "automation" as const, title, does: "An automation from the Automations page.", ...times(run.createdAt, null), counts: null,
      state: run.errorCode === HELD ? "waits" as const : run.status, problem: run.errorCode && run.errorCode !== HELD ? new AppError(run.errorCode).what : null,
    })),
  ].sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
}

async function readNightly(db: Db, now: Date): Promise<Pick<Returns<"runs">, "nightly" | "late">> {
  const [rows, [space]] = await db.batch([db.select().from(jobs).where(inArray(jobs.name, Object.keys(JOBS))), db.select({ since: workspace.createdAt }).from(workspace).limit(1)]);
  const newest = Math.max(0, ...rows.map((row) => row.lastOkAt?.getTime() ?? 0));
  const late = now.getTime() - (newest || space!.since.getTime()) > LATE_HOURS * HOUR;
  // One line for work that has several times a day.
  const lines = new Map<string, Returns<"runs">["nightly"][number]>();
  for (const [name, { title, does }] of Object.entries(JOBS)) {
    const row = rows.find((one) => one.name === name);
    if (!row) continue;
    const problem = row.lastErrorCode ? new AppError(row.lastErrorCode) : null;
    const old = lines.get(title);
    const lastOkAt = row.lastOkAt?.toISOString() ?? null;
    lines.set(title, {
      id: old?.id ?? name, title, does, lastOkAt: [old?.lastOkAt ?? null, lastOkAt].filter((at) => at !== null).sort().at(-1) ?? null,
      failures: Math.max(old?.failures ?? 0, row.failuresInARow), problem: old?.problem ?? (problem && { what: problem.what, next: problem.next }),
    });
  }
  return { nightly: [...lines.values()], late: late ? { since: newest ? new Date(newest).toISOString() : null } : null };
}

function cursor(text: string): { time: number; id: string } {
  const match = /^(\d{1,15})\.([\w:-]{1,120})$/.exec(text);
  if (!match) throw new AppError("bad_input", { before: "Reload the page and start from the newest run." });
  return { time: Number(match[1]), id: match[2]! };
}

export const runRoutes: Route[] = [
  route({ ...API.runs, handler: async ({ db, query }) => {
    const now = new Date();
    const all = await readRuns(db, query.before ? cursor(query.before) : null, query.only === "problems", now);
    const runs = all.slice(0, PAGE);
    const last = runs.at(-1);
    return {
      runs: runs.map(({ time: _, ...run }) => run), before: all.length > PAGE && last ? `${last.time}.${last.id}` : null,
      ...(query.before ? { nightly: [], late: null } : await readNightly(db, now)),
    };
  } }),
];
