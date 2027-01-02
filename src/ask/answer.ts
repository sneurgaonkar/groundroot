// One question from start to end: the AI picks lookups, code runs them, the AI
// writes around the IDs, the verifier checks, and code fills in the rest. When
// the AI is slow, wrong or off, code answers from the same rows by itself.
import { eq, sql } from "drizzle-orm";

import { z } from "zod";
import { askModel, type AskModel } from "../ai/index.ts";
import { fill, idsIn, sentencesOf, verify } from "../ai/verify.ts";
import type { answerPart, answerView } from "../core/contract.ts";
import { textsAreOn } from "../crm-text/store.ts";
import { localDay, weekdayOf, weekStart } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { findPages } from "../core/find-pages.ts";
import { withoutClosed } from "../core/page-list.ts";
import type { Db } from "../db/index.ts";
import { companies, moduleSettings, people, sources } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { answerDraft, asksForDraft } from "./draft.ts";
import { earlierForAi, FOLLOW_UP, wrongReading, type Earlier } from "./follow-up.ts";
import { asksForPage, joinLookups, look, lookupForm, manyTimes, MAX_LOOKUPS, realDoors, toLookup, type Doors, type Lookup, type LookupForm } from "./lookups.ts";
import { gather, type Found, type Gathered } from "./packet.ts";
import { borrowedWords, CRM_PLAN, CRM_WRITE, PLAN_INSTRUCTION, WRITE_RULES } from "./instructions.ts";
import { daysNamedIn, hasMoreParts, MISSING, MISSING_TEXT, NOT_FOUND, notMeasured, REFUSAL_TEXT, REFUSALS, type Missing, type Refusal } from "./refuse.ts";

export type Answer = z.output<typeof answerView>;
type Part = z.output<typeof answerPart>;
export type AskContext = {
  env: Env; db: Db; workspace: Workspace; role: Role; now: Date; doors?: Doors; ask?: AskModel; timeoutMs?: number;
  /** The turns before this one, from the database. Only the step that picks lookups gets to see them. */
  earlier?: readonly Earlier[];
  /** See LookupContext. */
  withoutCrmText?: boolean;
  /** Gets what was looked up, before the AI writes about it. */
  onFound?: (found: Answer) => void;
  /** Gets the lookups that were chosen, and how a follow-up was read if that isn't as it was typed. */
  onPlan?: (plan: { lookups: readonly Lookup[]; reading: string | null }) => void;
};

const planFields = {
  refuse: z.enum(REFUSALS).nullable(),
  missing: z.enum(MISSING).nullable(),
  lookups: z.array(lookupForm).max(MAX_LOOKUPS, `Use ${MAX_LOOKUPS} lookups at most.`),
};
type PlanForm = { refuse: Refusal | null; missing: Missing | null; lookups: LookupForm[] };
const checkPlan = <P extends PlanForm>(plan: P, check: z.RefinementCtx) => {
  const lookups = plan.lookups.flatMap((form, i): Lookup[] => {
    const lookup = toLookup(form);
    if (typeof lookup !== "string") return [lookup];
    check.addIssue({ code: "custom", path: ["lookups", i], message: lookup });
    return [];
  });
  if (plan.lookups.length === 0 && !plan.refuse && !plan.missing) check.addIssue({ code: "custom", path: ["lookups"], message: "Choose at least one lookup, or fill in \"refuse\" or \"missing\"." });
  return { ...plan, lookups };
};
export const planSchema = z.object(planFields).transform(checkPlan);
/** For a follow-up. It comes first, so that the lookups are chosen for the whole question. */
export const nextQuestionSchema = z.object({ question: z.string().trim().min(3).max(300), ...planFields }).transform(checkPlan);
export type Plan = z.output<typeof planSchema>;

const MODULE = "ask";
/** After this long, the answer is put together by code instead of being written. */
const NO_WRITING_AFTER_MS = 30_000;

/** Tools that can be connected. For anything else, no page here could have the answer. */
const CONNECTABLE = [null, "other", "crm", "web_analytics", "search_tool", "call_recorder"];

