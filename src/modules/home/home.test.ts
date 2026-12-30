import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { openDb } from "../../db/index.ts";
import { campaigns, changes, deals, decisions, moduleRuns, sources, workspace } from "../../db/schema.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

const db = openDb(env);
async function read() {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" }).onConflictDoNothing();
  const [settings] = await db.select().from(workspace);
  return output.parse(await job.read({ db, env, now: new Date(), workspace: settings!, role: "reader" }));
}

test("an empty install gives an empty page, not an error", async () => {
  expect(await read()).toEqual({ sources: [], openDecisions: { total: 0, newest: [] }, changes: [], runs: [], stored: [] });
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

test("it lists only what brings data: not Slack, the platform's key or an unfinished sign-in", async () => {
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: id, status: "connected" as const, allowedActions: [], ...more });
  await db.insert(sources).values([source("crm", "hubspot"), source("chat", "slack"), source("key", "platform"), source("unfinished", "search_console", { status: "disconnected" }), source("replaced", "other_crm", { status: "disconnected", lastOkAt: new Date(0) }), source("smp_source", "sample", { route: "sample" })]);
  expect((await read()).sources.map((row) => row.id)).toEqual(["crm", "replaced", "smp_source"]);
});
