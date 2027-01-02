import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { aiRuns, appErrors, auditEvents, automations, automationWaits, companies, facts, jobs, moduleSettings, notesWaiting, oauthClients, oauthConsents, oauthTokens, session, sharedLinks, user, watchedPages, workspace } from "../db/schema.ts";
import { sealFrame, type Frame } from "./backup-format.ts";
import { recordError } from "./errors.ts";
import { clearUnfinishedRestore } from "./restore.ts";
import { takeLock } from "./locks.ts";
import { addWorkspace, BACKUP_ID, call, contents, db, fillEveryTable, freshInstall, makeBackup, request } from "./test-helpers.ts";
import { yourDataRoutes } from "../your-data/routes.ts";

const CODE = { "x-setup-code": env.SETUP_CODE };
const restore = (file: BodyInit | null, headers: Record<string, string> = CODE, using: Env = env) => call("POST", "/api/restore", null, { body: file, headers }, using);
const code = async (file: BodyInit | null, headers?: Record<string, string>, using?: Env) => (await restore(file, headers, using)).body.error?.code;
const isSetUp = async () => (await db.select().from(workspace)).length > 0;
const events = async () => (await db.select().from(auditEvents)).filter((event) => event.action === "backup.restore").map((event) => event.result);

let file: Uint8Array<ArrayBuffer>;
let before: Awaited<ReturnType<typeof contents>>;
let auditIds: string[];

async function backUp(rows: number): Promise<void> {
  await fillEveryTable(rows);
  // These are switched off by a restore, which has its own test below.
  await db.update(workspace).set({ callsConsentAt: null, callsConsentBy: null, morningNote: false });
  await db.update(automations).set({ enabled: false });
  await db.update(automationWaits).set({ status: "dropped" });
  await db.update(notesWaiting).set({ status: "sent", text: "" });
  // The fingerprint before the backup, since the backup writes to these two tables when it ends.
  file = await makeBackup();
  auditIds = Array.from({ length: rows }, (_, i) => `audit_events-id-${i}`);
  before = await contents(auditIds);
}
beforeEach(async () => {
  await backUp(3);
  await freshInstall();
});

test("every table comes back with the same rows and the same content", async () => {
  await freshInstall();
  await backUp(260); // more than one insert's worth of every table
  const jobsBefore = (await env.DB.prepare("SELECT id FROM jobs").all()).results.length;
  await freshInstall();
  const { status, body } = await restore(file);
  expect([status, body.ok]).toEqual([200, true]);
  const after = await contents(auditIds);
  for (const [table, content] of Object.entries(before)) {
    expect(content.count, table).toBeGreaterThan(0);
    // The backup's own row was still marked as running inside the backup.
    if (table === "jobs") expect(after[table]!.count).toBe(jobsBefore);
    // One that was ended since would work again, so everyone makes a new one.
    else if (table === "personal_keys" || table === "shared_links") expect(after[table]!.count).toBe(0);
    else expect(after[table], table).toEqual(content);
    if (table !== "audit_events") expect(body.counts[table], table).toBe(content.count);
  }
  expect(body.counts.audit_events).toBe(260);
  for (const table of [session, oauthTokens, oauthConsents, oauthClients]) expect(await db.select().from(table)).toHaveLength(0);
  expect(await events()).toEqual(["ok"]);
}, 60_000);

