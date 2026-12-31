import { env } from "cloudflare:workers";
import { eq, getTableColumns, getTableName } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { encryptText } from "../core/crypto.ts";
import * as schema from "../db/schema.ts";
import { checkAlerts } from "../ops/alerts.ts";
import { addWorkspace, allTables, db } from "../ops/test-helpers.ts";
import { count, range } from "../sync/test-kit.ts";
import { COLUMNS } from "../your-data/columns.ts";
import { nextPiece } from "./rows.ts";
import { COPY, copyAgain, noteCopyDue, resumeCopy, startCopy } from "./run.ts";
import { COPY_KIND, findCopy, openCopy, sealCopy } from "./store.ts";
import { carryOut, copy, copyOn, FakeBigQuery, noted } from "./test-kit.ts";
import { COPIED, fieldsOf, wantedTables } from "./tables.ts";

const { alerts, auditEvents, calls, companies, dealEvents, deals, facts, jobs, leads, moduleRuns, people, quotes, signups, sources, utterances } = schema;
const at = new Date("2027-02-01T10:00:00Z");
let lake: FakeBigQuery;
const jobRow = async () => (await db.select().from(jobs).where(eq(jobs.name, COPY)))[0]!;

async function fill(): Promise<void> {
  await addWorkspace();
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Typed by Zebracake", status: "connected", allowedActions: [], secretEncrypted: "sealed-secret" });
  await db.insert(companies).values([{ id: "c1", sourceId: "s1", externalId: "7", name: "Wrenfield Clinics", domain: "wrenfield.example", employees: 40 }, { id: "c2", sourceId: "s1", externalId: "8", name: "Quillmere \ud800 \"é\"\n😀" }]);
  await db.insert(deals).values({ id: "d1", sourceId: "s1", externalId: "1", companyId: "c1", name: "Wrenfield rollout", ownerRef: "Ownerina Zebracake", stage: "Demo", amount: 1_240_000, createdOn: at, isOpen: true, isWon: false });
  await db.insert(dealEvents).values([
    { id: "e1", sourceId: "s1", externalId: "e1", dealId: "d1", field: "stage", oldValue: "New", newValue: "Demo", happenedAt: at, origin: "sync" },
    { id: "e2", sourceId: "s1", externalId: "e2", dealId: "d1", field: "owner", oldValue: "Oldina Zebracake", newValue: "Ownerina Zebracake", happenedAt: at, origin: "sync" },
  ]);
  await db.insert(leads).values({ id: "l1", sourceId: "s1", externalId: "contact-55", companyId: "c1", createdOn: at });
  await db.insert(people).values({ id: "p1", sourceId: "s1", externalId: "55", companyId: "c1", name: "Ann Zebracake", emailHash: "hash-of-ann", emailEncrypted: await encryptText(env.ENCRYPTION_SECRET, "person:p1", "ann@wrenfield.example") });
  await db.insert(signups).values({ id: "u1", sourceId: "s1", externalId: "print-of-ann", signedUpAt: at, companyId: "c1", leadId: "l1", stepsJson: { invited: at.getTime() } });
  await db.insert(facts).values({ id: "f1", key: "price", type: "price", statement: "Secretive Zebracake fact", status: "approved", audience: "internal" } as never);
  await db.insert(calls).values([{ id: "k1", sourceId: "s1", externalId: "k1", title: "Call with Zebracake", startedAt: at, consentConfirmed: true }, { id: "k2", sourceId: "s1", externalId: "k2", title: "No consent", startedAt: at, consentConfirmed: false }] as never);
  await db.insert(utterances).values([{ id: "x1", callId: "k1", position: 0, speakerRef: "Ann Zebracake", isCustomer: true, text: "Unspoken transcript line" }, { id: "x2", callId: "k1", position: 1, speakerRef: "Us", isCustomer: false, text: "We" }] as never);
  await db.insert(quotes).values([
    { id: "q1", utteranceId: "x1", companyId: "c1", topic: "price", text: "It paid for itself.", approvedForUse: true, summary: "Summary by the machine", callId: "k1", exact: true },
    { id: "q2", topic: "price", text: "Never cleared by anyone.", approvedForUse: false, callId: "k1" },
    { id: "q3", topic: "price", text: "Said without consent.", approvedForUse: true, callId: "k2" },
    { id: "q4", utteranceId: "x2", topic: "price", text: "Said by ourselves.", approvedForUse: true, callId: "k1" },
    { id: "q5", topic: "price", text: "Write to ann@wrenfield.example.", approvedForUse: true, callId: "k1" },
  ]);
}
beforeEach(async () => { await fill(); lake = new FakeBigQuery(); });
afterEach(() => void vi.restoreAllMocks());

