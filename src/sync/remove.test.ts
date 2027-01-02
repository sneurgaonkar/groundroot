import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, getTableColumns, getTableName } from "drizzle-orm";
import { expect, test } from "vitest";
import { activityText, aiAnswers, aiQuestions, alerts, appErrors, auditEvents, automations, automationWaits, calls, companies, deals, forms, jobs, leads, metricSnapshots, notesWaiting, outputs, proposedChanges, quotes, sources, syncRuns, utterances } from "../db/schema.ts";
import { openAlert } from "../ops/alerts.ts";
import { takeLock } from "../ops/locks.ts";
import { addWorkspace, allTables, contents, db, fillEveryTable } from "../ops/test-helpers.ts";
import { activity, company, contact, deal } from "./fake-connector.ts";
import { deleteLock, handleDeadRuns, isBusy, startDelete, startSync } from "./index.ts";
import { runSync, type Steps } from "./run.ts";
import { addSource, count, later, noted, range, sourceOf, sync, TUESDAY } from "./test-kit.ts";

const direct: Steps = { run: (_name, work) => work(), sleep: async () => {} };
const NOBODY = () => { throw new Error("a removal must not open a connector"); };
async function remove(id: string, steps: Steps = direct, now = TUESDAY) {
  const { env: using, started } = noted();
  await startDelete(using, db, id, now);
  expect(started).toMatchObject([{ sourceId: id, work: "delete" }]);
  return runSync(env, started[0]!, steps, NOBODY, () => now);
}

test("every row and file of a source goes, in every table there is, and nothing else does", async () => {
  await fillEveryTable(4); // "sources-id-1" owns row 1 of every table that belongs to a source
  await env.DB.prepare("UPDATE calls SET file_key = 'calls/' || id").run();
  for (const key of ["uploads/sources-id-1/a", "uploads/sources-id-1/b", "uploads/sources-id-10/a", "calls/calls-id-1", "calls/calls-id-0"]) await env.FILES.put(key, "x");
  const before = await contents();
  expect(await remove("sources-id-1")).toEqual({ status: "deleted" });
  for (const table of allTables) {
    const name = getTableName(table);
    if ("sourceId" in getTableColumns(table)) {
      expect([name, await count(name, "source_id = 'sources-id-1'"), await count(name)]).toEqual([name, 0, 3]);
    // These go with their deal, company, call or activity.
    } else if (["sources", "deal_histories", "utterances", "quotes", "activity_text", "deal_people", "account_list_companies", "company_news"].includes(name)) expect([name, await count(name)]).toEqual([name, 3]);
    // Every copy of a report was counted with this source's records, or may have been.
    else if (name === "report_cache") expect(await count(name)).toBe(0);
    else if (name === "audit_events") expect(await count(name)).toBe(5);
    else if (name in before) expect([name, await count(name)]).toEqual([name, before[name]!.count]);
  }
  expect((await env.FILES.list()).objects.map((one) => one.key).sort()).toEqual(["calls/calls-id-0", "uploads/sources-id-10/a"]);
  expect(await db.select().from(auditEvents).where(eq(auditEvents.action, "source.delete"))).toMatchObject([{ targetKind: "source", targetId: "sources-id-1", actorId: null, result: "ok" }]);
  expect(await count("jobs", "name LIKE '%sources-id-1'")).toBe(0);
});

