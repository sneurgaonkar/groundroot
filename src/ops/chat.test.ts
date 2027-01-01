// The alerts and the morning message as the scheduler runs them, to Teams alone
// and to both chats. Nothing leaves: the two addresses are answered here.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { answerWith, SLACK_ADDRESS, source, TEAMS_ADDRESS } from "../connectors/test-helpers.ts";
import { sendDigest } from "../review/digest.ts";
import { loadReview } from "../review/store.ts";
import { alerts, attempts, moduleRuns, moduleSettings, outputs, sources, workspace } from "../db/schema.ts";
import { closeAlert, openAlert } from "./alerts.ts";
import { asJob } from "./identity.ts";
import { MORNING } from "./morning.ts";
import { constantJobs } from "./scheduler.ts";
import { addWorkspace, db, ORIGIN } from "./test-helpers.ts";

// 8 AM in New York is 13:00 UTC.
const at = (clock: string, day = "2027-01-05") => new Date(`${day}T${clock}:00Z`);
type Note = { to: "slack" | "teams"; text: string };
let notes: Note[];
let broken: ("slack" | "teams")[];
/** With only the tables on the job's own list, as at night. */
const run = async (name: string, now: Date) => {
  const job = constantJobs.find((one) => one.name === name)!;
  const [space] = await db.select().from(workspace);
  await job.run({ ...asJob({ env, db }, name, job.tables), now, workspace: space! });
  return notes.splice(0);
};
const connect = async (...kinds: Note["to"][]) => { for (const kind of kinds) await db.insert(sources).values(await source(kind, "direct", { key: kind === "slack" ? SLACK_ADDRESS : TEAMS_ADDRESS }, kind)); };

beforeEach(async () => {
  notes = []; broken = [];
  answerWith(({ url, body }) => {
    const to = url.host === "hooks.slack.com" ? "slack" as const : "teams" as const;
    if (broken.includes(to)) return new Response("", { status: 503 });
    notes.push({ to, text: to === "slack" ? body.text : body.attachments[0].content.body.map((block: any) => block.inlines.map((one: any) => one.text).join("")).join("\n") });
    return to === "slack" ? new Response("ok") : new Response(null, { status: 202 });
  });
  await addWorkspace({ timeZone: "America/New_York", reviewToSlack: true });
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Tern & Co's HubSpot", status: "connected", allowedActions: [] });
  await db.insert(moduleSettings).values({ id: MORNING, enabled: true, recipe: ORIGIN, updatedAt: at("12:00", "2027-01-01") });
});
afterEach(() => void vi.restoreAllMocks());

test("a company with Teams and no Slack gets its alerts and the morning message, each once", async () => {
  await connect("teams");
  await openAlert(db, "sync_failed", "s1", at("08:00"));
  expect(await run("send_alerts", at("08:15"))).toEqual([{ to: "teams", text: expect.stringContaining("The last sync of HubSpot failed.") }]);
  expect(await run("send_alerts", at("08:30"))).toEqual([]);
  await closeAlert(db, "sync_failed", "s1", at("09:00"));
  expect(await run("send_alerts", at("09:15"))).toEqual([{ to: "teams", text: "No longer a problem: The last sync of HubSpot failed." }]);

  await db.update(workspace).set({ morningNote: true });
  await openAlert(db, "sync_failed", "s1", at("10:00"));
  expect(await run("send_alerts", at("10:15"))).toEqual([]);
  const [morning, ...more] = await run(MORNING, at("13:00"));
  expect([morning!.to, more]).toEqual(["teams", []]);
  expect(morning!.text).toContain(`• The last sync of HubSpot failed. ${ORIGIN}/m/connections`);
  expect(morning!.text).not.toContain("Tern");
  expect(await run(MORNING, at("13:15"))).toEqual([]);
});

test("with both, an alert reaches each once, also when one of them is down for a while", async () => {
  await connect("slack", "teams");
  await openAlert(db, "sync_failed", "s1", at("08:00"));
  broken = ["teams"];
  expect((await run("send_alerts", at("08:15"))).map(({ to }) => to)).toEqual(["slack"]);
  expect(await run("send_alerts", at("08:30"))).toEqual([]);
  broken = [];
  expect((await run("send_alerts", at("08:45"))).map(({ to }) => to)).toEqual(["teams"]);
  expect(await run("send_alerts", at("09:00"))).toEqual([]);
  expect(await db.select({ to: alerts.sentTo }).from(alerts)).toEqual([{ to: "slack" }]);
});

test("with both, the one that missed the morning message gets it later, and nothing that came up in between is lost to the other", async () => {
  await connect("slack", "teams");
  await db.update(workspace).set({ morningNote: true });
  await openAlert(db, "sync_failed", "s1", at("08:00"));
  broken = ["teams"];
  expect((await run(MORNING, at("13:00"))).map(({ to }) => to)).toEqual(["slack"]);
  expect((await db.select().from(moduleRuns))[0]).toMatchObject({ status: "failed", errorPlain: "Slack or Teams didn't take it. It is tried again until noon." });
  expect(await run(MORNING, at("13:15"))).toEqual([]);

  await openAlert(db, "backup_failed", "", at("13:20"));
  broken = [];
  const late = await run(MORNING, at("13:30"));
  expect(late.map(({ to, text }) => [to, text.includes("2 problems")])).toEqual([["teams", true]]);
  expect((await db.select().from(moduleRuns))[0]).toMatchObject({ status: "ok", started: at("13:00") });
  expect(await run(MORNING, at("13:45"))).toEqual([]);

  const next = await run(MORNING, at("13:00", "2027-01-06"));
  expect(next.map(({ to, text }) => [to, text.includes("1 problem"), text.includes("HubSpot")])).toEqual(expect.arrayContaining([["slack", true, false], ["teams", true, false]]));
  expect(next).toHaveLength(2);
});

test("sending an approved review again reaches only the chat that didn't take it, also days later", async () => {
  await connect("slack", "teams");
  await db.insert(outputs).values({ id: "r1", module: "weekly-review", kind: "review", subjectRef: "week:2026-12-28", status: "approved", approvedAt: at("09:00"), createdAt: at("08:00"), sourcesJson: [],
    bodyJson: { v: 1, rev: 1, version: 1, week: { from: "2026-12-28", to: "2027-01-03" }, sample: false, summary: "A quiet week.", notes: [], written: "template", writtenCode: null, packet: { facts: {}, changes: {} }, slack: { state: "waiting", code: null, at: "2027-01-05T09:00:00.000Z" } } } as never);
  const send = async (again: boolean) => { const [space] = await db.select().from(workspace); return [await sendDigest(env, db, space!, (await loadReview(db, "r1"))!, ORIGIN, new Date(), again), notes.splice(0).map(({ to }) => to)]; };
  broken = ["slack"];
  expect(await send(false)).toEqual(["failed", ["teams"]]);
  broken = [];
  await db.update(attempts).set({ windowStart: new Date(Date.now() - 5 * 24 * 60 * 60_000) });
  expect(await send(true)).toEqual(["sent", ["slack"]]);
  expect(await send(true)).toEqual(["off", []]);
  expect((await db.select().from(outputs).where(eq(outputs.id, "r1")))[0]!.bodyJson).toMatchObject({ slack: { state: "sent" } });
});
