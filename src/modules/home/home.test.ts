import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { openDb } from "../../db/index.ts";
import { alerts, campaigns, changes, companies, decisions, facts, meetings, moduleRuns, outputs, sources, user, watchedPages, workspace } from "../../db/schema.ts";
import { addSample, makeWeek, startOf } from "../../review/test-kit.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
async function read(role: "owner" | "editor" | "reader" = "reader") {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" }).onConflictDoNothing();
  const [settings] = await db.select().from(workspace);
  return output.parse(await job.read({ db, env, now: new Date(), workspace: settings!, role }));
}

test("an empty install gives an empty page, not an error", async () => {
  expect(await read()).toMatchObject({ empty: true, standouts: { state: "nothing", found: [] }, numbers: { cards: [] }, waiting: { draftFacts: 0, suggestions: 0, review: null, signals: 0, campaigns: 0, connections: [], problems: null, questions: { total: 0, newest: null } }, firstSteps: null, changes: [], runs: [] });
});

test("it shows changes newest first, only open questions, and only runs that need a look", async () => {
  await db.batch([
    db.insert(sources).values({ id: "s1", kind: "other_crm", route: "csv", label: "Trade show list", status: "connected", allowedActions: [], secretEncrypted: "sealed" }),
    db.insert(changes).values([{ id: "c1", happenedOn: "2027-02-01", kind: "website", title: "Older", origin: "person" }, { id: "c2", happenedOn: "2027-02-09", kind: "website", title: "Newer", origin: "person" }]),
    db.insert(decisions).values((["open", "decided"] as const).map((status) => ({ id: status, kind: "definition", question: `Is it ${status}?`, optionAJson: 1, optionBJson: 2, evidenceJson: [], status }))),
    db.insert(moduleRuns).values([
      { id: "r1", module: "weekly-review", started: new Date(0), status: "partial", inputIdsJson: [], errorPlain: "Two calls couldn't be read." },
      // This one failed at the same moment, and has finished since.
      { id: "r2", module: "ask", started: new Date(0), status: "failed", inputIdsJson: [], errorPlain: "It stopped." },
      { id: "r3", module: "ask", started: new Date(1000), status: "ok", inputIdsJson: [] },
    ]),
  ]);
  const page = await read("editor");
  expect(page.empty).toBe(false);
  expect(page.waiting.questions).toEqual({ total: 1, newest: "Is it open?" });
  expect(page.changes.map((change) => change.title)).toEqual(["Newer", "Older"]);
  expect(page.runs).toEqual([{ id: "r1", module: "weekly-review", started: "1970-01-01T00:00:00.000Z", status: "partial", errorPlain: "Two calls couldn't be read." }]);
});

