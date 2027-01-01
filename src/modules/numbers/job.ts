import { presetName } from "../../core/contract.ts";
import { AppError } from "../../core/errors.ts";
import { defineJob, type ReadContext } from "../../core/module.ts";
import { checkPeriod, METRICS, presetPeriod, readBoard, readTargets, type Period } from "../../metrics/index.ts";
import type { Body } from "./output.ts";

type Picked = { period: Period; preset: Body["preset"] };
/** The period in the address, so that a shared link isn't counted twice: once for last week and once for what it asks for. */
function pickedPeriod({ now, workspace, query = {} }: ReadContext): Picked {
  const clock = { now, workspace };
  const preset = presetName.safeParse(query.period).data ?? "last_week";
  const usual = { period: presetPeriod(clock, preset), preset };
  if (query.from === undefined || query.to === undefined) return usual;
  try {
    return { period: checkPeriod(clock, { from: query.from, to: query.to }), preset: null };
  } catch (error) {
    // The screen sees that these aren't the days in its address, asks for those and shows why they can't be used.
    if (error instanceof AppError && error.code === "period_not_usable") return usual;
    throw error;
  }
}

export const job = defineJob<Body>({
  // Finished weeks are saved by the app itself, whether this page is on or off.
  schedule: null,
  async read(ctx) {
    const { db, now, workspace } = ctx;
    const { period, preset } = pickedPeriod(ctx);
    const clock = { db, now, workspace };
    const [board, targets] = await Promise.all([readBoard(clock, METRICS, period), readTargets(clock)]);
    return { ...board, targets, preset };
  },
});