export async function answerQuestion(ctx: AskContext, question: string): Promise<Answer> {
  const draft = asksForDraft(question);
  if (draft) return answerDraft(await blankAnswer(ctx, question), draft, ctx.role, await (ctx.doors ?? realDoors).openPages(ctx.db, ctx.role), ctx.earlier ?? []);
  if (asksForPage(question)) {
    const answer = await answerReady(ctx, question, [{ kind: "page", text: question }]);
    if (answer.kind !== "not_found") return answer;
  }
  let missing: Missing | null = null;
  let whole = question;
  const answer = await answerFromData({ ...ctx, onPlan: (plan) => { whole = plan.reading ?? question; ctx.onPlan?.(plan); } }, question, (gap) => { missing = gap; });
  if (answer.kind !== "not_found" || !CONNECTABLE.includes(missing ?? notMeasured(whole))) return answer;
  // Nothing found. The page that comes closest is a better end than none.
  const [page] = findPages(await (ctx.doors ?? realDoors).openPages(ctx.db, ctx.role), whole, { most: 1, part: 0.6 });
  return page ? { ...answer, page: { title: page.title, description: page.description, link: page.to } } : answer;
}

async function answerFromData(ctx: AskContext, typed: string, lacks: (missing: Missing | null) => void): Promise<Answer> {
  const started = Date.now();
  const ask = ctx.ask ?? askModel;
  const blank = await blankAnswer(ctx, typed);
  const notHere = (missing: Missing): Answer => ({ ...blank, kind: "not_found", lines: [[plainText(NOT_FOUND)]], next: MISSING_TEXT[missing] });
  const crmText = !ctx.withoutCrmText && await textsAreOn(ctx.env);
  const sure = notMeasured(typed, crmText);
  if (sure && !hasMoreParts(typed)) return notHere(sure);

  const { workspace, now, env, db } = ctx;
  const today = localDay(now, workspace.timeZone);
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const earlier = ctx.earlier ?? [];
  const rightDays = (asked: string, lookups: readonly Lookup[], check: z.RefinementCtx) => {
    const named = daysNamedIn(asked);
    lookups.forEach((lookup, i) => {
      const when = "when" in lookup ? lookup.when : null;
      if (named.length > 0 && when && "week" in when && when.week === "of" && !named.includes(when.day.slice(5))) check.addIssue({ code: "custom", path: ["lookups", i, "from"], message: "Give the day that the question names, not the day its week begins. Code works that out." });
    });
  };
  const material = { today, weekday: WEEKDAYS[weekdayOf(today)], weeks_start_on: WEEKDAYS[workspace.weekStartsOn], this_week_started: weekStart(today, workspace.weekStartsOn), fiscal_year_starts_in_month: workspace.fiscalYearStartMonth };
  const step = { job: "ask.plan", module: MODULE } as const;
  const asking = { env, db, now, timeoutMs: ctx.timeoutMs };
  const planning = PLAN_INSTRUCTION + (crmText ? CRM_PLAN : "");
  // The first question of a chat goes out exactly as one without a chat.
  const plan: Plan & { question?: string } = earlier.length === 0
    ? await ask(asking, { ...step, instruction: planning, schema: planSchema.superRefine(({ lookups }, check) => rightDays(typed, lookups, check)), material: { ...material, question: typed } })
    : await ask(asking, {
      ...step, instruction: planning + FOLLOW_UP, material: { ...material, earlier: earlierForAi(earlier), question: typed },
      schema: nextQuestionSchema.superRefine(async ({ question, lookups }, check) => {
        const wrong = await wrongReading(db, namesIn, question, typed, earlier);
        if (wrong) check.addIssue({ code: "custom", path: ["question"], message: wrong });
        rightDays(question, lookups, check);
      }),
    });
  const question = plan.question ?? typed;
  ctx.onPlan?.({ lookups: plan.lookups, reading: question === typed ? null : question });
  // "And how many followers?" can hide in a follow-up, so its whole question is checked like any other.
  const guess = notMeasured(question, crmText);
  if (guess && !hasMoreParts(question)) { lacks(guess); return notHere(guess); }

  lacks(plan.missing);

  // Asked for a cause, we still show what changed. Any other refusal ends it.
  if (plan.refuse && (plan.refuse !== "cause" || plan.lookups.length === 0)) {
    const { what, next } = REFUSAL_TEXT[plan.refuse];
    return { ...blank, kind: "refused", lines: [[plainText(what)]], next };
  }
  // It asked for one thing, and that isn't here. What the AI chose in its place is a near miss.
  if (plan.lookups.length === 0 || (plan.missing && !plan.refuse && !hasMoreParts(question))) return notHere(plan.missing ?? "other");

  const { answer, gathered } = await collect(ctx, blank, plan.lookups, plan.missing ?? guess);
  if (!gathered) return answer;
  if (plan.refuse === "cause") answer.notes.unshift(REFUSAL_TEXT.cause.what);

  if (Date.now() - started > NO_WRITING_AFTER_MS && !ctx.timeoutMs) return answer;
  ctx.onFound?.(answer);
  try {
    const lines = await write(ctx, ask, question, gathered);
    // Someone who asks why gets what changed, which never is the whole answer.
    // Approved facts and quotes were found by the question's own words, so they are shown as they are.
    const found = gathered.textFacts.size > 0 || Object.keys(gathered.packet.quotes).length > 0;
    if (!Array.isArray(lines) && !found && plan.refuse !== "cause") { lacks(plan.missing ?? lines.missing); return notHere(plan.missing ?? guess ?? lines.missing ?? "other"); }
    return !Array.isArray(lines) ? answer : withLines(answer, "answer", lines, gathered);
  } catch (error) {
    // The numbers are right either way, so show them without the AI's words.
    if (error instanceof AppError && ["ai_off", "ai_limit", "ai_unavailable", "ai_unreadable"].includes(error.code)) return answer;
    throw error;
  }
}

