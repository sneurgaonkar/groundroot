import { env } from "cloudflare:workers";
import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { connectApp, MARKETING, PEOPLE, pretendSlack, SALES, SHARED } from "../connectors/slack-channels/test-kit.ts";
import { TryAgain } from "../connectors/types.ts";
import { rule as ruleShape, type Condition, type Place, type Rule, type Step } from "../core/api/automations.ts";
import { emailFingerprint } from "../core/crypto.ts";
import type { Workspace } from "../core/module.ts";
import { activities, auditEvents, automationMutes, automationRuns, automations, automationVersions, automationWaits, calls, campaigns, companies, dailyMetrics, dealEvents, deals, decisions, facts, leads, meetings, notesWaiting, owners, outputs, people, pipelines, sources, stages, syncCursors, user, utterances, workspace } from "../db/schema.ts";
import { addWorkspace, contents, db, ORIGIN, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { PICK_CHANNEL, READY } from "./ready.ts";
import { readAutomations } from "./read.ts";
import { automationsRoutes } from "./routes.ts";
import { toColumns } from "./rules.ts";
import { readAutomation, runAutomations } from "./run.ts";
import { textFor } from "./words.ts";

// A Wednesday, 10 AM in New York.
const NOW = new Date("2027-03-03T15:00:00Z");
const HOUR = 3_600_000, DAY = 24 * HOUR;
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY - hours * HOUR);
const later = (days: number, hours = 0) => ago(-days, -hours);
const posted: string[] = [];
const post = vi.fn(async (_context: unknown, text: string, _options?: object) => { posted.push(text); return true; });
const settings = async (): Promise<Workspace> => (await db.select().from(workspace))[0]!;
const run = async (now = NOW) => runAutomations({ db, env, now, workspace: await settings() }, post as never);
const ask = async (method: string, path: string, body?: object, role: "owner" | "editor" | "reader" | null = "editor") => {
  const response = await request(method, path, role, body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}, env, automationsRoutes);
  return { status: response.status, body: (await response.json()) as any };
};
const show = async (role: "owner" | "editor" | "reader" = "editor") => readAutomations({ db, env, now: NOW, workspace: await settings(), role, personId: `person-${role}` });

const OWNER: Place = { to: "owner" }, CHAT: Place = { to: "chat" }, IN_SALES: Place = { to: "channel", id: SALES, label: "#sales" };
const note = (to: Place, more: Partial<Extract<Step, { do: "note" }>> = {}): Step => ({ do: "note", after: null, to, text: "{what} {link}", names: false, ...more });
const make = (when: Rule["when"], steps: Step[], more: Partial<Rule> = {}): Rule => ruleShape.parse({ title: "Watch", when, days: null, move: null, at: null, only: [], steps, anytime: false, ...more });
const on = async (rule: Rule, id = "a1", since = ago(30)) => void await db.insert(automations).values({ id, ...toColumns(rule, ORIGIN, "USD"), enabled: true, createdBy: "person-editor", createdAt: since, updatedAt: since });
const codes = async () => (await db.select().from(automationRuns).orderBy(automationRuns.createdAt, automationRuns.eventKey)).map(({ status, errorCode }) => [status, errorCode]);

/** The CRM was read at this moment. */
const read = async (at: Date) => { await db.update(syncCursors).set({ updatedThrough: at }); await db.update(sources).set({ lastOkAt: at }).where(eq(sources.id, "s1")); };
const activity = (id: string, happenedAt: Date, more: Partial<typeof activities.$inferInsert> = {}) => db.insert(activities).values({ id, sourceId: "s1", externalId: id, kind: "email", direction: "out", happenedAt, ...more });
const deal = async (id: string, dollars: number, last: Date | null, more: Partial<typeof deals.$inferInsert> = {}) => {
  await db.insert(companies).values({ id: `c-${id}`, sourceId: "s1", externalId: `c-${id}`, name: `${id} Dental`, domain: `${id.toLowerCase()}.example`, segment: "Clinics" }).onConflictDoNothing();
  await db.insert(deals).values({ id, sourceId: "s1", externalId: id, name: `${id} rollout`, companyId: `c-${id}`, stage: "Demo", stageId: "st-2", pipelineId: "p1", amount: dollars * 100, currency: "USD", createdOn: ago(200), closeDate: "2027-05-01", isOpen: true, isWon: false, ownerId: "crm-owner", source: "Website", ...more });
  if (last) await activity(`last-${id}`, last, { dealId: id, companyId: `c-${id}` });
};

beforeEach(async () => {
  posted.length = 0;
  post.mockReset().mockImplementation(async (_context, text) => { posted.push(text); return true; });
  vi.unstubAllGlobals();
  await addWorkspace();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: `Maya ${role}`, email: `${role}@quillmere.example`, role })));
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Our own label", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: ago(300), activityKinds: ["email", "call", "meeting"] });
  await db.insert(syncCursors).values(["email", "call", "meeting"].map((kind) => ({ id: `c-${kind}`, sourceId: "s1", object: `activity_${kind}`, updatedThrough: NOW })));
  const own = (externalId: string) => ({ sourceId: "s1", externalId });
  await db.insert(owners).values([{ id: "crm-owner", ...own("o1"), name: "Maya", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "owner@quillmere.example") }, { id: "crm-editor", ...own("o2"), name: "Dev", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "editor@quillmere.example") }, { id: "crm-gone", ...own("o3"), name: "Ira", emailHash: "nobody" }]);
  await db.insert(pipelines).values({ id: "p1", ...own("p1"), name: "New business", position: 0 });
  await db.insert(stages).values(["Meeting", "Demo", "Contract"].map((name, i) => ({ id: `st-${i + 1}`, ...own(`st-${i + 1}`), pipelineId: "p1", name, position: i, isOpen: true, isWon: false })));
});