test("another source's rows stay and lose only their link, and a customer's quote goes with its call", async () => {
  await addSource("a");
  await addSource("b");
  await sync({ companies: [company(1)], deals: [deal(1)] }, { id: "a" });
  const companyId = (await db.select().from(companies))[0]!.id;
  const dealId = (await db.select().from(deals))[0]!.id;
  await db.insert(leads).values({ id: "lead", sourceId: "b", externalId: "1", companyId, createdOn: TUESDAY });
  await db.insert(calls).values([{ id: "theirs", sourceId: "b", externalId: "1", companyId, dealId, title: "Call", startedAt: TUESDAY }, { id: "ours", sourceId: "a", externalId: "1", title: "Call", startedAt: TUESDAY }]);
  await db.insert(utterances).values({ id: "line", callId: "ours", position: 1, speakerRef: "x", isCustomer: true, text: "Hello" });
  await db.insert(quotes).values([{ id: "q1", utteranceId: "line", topic: "price", text: "Hello" }, { id: "q2", companyId, topic: "price", text: "Typed by a person" }]);
  await remove("a");
  expect(await db.select().from(leads)).toMatchObject([{ id: "lead", companyId: null }]);
  expect(await db.select().from(calls)).toMatchObject([{ id: "theirs", companyId: null, dealId: null }]);
  expect(await db.select().from(quotes)).toMatchObject([{ id: "q2", companyId: null }]);
});

test("suggestions for the Brain go with the call or the form they stand on", async () => {
  await addSource("a");
  await addSource("b");
  await db.insert(calls).values({ id: "ours", sourceId: "a", externalId: "1", title: "Call", startedAt: TUESDAY });
  await db.insert(utterances).values({ id: "line", callId: "ours", position: 1, speakerRef: "x", isCustomer: true, text: "Hello" });
  await db.insert(forms).values([{ id: "form-a", sourceId: "a", externalId: "1", name: "Demo" }, { id: "form-b", sourceId: "b", externalId: "1", name: "Demo" }]);
  const refs: Record<string, string>[] = [{ line: "line" }, { row: "form-a" }, { row: "form-b" }, { change: "note" }];
  await db.insert(proposedChanges).values(refs.map((ref, n) => ({ id: `p${n}`, kind: "new" as const, changeJson: {}, evidenceJson: [ref], fingerprint: `p${n}`, status: "rejected" as const })));
  await remove("a");
  expect((await db.select().from(proposedChanges)).map(({ id }) => id)).toEqual(["p2", "p3"]);
});

test("meeting briefs go with any source, because each one mixes several", async () => {
  await addSource("a");
  await db.insert(outputs).values([{ id: "m1-brief", module: "accounts", kind: "brief", subjectRef: "m1", bodyJson: {}, sourcesJson: [], status: "draft" }, { id: "o1", module: "ask", kind: "answer", bodyJson: {}, sourcesJson: [], status: "draft" }]);
  await remove("a");
  expect((await db.select().from(outputs)).map((row) => row.id)).toEqual(["o1"]);
});

test("what was written in a CRM goes with it, with its copies in the search and the answers that quote it", async () => {
  await addSource("a", { activityKinds: ["note", "note_text"] });
  await addSource("b", { activityKinds: ["note", "note_text"] });
  for (const id of ["a", "b"]) await sync({ activity: [activity(1, { externalId: "note:1", kind: "note" })], texts: { "note:1": `Written in ${id}` } }, { id });
  const answer = (id: string) => ({ id: `answer-${id}`, module: "ask", kind: "answer", bodyJson: {}, sourcesJson: [{ id: "s1", kind: "quote", label: "Note", detail: null, link: null, crm: `${id}:note_text` }], status: "draft" as const });
  await db.insert(outputs).values(["a", "b"].map(answer));
  await remove("a");
  expect((await db.select().from(activityText)).map(({ text }) => text)).toEqual(["Written in b"]);
  expect((await env.SEARCH.prepare("SELECT body FROM activity_search").all()).results).toEqual([{ body: "Written in b" }]);
  expect((await db.select().from(outputs)).map(({ id }) => id)).toEqual(["answer-b"]);
});

test("the weeks that a source's records were counted into go with it, and no others do", async () => {
  await addSource("a");
  await addSource("ab");
  const week = (id: string, source: string) => ({ id, weekStart: "2027-02-22", metric: id, dimensionsJson: { currency: "USD", source, zone: "America/New_York" }, value: 1, definitionVersion: 1, complete: true });
  await db.insert(metricSnapshots).values([week("alone", "a"), week("with another", "ab+a"), week("other", "ab"), week("none", "none")]);
  await remove("a");
  expect((await db.select().from(metricSnapshots)).map((one) => one.id).sort()).toEqual(["none", "other"]);
});

