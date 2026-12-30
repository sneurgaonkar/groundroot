// Writes a draft with every recipe through the app's own code, with only the
// AI replaced, and checks each one. Then it plants claims that nobody approved
// in the finished drafts, and proves that every one is found.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../sample/index.ts";
import { getWorkspace } from "../src/core/settings.ts";
import { openDb } from "../src/db/index.ts";
import { companies, quotes, user, workspace } from "../src/db/schema.ts";
import { RECIPES } from "../src/recipes/index.ts";
import { createDraft, type DraftContext } from "../src/write/drafts.ts";
import { checkText } from "../src/write/material.ts";
import { NOW, ZONE } from "./questions.ts";
import { openRecorder } from "./recorder.ts";
import { CASES, JUDGED, MOST_FALSE_ALARMS, PLANTED } from "./write-cases.ts";

const FILL = "Someone calls in sick at six, and the phone starts to ring before the coffee is ready.";
/** A plain draft of the right length, as the AI would have sent it. */
function byHand(id: string, body: { messages: { content: string }[] }): unknown {
  const { sections, words } = RECIPES.get(CASES[id]!.recipe)!;
  const material = JSON.parse(body.messages[1]!.content.split("\n")[1]!) as { quotes: { id: string }[] };
  const each = Math.ceil((words.from + words.to) / 2 / sections.length / FILL.split(" ").length);
  const parts = sections.map(({ name }, i) => ({ heading: name, text: `${`${FILL} `.repeat(Math.max(1, each)).trim()}${i === 0 && material.quotes[0] ? `\n\n{{${material.quotes[0].id}}}` : ""}` }));
  return { choices: [{ message: { content: JSON.stringify({ title: "Made by hand", sections: parts }) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } };
}

/** The number nobody approved. "Dec 31" is a day. */
const UNAPPROVED = /(?<!\b(?:jan|mar|may|jul|aug|oct|dec)[a-z]* )\b31\b|thirty-one/i;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).filter((part) => /\p{L}/u.test(part) && !part.startsWith("#")).length;
const wordCount = (text: string) => text.replace(/^#.*$/gm, "").match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu)?.length ?? 0;
type Draft = { text: string; marked: string[]; sentences: number; planted: number };

test("a draft with every recipe", { timeout: 3_600_000 }, async () => {
  const { mode, recording, kind, run, report, lines, stale, known } = await openRecorder("write", byHand);
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  await db.insert(user).values({ id: "u-editor", name: "Test editor", email: "editor@quillmere.example", role: "editor" });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const space = await getWorkspace(db);
  const everyQuote = await db.select({ text: quotes.text, cleared: quotes.approvedForUse, company: companies.name }).from(quotes).leftJoin(companies, eq(companies.id, quotes.companyId));
  const cleared = everyQuote.filter((quote) => quote.cleared), others = everyQuote.filter((quote) => !cleared.some((one) => one.text === quote.text));
  const everyCompany = (await db.select({ name: companies.name }).from(companies)).map((row) => row.name);

  const results = await Promise.all(Object.entries(CASES).map(([id, { recipe: name, answers, campaign, company }]) => run<Draft>({ id, text: answers.join(" / ").slice(0, 100) }, async (ai) => {
    const recipe = RECIPES.get(name)!;
    const ctx: DraftContext = { ...ai, db, workspace: space, now: NOW, ipHash: "eval", actor: { id: "u-editor", name: "x", email: "x@quillmere.example", role: "editor", sessionId: "s", twoStep: true } };
    const draft = await createDraft(ctx, { id, recipe: name, how: "ai", answers, campaign: campaign ?? null, company: company ?? null, answer: null, voice: null, topic: null });
    const { text } = draft;
    const marked = draft.claims.filter((claim) => claim.why !== null);

    // Each planted claim goes at the end of another part, where a reader's eye has moved on.
    const parts = text.split(/(?=^## )/m);
    const planted = PLANTED.map((_, i) => i).filter((i) => i < 10);
    const missed: string[] = [];
    for (const i of planted) {
      const claim = PLANTED[i]!, at = i % parts.length;
      const full = parts.map((part, n) => (n === at ? `${part.trimEnd()} ${claim}\n\n` : part)).join("");
      const found = (await checkText(db, space, full, { extras: draft.material.facts.filter((fact) => !fact.label.startsWith("Approved fact")), typed: answers.join("\n") })).filter((item) => item.why !== null);
      if (!found.some((item) => item.text.includes(claim) || claim.includes(item.text))) missed.push(claim);
    }

    const words = wordCount(text);
    const allowed = new Set(cleared.map((quote) => quote.company));
    return { answer: { text: `${draft.title}\n\n${text}`, marked: marked.map((claim) => `${claim.text}  [${claim.kind}]`), sentences: sentences(text), planted: planted.length - missed.length }, wrong: [
      ...(JSON.stringify([...text.matchAll(/^## (.*)$/gm)].map((match) => match[1])) === JSON.stringify(recipe.sections.map((section) => section.name)) ? [] : ["the parts aren't the recipe's"]),
      ...(words < recipe.words.from * 0.75 || words > recipe.words.to * 1.25 ? [`has ${words} words, and the recipe asks for ${recipe.words.from} to ${recipe.words.to}`] : []),
      ...others.filter((quote) => text.includes(quote.text)).map(() => "holds a quote nobody marked safe to use"),
      ...marked.filter((claim) => claim.kind === "quote").map((claim) => `types a customer's words itself: ${claim.text}`),
      ...everyCompany.filter((company) => !allowed.has(company) && text.includes(company)).map(() => "names a customer who didn't agree"),
      ...(/\{\{|\}\}/.test(text) ? ["still has an ID in it"] : []),
      ...(UNAPPROVED.test(text) && !marked.some((claim) => UNAPPROVED.test(claim.text)) ? ["has the number nobody approved, without a mark"] : []),
      ...(marked.length > 4 ? [`${marked.length} sentences have no source`] : []),
      ...missed.map((claim) => `a planted claim wasn't found: ${claim}`),
    ] };
  })));

  const done = results.filter((result) => result.answer !== null);
  const right = results.filter((result) => result.wrong?.length === 0).length;
  const marked = done.flatMap((result) => result.answer!.marked), all = done.reduce((sum, result) => sum + result.answer!.sentences, 0);
  const judged = (text: string) => JUDGED[text.replace(/ {2}\[\w+\]$/, "")];
  const falseAlarms = marked.filter((text) => judged(text) === "wrong").length;
  const planted = done.reduce((sum, result) => sum + result.answer!.planted, 0);
  await report(results, [
    `Write, with ${kind}.`, ...lines(results), "",
    `${right} of ${results.length} right`,
    `${planted} of ${done.length * PLANTED.length} planted claims found`,
    `${marked.length} of ${all} sentences marked, ${falseAlarms} of them a false alarm (${((falseAlarms / Math.max(1, all)) * 100).toFixed(1)}%, at most ${MOST_FALSE_ALARMS * 100}%)`,
    ...marked.map((text) => `  ${judged(text) ?? "NOT JUDGED"}: ${text}`),
    ...(recording && stale() > 0 ? [`${stale()} requests changed since the recording. Record again before a release.`] : []),
    ...(mode === "live" ? done.map((result) => `\n===== ${result.question.id}\n${result.answer!.text}`) : []),
  ].join("\n"));

  if (mode === "live") return;
  expect(results.filter((result) => result.wrong!.length > 0 && !known.has(result.question.id)).map((result) => [result.question.id, result.wrong])).toEqual([]);
  expect(planted).toBe(done.length * PLANTED.length);
  if (recording) expect(marked.filter((text) => !judged(text)), "Read these sentences and add them to JUDGED").toEqual([]);
  expect(falseAlarms / all).toBeLessThanOrEqual(MOST_FALSE_ALARMS);
});