describe("over $10,000, nothing for 14 days: its owner, and #sales a week later", () => {
  const top = () => make("deal_quiet", [note(OWNER), note(IN_SALES, { after: 7 })], { title: "Large deals gone quiet", days: 14, only: [{ about: "amount_from", value: 10_000 }] });
  let slack: ReturnType<typeof pretendSlack>;
  beforeEach(async () => {
    slack = pretendSlack();
    await connectApp();
    await deal("Large", 12_000, ago(14, 2));
    await deal("Small", 9_999, ago(14, 2));
    await deal("Busy", 50_000, ago(3));
    await on(top());
  });

  test("still quiet: both hear of it, once each, and no name is in it", async () => {
    await run(); await run(later(0, 1)); await run(later(1));
    expect(slack.posted).toEqual([{ to: "D0OWNER001", text: `An open deal of $12,000 has had no contact for 14 days. ${ORIGIN}/m/accounts?company=c-Large\n\nFrom the automation "Large deals gone quiet" in Groundroot. Don't want these? Turn them off for yourself: ${ORIGIN}/m/automations#yours` }]);
    await read(later(7, 1));
    await run(later(7, 1)); await run(later(7, 3)); await run(later(8));
    expect(slack.posted.slice(1)).toEqual([{ to: SALES, text: expect.stringMatching(/^An open deal of \$12,000 has had no contact for 14 days\..*\n\nFrom the automation "Large deals gone quiet" in Groundroot\. Change it: /s) }]);
    expect(await codes()).toEqual([["ok", null], ["ok", null]]);
    expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["done"]);
    // What was sent isn't kept.
    expect((await db.select().from(notesWaiting)).map(({ status, text }) => [status, text])).toEqual([["sent", ""], ["sent", ""]]);
  });

  test("someone writes in the meantime: #sales hears nothing", async () => {
    await run();
    await activity("new", later(3), { dealId: "Large", companyId: "c-Large" });
    await read(later(7, 1));
    await run(later(7, 1)); await run(later(9));
    expect(slack.posted.map(({ to }) => to)).toEqual(["D0OWNER001"]);
    expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["dropped"]);
  });

  test("the deal is won, made smaller or deleted in the meantime: nothing either", async () => {
    await run();
    for (const change of [{ isOpen: false, isWon: true }, { isOpen: true, isWon: false, amount: 5_000_00 }, { amount: 12_000_00, deletedAt: later(2) }]) {
      await db.update(deals).set(change).where(eq(deals.id, "Large"));
      await db.update(automationWaits).set({ status: "waiting" });
      await read(later(7, 1));
      await run(later(7, 1));
      expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["dropped"]);
    }
    expect(slack.posted).toHaveLength(1);
  });

  test("the CRM wasn't read since: it waits for that, and gives up after three days", async () => {
    await run();
    await read(later(6));
    await run(later(7, 1)); await run(later(9));
    expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["waiting"]);
    await run(later(11));
    expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["dropped"]);
    expect(slack.posted).toHaveLength(1);
  });

  test("turned off during the wait: nothing is sent, and turning it on again brings nothing back", async () => {
    await run();
    expect((await ask("POST", "/api/automations/a1", { on: false })).status).toBe(200);
    expect((await ask("POST", "/api/automations/a1", { on: true })).status).toBe(200);
    await read(later(7, 1)); await run(later(7, 1));
    expect(slack.posted).toHaveLength(1);
  });

  test("it changes no record of the CRM, and nothing it writes sets off another one", async () => {
    await on(make("decision_opened", [note(CHAT)], { title: "New questions" }), "a2");
    await on(make("deal_quiet", [{ do: "question", after: null }, { do: "draft", after: null }], { days: 14 }), "a3");
    const { automation_runs: _a, automation_waits: _b, notes_waiting: _c, decisions: _d, outputs: _e, app_errors: _f, attempts: _g, ...before } = await contents();
    await run(); await run(later(0, 1));
    expect(await contents()).toMatchObject(before);
    expect([await db.select().from(decisions), await db.select().from(outputs)].map((rows) => rows.length)).toEqual([2, 2]);
    expect(posted).toEqual([]);
  });
});

describe("never to someone outside", () => {
  const outsiders = Object.keys(PEOPLE).filter((email) => !["owner", "editor", "reader"].some((role) => email === `${role}@quillmere.example`));
  test.each([...outsiders, "nobody@quillmere.example"])("%s owns the deal here, and gets nothing", async (email) => {
    const slack = pretendSlack();
    await connectApp();
    await db.insert(user).values({ id: "person-x", name: "Ira", email, role: "editor" });
    await db.update(owners).set({ userId: "person-x" }).where(eq(owners.id, "crm-owner"));
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(OWNER, { names: true, text: "{deal}" })], { days: 14 }));
    await on(make("deal_quiet", [note({ to: "person", id: "person-x" }, { names: true, text: "{deal} {company}" })], { days: 14 }), "a2");
    await run(); await run(later(0, 2)); await run(later(1));
    expect(slack.posted).toEqual([]);
    expect(slack.sent.some(({ path }) => path.includes("open") || path.includes("post"))).toBe(false);
    expect(await codes()).toEqual([["failed", expect.stringMatching(/^slack_person_/)], ["failed", expect.stringMatching(/^slack_person_/)]]);
    expect(JSON.stringify(await show())).not.toContain(email);
  });

  test("a channel that became shared with another company after it was picked gets nothing", async () => {
    const slack = pretendSlack({ channels: [{ id: SALES, name: "sales", is_ext_shared: true }] });
    await connectApp();
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(IN_SALES, { names: true })], { days: 14 }));
    await run(); await run(later(0, 2));
    expect([slack.posted, await codes()]).toEqual([[], [["failed", "slack_note_channel"]]]);
  });
});

