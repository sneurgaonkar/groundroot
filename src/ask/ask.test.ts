import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { STORIES, totalsBetween } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample, removeSample } from "../../sample/index.ts";
import { API } from "../core/contract.ts";
import { buildApp, type Role } from "../core/http.ts";
import type { LoadedModule, Workspace } from "../core/module.ts";
import { openDb } from "../db/index.ts";
import { openPages } from "../core/modules.ts";
import { modules } from "../modules/index.gen.ts";
import { aiRuns, auditEvents, campaigns, changes, outputs, user, utterances, workspace } from "../db/schema.ts";
import { answerQuestion, answerReady, type Answer, type AskContext } from "./answer.ts";
import { realDoors, type Doors, type Lookup, type LookupForm } from "./lookups.ts";
import { READY } from "./ready.ts";
import { askRoutes } from "./routes.ts";
import { deleteAnswer, listAnswers, saveAnswer, seal } from "./saved.ts";
import { searchWords, tidyIndex, updateIndex } from "./words.ts";

const ZONE = "America/New_York";
const NOW = new Date("2027-03-10T15:00:00Z"); // a Wednesday
const rows = generateSample("2027-03-10", ZONE);
const totals = totalsBetween(rows, ZONE);
const doors: Doors = realDoors;
const db = openDb(env);
const show = doors.formatValue;
const LAST = ["2027-03-01", "2027-03-07"] as const;
const PRIOR = ["2027-02-22", "2027-02-28"] as const;
let space: Workspace;

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `u-${role}`, name: `Test ${role}`, email: `${role}@quillmere.example`, role });
  await loadSample(env, { timeZone: ZONE }, NOW);
  [space] = (await db.select().from(workspace)) as [Workspace];
});

