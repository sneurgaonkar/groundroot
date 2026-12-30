import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { addDays, instantOf, localParts } from "../core/dates.ts";
import type { LoadedModule, ModuleJob } from "../core/module.ts";
import { alerts, appErrors, attempts, auditEvents, invites, jobs, moduleRuns, moduleSettings, session, sources, user } from "../db/schema.ts";
import { PLATFORM_ROUTE } from "../connectors/settings.ts";
import { modules } from "../modules/index.gen.ts";
import { handleQueue } from "./queue.ts";
import { coreJobs, isAllowed, lastDue, runDueJobs, type Job } from "./scheduler.ts";
import { addWorkspace, db } from "./test-helpers.ts";

const EASTERN = "America/New_York";
const at = (day: string, clock: string, zone = EASTERN) => instantOf(day, clock, zone);
const tick = (now: Date, core: Job[], installed: LoadedModule[] = []) => runDueJobs(env, now, { core, modules: installed });
const jobOf = (run: () => Promise<void>, schedule: Job["schedule"] = { at: "06:00" }, name = "test"): Job => ({ name, schedule, run });
/** Without the one that says no backup was made yet. */
const jobAlerts = () => db.select().from(alerts).where(eq(alerts.kind, "job_failed"));
const row = async (name = "test") => (await db.select().from(jobs).where(eq(jobs.name, name)))[0]!;

test("with no workspace, nothing runs", async () => {
  const run = vi.fn(async () => {});
  await tick(at("2027-03-02", "06:00"), [jobOf(run)]);
  expect(run).not.toHaveBeenCalled();
  expect(await db.select().from(jobs)).toHaveLength(0);
});

test("a job runs once per local due time, and late if calls were missed", async () => {
  await addWorkspace();
  const run = vi.fn(async () => {});
  const go = (day: string, clock: string) => tick(at(day, clock), [jobOf(run)]);
  await go("2027-03-02", "06:00");
  await go("2027-03-02", "06:15");
  await go("2027-03-03", "05:45");
  expect(run).toHaveBeenCalledTimes(1);
  await go("2027-03-03", "06:00");
  expect(run).toHaveBeenCalledTimes(2);
  // Three days without a call: one late run, not three.
  await go("2027-03-06", "11:30");
  await go("2027-03-06", "11:45");
  expect(run).toHaveBeenCalledTimes(3);
  expect(await row()).toMatchObject({ lastDueKey: "2027-03-06T06:00", lockToken: null, lockedUntil: null, failuresInARow: 0 });
});

test("a due time from before the workspace existed doesn't count", async () => {
  await addWorkspace({ createdAt: at("2027-03-02", "12:00") });
  const run = vi.fn(async () => {});
  await tick(at("2027-03-02", "12:15"), [jobOf(run)]);
  expect(run).not.toHaveBeenCalled();
  await tick(at("2027-03-03", "06:00"), [jobOf(run)]);
  expect(run).toHaveBeenCalledTimes(1);
});

test("moving to another time zone doesn't repeat a job for a due time that is done", async () => {
  await addWorkspace();
  const run = vi.fn(async () => {});
  await tick(at("2027-03-02", "06:00"), [jobOf(run)]);
  await env.DB.prepare("UPDATE workspace SET time_zone = 'America/Los_Angeles'").run();
  await tick(at("2027-03-02", "06:15"), [jobOf(run)]);
  await tick(at("2027-03-02", "06:00", "America/Los_Angeles"), [jobOf(run)]);
  expect(run).toHaveBeenCalledTimes(1);
});

test("two calls at the same moment run a job once", async () => {
  await addWorkspace();
  const run = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
  const now = at("2027-03-02", "06:00");
  await Promise.all([1, 2, 3].map(() => tick(now, [jobOf(run)])));
  expect(run).toHaveBeenCalledTimes(1);
});

