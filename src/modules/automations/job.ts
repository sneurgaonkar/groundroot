import { readAutomations } from "../../automations/read.ts";
import { defineJob } from "../../core/module.ts";
import type { Body } from "./output.ts";

/** The automations themselves run every 15 minutes: see constantJobs in src/ops/scheduler.ts. */
export const job = defineJob<Body>({ schedule: null, synced: false, read: readAutomations });