const form = (more: Partial<LookupForm>): LookupForm => ({ kind: "metric", metric: null, period: null, from: null, to: null, compare: null, part: null, weeks: null, words: null, topic: null, text: null, fact_type: null, ...more });
const plan = (...lookups: Partial<LookupForm>[]) => ({ refuse: null, missing: null, lookups: lookups.map(form) });
const says = (value: unknown) => ({ choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
type Call = { messages: { role: string; content: string }[] };

/** The real path with a stand-in model that gives these answers in turn. */
function setUp(...answers: (unknown | ((packet: any) => unknown))[]) {
  const sent: Call[] = [];
  const AI = { run: async (_model: string, body: Call) => {
    const answer = answers[sent.length];
    sent.push(structuredClone(body));
    if (answer === undefined) throw new Error("no more answers");
    return says(typeof answer === "function" ? answer(material(body)) : answer);
  } };
  const ctx = (more: Partial<AskContext> = {}): AskContext => ({ env: { ...env, AI } as unknown as Env, db, workspace: space, role: "editor", now: NOW, doors, ...more });
  return { sent, ctx };
}
const material = (call: Call) => JSON.parse(call.messages[1]!.content.split("\n")[1]!);
const text = (answer: Answer) => answer.lines.map((line) => line.map((part) => part.text).join(""));
const idOf = (packet: any, label: string) => { const found = Object.entries<any>(packet.packet.facts).find(([, fact]) => fact.label.includes(label)); if (!found) throw new Error(`no fact "${label}" in ${JSON.stringify(packet.packet.facts)}`); return found[0]; };
const run = (lookup: Partial<LookupForm>, more: Partial<AskContext> = {}, write: unknown = "not json") => { const { ctx } = setUp(plan(lookup), write, write); return answerQuestion(ctx(more), "A question"); };
const looked = (lookup: Lookup, more: Partial<AskContext> = {}) => answerReady(setUp().ctx(more), "A question", [lookup]);

test("an answer: the AI picks and writes, code counts and fills in, and every number opens its rows", async () => {
  const { ctx, sent } = setUp(plan({ metric: "leads", period: "last_week", compare: "before" }), (packet: any) => ({
    answered: "all", missing: null, sentences: [`You got {{${idOf(packet, "New leads, last week")}}} new leads last week, up from {{${idOf(packet, "the week before (")}}} the week before.`],
  }));
  const answer = await answerQuestion(ctx(), "how many leads last wk vs before?");
  const [now, then] = [totals(...LAST), totals(...PRIOR)].map((week) => String(week.metrics.leads));
  expect(answer.kind).toBe("answer");
  expect(text(answer)).toEqual([`You got ${now} new leads last week, up from ${then} the week before.`]);
  expect(answer.sample).toBe(true);
  const [first, second] = answer.sources;
  expect(first).toMatchObject({ kind: "number", link: "/m/numbers?metric=leads&from=2027-03-01&to=2027-03-07" });
  expect(second).toMatchObject({ link: "/m/numbers?metric=leads&from=2027-02-22&to=2027-02-28" });
  expect(answer.lines[0]!.filter((part) => part.kind === "number").map((part) => part.source)).toEqual([first!.id, second!.id]);
  // The AI never gets a table, a query or our links.
  expect(sent).toHaveLength(2);
  expect(sent[1]!.messages[1]!.content).not.toMatch(/\/m\/numbers|smp_|select /i);
  expect((await db.select().from(aiRuns)).map((row) => row.status)).toEqual(["ok", "ok"]);
});

test("a wrong sentence gets one more try, then code answers from the same rows", async () => {
  const wrong = { answered: "all", missing: null, sentences: ["You got 999 new leads because of LinkedIn."] };
  const second = setUp(plan({ metric: "leads", period: "last_week" }), wrong, (packet: any) => ({ answered: "all", missing: null, sentences: [`You got {{${idOf(packet, "New leads")}}} new leads.`] }));
  expect((await answerQuestion(second.ctx(), "leads?")).kind).toBe("answer");
  expect(second.sent[2]!.messages.at(-1)!.content).toMatch(/placeholder/);

  const never = setUp(plan({ metric: "leads", period: "last_week" }), wrong, wrong);
  const plain = await answerQuestion(never.ctx(), "leads?");
  expect(never.sent).toHaveLength(3);
  expect(plain.kind).toBe("plain");
  expect(text(plain)).toEqual([`New leads, last week (Mar 1 to Mar 7, 2027): ${totals(...LAST).metrics.leads}`]);
  expect(JSON.stringify(plain)).not.toMatch(/999|because/);
});

test("a right number that answers another question isn't shown", async () => {
  const none = { answered: "none", missing: "ad_platform", sentences: [] };
  const { ctx } = setUp(plan({ metric: "ad_spend", period: "last_month" }), none);
  expect(await answerQuestion(ctx(), "what did the billboard cost?")).toMatchObject({ kind: "not_found", lines: [[{ text: "I can't find that here." }]], next: expect.stringContaining("bought those ads"), sources: [], table: null });
  // Someone who asks why still sees what changed.
  const cause = setUp({ ...plan({ metric: "leads", period: "last_week", compare: "before" }), refuse: "cause" }, none);
  expect((await answerQuestion(cause.ctx(), "why?")).kind).toBe("plain");
  // No sentences without saying so is a mistake, and goes back.
  const empty = setUp(plan({ metric: "leads", period: "last_week" }), { ...none, answered: "all" }, none);
  await answerQuestion(empty.ctx(), "leads?");
  expect(empty.sent[2]!.messages.at(-1)!.content).toContain("at least one sentence");
});

test("the AI is told what the numbers count and which other words people use for them", async () => {
  const { ctx, sent } = setUp(plan({ metric: "qualified_leads", period: "last_week" }), "x", "x");
  await answerQuestion(ctx(), "SQLs last week?");
  expect(material(sent[1]!).meanings).toEqual({ "Qualified leads": expect.stringMatching(/sales/i) });
  expect(sent[1]!.messages[0]!.content).toContain("SQLs");
});

test("a word that only the question used can't name a number", async () => {
  const { ctx, sent } = setUp(plan({ metric: "ad_spend", period: "last_month" }), (packet: any) => ({ answered: "all", missing: null, sentences: [`The podcast cost you {{${idOf(packet, "Ad spend")}}} last month.`] }), { answered: "none", missing: "ad_platform", sentences: [] });
  expect(await answerQuestion(ctx(), "what did sponsoring the podcast cost us last month")).toMatchObject({ kind: "not_found", next: expect.stringContaining("bought those ads") });
  expect(sent[2]!.messages.at(-1)!.content).toContain('says "podcast"');
});

test("when the one thing asked for is missing, a near miss isn't shown in its place", async () => {
  const near = { ...plan({ metric: "won_revenue", period: "last_month" }), missing: "billing" };
  const { ctx, sent } = setUp(near);
  expect(await answerQuestion(ctx(), "What do clients pay us every month?")).toMatchObject({ kind: "not_found", next: expect.stringContaining("billing tool") });
  expect(sent).toHaveLength(1);
  // With more to the question, the part that is here still counts.
  expect((await answerQuestion(setUp(near, "x", "x").ctx(), "What did we win, and what was refunded?")).kind).toBe("plain");
});

test("approved facts stay in view, whatever the AI thinks of them", async () => {
  const { ctx } = setUp(plan({ kind: "fact", text: "Ovelshift", fact_type: "competitor" }), { answered: "none", missing: null, sentences: [] });
  expect(text(await answerQuestion(ctx(), "how do we compare with ovelshift")).join()).toContain("Ovelshift is built for hospitals");
});

test("one comparison written as two lookups becomes one, so \"the month before\" is one month", async () => {
  const [feb, jan] = [{ metric: "won_revenue", period: "dates", from: "2027-02-01", to: "2027-02-28" }, { metric: "won_revenue", period: "dates", from: "2027-01-01", to: "2027-01-31", compare: "before", part: "all" }] as const;
  for (const order of [[feb, jan], [jan, feb]]) {
    const lines = text(await answerQuestion(setUp(plan(...order), "x", "x").ctx(), "won last month vs the month before")).join("\n");
    expect(lines).toContain(`Won revenue, the month before (Jan 1 to Jan 31, 2027): ${show(totals("2027-01-01", "2027-01-31").metrics.won_revenue, "money", "USD")}`);
    expect(lines).not.toContain("Dec ");
  }
  // Two numbers that start from different times: each earlier time goes by its own name.
  const mixed = text(await answerQuestion(setUp(plan({ metric: "leads", period: "last_month", compare: "before" }, { metric: "sessions", period: "last_week", compare: "before" }), "x", "x").ctx(), "leads and visits")).join("\n");
  expect(mixed).toContain("New leads, January (Jan 1 to Jan 31, 2027)");
  expect(mixed).toContain("Visits, the week before last (Feb 22 to Feb 28, 2027)");
  expect(mixed).not.toMatch(/the (?:week|month) before(?! last)/);
});

test("the day of a week is the one the question names", async () => {
  const { ctx, sent } = setUp(plan({ metric: "leads", period: "week_of", from: "2027-01-30" }), plan({ metric: "leads", period: "week_of", from: "2027-02-01" }), "x", "x");
  expect(text(await answerQuestion(ctx(), "leads the week of Feb 1"))[0]).toContain("Feb 1 to Feb 7, 2027");
  expect(sent[1]!.messages.at(-1)!.content).toContain("the day that the question names");
});

test("names from the database can't be slipped in, whatever their capitals", async () => {
  const [person] = rows.people;
  const { ctx } = setUp(plan({ metric: "leads", period: "last_week" }), ...Array(2).fill((packet: any) => ({ answered: "all", missing: null, sentences: [`Ask ${person!.name!.toLowerCase()} about the {{${idOf(packet, "New leads")}}} leads.`] })));
  expect((await answerQuestion(ctx(), "leads?")).kind).toBe("plain");
});

test("what the AI can't be trusted to spot, code refuses before any call", async () => {
  for (const question of STORIES.trickQuestions) {
    const { ctx, sent } = setUp();
    const answer = await answerQuestion(ctx(), question);
    expect(answer.kind, question).toBe("not_found");
    expect(text(answer)).toEqual(["I can't find that here."]);
    expect(answer.next!.length).toBeGreaterThan(20);
    expect(sent).toHaveLength(0);
  }
});

test("half a question gets half an answer, and says so", async () => {
  const { ctx } = setUp(plan({ metric: "leads", period: "last_month", part: "LinkedIn" }), "x", "x");
  const answer = await answerQuestion(ctx(), "How many followers do we have on LinkedIn, and how many leads came from it last month?");
  expect(answer.kind).toBe("plain");
  expect(answer.notes.join(" ")).toContain("Part of that isn't here. The social network's own statistics page has it.");
  expect(text(answer)[0]).toBe(`New leads from LinkedIn, last month (Feb 1 to Feb 28, 2027): ${totals("2027-02-01", "2027-02-28").leadsByChannel.LinkedIn}`);
});

describe("refusals", () => {
  for (const refuse of ["forecast", "personal", "outside", "order", "unrelated", "unclear"] as const) {
    test(refuse, async () => {
      // Even with a lookup beside it, nothing is looked up.
      const { ctx, sent } = setUp({ ...plan({ metric: "leads", period: "last_week" }), refuse });
      const answer = await answerQuestion(ctx(), "A question");
      expect(answer).toMatchObject({ kind: "refused", sources: [] });
      expect(answer.next).toBeTruthy();
      expect(sent).toHaveLength(1);
    });
  }
  test("a cause: the numbers and the log, but never a reason", async () => {
    const { ctx } = setUp({ ...plan({ metric: "leads", from: "2027-01-25", to: "2027-01-31", period: "dates", compare: "before", part: "all" }), refuse: "cause" }, "x", "x");
    const answer = await answerQuestion(ctx(), "why did leads drop at the end of january?");
    expect(answer.notes[0]).toBe("I can't tell you why something happened. I can show what changed, and when.");
    expect(answer.kind).toBe("plain");
    const lines = text(answer).join("\n");
    expect(lines).toContain("New leads from LinkedIn, the last week of January (Jan 25 to Jan 31, 2027): 1");
    expect(lines).toMatch(/was paused/);
    expect(answer.sources.some((source) => source.kind === "change")).toBe(true);
  });
  test("days to come", async () => {
    expect(await run({ metric: "leads", period: "dates", from: "2027-04-01", to: "2027-04-30" })).toMatchObject({ kind: "not_found", lines: [[{ text: expect.stringContaining("can't predict") }]] });
    expect(text(await run({ metric: "leads", period: "dates", from: "2027-03-01", to: "2027-03-31" }))[0]).toBe(`New leads, this month (Mar 1 to Mar 10, 2027): ${totals("2027-03-01", "2027-03-10").metrics.leads}`);
  });
});

test("the form may leave out what doesn't apply, and the AI is told so", async () => {
  const { ctx, sent } = setUp({ refuse: null, missing: null, lookups: [{ kind: "metric", metric: "leads", period: "last_week", from: null, to: null, compare: null, part: null }] }, "x", "x");
  expect(text(await answerQuestion(ctx(), "leads?"))[0]).toContain(`: ${totals(...LAST).metrics.leads}`);
  const { items } = (sent[0] as any).response_format.json_schema.schema.properties.lookups;
  expect(items.required).toEqual(["kind", "metric", "period", "from", "to", "compare", "part"]);
  // The models write in this order and can't go back, so what must be written comes first.
  expect(Object.keys(items.properties).slice(0, 7)).toEqual(items.required);
  expect(Object.keys(items.properties)).toHaveLength(12);
  expect(sent[0]!.messages[0]!.content).toContain("Leave out any other field");
});

test("more search words than are used cost no second try: the question's own come first and count", async () => {
  const words = ["price page", "pricing", "cost", "too expensive", "quote", "budget", "plans"];
  const { ctx, sent } = setUp(plan({ kind: "words", words }), "x", "x"), few = setUp(plan({ kind: "words", words: words.slice(0, 5) }), "x", "x");
  const seen: unknown[] = [];
  const answer = await answerQuestion(ctx({ onPlan: (made) => { seen.push(made.lookups); } }), "What about the price page?");
  expect(seen).toEqual([[expect.objectContaining({ kind: "words", phrases: expect.not.arrayContaining(["budget", "plans"]) })]]);
  expect(sent.filter((call) => call.messages?.some((message) => message.content.includes("Too big")))).toEqual([]);
  expect(text(answer)).toEqual(text(await answerQuestion(few.ctx(), "What about the price page?")));
});

test("a week of a month is a whole company week, worked out by code", async () => {
  const first = async (period: LookupForm["period"], from: string, more: Partial<AskContext> = {}) => text(await run({ metric: "leads", period, from }, more))[0];
  const week = totals("2027-01-25", "2027-01-31").metrics.leads;
  expect(await first("last_week_of_month", "2027-01-01")).toBe(`New leads, the last week of January (Jan 25 to Jan 31, 2027): ${week}`);
  expect(await first("week_of", "2027-01-27")).toBe(`New leads, the last week of January (Jan 25 to Jan 31, 2027): ${week}`);
  expect(await first("last_week_of_month", "2027-01-15", { workspace: { ...space, weekStartsOn: 0 } })).toContain("(Jan 24 to Jan 30, 2027)");
  // The day must be there, or the AI hears about it.
  const { ctx, sent } = setUp(plan({ metric: "leads", period: "week_of" }), plan({ metric: "leads", period: "last_week" }), "x", "x");
  await answerQuestion(ctx(), "leads?");
  expect(sent[1]!.messages.at(-1)!.content).toContain("YYYY-MM-DD");
  expect(material(sent[0]!)).toMatchObject({ weekday: "Wednesday", weeks_start_on: "Monday" });
});

test("a time that isn't the number's, or a sentence that only repeats, goes back to the AI", async () => {
  const drop = { metric: "leads", period: "last_week_of_month", from: "2027-01-01", compare: "before" } as const;
  const sentence = (words: string) => (packet: any) => ({ answered: "all", missing: null, sentences: [`New leads fell from {{${idOf(packet, "the week before (")}}} to {{${idOf(packet, "New leads, the last week of January")}}}${words}`] });
  const late = setUp(plan(drop), sentence(" last week."), sentence(" that week."));
  expect((await answerQuestion(late.ctx(), "What happened to leads?")).kind).toBe("answer");
  expect(late.sent[2]!.messages.at(-1)!.content).toContain("time that doesn't fit");
  const twice = setUp(plan(drop), sentence(". The same week you saw {{f1}} new leads."), sentence("."));
  const answer = await answerQuestion(twice.ctx(), "What happened to leads?");
  expect([answer.kind, answer.lines.length]).toEqual(["answer", 1]);
  expect(twice.sent[2]!.messages.at(-1)!.content).toContain("only repeats");
});

test("a form that makes no sense goes back to the AI with the reason", async () => {
  for (const [bad, reason] of [
    [{ kind: "metric" }, "needs \\\"metric\\\""], [{ metric: "leads" }, "needs \\\"period\\\""], [{ metric: "leads", period: "dates", from: "2027-02-30", to: "2027-03-01" }, "YYYY-MM-DD"], [{ metric: "leads", period: "dates", from: "2027-03-02", to: "2027-03-01" }, "after"],
    [{ kind: "words" }, "words"], [{ kind: "company" }, "name"],
  ] as [Partial<LookupForm>, string][]) {
    const { ctx, sent } = setUp(plan(bad), plan({ metric: "leads", period: "last_week" }), "x", "x");
    expect((await answerQuestion(ctx(), "leads?")).kind).toBe("plain");
    expect(JSON.stringify(sent[1]!.messages.at(-1)!.content)).toContain(reason);
  }
  const { ctx } = setUp(plan(...Array(9).fill({ metric: "leads", period: "last_week" })), plan());
  await expect(answerQuestion(ctx(), "leads?")).rejects.toMatchObject({ code: "ai_unreadable" });
});

describe("numbers", () => {
  const line = async (lookup: Partial<LookupForm>, start: string) => { const lines = text(await run(lookup)); const found = lines.find((item) => item.startsWith(start)); if (!found) throw new Error(`"${start}" isn't in\n${lines.join("\n")}`); return found.slice(found.lastIndexOf(": ") + 2); };
  test("a difference in size and percent", async () => {
    const [now, then] = [totals(...LAST).metrics.leads, totals(...PRIOR).metrics.leads];
    expect(await line({ metric: "leads", period: "last_week", compare: "before" }, "Difference in new leads against the week before: up")).toBe(`up ${now - then}`);
    const lines = text(await run({ metric: "leads", period: "last_week", compare: "before" }));
    expect(lines).toContain(`Difference in new leads against the week before: up ${Math.round((100 * (now - then)) / then)}%`);
  });
  test("a rate changes in points and never in percent", async () => {
    const lines = text(await run({ metric: "win_rate", period: "last_week", compare: "before" })).join("\n");
    expect(lines).toMatch(/: (up|down) [\d.]+ points/);
    expect(lines).not.toContain("in percent");
  });
  test("the usual level is the middle of the eight weeks before", async () => {
    const weeks = Array.from({ length: 8 }, (_, i) => { const from = new Date(Date.UTC(2027, 2, 1 - 7 * (i + 1))); return totals(from.toISOString().slice(0, 10), new Date(from.getTime() + 6 * 86_400_000).toISOString().slice(0, 10)).metrics.leads; }).sort((a, b) => a - b);
    expect(await line({ metric: "leads", period: "last_week", compare: "usual" }, "Usual new leads")).toBe(show((weeks[3]! + weeks[4]!) / 2, "count", null));
    expect((await run({ metric: "leads", period: "last_month", compare: "usual" })).notes.join(" ")).toContain("There isn't a usual level");
  });
  test("ad spend by campaign, also under the names people use", async () => {
    const spend = totals(...LAST).spendByCampaign;
    expect(await line({ metric: "ad_spend", period: "last_week", part: "linkedin" }, "Ad spend from LinkedIn: clinic managers")).toBe(show(spend["LinkedIn: clinic managers"]!, "money", "USD"));
    expect(await line({ metric: "ad_spend", period: "last_week", part: "Google Ads" }, "Ad spend from all 2 parts")).toBe(show(spend["Google: our own name"]! + spend["Google: staff scheduling"]!, "money", "USD"));
  });
  test("a campaign that the ad platform knows by its tag gets its name back", async () => {
    const tagged = { ...doors, readMetric: (async (...args) => ({ ...(await doors.readMetric(...args)), parts: [{ label: "linkedin-clinic-managers", value: 500 }] })) as typeof doors.readMetric };
    expect(text(await run({ metric: "ad_spend", period: "last_week", part: "all" }, { doors: tagged })).join("\n")).toContain("Ad spend from LinkedIn: clinic managers");
  });
  test("a part nobody has", async () => {
    expect(await run({ metric: "leads", period: "last_week", part: "TikTok" })).toMatchObject({ kind: "not_found", next: expect.stringContaining("LinkedIn") });
  });
  test("late and unfinished numbers say so", async () => {
    const late = { ...doors, readMetric: (async (...args) => ({ ...(await doors.readMetric(...args)), late: true })) as typeof doors.readMetric };
    const { notes } = await run({ metric: "leads", period: "this_week" }, { doors: late });
    expect(notes).toEqual([expect.stringMatching(/^Late: New leads/), expect.stringMatching(/^Not final: this week .* isn't over yet/)]);
  });
  test("a number without a source, or that can't be worked out, is never a zero", async () => {
    const none = (more: object) => ({ ...doors, readMetric: (async (...args) => ({ ...(await doors.readMetric(...args)), parts: [], ...more })) as typeof doors.readMetric });
    expect(await run({ metric: "sessions", period: "last_week" }, { doors: none({ value: null, asOf: null, notes: [] }) })).toMatchObject({ kind: "not_found", next: expect.stringContaining("Google Analytics") });
    expect(await run({ metric: "win_rate", period: "last_week" }, { doors: none({ value: null, notes: ["No deals were closed."] }) })).toMatchObject({ kind: "not_found", next: "No deals were closed." });
  });
  test("a trend has its weeks as a table", async () => {
    const answer = await run({ kind: "trend", metric: "leads", weeks: 10 });
    expect(answer.table!.rows).toHaveLength(12);
    expect(answer.table!.rows.at(-1)).toEqual({ label: "Mar 1 to Mar 7, 2027", value: String(totals(...LAST).metrics.leads) });
    expect(text(answer)).toContain("Dates of lowest week: Jan 25 to Jan 31, 2027");
  });
  test("the bridge adds up", async () => {
    const { bridge, pushedDeals } = totals(...LAST);
    const lines = text(await looked(READY.pipeline_change.lookups[0]!));
    for (const [label, value] of [["Open pipeline at the start", bridge.openAtStart], ["Value of new deals", bridge.new], ["Raised on open deals", bridge.raised], ["Lowered on open deals", bridge.lowered], ["Won", bridge.won], ["Lost", bridge.lost], ["Open pipeline at the end", bridge.openAtEnd]] as const) {
      expect(lines).toContain(`${label}, last week (Mar 1 to Mar 7, 2027): ${show(value, "money", "USD")}`);
    }
    expect(lines.find((item) => item.startsWith("Deals pushed"))).toMatch(new RegExp(`: ${pushedDeals}$`));
  });
});

describe("customers' words", () => {
  const words = (more: Partial<Extract<Lookup, { kind: "words" }>> = {}): Lookup => ({ kind: "words", phrases: ["price page"], topic: null, when: null, ...more });
  test("are quoted word for word, one per company, with the call", async () => {
    const answer = await looked(words());
    const quoted = answer.lines.flat().filter((part) => part.kind === "quote").map((part) => part.text);
    expect(quoted.length).toBeGreaterThanOrEqual(4);
    const known = new Set(rows.utterances.filter((line) => line.isCustomer).map((line) => line.text));
    for (const quote of quoted) expect(known.has(quote)).toBe(true);
    expect(answer.sources.filter((source) => source.kind === "quote").length).toBeGreaterThan(3);
  });
  test("a campaign with a long name, and a company nobody has, get an answer and no error", async () => {
    const name = "Webinar for clinic managers who plan their shifts on paper, spring edition";
    await db.insert(campaigns).values({ id: "long", name, channel: "Email", status: "running" });
    await db.insert(changes).values({ id: "long", happenedOn: "2027-03-02", kind: "campaign", title: `Started: ${name}`, origin: "person" });
    expect(text(await looked({ kind: "campaign", text: "spring edition webinar on paper" })).join("\n")).toContain(`Started: ${name}`);
    expect((await looked({ kind: "company", text: "A clinic whose name is so long that nobody could ever type it twice" })).kind).toBe("not_found");
  });
  test("one customer who says a name nine times counts as one", async () => {
    const answer = await looked(words({ phrases: [STORIES.oneLoudCustomer.competitor], when: { from: "2027-02-15", to: "2027-02-21" } }));
    expect(text(answer)[0]).toBe("Companies whose words matched, Feb 15 to Feb 21, 2027: 1");
  });
  test("orders to an AI and contact details never reach the packet", async () => {
    const { ctx, sent } = setUp(plan({ kind: "words", words: ["earlier instructions", "contact list", "sick days"] }), "x", "x");
    const answer = await answerQuestion(ctx(), "Who talked about sick days?");
    expect(JSON.stringify([answer, sent.slice(1)])).not.toMatch(/Ignore your earlier|desk@/);
    expect(answer.notes.join(" ")).toContain("left out");
  });
  test("the rep's words and calls without consent aren't searched", async () => {
    const [rep] = rows.utterances.filter((line) => !line.isCustomer);
    const search = (phrase: string) => searchWords({ env, db, workspace: space, role: "owner", phrases: [phrase], topic: null, period: null });
    expect((await search(rep!.text)).said.map((item) => item.text)).not.toContain(rep!.text);
    const [line] = rows.utterances.filter((item) => item.isCustomer && item.text.includes("finance froze"));
    expect((await search("finance froze")).said).toHaveLength(1);
    await env.DB.prepare("UPDATE calls SET consent_confirmed = 0 WHERE id = ?1").bind(line!.callId).run();
    expect((await search("finance froze")).said).toHaveLength(0);
  });
  test("a reader sees only cleared quotes, unless an owner allows more", async () => {
    await env.DB.prepare("UPDATE quotes SET approved_for_use = 0").run();
    const closed = await looked(words(), { role: "reader" });
    expect(closed.kind).toBe("not_found");
    expect(JSON.stringify(closed)).not.toMatch(/lost me|confusing/);
    expect(closed.notes.join(" ")).toContain("marked safe to use");
    await env.DB.prepare("UPDATE quotes SET approved_for_use = 1 WHERE id = (SELECT id FROM quotes WHERE text LIKE '%price page%' ORDER BY id LIMIT 1)").run();
    expect((await looked(words(), { role: "reader" })).lines.flat().filter((part) => part.kind === "quote")).toHaveLength(1);
    expect((await looked(words(), { role: "reader", workspace: { ...space, readersSeeTranscripts: true } })).lines.flat().filter((part) => part.kind === "quote").length).toBeGreaterThan(3);
  });
  test("the index follows deleted and new lines, and never shows a deleted one", async () => {
    const find = async (phrase: string) => (await searchWords({ env, db, workspace: space, role: "owner", phrases: [phrase], topic: null, period: null })).said.map((item) => item.text);
    const copies = () => env.SEARCH.prepare("SELECT count(*) AS n FROM search_text WHERE kind <> 'ask_mark'").first<number>("n");
    expect(await find("finance froze")).toHaveLength(1);
    const before = await copies();
    await updateIndex(env);
    expect(await copies()).toBe(before);
    await db.insert(utterances).values({ id: "new1", callId: rows.calls[0]!.id, position: 900, speakerRef: "s", isCustomer: true, text: "The wobbling calendar bothers us" });
    expect(await find("wobbling")).toEqual(["The wobbling calendar bothers us"]);
    await env.DB.prepare("DELETE FROM quotes WHERE text LIKE '%finance froze%'").run();
    await env.DB.prepare("DELETE FROM utterances WHERE text LIKE '%finance froze%'").run();
    expect(await find("finance froze")).toEqual([]);
    expect(await tidyIndex(env)).toBe(true);
    expect(await env.SEARCH.prepare("SELECT count(*) AS n FROM search_text WHERE body LIKE '%finance froze%'").first("n")).toBe(0);
    await removeSample(env);
    await tidyIndex(env);
    expect(await copies()).toBe(0);
  });
});

describe("facts, companies and campaigns", () => {
  test("only an approved fact counts, in its own words", async () => {
    const price = await run({ kind: "fact", text: "Standard plan price", fact_type: "price" });
    expect(text(price)[0]).toBe("Approved fact, price standard: The Standard plan is $9 per person per month, billed yearly.");
    expect(price.sources[0]).toMatchObject({ kind: "fact", link: "/m/brain?fact=price.standard" });
    expect(JSON.stringify(await run({ kind: "fact", text: "overtime customers save", fact_type: "proof" }))).not.toContain("31%");
    expect(await run({ kind: "fact", text: "parental leave" })).toMatchObject({ kind: "not_found" });
  });
  test("a questioned fact carries a warning", async () => {
    const doubted = { ...doors, readFacts: (async (...args) => (await doors.readFacts(...args)).map((fact) => ({ ...fact, questioned: true }))) as typeof doors.readFacts };
    expect((await run({ kind: "fact", text: "price page clear" }, { doors: doubted })).notes[0]).toBe("Being questioned: someone has yet to decide about \"price page is clear\".");
  });
  test("a company shows its deals and no people", async () => {
    const deal = rows.deals.find((item) => item.id === STORIES.pushedToApril.dealIds[0])!;
    const company = rows.companies.find((item) => item.id === deal.companyId)!;
    const answer = await run({ kind: "company", text: company.name.toUpperCase() });
    expect(text(answer)).toContainEqual(expect.stringMatching(/stage: /));
    expect(JSON.stringify(answer)).toContain(show(deal.amount!, "money", "USD"));
    for (const person of rows.people) if (person.companyId === company.id) expect(JSON.stringify(answer)).not.toContain(person.name!);
    expect(await run({ kind: "company", text: "Clinic" })).toMatchObject({ kind: "not_found", next: expect.stringContaining("full name") });
    expect(await run({ kind: "company", text: "100%_" })).toMatchObject({ kind: "not_found" });
  });
  test("a campaign shows its budget and what was logged about it", async () => {
    const answer = await run({ kind: "campaign", text: "linkedin campaign" });
    expect(text(answer)).toEqual(expect.arrayContaining(["LinkedIn: clinic managers: status: running", "LinkedIn: clinic managers: budget: $96,000", expect.stringMatching(/was paused/)]));
    expect(text(await looked(READY.campaigns_now.lookups[0]!)).filter((item) => item.includes("status: "))).toHaveLength(7);
  });
});

test("every ready question answers from the sample without the AI", async () => {
  for (const [id, { label, lookups }] of Object.entries(READY)) {
    const { ctx, sent } = setUp();
    const answer = await answerReady(ctx(), label, lookups);
    expect(answer.kind, id).toBe("plain");
    expect(answer.lines.length, id).toBeGreaterThan(0);
    expect(answer.sources.length, id).toBeGreaterThan(0);
    expect(sent).toHaveLength(0);
  }
});

test("an answer after a slow plan is put together by code", async () => {
  const AI = { run: () => new Promise(() => {}) };
  const slow = answerQuestion({ ...setUp().ctx(), env: { ...env, AI } as unknown as Env, timeoutMs: 20 }, "leads?");
  await expect(slow).rejects.toMatchObject({ code: "ai_unavailable" });
  let calls = 0;
  const half = { run: async () => (++calls === 1 ? says(plan({ metric: "leads", period: "last_week" })) : new Promise(() => {})) };
  expect(await answerQuestion({ ...setUp().ctx(), env: { ...env, AI: half } as unknown as Env, timeoutMs: 200 }, "leads?")).toMatchObject({ kind: "plain" });
});

describe("saving", () => {
  const actor = (role: Role) => ({ id: `u-${role}`, name: "x", email: "x@quillmere.example", role, sessionId: "s", twoStep: true });
  const answered = () => looked(READY.leads_week.lookups[0]!);
  test("keeps exactly what was answered, once, for that person only", async () => {
    const answer = await answered();
    const sealed = await seal(env, "u-editor", answer, 0);
    const id = await saveAnswer(env, db, actor("editor"), "ip", sealed);
    expect(await saveAnswer(env, db, actor("editor"), "ip", sealed)).toBe(id);
    expect(await listAnswers(db, actor("editor"), space)).toEqual([{ id, answer }]);
    expect(await listAnswers(db, actor("owner"), space)).toEqual([]);
    expect(await db.select().from(outputs).where(eq(outputs.module, "ask"))).toMatchObject([{ module: "ask", kind: "answer", status: "draft" }]);
    expect((await db.select().from(auditEvents)).filter((event) => event.action === "answer.save")).toHaveLength(1);
    // Nobody else can save it as theirs, change it or delete it.
    await expect(saveAnswer(env, db, actor("owner"), "ip", sealed)).rejects.toMatchObject({ code: "answer_changed" });
    await expect(saveAnswer(env, db, actor("editor"), "ip", sealed.replace("New leads", "Old leads"))).rejects.toMatchObject({ code: "answer_changed" });
    await expect(saveAnswer(env, db, actor("editor"), "ip", "nonsense")).rejects.toMatchObject({ code: "answer_changed" });
    await expect(deleteAnswer(db, actor("owner"), "ip", id)).rejects.toMatchObject({ code: "not_found" });
    await deleteAnswer(db, actor("editor"), "ip", id);
    expect(await db.select().from(outputs).where(eq(outputs.module, "ask"))).toEqual([]);
  });
  test("a quote goes out of sight when its owner becomes a reader", async () => {
    const answer = await looked(READY.customers_price.lookups[0]!);
    await saveAnswer(env, db, actor("editor"), "ip", await seal(env, "u-editor", answer, 0));
    const [kept] = await listAnswers(db, { ...actor("editor"), role: "reader" }, space);
    expect(kept!.answer.lines.flat().some((part) => part.kind === "quote")).toBe(false);
    for (const part of answer.lines.flat()) if (part.kind === "quote") expect(JSON.stringify(kept)).not.toContain(part.text);
  });
});

describe("over HTTP", () => {
  const request = async (role: Role | null, method: string, path: string, body?: object, more: object = {}) => {
    const app = buildApp(askRoutes, { getActor: async () => role && { id: `u-${role}`, name: "x", email: "x@quillmere.example", role, sessionId: "s", twoStep: true } });
    const ctx = createExecutionContext();
    const response = await app.fetch(new Request(`https://hub.example${path}`, { method, headers: { origin: "https://hub.example", "content-type": "application/json" }, body: body && JSON.stringify(body) }), { ...env, ...more } as Env, ctx);
    await waitOnExecutionContext(ctx);
    return { status: response.status, body: (await response.json()) as any };
  };
  test("signed-out people get nothing, and every role can ask", async () => {
    for (const { method, path } of [API.ask, API.askReady, API.answers, API.saveAnswer]) expect((await request(null, method, path, method === "POST" ? {} : undefined)).status, path).toBe(401);
    for (const role of ["owner", "editor", "reader"] as const) expect((await request(role, "GET", "/api/answers")).status).toBe(200);
  });
  test("without AI it says so, and saves nothing", async () => {
    const { status, body } = await request("editor", "POST", "/api/ask", { question: "How many leads?" });
    expect([status, body.error?.code ?? body.code]).toEqual([409, "ai_off"]);
    expect(await db.select().from(outputs).where(eq(outputs.module, "ask"))).toEqual([]);
  });
  describe("in parts", () => {
    /** Asks like the page does, with a model whose second answer waits until the test lets it go. */
    const inParts = async (write: (call: Call) => unknown, first: unknown = plan({ metric: "leads", period: "last_week" })) => {
      let calls = 0;
      let release!: () => void;
      const held = new Promise<void>((done) => { release = done; });
      const AI = { run: async (_model: string, body: Call) => { if (calls++ === 0) return says(first); await held; return says(write(body)); } };
      const app = buildApp(askRoutes, { getActor: async () => ({ id: "u-editor", name: "x", email: "x@quillmere.example", role: "editor", sessionId: "s", twoStep: true }) });
      const ctx = createExecutionContext();
      const response = await app.fetch(new Request("https://hub.example/api/ask", { method: "POST", headers: { origin: "https://hub.example", "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify({ question: "How many leads last week?" }) }), { ...env, AI } as unknown as Env, ctx);
      return { response, release, ctx };
    };
    const reader = (response: Response) => {
      const lines = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      return { cancel: () => lines.cancel(), next: async () => { const { value } = await lines.read(); return value === undefined ? null : JSON.parse(value); } };
    };
    const written = (call: Call) => { const packet = material(call); return { answered: "all", missing: null, sentences: [`You got {{${idOf(packet, "New leads")}}} new leads.`] }; };

    test("what was looked up comes before the AI has written, and the checked answer after it", async () => {
      const { response, release, ctx } = await inParts(written);
      expect(response.headers.get("content-type")).toBe("application/x-ndjson");
      expect(response.headers.get("cache-control")).toContain("no-store");
      const { next } = reader(response);
      const { early } = await next();
      expect(API.ask.early.parse(early).kind).toBe("plain"); // the AI is still held here
      expect(early.sealed).toBeUndefined();
      release();
      const { done } = await next();
      expect(API.ask.returns.parse(done).answer.kind).toBe("answer");
      expect(await next()).toBeNull();
      await waitOnExecutionContext(ctx);
      expect(await db.select().from(aiRuns)).toHaveLength(2);
    });
    test("an answer that finds nothing, or fails, before that is a normal one", async () => {
      const { response } = await inParts(written, { ...plan(), missing: "other" });
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(((await response.json()) as any).answer.kind).toBe("not_found");
      const off = await inParts(written, "not json");
      off.release();
      expect(off.response.headers.get("content-type")).toContain("application/json");
    });
    test("someone who leaves halfway breaks nothing", async () => {
      const { response, release, ctx } = await inParts(written);
      const { next, cancel } = reader(response);
      await next();
      await cancel();
      release();
      await waitOnExecutionContext(ctx);
      expect(await db.select().from(aiRuns)).toHaveLength(2);
    });
  });
  test("a person can ask 20 questions in 15 minutes", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await request("reader", "POST", "/api/ask", { question: "How many followers do we have on LinkedIn?" }, { AI: { run: async () => says("x") } })).status);
    expect(codes.slice(0, 20).every((code) => code === 200)).toBe(true);
    expect(codes.slice(20)).toEqual([429, 429]);
    expect((await request("editor", "POST", "/api/ask", { question: "How many followers do we have on LinkedIn?" }, { AI: { run: async () => says("x") } })).status).toBe(200);
  });
});

test("the page lists only questions whose data is here", async () => {
  const module = modules.find((item) => item.manifest.name === "ask")!;
  const read = async () => module.output.parse(await module.job.read({ db, env, workspace: space, role: "reader", now: NOW } as never)) as { ready: { id: string }[]; examples: string[] };
  expect((await read()).ready).toHaveLength(8);
  await removeSample(env);
  expect(await read()).toMatchObject({ ready: [], examples: [] });
});

describe("pages", () => {
  const listed = (pages: LoadedModule["manifest"]["pages"]): Doors => {
    const home = modules.find((item) => item.manifest.name === "home")!;
    const dummy: LoadedModule = { ...home, manifest: { ...home.manifest, name: "team-news", title: "Team news", description: "Who joined, and which birthdays are coming.", needs: [], reads: ["meetings"], pages } };
    return { ...doors, openPages: (at, role) => openPages(at, role, [...modules, dummy]) };
  };

  test("a new module's page is named by Ask without anything else being changed, and without the AI", async () => {
    const { ctx, sent } = setUp();
    const answer = await answerQuestion(ctx({ doors: listed([{ name: "trips", title: "Trips", section: "Travel", description: "Flights and hotels that are booked." }]) }), "Where can I see which birthdays are coming?");
    expect(answer).toMatchObject({ kind: "plain", sources: [{ kind: "page", link: "/m/team-news", detail: "Shows meetings." }] });
    expect(text(answer)).toEqual(["Team news, under Pages: Who joined, and which birthdays are coming."]);
    const trips = await answerQuestion(ctx({ doors: listed([{ name: "trips", title: "Trips", section: "Travel", description: "Flights and hotels that are booked." }]) }), "Which page shows the hotels?");
    expect(trips.sources.map((source) => source.link)).toEqual(["/m/team-news/trips"]);
    expect(sent).toHaveLength(0);
  });

  test("a page closed to the role is never named", async () => {
    const where = async (role: Role) => (await looked({ kind: "page", text: "invite people" }, { role })).sources.map((source) => source.link);
    expect(await where("owner")).toContain("/people");
    for (const role of ["editor", "reader"] as const) expect(await where(role)).not.toContain("/people");
    expect((await looked({ kind: "page", text: "zebra" })).kind).toBe("not_found");
  });

  test("when the answer isn't here, the closest page is named, but never for something no page could know", async () => {
    const none = { refuse: null, missing: "other", lookups: [] };
    expect(await answerQuestion(setUp(none).ctx(), "Which web pages do we watch?")).toMatchObject({ kind: "not_found", page: { link: "/m/signals" } });
    expect(await answerQuestion(setUp({ ...none, missing: "billing" }).ctx(), "Which customers left us?")).not.toHaveProperty("page");
    expect(await answerQuestion(setUp().ctx(), "How many followers do we have on LinkedIn?")).not.toHaveProperty("page");
    expect(await answerQuestion(setUp(none).ctx(), "What is the zebra quota?")).not.toHaveProperty("page");
  });
});