describe("a run that dies", () => {
  const die = (now: Date) => db.update(jobs).set({ lockToken: "dead", lockedUntil: new Date(now.getTime() + 20 * 60_000), lastDueKey: null });

  test("is repeated after its lock runs out, and counts as a failure", async () => {
    await addWorkspace();
    const run = vi.fn(async () => {});
    const now = at("2027-03-02", "06:00");
    await tick(now, [jobOf(run)]);
    await die(now);
    await tick(new Date(now.getTime() + 15 * 60_000), [jobOf(run)]);
    expect(run).toHaveBeenCalledTimes(1);
    await tick(new Date(now.getTime() + 30 * 60_000), [jobOf(async () => { expect(await row()).toMatchObject({ failuresInARow: 1, lastErrorCode: "job_crashed" }); await run(); })]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(await row()).toMatchObject({ failuresInARow: 0, lastErrorCode: null });
  });

  test("three times is left alone until the next due time, with an alert", async () => {
    await addWorkspace();
    const run = vi.fn(async () => {});
    const now = at("2027-03-02", "06:00");
    await tick(now, [jobOf(run)]);
    await die(now);
    await db.update(jobs).set({ failuresInARow: 2 });
    await tick(new Date(now.getTime() + 30 * 60_000), [jobOf(run)]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await jobAlerts()).toMatchObject([{ kind: "job_failed", subject: "test", closedAt: null }]);
    await tick(new Date(now.getTime() + 24 * 60 * 60_000), [jobOf(run)]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

test("one failing job doesn't stop the others, and the third failure in a row opens an alert that a good run closes", async () => {
  await addWorkspace();
  const other = vi.fn(async () => {});
  let broken = true;
  const list = [
    jobOf(async () => { if (broken) throw new Error("maya@quillmere.example"); }),
    jobOf(other, { at: "06:00" }, "other"),
  ];
  for (let n = 0; n < 3; n++) {
    expect(await jobAlerts()).toHaveLength(0);
    await tick(at(addDays("2027-03-02", n), "06:00"), list);
    await tick(at(addDays("2027-03-02", n), "06:15"), list);
    expect(await row()).toMatchObject({ failuresInARow: n + 1, lastErrorCode: "internal", lastDueKey: `${addDays("2027-03-02", n)}T06:00` });
  }
  expect(other).toHaveBeenCalledTimes(3);
  expect(await jobAlerts()).toMatchObject([{ kind: "job_failed", subject: "test", closedAt: null }]);
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "internal", route: "job:test", times: 3 }]);
  broken = false;
  await tick(at("2027-03-05", "06:00"), list);
  expect((await jobAlerts())[0]!.closedAt).not.toBeNull();
  expect(await row()).toMatchObject({ failuresInARow: 0, lastErrorCode: null });
});

test("a schedule between 1:00 and 3:00, or one that isn't a time, is refused without stopping the others", async () => {
  for (const clock of ["00:00", "00:59", "03:00", "23:59"]) expect(isAllowed({ at: clock as "06:00" })).toBe(true);
  for (const clock of ["01:00", "1:30", "02:30", "02:59", "25:00", "nope"]) expect(isAllowed({ at: clock as "06:00" })).toBe(false);
  await addWorkspace();
  const [never, other] = [vi.fn(async () => {}), vi.fn(async () => {})];
  await tick(at("2027-03-02", "06:00"), [jobOf(never, { at: "02:30" }, "bad"), jobOf(other)]);
  expect(never).not.toHaveBeenCalled();
  expect(other).toHaveBeenCalledTimes(1);
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "job_bad_schedule", route: "job:bad" }]);
});

test("every job that ships has an allowed schedule", () => {
  for (const { schedule } of coreJobs) expect(isAllowed(schedule)).toBe(true);
  for (const { manifest, job } of modules) if (job.schedule) expect(isAllowed(job.schedule), manifest.name).toBe(true);
});

test("the due time follows local clocks through both clock changes", () => {
  for (const zone of [EASTERN, "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix"]) {
    for (const sunday of ["2027-03-14", "2027-11-07"]) {
      for (const clock of ["00:15", "03:00", "06:00"] as const) {
        const seen = new Set<string>();
        for (let now = at(addDays(sunday, -1), "12:00", zone).getTime(); now <= at(addDays(sunday, 1), "11:45", zone).getTime(); now += 15 * 60_000) {
          const due = lastDue({ at: clock }, zone, new Date(now));
          expect(due.at.getTime()).toBeLessThanOrEqual(now);
          seen.add(due.key);
        }
        expect([...seen]).toEqual([-1, 0, 1].map((n) => `${addDays(sunday, n)}T${clock}`));
      }
      // The weekly review: Monday, 6 AM local, right after the clocks changed.
      const monday = addDays(sunday, 1);
      expect(lastDue({ at: "06:00", weekday: 1 }, zone, at(monday, "05:59", zone)).key).toBe(`${addDays(monday, -7)}T06:00`);
      expect(lastDue({ at: "06:00", weekday: 1 }, zone, at(monday, "06:00", zone)).key).toBe(`${monday}T06:00`);
    }
  }
});