test("what is waiting is counted for those who can act on it, and only an owner hears about problems and first steps", async () => {
  const now = new Date();
  const fact = (id: string, key: string, status: "draft" | "approved" | "retired") => ({ id, key, type: "definition" as const, statement: "Made up.", status });
  await db.batch([
    db.insert(sources).values([
      { id: "s1", kind: "hubspot", route: "direct", label: "HubSpot", status: "needs_attention", allowedActions: [] },
      { id: "s2", kind: "google_analytics", route: "direct", label: "Analytics", status: "connected", allowedActions: [] },
    ]),
    db.insert(facts).values([fact("f1", "definition.lead", "draft"), fact("f2", "definition.lead", "retired"), fact("f3", "company.name", "approved")]),
    db.insert(alerts).values([{ id: "a1", kind: "source_failed", subject: "s1", openedAt: now }, { id: "a2", kind: "source_failed", subject: "s2", openedAt: now, closedAt: now }]),
    db.insert(user).values({ id: "u1", name: "Maya Ortiz", email: "maya@harborlane.example", createdAt: now, updatedAt: now } as typeof user.$inferInsert),
  ]);
  expect((await read("editor")).waiting).toEqual({ draftFacts: 1, suggestions: 0, review: null, meetings: null, signals: 0, campaigns: 0, connections: [{ id: "s1", label: "HubSpot" }], problems: null, questions: { total: 0, newest: null } });
  const today = localDay(now, "UTC");
  const campaign = (id: string, days: number, status: "planned" | "running") => ({ id, name: id, channel: "email", startsOn: addDays(today, days), linkTag: id, status });
  const change = (id: string, status: "draft" | "dismissed") => ({ id, module: "signals", kind: "page_change", subjectRef: "w1", bodyJson: {}, sourcesJson: [], status });
  await db.batch([
    db.insert(campaigns).values([campaign("soon", 5, "planned"), campaign("late", -3, "planned"), campaign("later", 20, "planned"), campaign("on", 2, "running")]),
    db.insert(watchedPages).values({ id: "w1", url: "https://brindlecrew.example/pricing", kind: "competitor" }),
    db.insert(outputs).values([change("o1", "draft"), change("o2", "dismissed")]),
  ]);
  expect((await read("editor")).waiting).toMatchObject({ signals: 1, campaigns: 2 });
  // A reader can't open drafts or Connections, so nothing waits for them.
  expect((await read()).waiting).toEqual({ draftFacts: 0, suggestions: 0, review: null, meetings: null, signals: 0, campaigns: 0, connections: [], problems: null, questions: { total: 0, newest: null } });
  // A CRM that has to be connected again doesn't count as done, nor does a fact about something else.
  expect(await read("owner")).toMatchObject({ waiting: { problems: 1 }, firstSteps: { crm: false, definitions: false, people: false } });
  await db.batch([db.update(sources).set({ status: "connected" }), db.update(facts).set({ status: "approved" }).where(eq(facts.id, "f1"))]);
  expect((await read("owner")).firstSteps).toEqual({ crm: true, definitions: true, people: false });
});

test("a weekly review waits for owners and editors until someone approves it", async () => {
  await addSample();
  const made = await makeWeek(21);
  const waits = { id: made.id, from: startOf(21), to: made.body.week.to };
  expect((await read("editor")).waiting.review).toEqual(waits);
  expect((await read("owner")).waiting.review).toEqual(waits);
  expect((await read()).waiting.review).toBeNull();
  await db.update(outputs).set({ status: "approved", approvedAt: new Date() }).where(eq(outputs.id, made.id));
  expect((await read("owner")).waiting.review).toBeNull();
});

test("it shows last week's few numbers once a tool brings them", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  await loadSample(env, { timeZone: "America/New_York" }, new Date());
  const page = await read();
  const { cards } = page.numbers;
  expect(cards.map((card) => card.definition.id)).toEqual(["leads", "qualified_leads", "open_pipeline", "won_revenue"]);
  expect(cards.every((card) => card.value !== null)).toBe(true);
  // Key actions isn't among the few, and still stands out.
  expect(page.standouts.found.map((one) => [one.id, one.state])).toEqual([["leads", "above"], ["key_events", "above"]]);
  expect(page.changes.length).toBeGreaterThan(5);
});

test("it counts as empty until something brings data: not Slack, the old key's own row or an unfinished connection", async () => {
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], ...more });
  await db.insert(sources).values([source("chat", "slack"), source("key", "platform"), source("unfinished", "search_console", { status: "disconnected" })]);
  expect((await read()).empty).toBe(true);
  for (const one of [source("crm", "hubspot"), source("replaced", "other_crm", { status: "disconnected", lastOkAt: new Date(0) }), source("smp_source", "sample", { route: "sample" })]) {
    await db.insert(sources).values(one);
    expect((await read()).empty, one.id).toBe(false);
    await db.delete(sources).where(eq(sources.id, one.id));
  }
});

test("tomorrow's meetings with a known company are counted, but not for a reader, who sees no briefs", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "UTC" });
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  await db.insert(companies).values({ id: "c1", sourceId: "s1", externalId: "c1", name: "Harborlane Clinic" });
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await db.insert(meetings).values(["c1", null].map((companyId, i) => ({ id: `m${i}`, sourceId: "s1", externalId: `m${i}`, companyId, startsAt: new Date(`${day}T12:00:00Z`), title: "Demo", guestsHashJson: ["g1"] })));
  expect((await read("editor")).waiting.meetings).toEqual({ day, meetings: 1 });
  expect((await read("reader")).waiting.meetings).toBeNull();
});