test("a removal that is stopped anywhere goes on, with thousands of rows and a step repeated", async () => {
  const names: string[] = [];
  const failing = (at: number): Steps => ({ ...direct, run: async (name, work) => { names.push(name); if (names.length > at) throw new Error("person1@company1.example"); await work(); return work(); } });
  await addSource();
  await sync({ companies: range(1200, company), contacts: range(1200, (n) => contact(n)), deals: range(1200, (n) => deal(n)), pageSize: 500 });
  await expect(remove("s1", failing(2))).rejects.toThrow();
  expect(names.length).toBeGreaterThan(2);
  expect((await sourceOf()).status).toBe("disconnected");
  // It still counts as busy, and the scheduler takes it up once the lock has run out.
  expect(await db.select({ id: sources.id }).from(sources).where(isBusy(db, "s1", later(0, 500)))).toHaveLength(1);
  expect(await startSync(noted().env, db, "s1", later(0, 500))).toBe(false);
  const { env: using, started } = noted();
  await handleDeadRuns(using, db, later(0, 59));
  expect(started).toHaveLength(0);
  await handleDeadRuns(using, db, later(0, 61));
  expect(started).toHaveLength(1);
  expect(await runSync(env, started[0]!, { ...direct, run: async (_name, work) => { await work(); return work(); } }, NOBODY, () => later(0, 61))).toEqual({ status: "deleted" });
  for (const table of ["sources", "companies", "people", "leads", "deals", "deal_events", "sync_runs", "sync_cursors", "jobs"]) expect([table, await count(table)]).toEqual([table, 0]);
  expect(await count("audit_events", "action = 'source.delete'")).toBe(1);
}, 60_000);

test("removing a source stops its running sync and closes its alerts without a note", async () => {
  await addWorkspace();
  await addSource();
  await openAlert(db, "sync_failed", "s1", TUESDAY);
  const ran = await sync({ companies: range(30, company), pageSize: 10, before: async ({ position }) => { if (position === "10") await startDelete(noted().env, db, "s1", TUESDAY); } });
  expect(ran.status).toBe("stopped");
  expect(await count("companies")).toBe(10);
  expect(await sourceOf()).toMatchObject({ status: "disconnected", secretEncrypted: null });
  // Asking again while it runs starts nothing.
  const { env: using, started } = noted();
  await startDelete(using, db, "s1", TUESDAY);
  await startDelete(using, db, "nobody", TUESDAY);
  expect(started).toHaveLength(0);
  await db.update(jobs).set({ lockedUntil: null }).where(eq(jobs.name, deleteLock("s1")));
  await remove("s1");
  expect(await db.select().from(alerts)).toMatchObject([{ closedAt: TUESDAY, sentTo: "replaced" }]);
});

test("a removal that can't be started is started again by the scheduler", async () => {
  await addSource();
  const broken = { ...env, SYNC: { create: async () => { throw new Error("down"); } } } as unknown as Env;
  await startDelete(broken, db, "s1", TUESDAY);
  expect(await db.select().from(appErrors)).toMatchObject([{ route: "job:source_delete" }]);
  const { env: using, started } = noted();
  await handleDeadRuns(using, db, later(0, 15));
  expect(started).toMatchObject([{ sourceId: "s1", work: "delete" }]);
});

test("a removal without its lock does nothing", async () => {
  await addSource();
  await takeLock(db, deleteLock("s1"), "someone-else", TUESDAY, 60);
  expect(await runSync(env, { sourceId: "s1", runId: "old", work: "delete" }, direct, NOBODY, () => TUESDAY)).toEqual({ status: "stopped" });
  expect(await sourceOf()).toBeTruthy();
});

