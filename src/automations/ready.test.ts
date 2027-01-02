import { env } from "cloudflare:workers";
import { and, eq, gt } from "drizzle-orm";
import { expect, test } from "vitest";
import { setOff } from "../../sample/automations-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { campaigns, dealEvents, deals, leads, workspace } from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { findHappenings } from "./find.ts";
import { READY } from "./ready.ts";
import { runAutomations } from "./run.ts";

const ZONE = "America/New_York", DAY = 86_400_000;
const acted = async (now: Date): Promise<Record<string, string[]>> => {
  const [settings] = await db.select().from(workspace);
  const found: Record<string, string[]> = {};
  for (const { id, rule } of READY) {
    const all = await findHappenings({ db, now, workspace: settings! }, rule, { since: new Date(now.getTime() - 30 * DAY), sample: true });
    expect(all.blind, id).toBe(false);
    // A number has no record of its own, so its key is taken: what moved, and in which week.
    found[id] = all.found.map(({ key, subject }) => (subject === null ? key.slice(key.indexOf(":") + 1) : subject.slice(subject.indexOf(":") + 1)));
  }
  return found;
};
const sorted = (found: Record<string, readonly string[]>) => Object.fromEntries(Object.entries(found).map(([name, ids]) => [name, [...ids].sort()]));

test("each ready-made one acts on exactly the records in the answer key", async () => {
  await addWorkspace({ timeZone: ZONE });
  const seen = new Set<string>();
  for (const today of ["2027-03-09", "2027-03-12", "2027-03-15"]) {
    const now = new Date(`${today}T15:00:00Z`);
    await loadSample(env, { timeZone: ZONE }, now);
    const key = setOff(generateSample(today, ZONE), ZONE, now);
    expect(Object.keys(key).sort()).toEqual(READY.map(({ id }) => id).sort());
    expect(sorted(await acted(now)), today).toEqual(sorted(key));
    for (const [name, ids] of Object.entries(key)) if (ids.length > 0) seen.add(name);
  }
  // The made-up company never makes one of them send anything.
  expect(await runAutomations({ db, env, now: new Date("2027-03-15T15:00:00Z"), workspace: (await db.select().from(workspace))[0]! }, (async () => { throw new Error("sent"); }) as never)).toBeUndefined();

  // These never happen in the sample: a campaign over its plan or without leads, a date that passed, and a large deal
  // that falls back or is won. So a few records are changed here, and the rows that the key is worked out from with them.
  const now = new Date("2027-03-15T15:00:00Z"), rows = generateSample("2027-03-15", ZONE);
  const large = rows.deals.filter((one) => one.isOpen && one.amount! >= 25_000_00 && one.stage !== "Discovery"), [late, back, won] = large;
  expect(large.length).toBeGreaterThanOrEqual(3);
  const change = async (id: string, values: Partial<typeof deals.$inferInsert>, moved?: { from: string; to: string }) => {
    Object.assign(rows.deals.find((one) => one.id === id)!, values);
    await db.update(deals).set(values).where(eq(deals.id, id));
    if (!moved) return;
    const event = { id: `smp_changed_${id}`, sourceId: rows.deals[0]!.sourceId, externalId: `changed_${id}`, dealId: id, field: "stage" as const, oldValue: moved.from, newValue: moved.to, happenedAt: new Date(now.getTime() - DAY), origin: "crm" as const };
    rows.dealEvents.push(event);
    await db.insert(dealEvents).values(event);
  };
  const stage = (deal: typeof late, name: string) => rows.stages.find((one) => one.pipelineId === deal!.pipelineId && one.name === name)!.id!;
  await change(late!.id!, { closeDate: "2027-03-12" });
  await change(back!.id!, { stage: "Discovery", stageId: stage(back, "Discovery") }, { from: back!.stage, to: "Discovery" });
  await change(won!.id!, { stage: "Closed won", stageId: stage(won, "Closed won"), isOpen: false, isWon: true, closedAt: new Date(now.getTime() - DAY) }, { from: won!.stage, to: "Closed won" });
  rows.campaigns.find((one) => one.id === "smp_campaign_3")!.budget = 100_00;
  await db.update(campaigns).set({ budget: 100_00 }).where(eq(campaigns.id, "smp_campaign_3"));
  const cut = new Date(now.getTime() - 9 * DAY);
  rows.leads = rows.leads.filter((one) => one.campaign !== "google-brand" || one.createdOn <= cut);
  await db.delete(leads).where(and(eq(leads.campaign, "google-brand"), gt(leads.createdOn, cut)));
  const key = setOff(rows, ZONE, now), after = await acted(now);
  for (const name of ["close-passed", "large-back", "large-won", "ad-spend", "no-leads"]) { expect(sorted(after)[name], name).toEqual(sorted(key)[name]); if (key[name]!.length > 0) seen.add(name); }
  expect(READY.map(({ id }) => id).filter((id) => !seen.has(id))).toEqual([]);
}, 120_000);
