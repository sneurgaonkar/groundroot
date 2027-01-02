import { and, desc, eq, gte } from "drizzle-orm";
import { monthlyRound, ROUND_TABLES } from "../../answers/ask.ts";
import { readAnswers } from "../../answers/view.ts";
import { aiState, askModel } from "../../ai/index.ts";
import { defineJob } from "../../core/module.ts";
import { companies, outputs, SAMPLE_PREFIX, user, watchedPages } from "../../db/schema.ts";
import { readActivity } from "../../metrics/index.ts";
import { CHANGE, changeBody, HIDDEN, HIDDEN_DAYS, MODULE, dropOrphans } from "../../signals/store.ts";
import { newsForSignals } from "../../news/show.ts";
import { loadRecipe } from "../../signals/recipe.ts";
import { checkAll, MISSES } from "../../signals/watch.ts";
import { type Body, pageKind } from "./output.ts";

const MOST_CHANGES = 50;
const DAY = 86_400_000;

export const job = defineJob<Body>({
  // After the morning's syncs, and before people start.
  schedule: { at: "06:45" },
  tables: [...new Set(["watched_pages", "outputs", "module_settings", "ai_runs", "workspace", ...ROUND_TABLES])],
  async read(ctx) {
    if (ctx.page === "answers") return readAnswers(ctx);
    const { db, env, now, workspace, role } = ctx;
    const canEdit = role !== "reader";
    const recently = new Date(now.getTime() - HIDDEN_DAYS * DAY);
    const kindOf = (kind: string) => and(eq(outputs.module, MODULE), eq(outputs.kind, kind));
    const [activity, ai, changeRows, pageRows, hiddenRows, news] = await Promise.all([
      readActivity({ db, now, workspace }),
      canEdit ? aiState(env, db, now) : null,
      // Not one batch(): there Drizzle mixes up two columns with the same name.
      db.select({ row: outputs, kind: watchedPages.kind, sharedBy: user.name }).from(outputs).innerJoin(watchedPages, eq(watchedPages.id, outputs.subjectRef)).leftJoin(user, eq(user.id, outputs.approvedBy))
        .where(and(kindOf(CHANGE), canEdit ? undefined : eq(outputs.status, "approved"))).orderBy(desc(outputs.createdAt), desc(outputs.id)).limit(MOST_CHANGES),
      db.select().from(watchedPages).orderBy(watchedPages.createdAt, watchedPages.id).limit(100),
      db.select({ id: companies.id, name: companies.name, at: outputs.createdAt }).from(outputs).innerJoin(companies, eq(companies.id, outputs.subjectRef)).where(and(kindOf(HIDDEN), gte(outputs.createdAt, recently))).orderBy(companies.name).limit(200),
      newsForSignals(db, workspace, now, canEdit),
    ]);
    const hidden = new Set(hiddenRows.map(({ id }) => id));
    return {
      canEdit, ai, news,
      changes: changeRows.map(({ row, kind, sharedBy }) => ({ id: row.id, pageId: row.subjectRef!, kind: pageKind.parse(kind), at: row.createdAt.toISOString(), status: row.status, sharedBy, sample: row.id.startsWith(SAMPLE_PREFIX), ...changeBody.parse(row.bodyJson) })),
      accounts: {
        period: activity.period, notes: activity.notes,
        active: activity.accounts.filter(({ id }) => !hidden.has(id)).map(({ id, name, why, count, rows }) => ({ id, name, why, count, rows })),
        hidden: canEdit ? hiddenRows.map(({ id, name, at }) => ({ id, name, until: new Date(at.getTime() + HIDDEN_DAYS * DAY).toISOString() })) : [],
      },
      pages: pageRows.map(({ id, url, title, kind, lastState, misses, lastSeenAt }) => ({ id, url, title, kind: pageKind.parse(kind), state: lastState, misses, flagged: misses >= MISSES, lastSeenAt: lastSeenAt?.toISOString() ?? null, sample: id.startsWith(SAMPLE_PREFIX) })),
    };
  },
  async run({ db, env, now }) {
    await dropOrphans(env, db, now);
    const pages = await checkAll({ env, db, ask: askModel, fetcher: (url, init) => fetch(url, init), recipe: await loadRecipe(db) }, now);
    // Last, because it can take minutes. It asks only what this month still lacks.
    const answers = await monthlyRound({ env, db, now, ask: askModel });
    return { status: pages.status === "ok" && answers.status === "ok" ? "ok" : "partial", inputIds: [...pages.inputIds, ...answers.inputIds] };
  },
});
