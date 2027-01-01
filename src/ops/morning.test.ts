// One message a morning, once, and what is urgent doesn't wait for it.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { openDecision } from "../brain/decisions.ts";
import { TryAgain } from "../connectors/types.ts";
import { AppError } from "../core/errors.ts";
import { alerts, auditEvents, automationRuns, automations, decisions, libraryItems, moduleRuns, moduleSettings, outputs, sources, user, workspace } from "../db/schema.ts";
import { runAutomations } from "../automations/run.ts";
import { closeAlert, openAlert, sendAlerts } from "./alerts.ts";
import { MORNING, sendMorning } from "./morning.ts";
import { addWorkspace, call, db, ORIGIN, ROLES_AND_NOBODY } from "./test-helpers.ts";

// 8 AM in New York is 13:00 UTC.
const at = (clock: string, day = "2027-01-05") => new Date(`${day}T${clock}:00Z`);
const posted: string[] = [];
const post = vi.fn(async (_context: unknown, text: string) => { posted.push(text); return true; });
const run = async (now: Date) => { const [space] = await db.select().from(workspace); await sendMorning({ db, env, now, workspace: space! }, post); };
const runs = async () => (await db.select().from(moduleRuns).where(eq(moduleRuns.module, MORNING)).orderBy(moduleRuns.started)).map(({ id, status, inputIdsJson, errorPlain }) => ({ id, status, n: inputIdsJson.length, errorPlain }));
const turn = (on: boolean, role: "owner" | "editor" | "reader" | null = "owner") => call("POST", "/api/morning-note", role, { body: JSON.stringify({ on }), headers: { "content-type": "application/json" } });
const ask = async (n: number, askedAt: Date, kind = "review") => {
  await openDecision(db, { kind, about: `q${n}`, question: `Does Tern & Co pay for part ${n}?`, optionA: { label: "Yes" }, optionB: { label: "No" }, evidence: [] });
  await db.update(decisions).set({ createdAt: askedAt }).where(eq(decisions.question, `Does Tern & Co pay for part ${n}?`));
};
const review = (id: string, state = "waiting") => db.insert(outputs).values({ id, module: "weekly-review", kind: "review", subjectRef: "week:2026-12-28", status: "approved", approvedAt: at("09:00"), createdAt: at("08:00"),
  bodyJson: { week: { from: "2026-12-28", to: "2027-01-03" }, sample: false, slack: { state, code: null, at: "2027-01-05T09:00:00.000Z" } }, sourcesJson: [] } as never);

beforeEach(async () => {
  posted.length = 0;
  post.mockReset().mockImplementation(async (_context, text) => { posted.push(text); return true; });
  await addWorkspace({ timeZone: "America/New_York", morningNote: true, reviewToSlack: true });
  await db.insert(user).values({ id: "person-owner", name: "Maya", email: "owner@quillmere.example", role: "owner" });
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Tern & Co's HubSpot", status: "connected", allowedActions: [] });
  await db.insert(moduleSettings).values({ id: MORNING, enabled: true, recipe: ORIGIN, updatedAt: at("12:00", "2027-01-01") });
});

test("a failed source, two questions and one update arrive as one message", async () => {
  await openAlert(db, "sync_failed", "s1", at("08:00"));
  await ask(1, at("10:30"));
  await ask(2, at("10:31"), "automation");
  await review("r1");
  await sendAlerts(env, db, at("12:45"), post);
  await run(at("12:45"));
  expect(posted).toEqual([]);

  await run(at("13:00"));
  await run(at("13:00"));
  await run(at("13:15"));
  const ids = (await db.select().from(decisions).orderBy(decisions.createdAt)).map(({ id }) => id);
  expect(posted).toEqual([[
    "Good morning. 2 questions, 1 problem, and 1 update from Groundroot.",
    "", "Needs your answer",
    `1. An automation asks what to do. ${ORIGIN}/m/brain?question=${ids[1]}`,
    `2. A fact is due for a check. ${ORIGIN}/m/brain?question=${ids[0]}`,
    "", "Problems", `• The last sync of HubSpot failed. ${ORIGIN}/m/connections`,
    "", "Updates", `• The weekly review of Dec 28, 2026 to Jan 3, 2027 is approved. ${ORIGIN}/m/weekly-review?review=r1`,
  ].join("\n")]);
  expect(posted[0]).not.toContain("Tern");
  expect(await runs()).toEqual([{ id: "morning_note:2027-01-05", status: "ok", n: 4, errorPlain: null }]);
  expect(await db.select({ to: alerts.sentTo }).from(alerts)).toEqual([{ to: "slack" }]);
});

