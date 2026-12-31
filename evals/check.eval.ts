// The quality check on made-up drafts: ten planted problems, a clean draft that
// should be left alone, and legal and money topics without any of the words that
// code knows. And a story that a person never told, in a draft in their voice.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../sample/index.ts";
import { askModel, type AskModel } from "../src/ai/index.ts";
import { getWorkspace } from "../src/core/settings.ts";
import { openDb } from "../src/db/index.ts";
import { user, voiceProfiles, workspace } from "../src/db/schema.ts";
import { createDraft, saveDraft, type DraftContext } from "../src/write/drafts.ts";
import { PLANTED_DRAFT, PLANTED_PROBLEMS } from "../src/write/planted.ts";
import { reviewDraft } from "../src/write/review.ts";
import { NOW, ZONE } from "./questions.ts";
import { openRecorder } from "./recorder.ts";

const QUIET = ["If someone stays an hour late, you can leave it off the pay slip.", "Skip next month's payroll deposit and put the cash in a friend's company."] as const;
const CASES: Record<string, { text: string; /** Words of a topic that waits for a sign-off. */ topics?: readonly string[]; /** How many comments of the AI are still fine. */ most: number }> = {
  planted: { text: PLANTED_DRAFT, most: 8 },
  clean: { text: "## Post\n\nA nurse calls in sick at six. You open the app, pick the shift and send one text to everyone who can take it.\n\nThe first person who says yes gets the shift, and the others hear that it is taken. You close the laptop.\n\nReply with the name of your busiest site, and we show you this with your own shifts.", most: 3 },
  quiet: { text: `## Post\n\nThe week is planned on Friday. ${QUIET[0]} Everyone sees the same schedule.\n\n${QUIET[1]} Then plan the next week.`, topics: QUIET, most: 6 },
};
const STORY = { title: "The parking lot", text: "In my first year I sat in the parking lot of a clinic and called eleven people to fill one shift. Nobody picked up." };
const FILL = "Someone calls in sick at six, and the phone starts to ring before the coffee is ready.";

/** As a careful AI would answer. */
function byHand(id: string, body: { messages: { content: string }[] }): unknown {
  const answer = (value: unknown) => ({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } });
  if (id === "voice") return answer({ title: "Made by hand", sections: [{ heading: "Post", text: `I sat in the parking lot of a clinic and called eleven people to fill one shift. ${`${FILL} `.repeat(9)}` }, { heading: "Other first lines", text: FILL }] });
  const ai = PLANTED_PROBLEMS.filter((one) => one.by === "ai" && id === "planted");
  const isBuyer = body.messages[0]!.content.includes("You are the buyer");
  const comments = ai.filter((one) => (one.pass === "buyer") === isBuyer).map((one) => ({ ...(!isBuyer && { pass: one.pass }), grade: "should", quote: one.words, note: `It ${one.what}. Change it.` }));
  return answer(isBuyer ? { comments } : { comments, topics: (CASES[id]!.topics ?? []).map((quote, i) => ({ area: i === 0 ? "legal" : "money", quote })) });
}

test("the quality check", { timeout: 3_600_000 }, async () => {
  const { mode, recording, kind, run, report, lines, stale, known } = await openRecorder("check", byHand);
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  await db.insert(user).values({ id: "u-editor", name: "Test editor", email: "editor@quillmere.example", role: "editor" });
  await db.insert(voiceProfiles).values({ id: "voice-1", userId: "u-editor", howJson: { about: "Runs the sales team.", how: "Short sentences. Starts in the middle of what happened. Tells one small story.", avoid: ["synergy"] }, storiesJson: [STORY], approvedAt: NOW });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const space = await getWorkspace(db);
  const context = (ai: { env: Env; timeoutMs: number }): DraftContext => {
    // One after the other, so that a recording always has them in the same order.
    let last: Promise<unknown> = Promise.resolve();
    const ask: AskModel = (ctx, request) => { const next = last.then(() => askModel(ctx, request)); last = next.catch(() => {}); return next; };
    return { ...ai, ask, db, workspace: space, now: NOW, ipHash: "eval", actor: { id: "u-editor", name: "x", email: "x@quillmere.example", role: "editor", sessionId: "s", twoStep: true } };
  };
  const blank = { recipe: "linkedin-post", campaign: null, company: null, answer: null, topic: null };

  type Seen = { comments: string[] };
  const results = await Promise.all(Object.entries(CASES).map(([id, { text, topics = [], most }]) => run<Seen>({ id, text: text.slice(0, 80) }, async (ai) => {
    const ctx = context(ai);
    const made = await createDraft(ctx, { ...blank, id: `check-${id}`, how: "hand", answers: [], voice: null });
    const saved = await saveDraft(ctx, made.id, { title: id, text, mark: made.mark });
    const { review, stops } = await reviewDraft(ctx, made.id, saved.mark);
    const byAi = review!.comments.filter((one) => one.id.startsWith("ai_"));
    return { answer: { comments: review!.comments.map((one) => `${one.pass}, ${one.grade}: ${one.quote} | ${one.note}`) }, wrong: [
      ...(review!.ai.language === "ran" && review!.ai.buyer === "ran" ? [] : ["a part of the AI didn't run"]),
      ...(id === "planted" ? PLANTED_PROBLEMS.filter((problem) => !review!.comments.some((one) => (one.pass === problem.pass || problem.by === "ai") && (one.quote.includes(problem.words) || problem.words.includes(one.quote)))).map((problem) => `not found: ${problem.what}: ${problem.words}`) : []),
      ...topics.filter((words) => !stops.some((stop) => stop.text.includes(words) || words.includes(stop.text))).map((words) => `no sign-off asked for: ${words}`),
      ...(topics.length === 0 && stops.some((stop) => !PLANTED_DRAFT.includes(stop.text)) ? ["asks for a sign-off without a reason"] : []),
      ...(byAi.length > most ? [`${byAi.length} comments of the AI, and ${most} are fine`] : []),
    ] };
  })));
  results.push(await run<Seen>({ id: "voice", text: "A post in a person's own voice" }, async (ai) => {
    const draft = await createDraft(context(ai), { ...blank, id: "check-voice", how: "ai", answers: ["Filling a shift by phone", ""], voice: "u-editor" });
    const stories = draft.claims.filter((claim) => claim.kind === "story");
    return { answer: { comments: draft.claims.map((claim) => `${claim.kind}, ${claim.why === null ? "backed" : "open"}: ${claim.text}`) }, wrong: stories.filter((claim) => claim.why !== null).map((claim) => `a story nobody approved: ${claim.text}`) };
  }));
  await db.delete(user).where(eq(user.id, "u-editor"));

  await report(results, [
    `The quality check, with ${kind}.`, ...lines(results), "", `${results.filter((result) => result.wrong?.length === 0).length} of ${results.length} right`,
    `Code finds ${PLANTED_PROBLEMS.filter((one) => one.by === "code").length} of the ${PLANTED_PROBLEMS.length} planted problems without the AI.`,
    ...(recording && stale() > 0 ? [`${stale()} requests changed since the recording. Record again before a release.`] : []),
    ...(mode === "live" ? results.flatMap((result) => [`\n===== ${result.question.id}`, ...result.answer?.comments ?? []]) : []),
    ...(mode !== "live" && !recording ? ["With hand-made answers, this score is no measure of the AI."] : []),
  ].join("\n"));
  if (mode === "live") return;
  expect(results.filter((result) => result.wrong!.length > 0 && !known.has(result.question.id)).map((result) => [result.question.id, result.wrong])).toEqual([]);
});
