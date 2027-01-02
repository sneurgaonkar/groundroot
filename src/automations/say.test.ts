// The box: what code does with the AI's form. The form is filled in by hand
// here, also in ways that an AI shouldn't but could.
import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { automations, user } from "../db/schema.ts";
import { addWorkspace, db, request } from "../ops/test-helpers.ts";
import { automationsRoutes } from "./routes.ts";
import { amountsIn, fit, hasClock, hasDays, numbersIn, type Lists, type SaidForm } from "./say.ts";
import { setUp } from "./test-kit.ts";

const LISTS: Lists = {
  stages: [{ id: "s1", name: "Demo", pipeline: "New business" }, { id: "s2", name: "Contract", pipeline: "New business" }, { id: "s3", name: "Contract", pipeline: "Renewals" }], pipelines: [{ id: "p1", name: "New business" }, { id: "p2", name: "Renewals" }],
  owners: [{ id: "o1", name: "Maya Okafor" }], people: [{ id: "u1", name: "Maya Okafor" }, { id: "u2", name: "Dev Kowalczyk" }, { id: "u3", name: "Dev Lindqvist" }],
  tools: [{ id: "hubspot", name: "HubSpot" }], sources: ["Website"], industries: ["Clinics"], app: true,
};
const step = (more: Partial<SaidForm["steps"][number]> = {}): SaidForm["steps"][number] => ({ do: "note", later_days: null, where: null, name: null, role: null, ...more });
const form = (more: Partial<SaidForm> = {}): SaidForm => ({ kind: "rule", title: "Quiet deals", when: "deal_quiet", days: 14, move: null, weekdays: [], clock: null, tool: null, only: [], steps: [step({ where: "its_owner" })], reads: [], ...more });
const said = (typed: string, more: Partial<SaidForm> = {}, lists = LISTS) => fit(form(more), typed, lists, "u1") as any;

describe("what was typed", () => {
  test("numbers, in digits and in words, also as they are meant", () => {
    expect([...numbersIn("two weeks, $10k, 1,500 and twenty-one days")]).toEqual([2, 14, 10, 10_000, 1500, 21]);
    expect([...numbersIn("a week, a fortnight, 2.5 million")]).toEqual([7, 14, 2.5, 2_500_000]);
    expect([...numbersIn("a deal and an owner")]).toEqual([]);
    expect(amountsIn("over $10,000, or 25k, or $2m, for 14 days")).toEqual([10_000, 25_000, 2_000_000]);
  });
  test("times and days", () => {
    for (const [text, clock, is] of [["at 9", "09:00", true], ["at 9", "21:00", true], ["at 9am", "21:00", false], ["at 9 p.m.", "21:00", true], ["8:30 AM", "08:30", true], ["8:30 AM", "08:00", false], ["at noon", "12:00", true], ["at nine", "09:00", true], ["each Monday", "09:00", false]] as const) expect([text, clock, hasClock(text, clock)]).toEqual([text, clock, is]);
    for (const [text, days, is] of [["Every Monday", [1], true], ["on Mondays and Thu", [1, 4], true], ["every morning", [0, 1, 2, 3, 4, 5, 6], true], ["every weekday", [1, 2, 3, 4, 5], true], ["each week", [1], false], ["monthly", [], false]] as const) expect([text, hasDays(text, days)]).toEqual([text, is]);
  });
});

