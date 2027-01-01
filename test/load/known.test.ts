import { expect, test } from "vitest";
import { KEEP_RUNS_DAYS, MOST_A_DAY } from "../../src/automations/run.ts";
import { KEEP_MESSAGE_DAYS } from "../../src/current/messages.ts";
import { modules } from "../../src/modules/index.gen.ts";
import { coreJobs } from "../../src/ops/scheduler.ts";
import { CORE_JOBS, KEPT, MODULE_JOBS } from "./known.ts";

test("the load test knows every job of the clock, so that only the one it measures runs", () => {
  expect([...CORE_JOBS].sort()).toEqual(coreJobs.map(({ name }) => name).sort());
  expect([...MODULE_JOBS].sort()).toEqual(modules.filter(({ job }) => job.schedule && job.run).map(({ manifest }) => `module:${manifest.name}`).sort());
});

test("the made-up company keeps messages and runs for as long as the app does", () => {
  expect(KEPT).toEqual({ messageDays: KEEP_MESSAGE_DAYS, runDays: KEEP_RUNS_DAYS, runsADay: MOST_A_DAY });
});