describe("names", () => {
  test("stay out until someone turns them on, also when the wording asks for them", async () => {
    pretendSlack();
    await connectApp();
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note({ to: "slack" }, { text: "{deal} with {company}, {amount}, in {stage}" })], { days: 14 }));
    await on(make("deal_quiet", [note({ to: "teams" }, { text: "{deal} with {company}, {amount}, in {stage}", names: true })], { days: 14 }), "a2");
    await run();
    expect(posted.map((text) => text.split("\n")[0]).sort()).toEqual(["Large rollout with Large Dental, $12,000, in Demo", "a deal with a company, $12,000, in Demo"].sort());
    expect(post.mock.calls.map(([, , options]) => options)).toEqual(expect.arrayContaining([{ tool: "slack" }, { tool: "teams" }]));
  });
});

describe("a quiet channel", () => {
  const many = async (n: number, more: Partial<Rule> = {}) => {
    for (let i = 1; i <= n; i++) await deal(`D${i}`, 1000 * i, ago(14, i));
    await on(make("deal_quiet", [note(OWNER)], { title: "Quiet ones", days: 14, ...more }));
  };

  test("several for one person are one message, and each says which automation it is from", async () => {
    const slack = pretendSlack();
    await connectApp();
    await many(3);
    await on(make("deal_close_passed", [note(OWNER)], { title: "Passed dates" }), "a2");
    await db.update(deals).set({ closeDate: "2027-03-02" }).where(eq(deals.id, "D1"));
    await run();
    expect(slack.posted).toHaveLength(1);
    expect(slack.posted[0]!.text).toMatch(/^Quiet ones:\n• .*\n• .*\n• .*\n\nPassed dates:\n• An open deal of \$1,000 was due to close on Mar 2, 2027\..*\n\nFrom your automations in Groundroot\./);
  });

  test("on a weekend and at night it waits for the next working day, unless someone chose otherwise", async () => {
    const slack = pretendSlack();
    await connectApp();
    const saturday = new Date("2027-03-06T15:00:00Z");
    await read(saturday);
    await deal("D1", 1000, new Date("2027-02-20T12:00:00Z"));
    await on(make("deal_quiet", [note(OWNER)], { days: 14 }));
    await on(make("deal_quiet", [note({ to: "person", id: "person-editor" })], { days: 14, anytime: true }), "a2");
    await run(saturday); await run(new Date("2027-03-07T15:00:00Z")); await run(new Date("2027-03-08T13:45:00Z"));
    expect(slack.posted.map(({ to }) => to)).toEqual(["D0EDITOR01"]);
    expect((await show()).automations.find(({ id }) => id === "a1")!.runs[0]!.state).toBe("waiting");
    await run(new Date("2027-03-08T14:00:00Z"));
    expect(slack.posted.map(({ to }) => to)).toEqual(["D0EDITOR01", "D0OWNER001"]);
    expect((await show()).automations.find(({ id }) => id === "a1")!.runs[0]!.state).toBe("done");
  });

  test("an hour lies between two messages, and after five a day the rest waits for tomorrow", async () => {
    const slack = pretendSlack();
    await connectApp();
    const waits = (n: number) => db.insert(notesWaiting).values({ id: `n${n}`, automationId: "a1", eventKey: `k${n}@0`, targetKind: "person", targetRef: "person-owner", text: `Note ${n}`, dueAt: NOW, status: "waiting", createdAt: NOW });
    await on(make("sync_failed", [note({ to: "person", id: "person-owner" })]));
    await waits(1); await run();
    await waits(2); await run(later(0, 0.5));
    expect(slack.posted).toHaveLength(1);
    for (let n = 3; n <= 7; n++) { await run(later(0, n - 2)); await waits(n); }
    await run(later(0, 6.5));
    expect(slack.posted).toHaveLength(5);
    await run(later(0, 23.5));
    expect(slack.posted).toHaveLength(6);
    for (let n = 1; n <= 7; n++) expect(slack.posted.filter(({ text }) => text.includes(`Note ${n}`))).toHaveLength(1);
  });

  test("someone who muted one gets nothing of it, before or after it was written down", async () => {
    const slack = pretendSlack();
    await connectApp();
    await many(1, {});
    expect((await ask("POST", "/api/automations/a1/mute", { muted: true }, "owner")).status).toBe(200);
    expect((await show("owner")).yours).toMatchObject([{ id: "a1", title: "Quiet ones", muted: true }]);
    await run();
    expect([slack.posted, await codes()]).toEqual([[], [["ok", "automation_dropped"]]]);
    await ask("POST", "/api/automations/a1/mute", { muted: false }, "owner");
    await db.insert(notesWaiting).values({ id: "n", automationId: "a1", eventKey: "k@0", targetKind: "person", targetRef: "person-owner", text: "Hello", dueAt: later(0, 1), status: "waiting" });
    await ask("POST", "/api/automations/a1/mute", { muted: true }, "owner");
    await run(later(0, 2));
    expect(slack.posted).toEqual([]);
    expect(await db.select().from(automationMutes)).toHaveLength(1);
  });

  test("with a morning message, notes for the shared channel wait for it, and those for a person don't", async () => {
    const slack = pretendSlack();
    await connectApp();
    await db.update(workspace).set({ morningNote: true });
    await many(1, { steps: [note(CHAT)] });
    await on(make("deal_quiet", [note(OWNER)], { days: 14 }), "a2");
    await run();
    expect([posted, slack.posted.length, (await show()).automations.map(({ runs }) => runs[0]!.state).sort()]).toEqual([[], 1, ["done", "morning"]]);
  });
});

