// Ten automations in plain words: five clear rules, three routines and two that
// leave something open. Checked is what the page would open with, after code
// looked everything up. The three routines are then run once on the sample
// company, which tries the other two questions that the AI gets.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../sample/load.ts";
import { askModel, type AskModel } from "../src/ai/index.ts";
import { automations, automationRuns, outputs, user, workspace } from "../src/db/schema.ts";
import { openDb } from "../src/db/index.ts";
import { fit, readWords, type Lists, type SaidForm } from "../src/automations/say.ts";
import { routineColumns } from "../src/automations/routine.ts";
import { runByHand } from "../src/automations/routine-run.ts";
import type { Routine, Understood } from "../src/core/api/routines.ts";
import { openRecorder } from "./recorder.ts";

const NOW = new Date("2026-12-29T15:00:00Z");
const LISTS: Lists = {
  stages: [{ id: "s1", name: "Demo", pipeline: "New business" }, { id: "s2", name: "Contract", pipeline: "New business" }], pipelines: [{ id: "p1", name: "New business" }], owners: [{ id: "o1", name: "Maya Okafor" }], people: [{ id: "u1", name: "Maya Okafor" }, { id: "u2", name: "Dev Kowalczyk" }],
  tools: [{ id: "hubspot", name: "HubSpot" }], sources: ["Referral", "Website"], industries: ["Clinics"], app: true,
};
type One = { id: string; text: string; form: Partial<SaidForm>; want: object; /** For a routine: what the AI would look up. */ plan?: object[] };
const note = (more: Partial<SaidForm["steps"][number]>): SaidForm["steps"][number] => ({ do: "note", later_days: null, where: null, name: null, role: null, ...more });
const CHAT = { to: "chat" };
const CASES: One[] = [
  { id: "A1", text: "When a deal over $10,000 has had no contact for two weeks, tell its owner. If it's still quiet a week later, tell the team.",
    form: { title: "Large deals gone quiet", when: "deal_quiet", days: 14, only: [{ about: "amount_from", name: null, number: 10_000 }], steps: [note({ where: "its_owner" }), note({ where: "team_chat", later_days: 7 })] },
    want: { kind: "rule", open: [], rule: { when: "deal_quiet", days: 14, only: [{ about: "amount_from", value: 10_000 }], steps: [{ do: "note", after: null, to: { to: "owner" } }, { do: "note", after: 7, to: CHAT }] } } },
  { id: "A2", text: "post in our team chat whenever we win a deal",
    form: { title: "Won deals", when: "deal_moved", move: "won", steps: [note({ where: "team_chat" })] },
    want: { kind: "rule", open: [], rule: { when: "deal_moved", move: "won", only: [], steps: [{ do: "note", to: CHAT }] } } },
  { id: "A3", text: "Let Dev know when a deal in the Contract stage has its close date pushed back",
    form: { title: "Contract deals pushed back", when: "deal_pushed", only: [{ about: "stage", name: "Contract", number: null }], steps: [note({ where: "person", name: "Dev" })] },
    want: { kind: "rule", open: [], rule: { when: "deal_pushed", only: [{ about: "stage", is: "s2" }], steps: [{ do: "note", to: { to: "person", id: "u2" } }] } } },
  { id: "A4", text: "If one of our tools fails to sync, send every owner of the workspace a message.",
    form: { title: "A tool fails to sync", when: "sync_failed", steps: [note({ where: "everyone_with_role", role: "owner" })] },
    want: { kind: "rule", open: [], rule: { when: "sync_failed", steps: [{ do: "note", to: { to: "role", role: "owner" } }] } } },
  { id: "A5", text: "When a competitor is mentioned on an open deal for the first time, tell the owner of the deal and ask the team what we should do.",
    form: { title: "Competitor on an open deal", when: "competitor_named", steps: [note({ where: "its_owner" }), note({ do: "question" })] },
    want: { kind: "rule", open: [], rule: { when: "competitor_named", steps: [{ do: "note", to: { to: "owner" } }, { do: "question" }] } } },
  { id: "A6", text: "Every Monday at 9 AM, write how many leads came in last week compared with the week before, and send it to me.",
    form: { kind: "routine", title: "Leads each Monday", when: "set_time", weekdays: [1], clock: "09:00", steps: [note({ where: "person", name: "me" })], reads: ["numbers"] },
    want: { kind: "routine", open: [], routine: { when: "set_time", at: { weekdays: [1], clock: "09:00" }, reads: expect.arrayContaining(["numbers"]), to: { to: "person", id: "u1" } } },
    plan: [{ kind: "metric", metric: "leads", period: "last_week", compare: "before" }] },
  { id: "A7", text: "On Fridays at 3pm sum up what customers said about our prices on calls in the last four weeks, and keep it as a draft here.",
    form: { kind: "routine", title: "Prices on calls", when: "set_time", weekdays: [5], clock: "15:00", steps: [note({ where: "draft_here" })], reads: ["quotes"] },
    want: { kind: "routine", open: [], routine: { at: { weekdays: [5], clock: "15:00" }, reads: expect.arrayContaining(["quotes"]), to: { to: "draft" } } },
    plan: [{ kind: "words", words: ["price", "cost"], topic: "price", period: "last_4_weeks" }] },
  { id: "A8", text: "After HubSpot was synced, write what changed in our pipeline this month and post it in our team chat.",
    form: { kind: "routine", title: "Pipeline after each sync", when: "after_sync", tool: "HubSpot", steps: [note({ where: "team_chat" })], reads: ["pipeline"] },
    want: { kind: "routine", open: [], routine: { when: "after_sync", tool: "hubspot", reads: expect.arrayContaining(["pipeline"]), to: CHAT } },
    plan: [{ kind: "bridge", period: "this_month" }] },
  { id: "A9", text: "Warn someone when a deal looks bad.", form: { kind: "unclear", title: "Bad deals", when: null, steps: [] }, want: { kind: "question" } },
  { id: "A10", text: "When a deal is quiet for 10 days, tell #enterprise-sales.", form: { title: "Quiet deals", when: "deal_quiet", days: 10, steps: [note({ where: "channel", name: "enterprise-sales" })] },
    want: { kind: "rule", open: [expect.stringContaining("enterprise-sales")], rule: { when: "deal_quiet", days: 10, steps: [{ do: "note", to: CHAT }] } } },
];
const EMPTY: SaidForm = { kind: "rule", title: "", when: null, days: null, move: null, weekdays: [], clock: null, tool: null, only: [], steps: [], reads: [] };
const LOOKUP = { kind: "metric", metric: null, period: null, from: null, to: null, compare: null, part: null, weeks: null, words: null, topic: null, text: null, fact_type: null };