describe("a module's job", () => {
  const moduleOf = (job: Partial<ModuleJob<unknown>>, enabledByDefault = true): LoadedModule => ({
    manifest: { name: "demo", title: "Demo", description: "", release: 1, roles: ["owner"], needs: [], enabledByDefault, order: 1 },
    job: { schedule: { at: "06:00" }, read: async () => null, ...job }, output: z.null(), recipe: "",
  });

  test("runs only while the module is on", async () => {
    await addWorkspace();
    const run = vi.fn(async () => ({ status: "ok" as const, inputIds: [] }));
    const go = (day: string, enabledByDefault: boolean) => tick(at(day, "06:00"), [], [moduleOf({ run }, enabledByDefault)]);
    await go("2027-03-02", false);
    expect(run).toHaveBeenCalledTimes(0);
    await go("2027-03-03", true);
    expect(run).toHaveBeenCalledTimes(1);
    await db.insert(moduleSettings).values({ id: "demo", enabled: false });
    await go("2027-03-04", true);
    expect(run).toHaveBeenCalledTimes(1);
    await db.update(moduleSettings).set({ enabled: true });
    await go("2027-03-05", false);
    expect(run).toHaveBeenCalledTimes(2);
  });

  test("one without a schedule or a run never runs by itself", async () => {
    await addWorkspace();
    await tick(at("2027-03-02", "06:00"), [], [moduleOf({}), moduleOf({ schedule: null, run: async () => { throw new Error("ran"); } })]);
    expect(await db.select().from(moduleRuns)).toHaveLength(0);
  });

  test("is recorded with what it used, or with a plain reason", async () => {
    await addWorkspace();
    await db.insert(moduleRuns).values({ id: "old", module: "demo", started: new Date(0), status: "running", inputIdsJson: [] });
    await tick(at("2027-03-02", "06:00"), [], [moduleOf({ run: async (ctx) => { expect(ctx.workspace.name).toBe("Quillmere Shifts"); return { status: "partial", inputIds: ["d1", "d2"] }; } })]);
    await tick(at("2027-03-03", "06:00"), [], [moduleOf({ run: async () => { throw new Error("maya@quillmere.example"); } })]);
    const runs = await db.select().from(moduleRuns).orderBy(moduleRuns.started);
    expect(runs).toMatchObject([
      { id: "old", status: "failed", errorPlain: "It stopped partway." },
      { module: "demo", status: "partial", inputIdsJson: ["d1", "d2"], errorPlain: null },
      { module: "demo", status: "failed", errorPlain: "Something went wrong on our side." },
    ]);
    for (const run of runs) expect(run.finished).not.toBeNull();
    expect(await row("module:demo")).toMatchObject({ failuresInARow: 1 });
  });
});

test("the nightly tidy-up removes only what has run out", async () => {
  await addWorkspace();
  const now = at("2027-03-02", "00:15");
  const ago = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);
  await db.insert(user).values({ id: "u", name: "Maya", email: "maya@quillmere.example" });
  await db.insert(session).values([{ id: "over", token: "a", userId: "u", expiresAt: ago(1) }, { id: "live", token: "b", userId: "u", expiresAt: ago(-1) }]);
  const invite = (id: string, expiresAt: Date, usedAt: Date | null = null) => ({ id, purpose: "invite" as const, tokenHash: id, email: "leo@quillmere.example", role: "reader" as const, createdBy: "u", expiresAt, usedAt });
  await db.insert(invites).values([invite("long-expired", ago(31)), invite("long-used", ago(-1), ago(31)), invite("expired", ago(29)), invite("open", ago(-1))]);
  const error = (id: string, lastSeen: Date) => ({ id, fingerprint: id, code: "internal", route: "/", version: "1", firstSeen: lastSeen, lastSeen, times: 1 });
  await db.insert(appErrors).values([error("old", ago(91)), error("recent", ago(89))]);
  await db.insert(attempts).values([{ key: "old", windowStart: ago(2), times: 1 }, { key: "recent", windowStart: ago(0), times: 1 }]);
  await db.insert(auditEvents).values({ id: "ancient", happenedAt: new Date(0), action: "sign_in", result: "ok" });
  await tick(now, coreJobs.filter((job) => job.name === "tidy_up"));
  const ids = async (table: typeof session | typeof invites | typeof appErrors | typeof auditEvents) => (await db.select({ id: table.id }).from(table)).map((found) => found.id).sort();
  expect(await ids(session)).toEqual(["live"]);
  expect(await ids(invites)).toEqual(["expired", "open"]);
  expect(await ids(appErrors)).toEqual(["recent"]);
  expect((await db.select().from(attempts)).map((found) => found.key)).toEqual(["recent"]);
  expect(await ids(auditEvents)).toEqual(["ancient"]);
});

test("the weekly backup starts on Sunday morning, once", async () => {
  await addWorkspace();
  const create = vi.fn(async () => ({}));
  const using = { ...env, BACKUP: { create } } as unknown as Env;
  for (const [day, clock] of [["2027-01-02", "23:45"], ["2027-01-03", "04:45"]] as const) await runDueJobs(using, at(day, clock));
  expect(create).not.toHaveBeenCalled();
  for (const clock of ["05:00", "05:15", "23:00"]) await runDueJobs(using, at("2027-01-03", clock));
  expect(create).toHaveBeenCalledTimes(1);
});