describe("when Slack doesn't take it", () => {
  const start = async (fail: () => Response) => {
    const slack = pretendSlack({ fail: ({ path }) => (path === "/api/chat.postMessage" ? fail() : undefined) });
    await connectApp();
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(OWNER)], { days: 14 }));
    await run(); await run(later(0, 1)); await run(later(1));
    return slack.sent.filter(({ path }) => path === "/api/chat.postMessage").length;
  };
  test("a refusal and a silence are tried once", async () => {
    expect(await start(() => Response.json({ ok: false, error: "restricted_action" }))).toBe(1);
    expect(await codes()).toEqual([["failed", expect.any(String)]]);
  });
  test("no answer in time may have arrived, so it isn't sent again", async () => {
    expect(await start(() => { throw new DOMException("late", "TimeoutError"); })).toBe(1);
    expect(await codes()).toEqual([["failed", "automation_stopped"]]);
  });
  test("busy means it surely didn't arrive, so the same note goes out a little later", async () => {
    let times = 0;
    const slack = pretendSlack({ fail: ({ path }) => (path === "/api/chat.postMessage" && ++times === 1 ? new Response("", { status: 429, headers: { "retry-after": "30" } }) : undefined) });
    await connectApp();
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(OWNER)], { days: 14 }));
    await run();
    expect([slack.posted.length, (await show()).automations[0]!.runs[0]!.state]).toEqual([0, "waiting"]);
    await run(later(0, 0.25)); await run(later(0, 3));
    expect([slack.posted.length, await codes()]).toEqual([1, [["ok", null]]]);
  });
  test("to the shared address nothing is repeated, because one of two tools may have it", async () => {
    post.mockImplementation(async () => { throw new TryAgain("tool_slow_down"); });
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(CHAT)], { days: 14 }));
    await run(); await run(later(0, 2));
    expect([post.mock.calls.length, await codes()]).toEqual([1, [["failed", "automation_slack_busy"]]]);
  });
  test("one that stopped while it was sent says so and keeps no text", async () => {
    await deal("Large", 12_000, ago(14, 2));
    await on(make("deal_quiet", [note(OWNER)], { days: 14 }));
    await db.insert(automationRuns).values({ id: "r", automationId: "a1", eventKey: "k", happenedAt: NOW, status: "ok", errorCode: "automation_waits", createdAt: ago(0, 2) });
    await db.insert(notesWaiting).values({ id: "n", automationId: "a1", eventKey: "k@0", targetKind: "person", targetRef: "person-owner", text: "Half sent", dueAt: ago(0, 2), status: "failed", errorCode: "automation_stopped", updatedAt: ago(0, 1) });
    await run();
    expect((await db.select().from(notesWaiting).where(eq(notesWaiting.id, "n")))[0]).toMatchObject({ status: "failed", text: "" });
    expect((await db.select().from(automationRuns).where(eq(automationRuns.id, "r")))[0]).toMatchObject({ status: "failed", errorCode: "automation_stopped" });
  });
});

/** What a test of a rule finds, at this moment. */
const found = async (rule: Rule) => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  try { const { status, body } = await ask("POST", "/api/automation-tests", rule); expect(status, JSON.stringify(body)).toBe(200); return body as { total: number; blind: boolean; examples: { steps: { text: string; to: string[] }[] }[] }; } finally { vi.useRealTimers(); }
};
const texts = async (when: Rule["when"], more: Partial<Rule> = {}) => (await found(make(when, [note(CHAT, { text: "{what} {deal}", names: true })], more))).examples.map(({ steps }) => steps[0]!.text).sort();