test("automations in plain words", { timeout: 3_600_000 }, async () => {
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: "America/New_York" });
  await db.insert(user).values({ id: "u1", name: "Maya Okafor", email: "maya@quillmere.example", role: "editor" });
  await loadSample(env, { timeZone: "America/New_York" }, NOW);
  const [space] = await db.select().from(workspace);
  const of = (id: string) => CASES.find((one) => one.id === id.replace("-run", ""))!;
  const byHand = (id: string, body: { messages: { content: string }[] }) => {
    const one = of(id), material = JSON.parse(body.messages[1]!.content.split("\n")[1]!);
    const facts = Object.keys(material.packet?.facts ?? {}), quotes = Object.keys(material.packet?.quotes ?? {});
    const made = !id.endsWith("-run") ? { ...EMPTY, ...one.form }
      : !material.packet ? { refuse: null, missing: null, lookups: one.plan!.map((lookup) => ({ ...LOOKUP, ...lookup })) }
      : { answered: "all", missing: null, sentences: quotes.length > 0 ? [`A customer said {{${quotes[0]}}}.`] : facts.slice(0, 1).map((fact) => `It was {{${fact}}}.`) };
    return { choices: [{ message: { content: JSON.stringify(made) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } };
  };
  const { mode, recording, kind, run, report, lines, known } = await openRecorder("automations", byHand);
  const waits = (timeoutMs: number): AskModel => (ctx, request) => askModel({ ...ctx, timeoutMs }, request);
  const understood = await Promise.all(CASES.map((one) => run<string>(one, async (ai) => {
    const got: Understood = fit(await readWords({ env: ai.env, db, now: NOW }, waits(ai.timeoutMs), one.text), one.text, LISTS, "u1");
    let wrong: string[] = [];
    try { expect(got).toMatchObject(one.want); } catch { wrong = [`opened with ${JSON.stringify(got)}`]; }
    return { answer: got.kind, wrong };
  })));
  const written = await Promise.all(CASES.filter((one) => one.plan).map((one) => run<string>({ id: `${one.id}-run`, text: `Run once: ${one.text}` }, async (ai) => {
    const { routine } = one.want as { routine: Partial<Routine> }, read = (one.form.reads ?? []) as Routine["reads"];
    const whole: Routine = { title: one.form.title!, instruction: one.text, when: "set_time", days: null, move: null, at: { weekdays: [1], clock: "09:00" }, tool: null, only: [], names: false, limit: 5, anytime: false, ...routine, reads: read, to: { to: "draft" } };
    await db.insert(automations).values({ id: one.id, ...routineColumns({ ...whole, when: "set_time", at: { weekdays: [1], clock: "09:00" }, tool: null }, "https://hub.example", "USD"), createdBy: "u1", enabled: false });
    const [row] = await db.select().from(automations).where(eq(automations.id, one.id));
    const id = await runByHand({ env: ai.env, db, now: NOW, workspace: space!, ask: waits(ai.timeoutMs) }, row!, whole, `eval-${one.id}`, null, db.select().from(workspace));
    const [done] = await db.select({ code: automationRuns.errorCode, body: outputs.bodyJson }).from(automationRuns).leftJoin(outputs, eq(outputs.id, automationRuns.outputId)).where(eq(automationRuns.id, id));
    const body = done!.body as { kind: string; lines: { text: string }[][] } | null;
    // "plain" are the lines that code gives when the AI's own didn't pass.
    return { answer: body?.lines.map((line) => line.map(({ text }) => text).join("")).join(" ") ?? null, wrong: done!.code ? [`ended with ${done!.code}`] : body?.kind !== "answer" ? [`came back as "${body?.kind}"`] : [] };
  })));
  const results = [...understood, ...written];
  const right = results.filter(({ wrong }) => wrong?.length === 0).length, waiting = results.filter(({ wrong }) => wrong === null).length;
  await report(results, [
    `Answers used: ${kind}.`, "", ...lines(results), "", ...results.flatMap(({ question, answer }) => (answer ? [`${question.id}: ${answer}`] : [])), "",
    `${right} of ${results.length} right${waiting > 0 ? `, ${waiting} waiting for an answer from the AI` : ""}.`,
    ...(mode !== "live" && !recording ? ["With hand-made answers, this score is no measure of the AI."] : []),
  ].join("\n"));
  expect(results.filter(({ wrong, question }) => wrong && wrong.length > 0 && !known.has(question.id)).map(({ question, wrong }) => [question.id, wrong])).toEqual([]);
});