test("the owner is told that people forgotten since the backup are back, until they say it's done", async () => {
  await restore(file);
  const routes = yourDataRoutes;
  const view = async () => ((await (await request("GET", "/api/your-data", "owner", {}, env, routes)).json()) as any).restored;
  const { madeAt } = await view();
  expect(Math.abs(Date.now() - Date.parse(madeAt))).toBeLessThan(120_000);
  await env.DB.prepare("DELETE FROM alerts WHERE kind <> 'backup_restored'").run(); // the others are made up and have no words
  const note = (await call("GET", "/api/alerts", "owner")).body.alerts.find((alert: any) => alert.kind === "backup_restored");
  expect(note.what).toMatch(/^This install was put back from a backup made on [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/);
  expect(note.next).toContain("forget them again");
  for (const role of ["editor", "reader", null] as const) expect((await request("POST", "/api/your-data/restored", role, {}, env, routes)).status).toBe(role ? 403 : 401);
  for (let i = 0; i < 2; i++) expect((await request("POST", "/api/your-data/restored", "owner", {}, env, routes)).status).toBe(200);
  expect(await view()).toBeNull();
  // An install that was set up afresh has nothing to say about it.
  await freshInstall();
  await addWorkspace();
  expect(await view()).toBeNull();
});

test("jobs come back without their locks, and the restore leaves no lock of its own", async () => {
  await restore(file);
  const rows = await db.select().from(jobs);
  expect(rows.map((row) => row.name)).not.toContain("restore");
  for (const row of rows) expect([row.lockedUntil, row.lockToken]).toEqual([null, null]);
  expect(rows.find((row) => row.id === "jobs-id-1")).toMatchObject({ lastDueKey: expect.stringContaining("last_due_key 1") });
});

test("a file cut short anywhere, or with one changed byte anywhere, sets nothing up and leaves nothing behind", async () => {
  const headerEnd = file.indexOf(10) + 1;
  const spots = [0, 12, 25, headerEnd, headerEnd + 3, headerEnd + 40, Math.floor(file.length / 2), file.length - 20, file.length - 1];
  const known = ["backup_damaged", "backup_wrong_secret", "backup_not_a_backup", "backup_newer", "too_many_tries"];
  for (const [n, at] of spots.entries()) {
    const flipped = file.slice();
    flipped[at]! ^= 1;
    for (const damaged of [file.slice(0, at), flipped]) {
      // Each from its own address, since tries per address are limited.
      const answer = await restore(damaged, { ...CODE, "cf-connecting-ip": `192.0.2.${n}` });
      expect(answer.status, `byte ${at}`).toBe(400);
      expect(known).toContain(answer.body.error.code);
      expect(await isSetUp()).toBe(false);
      expect(await db.select().from(user)).toHaveLength(0);
      expect(await db.select().from(companies)).toHaveLength(0);
    }
  }
  expect(await code(file.slice(0, file.length - 20))).toBe("backup_damaged");
  expect(await code("just some text\n")).toBe("backup_not_a_backup");
  expect(await code(null)).toBe("backup_not_a_backup");
  // After all that, the good file still goes in.
  expect((await restore(file)).status).toBe(200);
  expect(await contents(auditIds)).toMatchObject({ companies: before.companies, user: before.user, audit_events: before.audit_events });
}, 60_000);

test("a different encryption password is named as the likely reason", async () => {
  const { body } = await restore(file, CODE, { ...env, ENCRYPTION_SECRET: "another-secret-that-is-long-enough-00000" });
  expect(body.error.code).toBe("backup_wrong_secret");
  expect(body.error.next).toContain("ENCRYPTION_SECRET");
});

test("a wrong or missing setup code is refused before the file is read, and is in the audit log", async () => {
  expect(await code(file, { "x-setup-code": "wrong" })).toBe("setup_code_wrong");
  expect(await code(file, {})).toBe("setup_code_wrong");
  expect(await events()).toEqual(["refused", "refused"]);
  expect(await isSetUp()).toBe(false);
});

test("an install that is already set up can't be overwritten", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Ours" });
  await db.insert(user).values({ id: "ours", name: "Maya", email: "maya@quillmere.example", role: "owner" });
  expect(await code(file)).toBe("setup_done");
  await expect(clearUnfinishedRestore(env)).rejects.toMatchObject({ code: "setup_done" });
  expect(await db.select().from(user)).toHaveLength(1);
});

test("a restore that died halfway is cleared and started over, although audit rows can't be deleted", async () => {
  // What a crash leaves: some rows, a lock, and no workspace.
  await restoreUntilCrash();
  expect(await isSetUp()).toBe(false);
  expect((await db.select().from(auditEvents)).length).toBeGreaterThan(0);
  expect((await db.select().from(companies)).length).toBeGreaterThan(0);
  expect(await code(file)).toBe("restore_running");
  await db.update(jobs).set({ lockedUntil: new Date(0) }).where(eq(jobs.name, "restore"));
  expect((await restore(file)).status).toBe(200);
  const after = await contents(auditIds);
  for (const table of Object.keys(before)) if (table !== "jobs" && !["personal_keys", "shared_links"].includes(table)) expect(after[table], table).toEqual(before[table]);
  expect([after.personal_keys!.count, after.shared_links!.count]).toEqual([0, 0]);
});