describe("a rule", () => {
  test("large deals gone quiet: everything fits, so nothing is left open", () => {
    const { kind, rule, open } = said("When a deal over $10,000 has been quiet for two weeks, tell its owner, and a week later the team", { only: [{ about: "amount_from", name: null, number: 10_000 }], steps: [step({ where: "its_owner" }), step({ where: "team_chat", later_days: 7 })] });
    expect([kind, open]).toEqual(["rule", []]);
    expect(rule).toMatchObject({ when: "deal_quiet", days: 14, only: [{ about: "amount_from", value: 10_000 }], steps: [{ to: { to: "owner" }, after: null, names: false }, { to: { to: "chat" }, after: 7, names: false }] });
  });
  test("a person, a stage or a pipeline that isn't there is asked for, and never swapped for one close to it", () => {
    expect(said("After 14 quiet days write to Dev", { steps: [step({ where: "person", name: "Dev" })] })).toMatchObject({ rule: { steps: [{ to: { to: "person", id: "" } }] }, open: [expect.stringContaining('more than one "Dev"')] });
    expect(said("After 14 quiet days write to Maya", { steps: [step({ where: "person", name: "Maya" })] })).toMatchObject({ rule: { steps: [{ to: { id: "u1" } }] }, open: [] });
    for (const [about, name, why] of [["stage", "Contract", "more than one stage"], ["stage", "Proposal", "can't find the stage"], ["pipeline", "Partners", "can't find the pipeline"], ["owner", "Ada", "can't find the owner"]] as const) {
      const one = said(`When a deal in ${name} is quiet for 14 days tell its owner`, { only: [{ about, name, number: null }] });
      expect([one.rule.only, one.open.join(" ")]).toEqual([[{ about, is: "" }], expect.stringContaining(why)]);
    }
  });
  test("what the AI makes up and nobody typed isn't taken over", () => {
    const made = said("When a deal goes quiet tell its owner", { title: "Deals of $99,000", days: 30, only: [{ about: "amount_from", name: null, number: 50_000 }, { about: "stage", name: "Demo", number: null }], steps: [step({ where: "its_owner" }), step({ where: "channel", name: "sales" }), step({ where: "person", name: "Maya Okafor" })] });
    expect(made.rule).toMatchObject({ days: 14, only: [{ about: "stage", is: "" }], steps: [{}, { to: { to: "chat" } }, { to: { to: "person", id: "" } }] });
    expect(made.rule.title).not.toContain("99");
    expect(made.open.length).toBeGreaterThanOrEqual(5);
  });
  test("a channel that someone names becomes the team's chat, and the page says so once", () => {
    const channel = said("When a deal is quiet for 14 days tell #sales-team", { steps: [step({ where: "channel", name: "sales-team" })] });
    expect([channel.rule.steps[0].to, channel.open]).toEqual([{ to: "chat" }, [`Groundroot can't post in the channel "sales-team". It says your team's chat, so look at where it goes.`]]);
  });
  test("an amount or a channel that was typed and left out is pointed at", () => {
    expect(said("When a deal over $10,000 is quiet for 14 days tell its owner and #marketing").open).toEqual([expect.stringContaining("10,000"), expect.stringContaining("#marketing")]);
  });
  test("names stay off whatever was typed, and nobody said who or when is a question", () => {
    expect(said("After 14 quiet days tell its owner with the name of the deal")).toMatchObject({ rule: { steps: [{ names: false }] }, open: [expect.stringContaining("Names")] });
    expect(said("Warn when a deal is quiet for 14 days", { steps: [step()] })).toMatchObject({ kind: "question", questions: [{ ask: "Who should hear about it?" }] });
    expect(said("Tell me about deals", { kind: "unclear", when: null, steps: [] })).toMatchObject({ kind: "question", questions: [{ ask: expect.stringContaining("When should it start?") }] });
  });
  test("without our Slack app it says that the place isn't what was asked for", () => {
    expect(said("After 14 quiet days tell its owner", {}, { ...LISTS, app: false })).toMatchObject({ rule: { steps: [{ to: { to: "chat" } }] }, open: [expect.stringContaining("connects Slack channels")] });
  });
});

describe("a routine", () => {
  const TYPED = "Every Monday at 8:30 AM, write what moved in our pipeline last week and send it to me.";
  const weekly: Partial<SaidForm> = { kind: "routine", title: "Pipeline each Monday", when: "set_time", days: null, weekdays: [1], clock: "08:30", steps: [step({ where: "person", name: "me" })], reads: ["pipeline"] };
  test("its instruction is what was typed, word for word", () => {
    expect(said(TYPED, weekly)).toEqual({ kind: "routine", open: [], routine: { title: "Pipeline each Monday", instruction: TYPED, when: "set_time", days: null, move: null, at: { weekdays: [1], clock: "08:30" }, tool: null, only: [], reads: ["pipeline"], to: { to: "person", id: "u1" }, names: false, limit: 0.5, anytime: false } });
  });
  test("a time that isn't there is pointed at, and a day or a place that isn't there is asked for", () => {
    expect(said("Every Monday write what moved and send it to me", weekly)).toMatchObject({ routine: { at: { clock: "09:00" } }, open: [expect.stringContaining("9:00 AM")] });
    expect(said("Write what moved each week at 8:30 and send it to me", weekly)).toMatchObject({ kind: "question", questions: [{ ask: "On which days should it run?" }] });
    expect(said("Every Monday at 8:30 write what moved", weekly)).toMatchObject({ kind: "routine", routine: { to: { to: "person", id: "" } } });
    expect(said("Every Monday at 8:30 write what moved", { ...weekly, steps: [step()] })).toMatchObject({ kind: "question", questions: [{ ask: "Who should hear about it?", add: expect.arrayContaining(["Keep it as a draft here."]) }] });
  });
  test("after a sync, of a tool that is connected", () => {
    const after = { ...weekly, when: "after_sync" as const, weekdays: [], clock: null, tool: "HubSpot" };
    expect(said("After HubSpot synced write what moved and send it to me", after)).toMatchObject({ routine: { when: "after_sync", at: null, tool: "hubspot" }, open: [] });
    expect(said("After Attio synced write what moved and send it to me", { ...after, tool: "Attio" })).toMatchObject({ routine: { tool: null }, open: [expect.stringContaining("Attio")] });
  });
});

test("the route sends only what was typed, saves nothing, and says it plainly when the AI is off", async () => {
  await addWorkspace();
  await db.insert(user).values({ id: "person-editor", name: "Maya Okafor", email: "maya@quillmere.example", role: "editor" });
  const ask = async (using: Env) => { const response = await request("POST", "/api/automation-words", "editor", { body: JSON.stringify({ text: "When a deal is quiet for 14 days, post it in the team's chat" }), headers: { "content-type": "application/json" } }, using, automationsRoutes); return { status: response.status, body: (await response.json()) as any }; };
  const { env: using, sent } = setUp(form({ steps: [step({ where: "team_chat" })] }));
  expect(await ask(using)).toMatchObject({ status: 200, body: { kind: "rule", rule: { steps: [{ to: { to: "chat" } }] }, open: [] } });
  expect(JSON.stringify(sent[0]!.messages[1])).not.toContain("Maya");
  expect(await db.select().from(automations)).toEqual([]);
  expect((await ask({ ...env, AI: undefined } as unknown as Env)).body.error.code).toBe("ai_off");
});