/** The ready-made questions: the same lookups, chosen by us and not by the AI. */
export async function answerReady(ctx: AskContext, question: string, lookups: readonly Lookup[]): Promise<Answer> {
  ctx.onPlan?.({ lookups, reading: null });
  return (await collect(ctx, await blankAnswer(ctx, question), lookups, null)).answer;
}

const plainText = (text: string): Part => ({ kind: "text", text, source: null });

async function blankAnswer({ db, now }: AskContext, question: string): Promise<Answer> {
  return { kind: "plain", question, lines: [], notes: [], table: null, sources: [], next: null, askedAt: now.toISOString(), sample: await sampleLoaded(db) };
}
export const sampleLoaded = async (db: Db): Promise<boolean> => (await db.select({ id: sources.id }).from(sources).where(eq(sources.route, "sample")).limit(1)).length > 0;

/** Runs the lookups. The answer it gives is already complete, only without prose. */
async function collect(ctx: AskContext, blank: Answer, lookups: readonly Lookup[], missing: Missing | null, known: readonly Found[] = []): Promise<{ answer: Answer; gathered: Gathered | null }> {
  const chosen = joinLookups(ctx, lookups.slice(0, MAX_LOOKUPS));
  const inner = { env: ctx.env, db: ctx.db, workspace: ctx.workspace, now: ctx.now, role: ctx.role, doors: ctx.doors ?? realDoors, ownNames: manyTimes(ctx, chosen), withoutCrmText: ctx.withoutCrmText };
  const found: Found[] = [...known];
  for (const lookup of chosen) found.push(await look(inner, lookup));
  const gathered = gather(found);
  const pages = [...gathered.sources.values()].some((source) => source.link) ? await inner.doors.openPages(ctx.db, ctx.role) : [];
  gathered.sources = new Map([...gathered.sources].map(([id, source]) => [id, withoutClosed(pages, [source])[0]!]));
  const gaps = found.flatMap((item) => (item.missing ? [item.missing] : []));
  const { facts, quotes, changes } = gathered.packet;
  if (Object.keys(facts).length + Object.keys(quotes).length + Object.keys(changes).length === 0) {
    const gap = gaps[0] ?? { what: NOT_FOUND, next: MISSING_TEXT[missing ?? "other"] };
    return { answer: { ...blank, kind: "not_found", lines: [[plainText(gap.what)]], next: gap.next, notes: gathered.notes }, gathered: null };
  }
  // Part of the question had no answer. Say so next to the part that did.
  const notes = [...gathered.notes, ...gaps.map((gap) => `${gap.what} ${gap.next}`), ...(missing ? [`Part of that isn't here. ${MISSING_TEXT[missing]}`] : [])];
  const lines = [
    // "… the week before: up 17", and not "up: 17" or "up, in percent: 47%": people also hear these lines.
    ...Object.entries(facts).map(([id, fact]) => { const way = /^(.*: (?:up|down))(?:, in percent)?$/.exec(fact.label); return way ? `${way[1]} {{${id}}}` : `${fact.label}: {{${id}}}`; }),
    ...Object.entries(quotes).map(([id, quote]) => `${quote.company}: {{${id}}}`),
    ...Object.keys(changes).map((id) => `{{${id}}}`),
  ];
  return { answer: withLines({ ...blank, notes, table: gathered.table }, "plain", lines, gathered), gathered };
}

