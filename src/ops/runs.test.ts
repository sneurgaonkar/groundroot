import { beforeEach, expect, test } from "vitest";
import { API } from "../core/contract.ts";
import { automationRuns, automations, jobs, moduleRuns, sources, syncRuns } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { JOBS, MODULE_JOBS } from "./job-names.ts";
import { coreJobs } from "./scheduler.ts";
import { addWorkspace, call, db, ROLES_AND_NOBODY } from "./test-helpers.ts";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const read = async (query = "") => { const { status, body } = await call("GET", `/api/runs${query}`, "owner"); expect(status).toBe(200); return API.runs.returns.parse(body); };

beforeEach(async () => {
  await addWorkspace({ createdAt: ago(60 * 24 * 10) });
  await db.insert(sources).values([
    { id: "s1", kind: "hubspot", route: "direct", label: "Tern & Co's list", status: "connected", allowedActions: [] },
    { id: "s2", kind: "hubspot", route: "sample", label: "Sample", status: "connected", allowedActions: [] },
  ]);
});

test("only an owner sees it", async () => {
  for (const role of ROLES_AND_NOBODY) expect((await call("GET", "/api/runs", role)).status).toBe(role === "owner" ? 200 : role ? 403 : 401);
});

test("each kind of run says what it was, how it went and why it failed, without a name that someone typed", async () => {
  await db.insert(syncRuns).values([
    { id: "a", sourceId: "s1", started: ago(50), finished: ago(49), status: "partial", rowsIn: 1200, rowsSkipped: 1, errorPlain: "HubSpot was busy." },
    { id: "b", sourceId: "s2", started: ago(40), finished: ago(40), status: "ok", rowsIn: 1 },
  ]);
  await db.insert(moduleRuns).values([
    { id: "c", module: "voices", started: ago(30), finished: ago(29), status: "ok", inputIdsJson: ["x", "y"] },
    { id: "d", module: "accounts", started: ago(200), status: "running", inputIdsJson: [] },
    { id: "morning_note:2027-01-05", module: "morning_note", started: ago(20), finished: ago(20), status: "ok", inputIdsJson: [] },
  ]);
  await db.insert(automations).values({ id: "a1", name: "When a page changes, post a note to Slack.", triggerKind: "page_changed", triggerJson: {}, actionKind: "slack_note", actionJson: {}, enabled: true });
  await db.insert(automationRuns).values([
    { id: "e", automationId: "a1", eventKey: "1", happenedAt: ago(10), createdAt: ago(10), status: "failed", errorCode: "automation_no_slack" },
    { id: "f", automationId: "a1", eventKey: "2", happenedAt: ago(9), createdAt: ago(9), status: "ok", errorCode: "automation_in_morning" },
  ]);
  const { runs, before } = await read();
  expect(before).toBeNull();
  expect(runs.map(({ id, title, state, counts, problem }) => [id, title, state, counts, problem])).toEqual([
    ["f", "When a page changes, post a note to Slack.", "waits", null, null],
    ["e", "When a page changes, post a note to Slack.", "failed", null, "Neither Slack nor Teams is connected, so the note wasn't sent."],
    ["morning_note:2027-01-05", "Morning message", "ok", "Nothing to say, so nothing was sent", null],
    ["c", expect.any(String), "ok", "Worked on 2 items", null],
    ["b", "Sample company", "ok", "1 record came in", null],
    ["a", "Sync of HubSpot", "partial", "1,200 records came in, 1 record left out", "HubSpot was busy."],
    ["d", expect.any(String), "partial", null, "It stopped partway."],
  ]);
  expect(JSON.stringify(runs)).not.toContain("Tern");
  expect((await read("?only=problems")).runs.map(({ id }) => id)).toEqual(["e", "a", "d"]);
});

test("older runs come page by page, each once, also with equal times and an id with a colon", async () => {
  const same = ago(100);
  for (let i = 0; i < 6; i++) await db.insert(syncRuns).values(Array.from({ length: 10 }, (_, n) => ({ id: `s-${i}${n}`, sourceId: "s1", started: same, status: "ok" as const })));
  await db.insert(moduleRuns).values([1, 2].flatMap((d) => Array.from({ length: 5 }, (_, n) => ({ id: `morning_note:${d}${n}`, module: "morning_note", started: same, status: "ok" as const, inputIdsJson: [] }))));
  const first = await read();
  expect(first.runs).toHaveLength(50);
  const second = await read(`?before=${encodeURIComponent(first.before!)}`);
  expect(second).toMatchObject({ before: null, nightly: [], late: null });
  expect(new Set([...first.runs, ...second.runs].map(({ id }) => id)).size).toBe(70);
  expect((await call("GET", "/api/runs?before=nonsense", "owner")).status).toBe(400);
});

test("nightly work shows its last result, and silence shows", async () => {
  expect((await read()).late).toEqual({ since: null });
  await db.insert(jobs).values([
    { id: "1", name: "tidy_up", lastOkAt: ago(60 * 40) }, { id: "2", name: "save_weeks", lastOkAt: ago(60 * 50), lastErrorCode: "internal", failuresInARow: 2 },
    { id: "3", name: "sync_activity_07", lastOkAt: ago(60 * 45) }, { id: "4", name: "sync_activity_11", lastOkAt: ago(60 * 41) }, { id: "5", name: "sync:s1", lastOkAt: ago(1) },
  ]);
  const { nightly, late } = await read();
  expect(late).toEqual({ since: expect.any(String) });
  expect(nightly.map(({ title, failures }) => [title, failures])).toEqual([["Nightly tidy-up", 0], ["Saving the finished weeks", 2], ["Sync of activity in your CRM", 0]]);
  expect(nightly[1]!.problem?.next).toBeTruthy();
  await db.update(jobs).set({ lastOkAt: ago(60) });
  expect((await read()).late).toBeNull();
});

test("every job that runs by itself has a name and a sentence", () => {
  expect(coreJobs.map(({ name }) => name).filter((name) => !Object.hasOwn(JOBS, name))).toEqual([]);
  expect(modules.filter(({ job }) => job.run).map(({ manifest }) => manifest.name).filter((name) => !Object.hasOwn(MODULE_JOBS, name))).toEqual([]);
});
