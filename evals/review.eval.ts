// Makes the reviews of the sample's seven stories, five runs in a row, through
// the app's own code. The plan's rule: all seven pass the answer key each time.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { REAL_MOVES, STORIES } from "../sample/answer-key.ts";
import { askModel } from "../src/ai/index.ts";
import { changes } from "../src/db/schema.ts";
import type { Loaded } from "../src/review/store.ts";
import { addSample, db, makeWeek, NOW, settings, startOf, weeks } from "../src/review/test-kit.ts";
import { viewReview, type ReviewView } from "../src/review/view.ts";
import { needsWriting, writeReview, type Written } from "../src/review/write.ts";
import { openRecorder } from "./recorder.ts";

const RUNS = 5;
const WEEKS = [20, 21, 22, 23, 24, 25, 26];
const say = (text: { text: string }[]) => text.map((part) => part.text).join("");

/** A plain text, as the AI would have sent it. */
function byHand(_id: string, body: { messages: { content: string }[] }): unknown {
  const { findings } = JSON.parse(body.messages[1]!.content.split("\n")[1]!) as { findings: { id: string; about: string; facts: Record<string, unknown>; suggested_next: string }[] };
  const first = (facts: Record<string, unknown>) => `{{${Object.keys(facts)[0]}}}`;
  const text = ({ about, facts }: (typeof findings)[number]) => {
    const where = Object.entries(facts as Record<string, { label: string }>).find(([, fact]) => fact.label.includes("from LinkedIn: how far"))?.[0];
    return `${about.replace(/^.*: /, "")} stands at ${first(facts)} this week.${where ? ` LinkedIn is {{${where}}} below its usual level.` : ""}`;
  };
  const content = { summary: `The first thing to look at stands at ${first(findings[0]!.facts)} this week.`, findings: findings.map((finding) => ({ id: finding.id, text: text(finding), next: finding.suggested_next })) };
  return { choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } };
}

/** What the answer key says about each week, against what a reader would see. */
async function grade(week: number, view: ReviewView): Promise<string[]> {
  const wrong: string[] = [];
  const must = (ok: boolean, problem: string) => { if (!ok) wrong.push(problem); };
  const words = [say(view.summary), ...view.findings.flatMap((finding) => [say(finding.text), say(finding.next)])].join("\n");
  const moves = view.findings.filter((finding) => finding.kind === "move");
  const [first] = view.findings;
  const reasons = moves.flatMap((finding) => finding.reasons);
  const expected = Object.keys(REAL_MOVES[week] ?? {}).length;
  const [paused] = await db.select({ title: changes.title }).from(changes).where(eq(changes.id, STORIES.linkedinPause.changeId));
  must(moves.length === expected, `${moves.length} moves, and the key has ${expected}`);
  must(view.findings.length <= 5, "more than five findings");
  must(!/caus|because|due to|led to/i.test(words.replaceAll(paused!.title, "")), "names a cause");
  must(!/last week/i.test(words), "says last week, which is wrong as soon as another week is over");
  if (week === STORIES.ordinaryWeek.week) must(view.findings.length === 0 && /close to their usual/.test(words), "doesn't call it a normal week");
  if (week === STORIES.linkedinPause.week) {
    const value = weeks[week - 1]!.metrics.leads;
    must(first?.title === "New leads" && first.number === String(value), "doesn't start with the drop in leads");
    must(Math.abs(100 * (1 - value / Number(first?.usual)) - STORIES.linkedinPause.fallPercent) < 5, "the drop isn't about 40%");
    must(reasons.some((reason) => reason.text.includes("Most of the drop came from LinkedIn")), "doesn't say that it sits in LinkedIn");
    must(first!.reasons.some((reason) => reason.grade === "same_time" && reason.text.includes("was paused") && reason.text.endsWith("That may be related.")), "misses the pause");
    must(/LinkedIn/.test(say(first!.text)), "the text about leads doesn't name LinkedIn");
  }
  if (week === STORIES.pushedToApril.week) {
    const quotes = reasons.flatMap((reason) => reason.quotes);
    must(quotes.length === 2 && quotes.every((quote) => quote.text.includes(STORIES.pushedToApril.word)), "doesn't show both quotes about April");
    must(first!.splits.find((split) => split.by === "deal")!.rows.length >= 2, "doesn't show both deals");
    must(!reasons.some((reason) => reason.grade === "same_time"), "ties pushed deals to a campaign");
  }
  if (week === STORIES.oldImport.week) must(view.findings.length === 1 && first!.kind === "problem" && words.includes(`${STORIES.oldImport.importedLeads} contacts`) && words.includes(STORIES.oldImport.say), "doesn't call the import a data problem");
  if (week === STORIES.oneLoudCustomer.week) must(view.findings.length === 1 && first!.title === `Not a trend: ${STORIES.oneLoudCustomer.competitor}` && /same company|not a trend|no trend|only .* company/i.test(say(first!.text)) && !/several|many (?:companies|customers)|rising|growing/i.test(words), "makes a trend of one customer");
  if (week === STORIES.priceIsConfusing.week) must(first!.title === "Heard on calls: price" && first!.reasons[0]!.quotes.length >= STORIES.priceIsConfusing.callIds.length && /pric/i.test(say(first!.text)), "misses what customers said about the price");
  if (week === STORIES.noReason.week) must(moves.every((finding) => finding.unknown === `${STORIES.noReason.say}.` && say(finding.next).length > 20) && !/came from|related/i.test(words), "gives a reason that nobody knows");
  return wrong;
}

