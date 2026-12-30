// Only for tests: the sample company, and reviews of its weeks.
import { env } from "cloudflare:workers";
import { weeklyTotals } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import type { AskModel } from "../ai/index.ts";
import { AppError } from "../core/errors.ts";
import type { Workspace } from "../core/module.ts";
import { openDb } from "../db/index.ts";
import { workspace } from "../db/schema.ts";
import { runReview, startReview } from "./run.ts";
import { loadReview, listReviews, type Loaded } from "./store.ts";

export const db = openDb(env);
export const NOW = new Date("2027-03-10T15:00:00Z");
const ZONE = "America/New_York";
export const weeks = weeklyTotals(generateSample("2027-03-10", ZONE), "2027-03-10", ZONE);
export const startOf = (week: number): string => weeks[week - 1]!.start;

export async function addSample(): Promise<Workspace> {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: ZONE });
  await loadSample(env, { timeZone: ZONE }, NOW);
  return settings();
}
export const settings = async (): Promise<Workspace> => (await db.select().from(workspace))[0]!;

/** An AI that is switched off, which is how every test runs unless it brings its own. */
export const aiOff: AskModel = async () => { throw new AppError("ai_off"); };

/** An env whose Workflow only notes what it was asked to run. */
export function noted() {
  const started: { id: string; params: { work: "review"; week: string; by: string | null } }[] = [];
  return { started, env: { ...env, BACKUP: { create: async (run: (typeof started)[number]) => { started.push(run); return { id: run.id }; } } } as unknown as Env };
}

/** From the button to the finished draft, with every step run twice, as Cloudflare may do. */
export async function makeWeek(week: number, { ask = aiOff, replace = false, now = NOW, returned = [] as unknown[] } = {}): Promise<Loaded> {
  const starter = noted();
  await startReview(starter.env, db, await settings(), { week: startOf(week), replace }, { id: "person-editor", ipHash: "ip" }, now);
  const [{ id, params }] = starter.started as [(typeof starter.started)[number]];
  await runReview(env, id, params, async (_name, work) => { await work(); const result = await work(); returned.push(result); return result; }, ask, () => now);
  const made = (await listReviews(db, true)).find((one) => one.week === startOf(week) && one.status === "draft");
  return (await loadReview(db, made!.id))!;
}