test("a quiet day sends nothing, and old questions alone don't make it a loud one", async () => {
  await run(at("13:00"));
  expect(await runs()).toEqual([{ id: "morning_note:2027-01-05", status: "ok", n: 0, errorPlain: null }]);
  await ask(1, at("20:00"));
  await run(at("13:00", "2027-01-06"));
  expect(posted).toHaveLength(1);
  await run(at("13:00", "2027-01-07"));
  expect(posted).toHaveLength(1);
  await openAlert(db, "backup_failed", "", at("20:00", "2027-01-07"));
  await run(at("13:00", "2027-01-08"));
  expect(posted[1]).toContain("1 question and 1 problem");
  await closeAlert(db, "backup_failed", "", at("20:00", "2027-01-08"));
  await run(at("13:00", "2027-01-09"));
  expect(posted[2]).toContain(`1 earlier problem is over. ${ORIGIN}/health`);
  await run(at("13:00", "2027-01-10"));
  expect(posted).toHaveLength(3);
});

test("a file that waits for the library is told once, by number and never by name", async () => {
  await db.insert(libraryItems).values({ id: "file-0001", kind: "skill", title: "Notes for Tern & Co", purpose: "p", worksWith: [], body: "b", status: "waiting", updatedAt: at("10:00") });
  await run(at("13:00"));
  await run(at("13:00", "2027-01-06"));
  expect(posted).toHaveLength(1);
  expect(posted[0]).toContain(`• 1 file for the library to approve. ${ORIGIN}/m/write/library`);
  expect(posted[0]).not.toContain("Tern");
});

test("two at the same moment send one message", async () => {
  await ask(1, at("10:00"));
  await Promise.all([run(at("13:00")), run(at("13:00")), run(at("13:00"))]);
  expect(posted).toHaveLength(1);
});

test("it is on time in the workspace's own time zone, also in summer", async () => {
  await ask(1, at("10:00", "2027-07-05"));
  await run(at("11:45", "2027-07-05"));
  expect(posted).toHaveLength(0);
  await run(at("12:00", "2027-07-05"));
  expect(posted).toHaveLength(1);
});

test("a try that surely failed is repeated until noon, and one that may have arrived isn't", async () => {
  await ask(1, at("10:00"));
  await openAlert(db, "backup_failed", "", at("10:00"));
  post.mockResolvedValueOnce(false);
  await run(at("13:00"));
  expect(await runs()).toMatchObject([{ status: "failed", errorPlain: expect.stringContaining("Neither Slack nor Teams is connected") }]);
  post.mockRejectedValueOnce(new AppError("tool_refused"));
  await run(at("13:15"));
  expect(await runs()).toMatchObject([{ status: "failed", errorPlain: expect.stringContaining("Slack or Teams didn't take it") }]);
  await run(at("17:00"));
  expect(posted).toHaveLength(0);

  post.mockRejectedValueOnce(new TryAgain("tool_timeout"));
  await run(at("13:00", "2027-01-06"));
  await run(at("13:15", "2027-01-06"));
  expect(post).toHaveBeenCalledTimes(3);
  expect(await db.select({ to: alerts.sentTo }).from(alerts)).toEqual([{ to: null }]);
  await run(at("13:00", "2027-01-07"));
  expect(posted).toHaveLength(1);
});

test("one that died partway says so and isn't sent again that day", async () => {
  await ask(1, at("10:00"));
  await db.insert(moduleRuns).values({ id: "morning_note:2027-01-05", module: MORNING, started: at("13:00"), status: "running", inputIdsJson: [] });
  await run(at("13:15"));
  await run(at("13:30"));
  expect(posted).toEqual([]);
  expect(await runs()).toMatchObject([{ status: "partial", errorPlain: expect.stringContaining("may or may not be in your channel") }]);
});