/** Fills in the sentences and lists the sources they point at, in order. */
function withLines(answer: Answer, kind: "answer" | "plain", sentences: readonly string[], { packet, from, sources: known, textFacts }: Gathered): Answer {
  const lines = sentences.map((sentence) => {
    // In a plain line the label is ours and can hold anything, even braces, so only the last ID counts.
    const cut = kind === "plain" ? sentence.lastIndexOf("{{") : 0;
    const pieces = fill(sentence.slice(cut), packet).map((piece): Part => (piece.kind === "text" ? plainText(piece.text) : { kind: textFacts.has(piece.id) ? "fact" : piece.kind, text: piece.text, source: from.get(piece.id)! }));
    return cut > 0 ? [plainText(sentence.slice(0, cut)), ...pieces] : pieces;
  });
  const used = new Set(lines.flat().map((part) => part.source).filter((id) => id !== null));
  return { ...answer, kind, lines, sources: [...known].filter(([id]) => used.has(id)).map(([id, source]) => ({ id, ...source })) };
}

/** Who writes, and how. Ask does unless someone else says so. */
export type Writer = { job: "ask.write" | "automations.write"; module: string; instruction: (sources: Gathered["sources"]) => Promise<string> };
const askWriter = (db: Db): Writer => ({ job: "ask.write", module: MODULE, instruction: async (sources) => `${await recipeOf(db, MODULE)}\n${WRITE_RULES}${[...sources.values()].some((source) => source.crm) ? CRM_WRITE : ""}` });

/**
 * For a routine: lookups that were chosen before, and then the same way as in Ask. Code counts, the AI writes around the IDs, the
 * verifier checks, and code fills in. `known` is what set it off. Without the AI's words it is what code found, line by line.
 */
export async function answerTask(ctx: AskContext, task: string, lookups: readonly Lookup[], known: readonly Found[], missing: Missing | null, writer: Writer): Promise<Answer> {
  const blank = await blankAnswer(ctx, task);
  const { answer, gathered } = await collect(ctx, blank, lookups, missing, known);
  if (!gathered) return answer;
  try {
    const lines = await write(ctx, ctx.ask ?? askModel, task, gathered, writer);
    if (Array.isArray(lines)) return withLines(answer, "answer", lines, gathered);
    return { ...blank, kind: "not_found", lines: [[plainText(NOT_FOUND)]], next: MISSING_TEXT[lines.missing ?? "other"], notes: answer.notes };
  } catch (error) {
    if (error instanceof AppError && ["ai_off", "ai_limit", "ai_unavailable", "ai_unreadable"].includes(error.code)) return answer;
    throw error;
  }
}

