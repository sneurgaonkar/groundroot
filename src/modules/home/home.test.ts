import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import { openDb } from "../../db/index.ts";
import { alerts, campaigns, changes, deals, decisions, facts, moduleRuns, sources, user, workspace } from "../../db/schema.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
async function read(role: "owner" | "reader" = "reader") {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" }).onConflictDoNothing();
  const [settings] = await db.select().from(workspace);
  return output.parse(await job.read({ db, env, now: new Date(), workspace: settings!, role }));
}

test("an empty install gives an empty page, not an error", async () => {
  expect(await read()).toMatchObject({ numbers: { cards: [] }, waiting: { draftFacts: 0, connections: [], problems: null }, firstSteps: null, sources: [], openDecisions: { total: 0, newest: [] }, changes: [], runs: [], stored: [] });
});

test("it shows what is stored, newest first, and only open questions", async () => {
  await db.batch([
    db.insert(sources).values({ id: "s1", kind: "other_crm", route: "csv", label: "Trade show list", status: "connected", allowedActions: [], secretEncrypted: "sealed" }),
    db.insert(deals).values([1, 2].map((n) => ({ id: `d${n}`, sourceId: "s1", externalId: `${n}`, name: "Deal", stage: "open", createdOn: new Date(), isOpen: true, isWon: false, deletedAt: n === 2 ? new Date() : null }))),
    db.insert(campaigns).values({ id: "p1", name: "Spring", channel: "email", status: "running" }),
    db.insert(changes).values([{ id: "c1", happenedOn: "2027-02-01", kind: "website", title: "Older", origin: "person" }, { id: "c2", happenedOn: "2027-02-09", kind: "website", title: "Newer", origin: "person" }]),
    db.insert(decisions).values((["open", "decided"] as const).map((status) => ({ id: status, kind: "definition", question: `Is it ${status}?`, optionAJson: 1, optionBJson: 2, evidenceJson: [], status }))),
    db.insert(moduleRuns).values({ id: "r1", module: "weekly-review", started: new Date(0), status: "partial", inputIdsJson: [], errorPlain: "Two calls couldn't be read." }),
  ]);
  const page = await read();
  expect(page.sources).toEqual([{ id: "s1", label: "Trade show list", route: "csv", status: "connected", lastOkAt: null }]);
  expect(page.openDecisions).toMatchObject({ total: 1, newest: [{ question: "Is it open?" }] });
  expect(page.changes.map((change) => change.title)).toEqual(["Newer", "Older"]);
  expect(page.runs).toEqual([{ id: "r1", module: "weekly-review", started: "1970-01-01T00:00:00.000Z", status: "partial", errorPlain: "Two calls couldn't be read." }]);
  // A deal deleted in the source isn't counted.
  expect(page.stored).toEqual([{ kind: "deals", rows: 1 }, { kind: "campaigns", rows: 1 }]);
});

test("what is waiting is counted, and only an owner hears about problems and first steps", async () => {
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
  expect((await read()).waiting).toEqual({ draftFacts: 1, connections: [{ id: "s1", label: "HubSpot" }], problems: null });
  // A CRM that has to be connected again doesn't count as done, nor does a fact about something else.
  expect(await read("owner")).toMatchObject({ waiting: { problems: 1 }, firstSteps: { crm: false, definitions: false, people: false } });
  await db.batch([db.update(sources).set({ status: "connected" }), db.update(facts).set({ status: "approved" }).where(eq(facts.id, "f1"))]);
  expect((await read("owner")).firstSteps).toEqual({ crm: true, definitions: true, people: false });
});

test("it shows last week's few numbers once a tool brings them", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  await loadSample(env, { timeZone: "America/New_York" }, new Date());
  const { cards } = (await read()).numbers;
  expect(cards.map((card) => card.definition.id)).toEqual(["leads", "qualified_leads", "open_pipeline", "won_revenue"]);
  expect(cards.every((card) => card.value !== null)).toBe(true);
});

test("it lists only what brings data: not Slack, the platform's key or an unfinished sign-in", async () => {
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], ...more });
  await db.insert(sources).values([source("crm", "hubspot"), source("chat", "slack"), source("key", "platform"), source("unfinished", "search_console", { status: "disconnected" }), source("replaced", "other_crm", { status: "disconnected", lastOkAt: new Date(0) }), source("smp_source", "sample", { route: "sample" })]);
  expect((await read()).sources.map((row) => row.id)).toEqual(["crm", "replaced", "smp_source"]);
});