test("off means off, and turned on after 8 it starts the next day", async () => {
  await ask(1, at("10:00"));
  await db.update(workspace).set({ morningNote: false });
  await run(at("13:00"));
  await db.update(workspace).set({ morningNote: true });
  await db.update(moduleSettings).set({ updatedAt: at("13:20") });
  await run(at("13:30"));
  expect(posted).toEqual([]);
  await run(at("13:00", "2027-01-06"));
  expect(posted).toHaveLength(1);
});

test("what is urgent goes out at once, and the rest waits", async () => {
  await openAlert(db, "failed_sign_ins", "", at("20:00"));
  await openAlert(db, "backup_failed", "", at("20:00"));
  await openAlert(db, "something_from_a_newer_version" as never, "", at("20:00"));
  await sendAlerts(env, db, at("20:15"), post);
  expect(posted).toHaveLength(2);
  await run(at("13:00", "2027-01-06"));
  expect(posted[2]).toContain("1 problem from Groundroot");
});

describe("an automation's note", () => {
  const settings = async () => (await db.select().from(workspace))[0]!;
  const state = async () => (await db.select().from(automationRuns)).map(({ status, errorCode }) => [status, errorCode]);
  beforeEach(async () => {
    await db.insert(automations).values({ id: "a1", name: "When a new question waits, post a note to Slack.", triggerKind: "sync_failed", triggerJson: { amount: null }, actionKind: "slack_note", actionJson: { names: true }, enabled: true, createdAt: at("08:00", "2027-01-04"), updatedAt: at("08:00", "2027-01-04") });
    await openAlert(db, "sync_failed", "s1", at("20:00"));
    await runAutomations({ db, env, now: at("20:15"), workspace: await settings() }, post);
  });

  test("waits, and isn't told twice when the message has it already", async () => {
    expect(posted).toEqual([]);
    expect(await state()).toEqual([["ok", "automation_in_morning"]]);
    await run(at("13:00", "2027-01-06"));
    expect(posted[0]).not.toContain("Tools that stopped syncing");
    expect(await state()).toEqual([["ok", null]]);
  });
  test("counts on its own when the problem is over", async () => {
    await closeAlert(db, "sync_failed", "s1", at("21:00"));
    await run(at("13:00", "2027-01-06"));
    expect(posted[0]).toContain(`• Tools that stopped syncing: 1. ${ORIGIN}/m/connections`);
  });
  test("doesn't claim to wait once the message is off", async () => {
    await db.update(workspace).set({ morningNote: false });
    await run(at("21:00"));
    expect(await state()).toEqual([["failed", "automation_morning_off"]]);
  });
});

test("a long message ends with a whole line and a link", async () => {
  await db.update(moduleSettings).set({ recipe: `https://${"long-name.".repeat(20)}example` });
  for (let n = 0; n < 7; n++) await ask(n, at("10:00"));
  for (const kind of ["backup_failed", "database_size", "sync_failed", "sync_stopped", "job_failed", "app_errors"] as const) await openAlert(db, kind as never, "s1", at("10:00"));
  await run(at("13:00"));
  expect(posted[0]!.length).toBeLessThan(3000);
  expect(posted[0]).toContain("And 2 more");
  expect(posted[0]!.split("\n").at(-1)).toMatch(/^(•|There is more|And \d) ?.*example/);
});

test("only an owner can turn it on, with Slack connected, and the log says so", async () => {
  await db.update(workspace).set({ morningNote: false });
  for (const role of ROLES_AND_NOBODY) if (role !== "owner") expect((await turn(true, role)).status).toBe(role ? 403 : 401);
  expect((await turn(true)).body.error.code).toBe("morning_no_slack");
  await db.insert(sources).values({ id: "slack", kind: "slack", route: "direct", label: "Slack", status: "connected", allowedActions: ["post"] });
  expect((await turn(true)).status).toBe(200);
  expect((await turn(true)).status).toBe(200);
  expect((await db.select().from(workspace))[0]!.morningNote).toBe(true);
  expect((await db.select().from(moduleSettings))[0]).toMatchObject({ id: MORNING, recipe: ORIGIN });
  await db.update(sources).set({ status: "disconnected" }).where(eq(sources.id, "slack"));
  expect((await turn(false)).status).toBe(200);
  expect((await db.select().from(auditEvents)).map(({ action }) => action)).toEqual(["morning.switch", "morning.switch"]);
});
