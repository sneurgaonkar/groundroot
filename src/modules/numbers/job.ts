import { defineJob } from "../../core/module.ts";
import { METRICS, presetPeriod, readBoard } from "../../metrics/index.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // Finished weeks are saved by the app itself, whether this page is on or off.
  schedule: null,
  read: ({ db, now, workspace }) => readBoard({ db, now, workspace }, METRICS, presetPeriod({ now, workspace }, "last_week")),
});