describe("what sets one off", () => {
  test("a deal without a next meeting, days after the last one", async () => {
    await deal("A", 100, null); await deal("B", 200, null); await deal("C", 300, null);
    await activity("m-a", ago(8), { kind: "meeting", direction: null, dealId: "A", companyId: "c-A" });
    await activity("m-b", ago(8), { kind: "meeting", direction: null, dealId: "B", companyId: "c-B" });
    await activity("m-b2", later(4), { kind: "meeting", direction: null, dealId: "B", companyId: "c-B" });
    await activity("m-c", ago(3), { kind: "meeting", direction: null, dealId: "C", companyId: "c-C" });
    expect(await texts("deal_no_meeting", { days: 7 })).toEqual(["An open deal of $100 has no next meeting. A rollout"]);
  });

  test("a close date that passed", async () => {
    await deal("A", 100, null, { closeDate: "2027-03-02" }); await deal("B", 200, null, { closeDate: "2027-03-03" }); await deal("C", 300, null, { closeDate: "2027-03-01", isOpen: false });
    expect(await texts("deal_close_passed")).toEqual(["An open deal of $100 was due to close on Mar 2, 2027. A rollout"]);
  });

  test("a deal that moves: each way is told apart, and only where it is now counts", async () => {
    const moved = async (id: string, from: string, to: string, more: object = {}) => {
      await deal(id, 1000, null, { stage: to, stageId: { Meeting: "st-1", Demo: "st-2", Contract: "st-3" }[to] ?? null, ...more });
      await db.insert(dealEvents).values({ id: `e-${id}`, sourceId: "s1", externalId: `e-${id}`, dealId: id, field: "stage", oldValue: from, newValue: to, happenedAt: ago(1), origin: "crm" });
    };
    await moved("On", "Meeting", "Contract"); await moved("Back", "Contract", "Demo"); await moved("Won", "Contract", "Closed won", { isOpen: false, isWon: true }); await moved("Lost", "Demo", "Closed lost", { isOpen: false });
    await moved("Twice", "Meeting", "Demo");
    await db.insert(dealEvents).values({ id: "e-again", sourceId: "s1", externalId: "e-again", dealId: "Twice", field: "stage", oldValue: "Demo", newValue: "Meeting", happenedAt: ago(0, 2), origin: "crm" });
    await db.update(deals).set({ stage: "Meeting", stageId: "st-1" }).where(eq(deals.id, "Twice"));
    const go = (move: NonNullable<Rule["move"]>) => texts("deal_moved", { move });
    expect(await go("forward")).toEqual(["An open deal of $1,000 moved from Meeting to Contract. On rollout"]);
    expect(await go("back")).toEqual(["An open deal of $1,000 moved from Contract to Demo. Back rollout", "An open deal of $1,000 moved from Demo to Meeting. Twice rollout"]);
    expect(await go("won")).toEqual(["A deal of $1,000 was won. Won rollout"]);
    expect(await go("lost")).toEqual(["A deal of $1,000 was lost. Lost rollout"]);
    expect(await go("any")).toHaveLength(5);
  });

  test("an email without an answer, a guest who didn't come and a lead: each to whose it is", async () => {
    pretendSlack();
    await connectApp();
    await deal("A", 100, ago(20)); await deal("B", 100, ago(20), { ownerId: "crm-gone" });
    await activity("in", ago(5), { direction: "in", dealId: "A", companyId: "c-A" });
    // The meeting was held by someone else than the deal's owner.
    await activity("missed", ago(2), { kind: "meeting", direction: null, outcome: "No show", dealId: "B", companyId: "c-B", ownerId: "crm-editor" });
    await db.insert(people).values({ id: "p-l", sourceId: "s1", externalId: "l", name: "Ada", emailHash: "h" });
    await db.insert(leads).values({ id: "l", sourceId: "s1", externalId: "l", createdOn: ago(2), ownerId: "crm-editor", source: "Website" });
    const to = async (when: Rule["when"], more: Partial<Rule> = {}) => (await found(make(when, [note(OWNER)], more))).examples.map(({ steps }) => steps[0]!.to);
    expect(await to("email_waiting")).toEqual([["Maya owner, as a direct message"]]);
    expect(await to("guest_missed")).toEqual([["Maya editor, as a direct message"]]);
    expect(await to("lead_waiting")).toEqual([["Maya editor, as a direct message"]]);
    expect(await to("lead_waiting", { only: [{ about: "source", is: "Webinar" }] })).toEqual([]);
    expect(await to("deal_close_passed")).toEqual([]);
  });

  test("a list every Monday at 9: each owner their own, once", async () => {
    const slack = pretendSlack();
    await connectApp();
    await deal("A", 100, ago(40)); await deal("B", 200, ago(40)); await deal("C", 300, ago(40), { ownerId: "crm-editor" }); await deal("D", 400, ago(2));
    await on(make("quiet_list", [note(OWNER, { text: textFor("quiet_list", true), names: true })], { title: "Mondays", days: 14, at: { weekday: 1, clock: "09:00" } }), "a1", ago(1));
    const monday = new Date("2027-03-08T14:00:00Z");
    await read(later(4));
    await run(later(4)); // Sunday
    expect(slack.posted).toEqual([]);
    await read(monday);
    await run(monday); await run(new Date(monday.getTime() + 2 * HOUR)); await run(new Date(monday.getTime() + DAY));
    expect(slack.posted.map(({ to, text }) => [to, text.split("\n\n")[0]]).sort()).toEqual([
      ["D0EDITOR01", `1 open deal of yours has had no contact for 14 days.\n• C rollout, $300\n${ORIGIN}/m/follow-ups`],
      ["D0OWNER001", `2 open deals of yours have had no contact for 14 days.\n• A rollout, $100\n• B rollout, $200\n${ORIGIN}/m/follow-ups`],
    ]);
  });

  test("a campaign over its plan, and one without leads in a week", async () => {
    const campaign = (id: string, budget: number, more: object = {}) => ({ id, name: `Plan ${id}`, channel: "Google Ads", status: "running" as const, startsOn: "2027-01-10", budget, currency: "USD", linkTag: id, ...more });
    await db.insert(campaigns).values([campaign("over", 100_00), campaign("under", 900_00), campaign("paused", 1_00, { status: "paused" }), campaign("fresh", 900_00, { startsOn: "2027-03-01" })]);
    await db.insert(sources).values({ id: "ads", kind: "google_ads", route: "direct", label: "Ads", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: ago(300) });
    await db.insert(dailyMetrics).values(["over", "under", "paused"].map((id) => ({ id, sourceId: "ads", externalId: id, day: "2027-02-20", source: "google_ads", metric: "ad_spend", dimensionsJson: { campaign: id, currency: "USD" }, value: 120_00, isFinal: true })));
    await db.insert(leads).values([{ id: "l1", sourceId: "s1", externalId: "l1", createdOn: ago(3), campaign: "under" }, { id: "l2", sourceId: "s1", externalId: "l2", createdOn: ago(20), campaign: "over" }]);
    expect(await texts("ad_spend_over")).toEqual(["A campaign has spent $120. Its plan was $100. a deal"]);
    const quiet = await found(make("campaign_no_leads", [note(CHAT)]));
    expect(quiet.examples.map(({ steps }) => steps[0]!.text)).toEqual([`A running campaign brought no leads in the last 7 days. ${ORIGIN}/m/campaigns?campaign=over`]);
    // Each counts once: that it is over, and each week without a lead.
    await on(make("ad_spend_over", [note(CHAT)])); await on(make("campaign_no_leads", [note(CHAT)]), "a2");
    await run(); await run(later(0, 2)); await run(later(1));
    expect(posted).toHaveLength(1);
    expect(await codes()).toHaveLength(2);
  });

  test("without a CRM that says who was in contact, nothing is made up", async () => {
    await deal("A", 100, ago(40));
    await db.update(sources).set({ activityKinds: [] });
    expect(await found(make("deal_quiet", [note(CHAT)], { days: 14 }))).toMatchObject({ total: 0, blind: true });
    await on(make("deal_quiet", [note(CHAT)], { days: 14 }));
    await run();
    expect([posted, (await show()).contact]).toEqual([[], false]);
  });

  describe("new leads that nobody owns", () => {
    const lead = async (id: string, came: Date, more: Partial<typeof leads.$inferInsert> = {}) => {
      await db.insert(people).values({ id: `p-${id}`, sourceId: "s1", externalId: id, name: `Ada ${id}`, emailHash: `hash-${id}` });
      await db.insert(leads).values({ id, sourceId: "s1", externalId: id, createdOn: new Date(came.getTime() - 6 * HOUR), createdAt: came, source: "Website", ...more });
    };
    // Without one that has an owner, the CRM doesn't say who owns a lead at all.
    beforeEach(() => lead("Owned", ago(0, 2), { ownerId: "crm-owner" }));
    const all = () => posted.map((text) => text.split("\n")[0]);

    test("one note for an hour, with how many and a link to them, and never who", async () => {
      await on(make("lead_unowned", [note(CHAT, { text: "{what} {company} {link}", names: true })]));
      await lead("A", ago(0, 1)); await lead("B", ago(0, 1)); await lead("Old", ago(0, 1), { createdOn: ago(20) });
      await run(); await run(later(0, 1));
      expect(all()).toEqual([`2 new leads have come in that nobody owns in your CRM. a company ${ORIGIN}/m/follow-ups/leads`]);
      // One that comes now waits until its hour is over.
      await lead("C", later(0, 2));
      await run(later(0, 2.1));
      expect(posted).toHaveLength(1);
      await run(later(0, 3));
      expect(all()[1]).toMatch(/^A new lead has come in that nobody owns/);
      expect(posted.join()).not.toMatch(/Ada/);
    });
    test("only what came after it was turned on counts, and only leads that fit", async () => {
      await on(make("lead_unowned", [note(CHAT, { text: "{what}" })], { only: [{ about: "source", is: "Website" }] }), "a1", ago(0, 0.9));
      await lead("Before", ago(0, 1)); await lead("A", ago(0, 0.8)); await lead("Other", ago(0, 0.8), { source: "Webinar" });
      await run(later(0, 1));
      expect(all()).toEqual(["A new lead has come in that nobody owns in your CRM."]);
    });
    test("days later a second step looks again, also after 30 of them: one that got an owner in the meantime is over", async () => {
      await on(make("lead_unowned", [note(CHAT, { text: "{what}" }), note(CHAT, { text: "Still: {what}", after: 30 })]));
      await lead("A", ago(0, 1)); await lead("B", ago(0, 1)); await lead("C", ago(0, 3));
      await run(later(0, 1));
      expect(await db.select().from(automationWaits)).toHaveLength(2);
      await db.update(leads).set({ ownerId: "crm-owner" }).where(inArray(leads.id, ["B", "C"]));
      posted.length = 0;
      await read(later(33)); await run(later(33)); await run(later(33, 1));
      expect(all()).toEqual(["Still: A new lead has come in that nobody owns in your CRM."]);
      expect((await db.select().from(automationWaits)).map(({ status }) => status).sort()).toEqual(["done", "dropped"]);
    });
  });

  test("a competitor on an open deal: its owner hears of it once, without names unless someone wants them, and the team is asked", async () => {
    const slack = pretendSlack();
    await connectApp();
    await deal("A", 5000, ago(2)); await deal("Small", 100, ago(2));
    await db.insert(facts).values({ id: "f1", key: "competitor.tern", type: "competitor", statement: "Tern is large.", valueJson: { name: "Tern Rosters" }, sourceType: "person", sourceRef: "person-owner", status: "approved", version: 1 } as never);
    const says = async (id: string, dealId: string, at: Date) => {
      await db.insert(calls).values({ id, sourceId: "s1", externalId: id, dealId, title: "Demo", startedAt: at, consentConfirmed: true });
      await db.insert(utterances).values({ id: `${id}-1`, callId: id, position: 1, speakerRef: "s1", isCustomer: true, text: "We look at Tern Rosters too.", createdAt: at });
    };
    await says("k1", "A", ago(0, 1)); await says("k2", "Small", ago(0, 1));
    const only: Condition[] = [{ about: "amount_from", value: 1000 }];
    await on(make("competitor_named", [note(OWNER, { text: textFor("competitor_named", false) }), { do: "question", after: null }], { only }));
    await on(make("competitor_named", [note(OWNER, { text: textFor("competitor_named", true), names: true })], { only }), "a2");
    await run(); await run(later(0, 1));
    await says("k3", "A", later(0, 1)); await run(later(0, 2));
    const sent = slack.posted.map((one) => String(one.text)).join("\n");
    expect(sent.match(/A competitor came up on an open deal of \$5,000\./g)).toHaveLength(2);
    expect(sent.match(/A rollout with A Dental/g)).toHaveLength(1);
    expect(sent).toContain(`${ORIGIN}/m/accounts?company=c-A&amp;plan=A`);
    expect(sent).not.toMatch(/Tern|\$100/);
    expect((await db.select().from(decisions)).map(({ question }) => question)).toEqual([expect.stringMatching(/^A competitor came up on an open deal of \$5,000\./)]);
  });

  test("the first look brings no old news", async () => {
    await deal("Old", 100, ago(60)); await deal("New", 200, ago(14, 1));
    await on(make("deal_quiet", [note(CHAT, { text: "{amount}" })], { days: 14 }));
    await run();
    expect(posted.map((text) => text.split("\n")[0])).toEqual(["$200"]);
  });
});