describe("what may be copied", () => {
  test("only columns that an export may hold, each written as what it is, and a new one stays out until it is listed", () => {
    const kinds = new Map(allTables.map((table) => [getTableName(table), new Map(Object.values(getTableColumns(table)).map((column) => [column.name, column]))]));
    for (const [name, { columns }] of Object.entries(COPIED)) {
      for (const [column, type] of Object.entries(columns)) {
        expect(COLUMNS[name]!.out, `${name}.${column}`).toContain(column);
        expect(COLUMNS[name]!.refused).not.toContain(column);
        const { dataType, columnType } = kinds.get(name)!.get(column)!;
        expect(type, `${name}.${column}`).toBe({ date: "TIMESTAMP", boolean: "BOOLEAN", number: columnType === "SQLiteReal" ? "FLOAT" : "INTEGER" }[dataType as string] ?? "STRING");
      }
    }
    // Written out once more: a table or a column can't slip in with another change.
    expect(Object.fromEntries(Object.entries(COPIED).map(([name, { columns }]) => [name, Object.keys(columns).sort().join(" ")]))).toEqual({
      sources: "id kind last_ok_at route",
      companies: "domain employees external_id id name segment source_id",
      leads: "campaign company_id created_by_import created_on id qualified_on source source_id",
      pipelines: "external_id id is_active name position source_id",
      stages: "external_id id is_active is_open is_won name pipeline_id position source_id",
      deals: "amount close_date closed_at company_id created_on currency deleted_at external_id id is_open is_won name pipeline_id source source_id stage stage_id",
      deal_events: "deal_id field happened_at id new_value old_value origin source_id",
      daily_metrics: "day dimensions_json id is_final metric source source_id value",
      metric_snapshots: "complete definition_version dimensions_json id metric value week_start",
      settings_snapshots: "budget campaign_ref currency day id name source_id status",
      search_rows: "clicks id impressions is_brand is_final page position query source_id week_start",
      campaigns: "budget channel currency ends_on id link_tag name planned_leads starts_on status",
      signups: "company_id left_out signed_up_at source_id steps_json",
      people: "company_id email_encrypted external_id id is_internal name source_id",
      quotes: "call_type company_id company_type exact id is_strong said_on speaker_role_group text theme topic",
    });
    expect(wantedTables({ people: false, quotes: false })).not.toEqual(expect.arrayContaining(["people"]));
    expect(wantedTables({ people: false, quotes: false })).not.toEqual(expect.arrayContaining(["quotes"]));
  });

  test("the standard copy holds companies, deals and numbers, and nobody's name, email, words or secrets", async () => {
    await copyOn(lake);
    expect((await copy()).error).toBeNull();
    expect(Object.keys(lake.tables).sort()).toEqual(["companies", "deal_events", "deals", "leads", "signups", "sources"]);
    expect(lake.tables.companies!.rows).toEqual([
      { id: "c1", source_id: "s1", external_id: "7", name: "Wrenfield Clinics", domain: "wrenfield.example", segment: null, employees: 40 },
      { id: "c2", source_id: "s1", external_id: "8", name: expect.stringContaining("Quillmere"), domain: null, segment: null, employees: null },
    ]);
    expect(lake.tables.deals!.rows[0]).toMatchObject({ amount: 1_240_000, created_on: at.toISOString(), is_open: true, closed_at: null });
    expect(lake.tables.deal_events!.rows.map((row) => row.field)).toEqual(["stage"]);
    expect(lake.tables.sources!.rows).toEqual([{ id: "s1", kind: "hubspot", route: "direct", last_ok_at: null }]);
    expect(lake.tables.companies!.fields).toEqual(fieldsOf("companies"));
    for (const word of ["Zebracake", "Ann", "@", "hash-of-ann", "print-of-ann", "contact-55", "sealed-secret", "paid for itself", "Secretive", "transcript"]) expect(lake.text.includes(word), word).toBe(false);
    expect(Object.keys(lake.tables.signups!.rows[0]!).sort()).toEqual(["company_id", "left_out", "signed_up_at", "source_id", "steps_json"]);
  });

  test("contacts go only with their tick, and quotes only the cleared ones, without who said them", async () => {
    await copyOn(lake, { people: true, quotes: true });
    await copy();
    expect(lake.tables.people!.rows).toEqual([{ id: "p1", source_id: "s1", external_id: "55", company_id: "c1", name: "Ann Zebracake", email: "ann@wrenfield.example", is_internal: false }]);
    expect(lake.tables.quotes!.rows.map((row) => row.id)).toEqual(["q1"]);
    for (const word of ["Summary by the machine", "x1", "Unspoken", "hash-of-ann"]) expect(lake.text).not.toContain(word);
  });

  test("nothing of the made-up company goes out", async () => {
    await loadSample(env, { timeZone: "America/New_York" }, new Date());
    await copyOn(lake, { people: true, quotes: true });
    expect((await copy()).error).toBeNull();
    expect(lake.text).not.toContain("smp_");
    expect(Object.keys(lake.tables)).not.toContain("daily_metrics");
    expect(lake.tables.companies!.rows).toHaveLength(2);
  });
});

