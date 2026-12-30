// What the Weekly review page shows to one person.
import { and, eq, sql } from "drizzle-orm";
import { aiState } from "../ai/index.ts";
import { readDecisions } from "../brain/decisions.ts";
import type { ReadContext } from "../core/module.ts";
import { sources } from "../db/schema.ts";
import { finishedWeeks } from "../metrics/index.ts";
import { weekLabel } from "./body.ts";
import { readMaking } from "./making.ts";
import { listReviews, loadReview } from "./store.ts";
import { viewReview } from "./view.ts";

const QUESTIONS = 5;

export async function readPage({ db, env, now, workspace, role, query }: ReadContext) {
  const canEdit = role !== "reader";
  const [listed, making, questions, ai, slack] = await Promise.all([
    listReviews(db, canEdit),
    canEdit ? readMaking(db, now) : { running: false, error: null },
    canEdit ? readDecisions(db, QUESTIONS + 1) : [],
    canEdit ? aiState(env, db, now) : ("on" as const),
    canEdit ? db.select({ n: sql<number>`count(*)` }).from(sources).where(and(eq(sources.kind, "slack"), eq(sources.route, "direct"), eq(sources.status, "connected"))) : [],
  ]);
  // An address can name a review or a week. Anything it can't find shows the newest.
  const chosen = listed.find((one) => one.id === query?.review) ?? listed.find((one) => one.week === query?.week) ?? listed[0];
  const review = chosen ? await loadReview(db, chosen.id) : null;
  return {
    canEdit, isOwner: role === "owner",
    review: review ? await viewReview(db, workspace, role, review, now) : null,
    newest: chosen === undefined || chosen.id === listed[0]?.id,
    others: listed.filter((one) => one.id !== chosen?.id).map((one) => ({ id: one.id, label: weekLabel({ from: one.week, to: one.to }), status: one.status, version: one.version })),
    work: canEdit ? {
      making, ai,
      weeks: finishedWeeks({ now, workspace }).map((week) => ({ from: week.from, label: weekLabel(week), has: listed.find((one) => one.week === week.from)?.status ?? null })),
      questions: questions.slice(0, QUESTIONS).map(({ id, question }) => ({ id, question })), moreQuestions: questions.length > QUESTIONS,
      slack: { on: workspace.reviewToSlack, connected: (slack[0]?.n ?? 0) > 0 },
    } : null,
  };
}