test("a message nobody knows is retried, so that it ends in the failed queue, and is logged without its text", async () => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const messages = [1, 2].map((n) => ({ id: `m${n}`, attempts: 3, body: { kind: "maya@quillmere.example" }, retry: vi.fn(), ack: vi.fn() }));
  await handleQueue({ messages } as unknown as MessageBatch, env);
  spy.mockRestore();
  for (const message of messages) expect([message.retry.mock.calls.length, message.ack.mock.calls.length]).toEqual([1, 0]);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain("queue_unknown_message");
  expect(lines.join()).not.toContain("quillmere");
});

describe("the nightly sync", { timeout: 60_000 }, () => {
  const source = (id: string, values: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind: "hubspot", route: PLATFORM_ROUTE as typeof PLATFORM_ROUTE, label: id, status: "connected" as const, allowedActions: [], ...values });
  /** Goes through a stretch of time in quarter hours and notes when each source was started, in local time. */
  async function starts(from: Date, hours: number, zone: string): Promise<string[]> {
    const found: string[] = [];
    let now = from;
    const using = { ...env, BACKUP: { create: async () => ({}) }, SYNC: { create: async ({ params }: { params: { sourceId: string } }) => {
      const { day, clock } = localParts(now, zone);
      found.push(`${params.sourceId} ${day} ${clock}`);
      // Each run ends at once, so the next night finds the lock free.
      await db.update(jobs).set({ lockToken: null, lockedUntil: null }).where(eq(jobs.name, `sync:${params.sourceId}`));
      return {};
    } } } as unknown as Env;
    for (; now < new Date(from.getTime() + hours * 3_600_000); now = new Date(now.getTime() + 15 * 60_000)) await runDueJobs(using, now, { core: coreJobs, modules: [] });
    return found;
  }

  test("runs at 3:00 AM, and at 4:00 AM on Monday, once for each tool that syncs by itself", async () => {
    await addWorkspace();
    await db.insert(sources).values([
      source("a"), source("b", { kind: "google_analytics" }), source("direct", { route: "direct" }), source("file", { route: "csv" }), source("off", { status: "disconnected" }), source("stopped", { status: "needs_attention" }),
      source("chat", { kind: "slack" }), source("platform", { kind: "platform" }), source("smp_source", { kind: "sample", route: "sample" }),
    ]);
    const found = await starts(at("2027-01-16", "12:00"), 60, EASTERN); // Saturday noon to Tuesday. Saturday's own was missed.
    expect(found).toEqual(["2027-01-16 12:00", "2027-01-17 03:00", "2027-01-18 04:00"].flatMap((time) => ["a", "b", "direct"].map((id) => `${id} ${time}`)));
  });

  // Clocks change on March 14 and November 7, 2027, both Sundays.
  for (const zone of [EASTERN, "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix"]) {
    test(`runs once a night over both weekends when clocks change, in ${zone}`, async () => {
      await addWorkspace({ timeZone: zone });
      await db.insert(sources).values(source("a"));
      for (const [saturday, sunday, monday] of [["2027-03-13", "2027-03-14", "2027-03-15"], ["2027-11-06", "2027-11-07", "2027-11-08"]] as const) {
        expect(await starts(at(saturday, "00:00", zone), 71, zone)).toEqual([
          `a ${saturday} 00:00`, // Friday's, which was missed
          `a ${saturday} 03:00`, `a ${sunday} 03:00`, `a ${monday} 04:00`,
        ]);
      }
    });
  }

  test("a night missed on Sunday is caught up on Monday, before Monday's own", async () => {
    await addWorkspace();
    await db.insert(sources).values(source("a"));
    await starts(at("2027-01-16", "03:00"), 1, EASTERN);
    expect(await starts(at("2027-01-18", "01:00"), 4, EASTERN)).toEqual(["a 2027-01-18 01:00", "a 2027-01-18 04:00"]);
  });

  test("one tool that can't start doesn't stop the others, and the job says it failed", async () => {
    await addWorkspace();
    await db.insert(sources).values([source("a"), source("b")]);
    const started: string[] = [];
    const using = { ...env, SYNC: { create: async ({ params }: { params: { sourceId: string } }) => { if (started.push(params.sourceId) === 1) throw new Error("down"); } } } as unknown as Env;
    await runDueJobs(using, at("2027-01-13", "03:00"), { core: coreJobs.filter((job) => job.name === "sync_sources"), modules: [] });
    expect(started).toHaveLength(2);
    expect(await row("sync_sources")).toMatchObject({ lastErrorCode: "sync_not_started" });
  });
});