describe("only if", () => {
  const ids = async (only: Condition[]) => (await found(make("deal_quiet", [note(CHAT, { text: "{deal}", names: true })], { days: 7, only }))).examples.map(({ steps }) => steps[0]!.text.replace(" rollout", "")).sort();
  test("two of the same kind mean either, and everything else has to be true together", async () => {
    await deal("A", 1000, ago(10)); await deal("B", 2000, ago(20), { stage: "Contract", stageId: "st-3", ownerId: "crm-editor" }); await deal("C", 3000, ago(25), { source: "Webinar", pipelineId: null, stageId: null }); await deal("D", 3000, ago(25), { currency: "EUR", source: null });
    await db.update(companies).set({ segment: "Schools" }).where(eq(companies.id, "c-C"));
    expect(await ids([])).toEqual(["A", "B", "C", "D"]);
    expect(await ids([{ about: "stage", is: "st-2" }])).toEqual(["A", "D"]);
    expect(await ids([{ about: "stage", is: "st-2" }, { about: "stage", is: "st-3" }])).toEqual(["A", "B", "D"]);
    expect(await ids([{ about: "pipeline", is: "p1" }, { about: "owner", is: "crm-editor" }])).toEqual(["B"]);
    expect(await ids([{ about: "source", is: "Webinar" }])).toEqual(["C"]);
    expect(await ids([{ about: "industry", is: "Schools" }])).toEqual(["C"]);
    // Another currency can't be compared with the amount.
    expect(await ids([{ about: "amount_from", value: 2000 }])).toEqual(["B", "C"]);
    expect(await ids([{ about: "amount_from", value: 1000 }, { about: "amount_to", value: 2000 }])).toEqual(["A", "B"]);
    expect(await ids([{ about: "quiet", days: 21 }, { about: "amount_to", value: 5000 }])).toEqual(["C"]);
  });
  test("a sixth condition, a fourth step and a step in the wrong place are refused", async () => {
    const five = Array.from({ length: 5 }, (_, i): Condition => ({ about: "stage", is: `s${i}` }));
    const base = make("deal_quiet", [note(CHAT)], { days: 14 });
    for (const [wrong, where] of [
      [{ ...base, only: [...five, five[0]] }, "only"], [{ ...base, steps: [1, 2, 3, 4].map(() => note(CHAT)) }, "steps"], [{ ...base, steps: [note(CHAT, { after: 3 }), note(CHAT)] }, "steps.0.after"], [{ ...base, steps: [] }, "steps"],
      [{ ...base, when: "standout", days: null, steps: [note(OWNER)] }, "steps.0.to"], [{ ...base, when: "standout", days: null, only: [five[0]] }, "only.0"], [{ ...base, days: null }, "days"], [{ ...base, steps: [note(CHAT, { text: "{password}" })] }, "steps.0.text"],
      [{ ...base, when: "sync_failed", days: null, steps: [{ do: "question", after: null }] }, "steps.0.do"],
    ] as const) expect((await ask("POST", "/api/automations", wrong)).body.error.fields, where).toHaveProperty([where]);
  });
});