/** Sentences, or what is missing if the AI finds that these rows are about something else than the question. */
async function write(ctx: AskContext, ask: AskModel, question: string, { packet, grades, notes, sources, from, textFacts }: Gathered, writer = askWriter(ctx.db)): Promise<string[] | { missing: Missing | null }> {
  const material = {
    question,
    packet: {
      facts: Object.fromEntries(Object.entries(packet.facts).map(([id, fact]) => [id, { label: fact.label, value: fact.shown, ...(fact.direction && { moved: fact.direction }) }])),
      quotes: Object.fromEntries(Object.entries(packet.quotes).map(([id, { company, text }]) => [id, { company, text }])),
      changes: Object.fromEntries(Object.entries(packet.changes).map(([id, { on, title }]) => [id, { on, title }])),
    },
    meanings: Object.fromEntries(Object.entries(packet.facts).flatMap(([id, fact]) => { const source = sources.get(from.get(id)!); return source?.kind === "number" && source.detail && !textFacts.has(id) ? [[fact.label.split(/ from |, /)[0]!, source.detail]] : []; })),
    // The person sees these under the answer, so there is no need to repeat them.
    shown_below: notes,
  };
  const schema = z.object({ answered: z.enum(["all", "part", "none"]), missing: z.enum(MISSING).nullable(), sentences: z.array(z.string().max(600)).max(6) }).superRefine(async ({ answered, sentences }, check) => {
    if (answered === "none") return;
    if (sentences.length === 0) check.addIssue({ code: "custom", path: ["sentences"], message: "Write at least one sentence." });
    const knownNames = await namesIn(ctx.db, sentences.join("\n"));
    const said = new Set<string>();
    sentences.forEach((sentence, i) => {
      for (const { why } of verify(sentence, packet, { grades, knownNames, everySentenceCites: true, earlier: [...said] })) check.addIssue({ code: "custom", path: ["sentences", i], message: why });
      for (const ids of sentencesOf(sentence).map(idsIn)) {
        if (ids.length > 0 && ids.every((id) => said.has(id))) check.addIssue({ code: "custom", path: ["sentences", i], message: "It only repeats what was already said. Leave it out." });
        for (const id of ids) said.add(id);
      }
      const borrowed = borrowedWords(question, sentence, packet, material.meanings);
      if (borrowed.length > 0) check.addIssue({ code: "custom", path: ["sentences", i], message: `The question says "${borrowed.join('", "')}", but the packet doesn't. If it has nothing about that, "answered" is "none". Otherwise use the packet's words.` });
    });
    if (sentences.flatMap(idsIn).length > 30) check.addIssue({ code: "custom", message: "That is too much. Pick what answers the question." });
  });
  const written = await ask({ env: ctx.env, db: ctx.db, now: ctx.now, timeoutMs: ctx.timeoutMs }, { job: writer.job, module: writer.module, instruction: await writer.instruction(sources), material, schema });
  return written.answered === "none" ? { missing: written.missing } : written.sentences;
}

/** The owner's edited copy wins. The rules that keep answers honest aren't part of it. */
export async function recipeOf(db: Db, name: string): Promise<string> {
  const [row] = await db.select({ recipe: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, name)).limit(1);
  return row?.recipe ?? modules.find((module) => module.manifest.name === name)!.recipe;
}

/** Names from the database that appear in a text, whatever their capitals. */
export async function namesIn(db: Db, text: string): Promise<string[]> {
  const lower = text.toLowerCase();
  const [firms, persons] = await db.batch([
    db.selectDistinct({ name: companies.name }).from(companies).where(sql`length(${companies.name}) >= 3 AND instr(${lower}, lower(${companies.name})) > 0`).limit(50),
    db.selectDistinct({ name: people.name }).from(people).where(sql`length(${people.name}) >= 5 AND instr(${lower}, lower(${people.name})) > 0`).limit(50),
  ]);
  return [...firms, ...persons].flatMap((row) => (row.name ? [row.name] : []));
}
