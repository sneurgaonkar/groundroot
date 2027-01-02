import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { decryptText } from "../core/crypto.ts";
import { companies, dailyMetrics, sources, syncRuns } from "../db/schema.ts";
import { job } from "../modules/connections/job.ts";
import { output } from "../modules/connections/output.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { openConnector, retireOldConnections } from "./index.ts";
import { openSettings, RETIRED_KEY_KIND, RETIRED_ROUTE } from "./settings.ts";
import { addWorkspace, answerWith, context, db, json, oldSource, source } from "./test-helpers.ts";
import type { SourceRow } from "./types.ts";

let sent: unknown[];
beforeEach(() => void (sent = answerWith(() => json({}))));
// Nothing here may reach the outside, not even to say goodbye.
afterEach(() => { expect(sent).toEqual([]); vi.restoreAllMocks(); });

const KEY_ROW = async (): Promise<SourceRow> => ({ ...(await oldSource("hubspot", { key: "old-service-key", url: "https://old.example" }, "platform")), kind: RETIRED_KEY_KIND, label: "Connection platform", status: "disconnected" });
const row = async (id: string) => (await db.select().from(sources).where(eq(sources.id, id)))[0]!;
const shown = async () => output.parse(await job.read({ db, env, now: new Date(), workspace: { timeZone: "America/New_York" } as never, role: "owner" })).tools;
const started = "2027-01-04T10:00:00.000Z";

async function oldInstall() {
  // One at a time: D1 takes at most 100 values in a statement.
  const rows: SourceRow[] = [
    await KEY_ROW(),
    { ...(await oldSource("hubspot", { tenant: "t1", matches: { companies: { name: "Company" } } }, "crm")), lastOkAt: new Date() },
    { ...(await oldSource("search_console", { choice: { id: "sc-domain:x.example", label: "x.example" }, brandWords: ["harbor"], tenant: "t2" }, "web")), lastOkAt: new Date() },
    { ...(await oldSource("slack", { choice: { id: "C1", label: "#growth" }, tenant: "t3" }, "chat")) },
    { ...(await oldSource("google_analytics", { tenant: "t4", pending: { route: "platform", startedAt: started, signedIn: true } }, "half")), status: "disconnected" },
    await source("ad_spend", "csv", {}, "file"),
  ];
  for (const old of rows) await db.insert(sources).values(old);
  await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "1", name: "Harbor Lane" });
  await db.insert(syncRuns).values({ id: "r1", sourceId: "crm", started: new Date(1), status: "ok" });
  await db.insert(dailyMetrics).values({ id: "d1", sourceId: "web", externalId: "d1", day: "2027-02-01", source: "search_console", metric: "search_clicks", dimensionsJson: {}, value: 1, isFinal: true });
}

test("the old key is forgotten, and each tool waits to be connected again with everything it had", async () => {
  await oldInstall();
  await retireOldConnections(context);
  expect(await row("platform")).toBeUndefined();
  for (const id of ["crm", "web", "chat"]) expect(await row(id), id).toMatchObject({ route: RETIRED_ROUTE, status: "needs_attention" });
  expect(await row("half")).toMatchObject({ status: "disconnected" });
  expect(await row("file")).toMatchObject({ route: "csv", status: "connected" });
  // The name of the sign-in at the service is gone, and the owner's own choices stay.
  const raw = async (id: string) => decryptText(env.ENCRYPTION_SECRET, `source:${id}`, (await row(id)).secretEncrypted!);
  for (const id of ["crm", "web", "chat", "half"]) expect(await raw(id)).not.toMatch(/tenant|"platform"/);
  expect(await openSettings(env, await row("web"))).toEqual({ choice: { id: "sc-domain:x.example", label: "x.example" }, brandWords: ["harbor"] });
  expect(await openSettings(env, await row("crm"))).toEqual({ matches: { companies: { name: "Company" } } });
  expect([await db.$count(companies), await db.$count(dailyMetrics), await db.$count(syncRuns)]).toEqual([1, 1, 1]);
});

test("a second time changes nothing", async () => {
  await oldInstall();
  await retireOldConnections(context);
  const before = await db.select().from(sources);
  await retireOldConnections(context);
  expect(await db.select().from(sources)).toEqual(before);
});

test("the page says what happened from the first moment, before anything was tidied", async () => {
  await oldInstall();
  for (const step of ["before", "after"]) {
    const tools = await shown();
    const of = (kind: string) => tools.find((tool) => tool.kind === kind)!.connection;
    for (const kind of ["hubspot", "search_console", "slack"]) {
      expect(of(kind), `${kind} ${step}`).toMatchObject({ state: "needs_attention", route: "direct", problem: { what: expect.stringContaining("no longer uses"), next: expect.stringContaining("Connect it again") } });
    }
    expect(of("google_analytics")).toBeNull();
    expect([of("search_console")!.choice, of("slack")!.choice]).toEqual(["x.example", null]);
    expect(JSON.stringify(tools)).not.toMatch(new RegExp(["cor", "sair"].join(""), "i"));
    await retireOldConnections(context);
  }
});

test("nothing is read over an old connection any more", async () => {
  for (const kind of ["hubspot", "google_analytics", "search_console", "slack"] as const) await expect(openConnector(context, await oldSource(kind, { tenant: "t" }))).rejects.toMatchObject({ code: "connection_retired" });
});

test("what can't be opened stays shut, and is still marked", async () => {
  await db.insert(sources).values({ ...(await oldSource("hubspot", {}, "crm")), secretEncrypted: "sealed-with-another-password" });
  await retireOldConnections(context);
  expect(await row("crm")).toMatchObject({ status: "needs_attention", secretEncrypted: "sealed-with-another-password" });
});

test("the version before this one can still open what is left", async () => {
  // Its rules for saved settings, as they were.
  const before = z.object({
    key: z.string().optional(), choice: z.object({ id: z.string(), label: z.string() }).optional(), brandWords: z.array(z.string()).optional(), tenant: z.string().optional(),
    pending: z.object({ route: z.enum(["platform", "csv"]), startedAt: z.iso.datetime(), signedIn: z.boolean() }).optional(),
  });
  await oldInstall();
  await db.insert(sources).values([await source("other_crm", "csv", { pending: { route: "csv", startedAt: started, signedIn: false } }, "new")]);
  await db.insert(sources).values([await source("hubspot", "direct", { key: "k", waiting: { key: "k2", startedAt: started } }, "new2")]);
  await retireOldConnections(context);
  for (const saved of await db.select().from(sources)) {
    if (saved.secretEncrypted) expect(before.safeParse(JSON.parse(await decryptText(env.ENCRYPTION_SECRET, `source:${saved.id}`, saved.secretEncrypted))).success, saved.id).toBe(true);
  }
});

test("the scheduler does it by itself, without a sign that anything failed", async () => {
  await addWorkspace();
  await oldInstall();
  await runDueJobs({ ...env, BACKUP: { create: async () => ({}) }, SYNC: { create: async () => ({}) } } as unknown as Env, new Date(), { core: [], modules: [] });
  expect(await row("platform")).toBeUndefined();
  expect(await row("crm")).toMatchObject({ status: "needs_attention" });
});