describe("the copy itself", () => {
  test("a large table goes in parts of a few megabytes, whole pieces for Google, and arrives with every row once", async () => {
    await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9000)
      INSERT INTO daily_metrics (id, source_id, external_id, day, source, metric, dimensions_json, value, is_final) SELECT 'm' || i, 's1', 'm' || i, '2027-01-01', 'google', 'visits', '{"page":"/é' || i || '"}', i + 0.5, 1 FROM n`).run();
    await copyOn(lake);
    const { steps, error } = await copy({ pieceBytes: 400_000 });
    expect(error).toBeNull();
    const parts = lake.sent.filter(({ method, bytes }) => method === "PUT" && bytes > 0).map(({ bytes }) => bytes);
    expect(Math.max(...parts)).toBeLessThan(1_500_000);
    expect(steps.filter((name) => name.includes("daily_metrics") && name.includes("part")).length).toBeGreaterThan(2);
    const rows = lake.tables.daily_metrics!.rows;
    expect(rows).toHaveLength(9000);
    expect(new Set(rows.map((row) => row.id)).size).toBe(9000);
    expect(rows[8999]).toEqual({ id: "m9000", source_id: "s1", day: "2027-01-01", source: "google", metric: "visits", dimensions_json: '{"page":"/é9000"}', value: 9000.5, is_final: true });
  });

  test("a table of exactly one part ends right, and rows that are all held back at its end do too", async () => {
    await copyOn(lake, { quotes: true });
    for (const i of range(3, (n) => n)) await db.insert(quotes).values(range(10, (n) => ({ id: `z${i}-${n}`, topic: "price", text: i === 3 ? "Write to bo@wrenfield.example." : "x".repeat(30_000), approvedForUse: true })));
    expect((await copy({ pieceBytes: 550_000 })).error).toBeNull();
    expect(lake.tables.quotes!.rows).toHaveLength(21);
    // The last part holds no line at all, so it only says that the upload is over.
    const first = (await nextPiece(env, "quotes", 1e9, { after: 0, from: 0 }, 550_000))!;
    expect(await nextPiece(env, "quotes", 1e9, { after: first.after, from: first.part.bytes.length }, 550_000)).toMatchObject({ rows: 0, part: { total: first.part.bytes.length } });
  });

  test("every step may run twice, and the outcome is the same", async () => {
    await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
      INSERT INTO daily_metrics (id, source_id, external_id, day, source, metric, dimensions_json, value, is_final) SELECT 'm' || i, 's1', 'm' || i, '2027-01-01', 'google', 'visits', '{}', i, 1 FROM n`).run();
    await copyOn(lake);
    const once = await copy({ twice: true });
    expect(once.error).toBeNull();
    expect(lake.tables.daily_metrics!.rows).toHaveLength(6000);
    expect(await count("audit_events", "action = 'copy_out.finish'")).toBe(1);
    expect(await count("module_runs")).toBe(1);
  });

  test("a part whose answer got lost makes the table start over, and never doubles a row", async () => {
    await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9000)
      INSERT INTO daily_metrics (id, source_id, external_id, day, source, metric, dimensions_json, value, is_final) SELECT 'm' || i, 's1', 'm' || i, '2027-01-01', 'google', 'visits', '{"page":"/${"p".repeat(60)}"}', i, 1 FROM n`).run();
    await copyOn(lake);
    let lost = false;
    lake.fail = (asked) => {
      if (lost || asked.method !== "PUT" || !asked.headers.get("content-range")!.startsWith("bytes 1") || lake.uploads.at(-1)!.job.configuration.load.destinationTable.tableId !== "daily_metrics") return;
      lost = true;
      lake.answer(asked, asked.piece); // it arrived, and the answer didn't
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    expect((await copy({ pieceBytes: 1_000_000 })).error).toBeNull();
    expect(lost).toBe(true);
    expect(lake.uploads.filter(({ job }) => job.configuration.load.destinationTable.tableId === "daily_metrics")).toHaveLength(2);
    expect(lake.tables.daily_metrics!.rows).toHaveLength(9000);
  });

  test("stopped after any step, the old tables stay whole, and the next run finishes", async () => {
    await copyOn(lake);
    await copy();
    const before = structuredClone(lake.tables);
    await db.update(companies).set({ name: "Renamed" }).where(eq(companies.id, "c1"));
    const all = (await copy()).steps.length;
    lake.datasets.groundroot!.tables = structuredClone(before);
    for (const stopAfter of range(all - 1, (n) => n)) {
      const now = new Date(Date.now() + stopAfter * 2 * 3_600_000);
      expect((await copy({ stopAfter, now })).error).toBe("unplugged");
      expect(["Wrenfield Clinics", "Renamed"]).toContain(lake.tables.companies!.rows[0]!.name);
      expect(lake.tables.companies!.rows).toHaveLength(2);
      expect(Object.keys(lake.tables).sort()).toEqual(Object.keys(before).sort());
    }
    // It died without a word, so its lock runs out, and the scheduler starts another.
    const later = new Date(Date.now() + 1000 * 3_600_000);
    const { env: using, started } = noted();
    await resumeCopy(using, db, later);
    expect(started).toHaveLength(1);
    expect((await carryOut(started[0]!.id)).error).toBeNull();
    expect(lake.tables.companies!.rows[0]!.name).toBe("Renamed");
  }, 60_000);

  test("a table that became empty here goes away there", async () => {
    await copyOn(lake, { people: true });
    await copy();
    expect(Object.keys(lake.tables)).toContain("people");
    await db.delete(people);
    await copy();
    expect(Object.keys(lake.tables)).not.toContain("people");
    expect((await findCopy(db))!.allowedActions).not.toContain("people");
  });

  test("a job that Google hasn't finished is waited for, and one that takes for ever ends as a failure", async () => {
    await copyOn(lake);
    lake.slow = 3;
    expect((await copy()).error).toBeNull();
    lake.slow = 1000;
    const slow = await copy();
    expect(slow.error).toBe("copy_too_slow");
    expect(slow.slept).toBeGreaterThan(1800);
  });
});

describe("where it may go", () => {
  test("a dataset without our mark is refused before anything is sent or deleted, on every run", async () => {
    await copyOn(lake);
    await copy();
    const there = lake.datasets.groundroot!;
    for (const labels of [{}, { groundroot: "another-install" }]) {
      there.labels = labels as Record<string, string>;
      lake.sent = [];
      expect((await copy()).error).toBe("copy_dataset_taken");
      expect(lake.sent.map(({ method }) => method)).toEqual(["GET"]);
    }
  });

  test("someone else's table under a name we need stops it, and any other table of theirs is never touched", async () => {
    await copyOn(lake);
    const theirs = { labels: {}, fields: [], rows: [{ precious: true }] };
    lake.datasets.groundroot!.tables = { precious: theirs };
    expect((await copy()).error).toBeNull();
    expect(lake.tables.precious).toEqual(theirs);
    lake.datasets.groundroot!.tables.companies = { ...theirs };
    lake.sent = [];
    expect((await copy()).error).toBe("copy_table_taken");
    expect(lake.sent.every(({ method }) => method === "GET")).toBe(true);
    expect(lake.tables.companies!.rows).toEqual([{ precious: true }]);
  });

  test("a table that appears under our name while it copies is refused by Google itself, because of the mark", async () => {
    await copyOn(lake);
    const { error } = await copy({ afterStep: (name) => { if (name === "round 1, look") lake.datasets.groundroot!.tables.companies = { labels: {}, fields: [], rows: [{ precious: true }] }; } });
    expect(error).toBe("copy_refused");
    expect(lake.tables.companies!.rows).toEqual([{ precious: true }]);
  });

  test("a table of theirs under the name of one that is empty here isn't deleted either", async () => {
    await copyOn(lake, { people: true });
    await db.delete(people);
    const { error } = await copy({ afterStep: (name) => { if (name === "round 1, look") lake.datasets.groundroot!.tables.people = { labels: {}, fields: [], rows: [{ precious: true }] }; } });
    expect(error).toBe("copy_table_taken");
    expect(lake.tables.people!.rows).toEqual([{ precious: true }]);
  });

  test("a dataset that is gone isn't made again behind the owner's back", async () => {
    await copyOn(null);
    expect((await copy()).error).toBe("copy_dataset_gone");
    expect(lake.datasets).toEqual({});
  });
});

describe("when something changes or fails", () => {
  test("a request during a run makes it go round once more", async () => {
    await copyOn(lake, { people: true });
    let asked = false;
    const { steps, error } = await copy({ afterStep: async (name) => {
      if (asked || !name.includes("people")) return;
      asked = true;
      // Someone is forgotten while their row is on its way there.
      await db.delete(people);
      await noteCopyDue(db);
      expect(await startCopy(noted().env, db)).toBe(true);
    } });
    expect(error).toBeNull();
    expect(steps.some((name) => name.startsWith("round 2"))).toBe(true);
    expect(lake.text).not.toContain("Ann");
    expect((await jobRow()).lastDueKey).toBeNull();
  });

  test("an option that is turned off takes its table away there, before anything new arrives", async () => {
    await copyOn(lake, { people: true });
    await copy();
    const { row, setup } = (await openCopy(env, db))!;
    await db.update(sources).set({ writeSecretEncrypted: await sealCopy(env, row.id, { ...setup!, people: false }) }).where(eq(sources.id, row.id));
    lake.sent = [];
    await copy();
    expect(Object.keys(lake.tables)).not.toContain("people");
    expect(lake.sent.filter(({ method }) => method !== "GET")[0]).toMatchObject({ method: "DELETE", path: expect.stringMatching(/tables\/people$/) });
  });

  test("turned off with its tables: ours go, also what lands late, others stay, and then the key goes", async () => {
    await copyOn(lake);
    await copy();
    lake.datasets.groundroot!.tables.precious = { labels: {}, fields: [], rows: [] };
    await db.update(sources).set({ writesOn: false, status: "disconnected" }).where(eq(sources.kind, COPY_KIND));
    let landed = false;
    const { error } = await copy({ whileAsleep: () => { if (!landed) lake.tables.deals = { labels: { groundroot: "mark1" }, fields: [], rows: [] }; landed = true; } });
    expect(error).toBeNull();
    expect(Object.keys(lake.tables)).toEqual(["precious"]);
    expect(await findCopy(db)).toMatchObject({ writeSecretEncrypted: null, allowedActions: [], lastOkAt: null });
    expect(await count("audit_events", "action = 'copy_out.delete_finish' and result = 'ok'")).toBe(1);
    // Deleting from a dataset that is gone already is done at once.
    expect((await copy()).error).toBeNull();
  });

  test("turned off halfway, it stops at its next step", async () => {
    await copyOn(lake);
    const { error } = await copy({ afterStep: async (name) => { if (name.includes("companies, upload")) await db.update(sources).set({ writesOn: false, writeSecretEncrypted: null }).where(eq(sources.kind, COPY_KIND)); } });
    expect(error).toBeNull();
    expect(Object.keys(lake.tables)).not.toContain("deals");
    expect((await db.select().from(moduleRuns))[0]).toMatchObject({ status: "partial" });
  });

  test("a failure is noted in our own words, retried later and later, and an alert is open until it works", async () => {
    await copyOn(lake);
    lake.fail = () => Response.json({ error: { errors: [{ reason: "accessDenied", message: "ann@wrenfield.example may not" }] } }, { status: 403 });
    expect((await copy()).error).toBe("copy_no_access");
    expect(await jobRow()).toMatchObject({ failuresInARow: 1, lastErrorCode: "copy_no_access", lockToken: null, lastDueKey: expect.any(String) });
    expect((await db.select().from(auditEvents)).map(({ action, result }) => [action, result])).toEqual([["copy_out.finish", "failed"]]);
    await checkAlerts(env, db, new Date());
    expect((await db.select().from(alerts)).filter(({ closedAt }) => !closedAt).map(({ kind }) => kind)).toContain("copy_failed");
    const failed = (await jobRow()).updatedAt.getTime();
    const begins = async (minutes: number) => { const { env: using, started } = noted(); await resumeCopy(using, db, new Date(failed + minutes * 60_000)); return started[0]?.id; };
    expect(await begins(5)).toBeUndefined();
    const second = (await begins(15))!;
    expect((await carryOut(second)).error).toBe("copy_no_access");
    expect(await begins(20)).toBeUndefined();
    lake.fail = () => {};
    const third = (await begins(400))!;
    expect((await carryOut(third)).error).toBeNull();
    await checkAlerts(env, db, new Date());
    expect((await db.select().from(alerts)).filter(({ closedAt, kind }) => !closedAt && kind === "copy_failed")).toEqual([]);
    expect(JSON.stringify([await db.select().from(jobs), await db.select().from(moduleRuns), await db.select().from(schema.appErrors), await db.select().from(auditEvents)])).not.toContain("wrenfield");
  });

  test.each([["quotaExceeded", "tool_daily_limit"], ["backendError", "copy_no_answer"], ["accessDenied", "copy_no_access"], ["invalid", "copy_refused"]])("a job that ends with %s leaves the old table and says why", async (reason, code) => {
    await copyOn(lake);
    await copy();
    await db.update(companies).set({ name: "Renamed" }).where(eq(companies.id, "c1"));
    lake.jobError = (table) => (table === "companies" ? reason : undefined);
    expect((await copy()).error).toBe(code);
    expect(lake.tables.companies!.rows[0]!.name).toBe("Wrenfield Clinics");
  });

  test("Google busy for a moment is waited out", async () => {
    await copyOn(lake);
    let busy = 3;
    lake.fail = () => (busy-- > 0 ? new Response("", { status: 503 }) : undefined);
    expect((await copy()).error).toBeNull();
  });

  test("late counts even when nothing failed, and off means silence", async () => {
    await copyOn(lake);
    await db.update(sources).set({ lastOkAt: new Date(Date.now() - 49 * 3_600_000) }).where(eq(sources.kind, COPY_KIND));
    const open = async () => { await checkAlerts(env, db, new Date()); return (await db.select().from(alerts)).some(({ kind, closedAt }) => kind === "copy_failed" && !closedAt); };
    expect(await open()).toBe(true);
    await db.update(sources).set({ writesOn: false, writeSecretEncrypted: null }).where(eq(sources.kind, COPY_KIND));
    expect(await open()).toBe(false);
    const { env: using, started } = noted();
    await copyAgain(using, db);
    expect(started).toEqual([]);
  });

  test("the address of an upload isn't readable in what Cloudflare keeps of a step", async () => {
    await copyOn(lake);
    const { results } = await copy();
    expect(JSON.stringify(results)).not.toMatch(/upload_id|Wrenfield|made-up-token/);
  });
});