test("the real Workflow removes a source", async () => {
  await addSource();
  await db.insert(syncRuns).values({ id: "r", sourceId: "s1", started: TUESDAY, status: "ok" });
  await using workflow = await introspectWorkflow(env.SYNC);
  await startDelete(env, db, "s1");
  await (await workflow.get())[0]!.waitForStatus("complete");
  expect(await count("sources")).toBe(0);
});

test("a draft that an automation started stays, without the name of the deleted deal", async () => {
  await addWorkspace();
  await addSource("s1");
  const draft = (id: string, note: string) => ({ id, module: "write", kind: "draft", bodyJson: { title: "Email", text: "Someone's own words", notes: [note] }, sourcesJson: {}, status: "draft" as const });
  await db.insert(outputs).values([draft("a", 'An automation started this: An open deal has had no change for 60 days. The deal is "Tern & Co 1".'), draft("b", "Something was left out.")]);
  expect(await remove("s1")).toEqual({ status: "deleted" });
  expect((await db.select().from(outputs).orderBy(outputs.id)).map((row) => row.bodyJson)).toEqual([
    { title: "Email", text: "Someone's own words", notes: ["An automation started this for a deal that was deleted since."] }, { title: "Email", text: "Someone's own words", notes: ["Something was left out."] },
  ]);
});

test("what automations still wanted to say about its deals goes with it, and the rest stays", async () => {
  await addWorkspace();
  for (const id of ["s1", "s2"]) { await addSource(id); await db.insert(deals).values({ id: `deal-${id}`, sourceId: id, externalId: "1", name: "Tern rollout", stage: "Demo", createdOn: TUESDAY, currency: "USD", isOpen: true, isWon: false }); }
  await db.insert(automations).values({ id: "a", name: "Quiet", triggerKind: "deal_quiet", triggerJson: {}, actionKind: "steps", actionJson: {}, enabled: true });
  await db.insert(leads).values(["s1", "s2"].map((id) => ({ id: `lead-${id}`, sourceId: id, externalId: "1", createdOn: TUESDAY })));
  const about = ["deal:deal-s1", "deal:deal-s2", "lead:lead-s1", "lead:lead-s2", "campaign:c1", null];
  await db.insert(notesWaiting).values(about.map((subjectRef, i) => ({ id: `n${i}`, automationId: "a", eventKey: `k${i}@0`, targetKind: "channel" as const, targetRef: "chat", subjectRef, text: "Tern rollout", dueAt: TUESDAY, status: "waiting" as const })));
  await db.insert(automationWaits).values(about.slice(0, 2).map((subjectRef, i) => ({ id: `w${i}`, automationId: "a", eventKey: `k${i}`, step: 1, subjectRef, stateJson: {}, dueAt: TUESDAY, status: "waiting" as const })));
  expect(await remove("s1")).toEqual({ status: "deleted" });
  expect((await db.select().from(notesWaiting)).map((one) => one.subjectRef)).toEqual(about.filter((one) => !one?.endsWith("-s1")));
  expect((await db.select().from(automationWaits)).map((one) => one.subjectRef)).toEqual(["deal:deal-s2"]);
});

test("what an AI company answered goes with its connection. The questions, and what others answered, stay", async () => {
  await addSource("a");
  await db.update(sources).set({ kind: "openai" });
  await db.insert(aiQuestions).values([{ id: "q1", question: "Which tool?" }, { id: "smp_q", question: "Which one?" }]);
  await db.insert(aiAnswers).values([["mine", "q1", "openai"], ["other", "q1", "perplexity"], ["smp_a", "smp_q", "openai"]].map(([id, questionId, provider]) => ({ id: id!, questionId: questionId!, provider: provider!, month: "2027-03", askedAt: TUESDAY, answer: "Harbor Lane.", namedJson: [], citedJson: [], claimsJson: {} })));
  await remove("a");
  expect((await db.select().from(aiAnswers)).map(({ id }) => id).sort()).toEqual(["other", "smp_a"]);
  expect(await db.select().from(aiQuestions)).toHaveLength(2);
});