const withText = (draft: Loaded, written: Written | null): Loaded => (!written ? draft : {
  ...draft, body: { ...draft.body, summary: written.summary },
  findings: draft.findings.map((finding) => { const text = written.findings.find((one) => one.id === finding.id); return text ? { ...finding, body: { ...finding.body, text: text.text, next: text.next } } : finding; }),
});

test("the seven stories, five times in a row", { timeout: 3_600_000 }, async () => {
  const { mode, recording, kind, run, report, lines, stale: isStale, known } = await openRecorder("review", byHand);
  await addSample();
  const space = await settings();
  const drafts = new Map<number, Loaded>();
  for (const week of WEEKS) drafts.set(week, await makeWeek(week));
  const cases = Array.from({ length: RUNS }, (_, i) => WEEKS.map((week) => ({ round: i + 1, week }))).flat();
  const results = await Promise.all(cases.map(({ round, week }) => run({ id: `run-${round}-week-${week}`, text: `Run ${round}: the review of week ${week}, from ${startOf(week)}` }, async ({ env, timeoutMs }) => {
    // The same question five times. The seed makes each a question of its own, or one saved answer would serve them all.
    const real = env.AI as unknown as { run: (model: string, body: object) => Promise<unknown> };
    const AI = { run: (model: string, body: object) => real.run(model, { ...body, seed: round }) };
    const draft = drafts.get(week)!;
    const written = needsWriting(draft) ? await writeReview({ env: { ...env, AI } as unknown as Env, db, now: NOW, timeoutMs }, askModel, draft) : null;
    const view = (await viewReview(db, space, "owner", withText(draft, written), NOW))!;
    const answer = [say(view.summary), ...view.findings.flatMap((finding) => [`${finding.title}: ${say(finding.text)}`, `Next: ${say(finding.next)}`])].join("\n         ");
    return { wrong: await grade(week, view), answer };
  })));

  const waiting = results.filter((result) => result.wrong === null).length;
  const right = results.filter((result) => result.wrong?.length === 0).length;
  const rounds = Array.from({ length: RUNS }, (_, i) => { const mine = results.filter((_result, n) => cases[n]!.round === i + 1); return `Run ${i + 1}: ${mine.filter((result) => result.wrong?.length === 0).length} of ${mine.length}`; });
  const text = [
    `Weekly review, with ${kind}`, "", ...lines(results).flatMap((line, i) => [line, ...(results[i]!.answer ? [`         ${results[i]!.answer}`] : [])]), "",
    ...(waiting > 0 ? [`${waiting} still wait for the AI. Carry the files in evals/live over, and run it again.`] : []),
    ...rounds, `${right} of ${results.length} right`,
    `AI calls: ${results.reduce((sum, result) => sum + result.used.calls, 0)}, $${results.reduce((sum, result) => sum + result.used.cost, 0).toFixed(4)}`,
    ...(isStale() > 0 ? [`${isStale()} requests have changed since the recording. Record it again.`] : []),
  ].join("\n");
  await report(results, text);
  if (mode === "live") return;
  expect(isStale()).toBe(0);
  expect(results.filter((result) => result.wrong!.length > 0 && !(recording && known.has(result.question.id))).map((result) => `${result.question.id}: ${result.wrong!.join("; ")}`)).toEqual([]);
});