describe("the routes", () => {
  const plain = make("deal_quiet", [note(CHAT)], { title: "Quiet", days: 14 });
  test("only owners and editors make, change, test or see them, and everyone mutes for themselves", async () => {
    await on(plain);
    for (const role of ROLES_AND_NOBODY.filter((one) => one !== "owner" && one !== "editor")) {
      const no = role ? 403 : 401;
      for (const [method, path, body] of [["POST", "", plain], ["POST", "/a1/rule", plain], ["POST", "/a1", { on: true }], ["DELETE", "/a1"], ["GET", "/a1/versions"], ["POST", "/a1/versions/1"]] as const) expect((await ask(method, `/api/automations${path}`, body, role)).status, path).toBe(no);
      expect((await ask("POST", "/api/automation-tests", plain, role)).status).toBe(no);
      expect((await ask("GET", "/api/automation-places", undefined, role)).status).toBe(no);
      expect((await ask("POST", "/api/automations/a1/mute", { muted: true }, role)).status).toBe(role ? 200 : 401);
    }
    expect(await show("reader")).toMatchObject({ automations: [], yours: [], lists: { owners: [], people: [], stages: [], pipelines: [] } });
  });

  test("a reader sees what comes to them, and not what a channel is called", async () => {
    await on(make("deal_quiet", [note({ to: "role", role: "reader" }), note(IN_SALES)], { title: "Quiet", days: 14 }));
    await on(make("deal_quiet", [note(IN_SALES)], { title: "Only the channel", days: 14 }), "a2");
    const { yours, automations: all } = await show("reader");
    expect([all, yours.map(({ id }) => id)]).toEqual([[], ["a1"]]);
    expect(yours[0]!.sentence).toMatch(/tell a channel in Slack/);
    expect(JSON.stringify(yours)).not.toContain("#sales");
  });

  test("a new one is off, can't be added twice, and the 51st is too many", async () => {
    const { status, body } = await ask("POST", "/api/automations", plain);
    expect(status).toBe(200);
    expect((await show()).automations).toMatchObject([{ id: body.id, on: false, by: "Maya editor", title: "Quiet", old: false, rule: plain, sentence: "When a deal has had no email, call or meeting for 14 days, and none is booked, post a note to Slack or Teams." }]);
    expect((await ask("POST", "/api/automations", { ...plain, title: "Another name" })).body.error.code).toBe("automation_exists");
    expect((await ask("POST", "/api/automations", { ...plain, days: 15 })).status).toBe(200);
    for (let n = 2; n < 50; n++) await db.insert(automations).values({ id: `x${n}`, name: "n", triggerKind: "x", triggerJson: {}, actionKind: "x", actionJson: {}, enabled: false });
    expect((await ask("POST", "/api/automations", { ...plain, days: 16 })).body.error.code).toBe("automation_too_many");
    // One that this version can't read can't be turned on.
    expect((await ask("POST", "/api/automations/x2", { on: true })).body.error.code).toBe("automation_newer");
  });

  test("each change is kept, and an earlier one comes back whole", async () => {
    const { body: { id } } = await ask("POST", "/api/automations", plain);
    await ask("POST", `/api/automations/${id}`, { on: true });
    const second = { ...plain, title: "Very quiet", days: 30, only: [{ about: "stage", is: "st-2" }] };
    expect((await ask("POST", `/api/automations/${id}/rule`, second)).status).toBe(200);
    const { body: { versions } } = await ask("GET", `/api/automations/${id}/versions`);
    expect(versions.map(({ version, title, by }: any) => [version, title, by])).toEqual([[2, "Very quiet", "Maya editor"], [1, "Quiet", "Maya editor"]]);
    expect(versions[0].sentence).toContain("the stage is Demo");
    expect((await ask("POST", `/api/automations/${id}/versions/1`)).status).toBe(200);
    expect((await show()).automations[0]).toMatchObject({ on: true, rule: plain });
    expect((await ask("POST", `/api/automations/${id}/versions/9`)).status).toBe(404);
    for (let n = 0; n < 32; n++) await ask("POST", `/api/automations/${id}/rule`, { ...plain, days: 40 + n });
    expect(await db.select().from(automationVersions)).toHaveLength(30);
    expect((await db.select().from(auditEvents)).slice(0, 4).map(({ action }) => action)).toEqual(["automation.add", "automation.on", "automation.change", "automation.restore"]);
    await ask("DELETE", `/api/automations/${id}`);
    expect(await db.select().from(automationVersions)).toEqual([]);
    expect((await ask("POST", `/api/automations/${id}/rule`, plain)).status).toBe(404);
  });

  test("one from before is shown as a rule, and becomes one when someone edits it, with what it was as its first version", async () => {
    await db.insert(automations).values({ id: "old", name: "When a deal has had no change for 60 days, post a note to Slack.", triggerKind: "deal_stale", triggerJson: { amount: 25_000 }, actionKind: "slack_note", actionJson: { names: false }, enabled: true, createdBy: "person-owner" });
    const [row] = (await show()).automations;
    expect(row).toMatchObject({ old: true, on: true, rule: { when: "deal_stale", only: [{ about: "amount_from", value: 25_000 }], steps: [{ do: "note", to: { to: "chat" } }] } });
    expect((await ask("POST", "/api/automations/old/rule", { ...row!.rule, title: "Stale" })).status).toBe(200);
    const [now] = await db.select().from(automations);
    // The version before this one doesn't know "steps", so after a rollback it leaves this one alone.
    expect([readAutomation(now!), (await show()).automations[0]]).toMatchObject([null, { old: false, title: "Stale", on: true }]);
    expect((await ask("GET", "/api/automations/old/versions")).body.versions).toMatchObject([{ version: 2, title: "Stale" }, { version: 1, by: "Maya owner" }]);
  });

  test("a place is looked at again when it is saved", async () => {
    pretendSlack();
    await connectApp();
    expect((await ask("GET", "/api/automation-places")).body).toMatchObject({ app: true, channels: [{ id: MARKETING, label: "#marketing (private)" }, { id: SALES, label: "#sales" }], sources: [], industries: [] });
    const add = (to: Place) => ask("POST", "/api/automations", { ...plain, steps: [note(to)] });
    expect((await add({ to: "channel", id: SHARED, label: "#sales" })).body.error.code).toBe("slack_note_channel");
    expect((await add({ to: "person", id: "person-gone" })).body.error.code).toBe("automation_no_person");
    expect((await add(PICK_CHANNEL)).status).toBe(400);
    // The name comes from Slack, not from the browser.
    await add({ to: "channel", id: SALES, label: "#everyone" });
    expect((await show()).automations[0]!.sentence).toContain("tell #sales in Slack");
    const [row] = await db.select().from(automations);
    await ask("POST", "/api/automations", { ...plain, steps: [note({ to: "person", id: "person-owner" })] });
    expect((await db.select().from(automations)).filter(({ id }) => id !== row!.id)[0]!.name).not.toContain("Maya");
    pretendSlack({ fail: () => Response.json({}, { status: 503 }) });
    expect((await ask("GET", "/api/automation-places")).body).toMatchObject({ app: true, channels: [], problem: { what: "Slack didn't answer, so your channels aren't listed." } });
  });

  test("a test sends and keeps nothing, and says who would have got it or why nobody", async () => {
    const slack = pretendSlack();
    await connectApp();
    await db.insert(user).values({ id: "person-guest", name: "Ira", email: "guest@tern.example", role: "editor" });
    await deal("A", 100, ago(20)); await deal("B", 200, ago(21), { ownerId: "crm-gone" }); await deal("C", 300, ago(22), { ownerId: null });
    await db.insert(activities).values({ id: "m", sourceId: "s1", externalId: "m", kind: "meeting", happenedAt: later(3), dealId: "B", companyId: "c-B" });
    const { attempts: _tries, ...before } = await contents() as Record<string, unknown>;
    const { total, examples } = await found(make("deal_quiet", [note(OWNER), note({ to: "role", role: "editor" }), note(IN_SALES, { after: 7 })], { days: 14 }));
    expect(total).toBe(2);
    expect(examples.map(({ steps }) => steps.map(({ to }) => to))).toEqual([
      [["Maya owner, as a direct message"], ["Maya editor, as a direct message", expect.stringMatching(/^Not Ira: /)], ["#sales in Slack"]],
      [["Nobody: Your CRM names no owner for this one, so nobody got the note."], ["Maya editor, as a direct message", expect.stringMatching(/^Not Ira: /)], ["#sales in Slack"]],
    ]);
    const { attempts: _more, ...after } = await contents() as Record<string, unknown>;
    expect([after, slack.posted, posted]).toEqual([before, [], []]);
    expect(slack.sent.some(({ path }) => path.includes("postMessage") || path.includes("conversations.open"))).toBe(false);
  });

  test("every ready-made one can be saved once its channel is picked", async () => {
    pretendSlack();
    await connectApp();
    for (const { id, rule } of READY) {
      const { status, body } = await ask("POST", "/api/automations", { ...rule, steps: rule.steps.map((step) => (step.do === "note" && step.to.to === "channel" ? { ...step, to: IN_SALES } : step)) });
      expect(status, `${id} ${JSON.stringify(body)}`).toBe(200);
    }
    expect((await show()).automations.every(({ rule, old }) => rule !== null && !old)).toBe(true);
    expect(await db.select().from(meetings)).toEqual([]);
  });
});