test("setting up from scratch after a restore that died first clears what it left", async () => {
  await restoreUntilCrash();
  await expect(clearUnfinishedRestore(env)).rejects.toMatchObject({ code: "restore_running" });
  await db.update(jobs).set({ lockedUntil: new Date(0) }).where(eq(jobs.name, "restore"));
  await clearUnfinishedRestore(env);
  const left = Object.entries(await contents()).filter(([, { count }]) => count > 0).map(([table]) => table);
  expect(left).toEqual(["audit_events"]);
});

/** Stops the upload without an ending, then drops the cleaning up that a crash wouldn't have done. */
async function restoreUntilCrash(): Promise<void> {
  let writes = 0;
  const DB = new Proxy(env.DB, {
    get(target, name) {
      if (name === "batch") return async (statements: D1PreparedStatement[]) => {
        // Gone for good once the workspace would be written, cleaning up included.
        if (crashed || (writes > 0 && (await target.prepare("SELECT count(*) AS n FROM quotes").first<{ n: number }>())!.n > 0)) { crashed = true; throw new Error("lost connection"); }
        writes++;
        return target.batch(statements);
      };
      const value = (target as any)[name];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  let crashed = false;
  const { body } = await restore(file, CODE, { ...env, DB } as Env);
  expect(body.error.code).toBe("restore_failed");
  expect((await db.select().from(appErrors)).map((error) => error.code)).toEqual(expect.arrayContaining(["restore_failed", "restore_not_cleared"]));
}

test("setup finishing while a restore runs stops the restore at once", async () => {
  const cut = Math.floor(file.length * 0.7);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(file.slice(0, cut));
      await new Promise((resolve) => setTimeout(resolve, 300));
      await db.insert(workspace).values({ id: "workspace", name: "Ours" });
      controller.enqueue(file.slice(cut));
      controller.close();
    },
  });
  expect(await code(body)).toBe("setup_done");
  expect(await db.select().from(workspace)).toMatchObject([{ name: "Ours" }]);
  // Not one more row went in after setup.
  expect(await db.select().from(watchedPages)).toHaveLength(0);
});

test("an error logged on this install while a restore runs doesn't spoil it", async () => {
  const cut = Math.floor(file.length * 0.3);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(file.slice(0, cut));
      // Its first rows are in, so the clearing before it is over.
      await vi.waitFor(async () => expect(await db.select().from(aiRuns)).not.toHaveLength(0), 10_000);
      await recordError(db, "internal", "/api/session");
      controller.enqueue(file.slice(cut));
      controller.close();
    },
  });
  expect((await restore(body)).status).toBe(200);
  expect((await contents()).app_errors!.count).toBe(before.app_errors!.count + 1);
});

test("two restores at once: one waits its turn", async () => {
  await takeLock(db, "restore", "someone-else", new Date(), 5);
  expect(await code(file)).toBe("restore_running");
  expect(await isSetUp()).toBe(false);
});

// Files made by hand, to stand for other versions.
type Tables = Record<string, { columns: string[]; rows: (string | number | null)[][] }>;
const T = 1_800_000_000_000;
const basics = (): Tables => ({
  user: { columns: ["id", "created_at", "updated_at", "name", "email", "role"], rows: [["u1", T, T, "Maya", "maya@quillmere.example", "owner"]] },
  workspace: { columns: ["id", "created_at", "updated_at", "name"], rows: [["workspace", T, T, "Quillmere Shifts"]] },
});
async function build(tables: Tables, appVersion: string, format = 1): Promise<Blob> {
  const frames: Frame[] = [
    { head: { kind: "start", appVersion, createdAt: new Date(T).toISOString(), tables: Object.entries(tables).map(([name, { columns }]) => ({ name, columns })) } },
    ...Object.entries(tables).map(([table, { rows }]): Frame => ({ head: { kind: "rows", table }, rows })),
    { head: { kind: "end", rows: Object.fromEntries(Object.entries(tables).map(([table, { rows }]) => [table, rows.length])) } },
  ];
  return new Blob([`GROUNDROOT BACKUP ${format} ${BACKUP_ID}\n`, ...await Promise.all(frames.map((frame, i) => sealFrame(env.ENCRYPTION_SECRET, BACKUP_ID, i, frame)))]);
}

test("a backup from an older version gets defaults for newer columns, and loses only what was removed since", async () => {
  const tables = basics();
  const old = await build({ ...tables, retired_table: { columns: ["id"], rows: [["x"]] }, workspace: { columns: [...tables.workspace!.columns, "retired"], rows: [[...tables.workspace!.rows[0]!, "gone"]] } }, "0.0.0");
  const { body } = await restore(old);
  expect(body).toEqual({ ok: true, counts: { user: 1, workspace: 1 } });
  expect((await db.select().from(workspace))[0]).toMatchObject({ name: "Quillmere Shifts", currency: "USD", timeZone: "America/New_York", weekStartsOn: 1 });
  expect((await db.select().from(user))[0]).toMatchObject({ role: "owner", emailVerified: false });
});

test("a backup from a newer version is refused if it holds something this one can't keep", async () => {
  const tables = basics();
  expect(await code(await build({ ...tables, newer_table: { columns: ["id"], rows: [] } }, "99.0.0"))).toBe("backup_newer");
  expect(await code(await build({ ...tables, user: { columns: [...tables.user!.columns, "newer"], rows: [[...tables.user!.rows[0]!, 1]] } }, "99.0.0"))).toBe("backup_newer");
  expect(await code(await build(tables, "99.0.0", 2))).toBe("backup_newer");
  expect((await restore(await build(tables, "99.0.0"))).status).toBe(200);
});

test("a backup that would lock everyone out is refused", async () => {
  const noOwner = basics();
  noOwner.user!.rows[0]![5] = "editor";
  const noWorkspace = basics();
  noWorkspace.workspace!.rows = [];
  for (const tables of [noOwner, noWorkspace]) expect(await code(await build(tables, "0.0.1"))).toBe("backup_damaged");
  expect(await isSetUp()).toBe(false);
});

test("rows the database refuses stop the restore and are cleared", async () => {
  const fact = (id: string) => [id, "k", "tone", "s", "approved"];
  const tables = { facts: { columns: ["id", "key", "type", "statement", "status"], rows: [fact("a"), fact("b")] }, ...basics() };
  expect(await code(await build(tables, "0.0.1"))).toBe("restore_failed");
  expect(await db.select().from(facts)).toHaveLength(0);
  expect(await events()).toEqual(["failed"]);
});

test("what may have ended since the backup doesn't start again by itself", async () => {
  await freshInstall();
  await fillEveryTable(2);
  await db.update(workspace).set({ callsConsentAt: new Date(), callsConsentBy: "someone", morningNote: true });
  await db.insert(moduleSettings).values({ id: "morning_note", enabled: true, recipe: "https://old.example" });
  await db.update(automations).set({ enabled: true });
  await db.update(automationWaits).set({ status: "waiting" });
  await db.update(notesWaiting).set({ status: "waiting", text: "Old news" });
  const backup = await makeBackup();
  await freshInstall();
  expect((await restore(backup)).status).toBe(200);
  expect((await db.select().from(workspace))[0]).toMatchObject({ callsConsentAt: null, callsConsentBy: null, morningNote: false });
  expect((await db.select().from(moduleSettings)).filter(({ id }) => id === "morning_note")).toEqual([]);
  expect((await db.select().from(automations)).map((one) => one.enabled)).toEqual([false, false]);
  expect((await db.select().from(automationWaits)).map(({ status }) => status)).toEqual(["dropped", "dropped"]);
  expect((await db.select().from(notesWaiting)).map(({ status, text }) => [status, text])).toEqual([["dropped", ""], ["dropped", ""]]);
  expect(await db.select().from(sharedLinks)).toEqual([]);
});
