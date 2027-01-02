import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { alerts, appErrors, auditEvents, companies, deals, jobs, people, sources, utterances, calls } from "../db/schema.ts";
import { readBackup, sealFrame, type Frame } from "./backup-format.ts";
import { runBackup, startBackup } from "./backup.ts";
import { takeLock } from "./locks.ts";
import { readTables } from "./tables.ts";
import { addWorkspace, allTables, BACKUP_ID, call, db, fillEveryTable, makeBackup, request, ROLES_AND_NOBODY } from "./test-helpers.ts";

const NOW = new Date("2027-03-07T10:00:00Z");
const nobody = { actorId: null, ipHash: null };
const post = (path: string, role: "owner" | "editor" | "reader" | null) => call("POST", path, role);

async function framesOf(file: Uint8Array): Promise<Frame[]> {
  const frames: Frame[] = [];
  for await (const frame of readBackup(env.ENCRYPTION_SECRET, new Blob([file as BlobPart]).stream())) frames.push(frame);
  return frames;
}
const rowsOf = (frames: Frame[], table: string) => frames.flatMap((frame) => (frame.head.kind === "rows" && frame.head.table === table ? frame.rows! : []));

test("a backup covers every table except the ones left out on purpose, parents first and the workspace last", async () => {
  const names = (await readTables(env.DB)).map((table) => table.name);
  const inSchema = allTables.map((table) => (table as any)[Symbol.for("drizzle:Name")] as string);
  expect([...names, "session", "verification", "oauth_clients", "oauth_consents", "oauth_tokens", "attempts", "deal_histories", "deal_steps"].sort()).toEqual(inSchema.sort());
  expect(names.at(-1)).toBe("workspace");
  for (const [child, parent] of [["deals", "companies"], ["companies", "sources"], ["quotes", "utterances"], ["account", "user"]]) expect(names.indexOf(child!)).toBeGreaterThan(names.indexOf(parent!));
});

test("a table or column that this version's code doesn't know is still saved", async () => {
  await addWorkspace();
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE newer_things (id text PRIMARY KEY NOT NULL, label text)"),
    env.DB.prepare("INSERT INTO newer_things VALUES ('n1', 'kept')"),
    env.DB.prepare("ALTER TABLE workspace ADD COLUMN motto text DEFAULT 'hello'"),
  ]);
  const frames = await framesOf(await makeBackup());
  expect(rowsOf(frames, "newer_things")).toEqual([["n1", "kept"]]);
  expect(rowsOf(frames, "workspace")[0]).toContain("hello");
});

test("sign-ins, short-lived codes and locks stay out of the file", async () => {
  await fillEveryTable();
  const [start] = await framesOf(await makeBackup());
  const tables = (start!.head as any).tables as { name: string; columns: string[] }[];
  for (const name of ["session", "verification", "oauth_clients", "oauth_consents", "oauth_tokens", "attempts", "deal_histories", "deal_steps"]) expect(tables.map((table) => table.name)).not.toContain(name);
  expect(tables.find((table) => table.name === "jobs")!.columns).not.toContain("lock_token");
});

test("nothing in the file or in what the steps return can be read as text", async () => {
  await fillEveryTable();
  await env.DB.prepare("UPDATE companies SET name = 'Plantedname Ltd'").run();
  await takeLock(db, "backup", BACKUP_ID, NOW, 60);
  const returned: unknown[] = [];
  await runBackup(env, BACKUP_ID, async (_name, work) => { const result = await work(); returned.push(result); return result; });
  const file = await (await env.FILES.get(`backups/${BACKUP_ID}.backup`))!.text();
  expect(file.startsWith(`GROUNDROOT BACKUP 1 ${BACKUP_ID}\n`)).toBe(true);
  expect(file).not.toContain("Plantedname");
  expect(JSON.stringify(returned)).not.toMatch(/Plantedname|"é"|😀/);
  expect(JSON.stringify(returned).length).toBeLessThan(100_000);
});

test("a big table is copied in pages and steps, with every row once and in order", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "s", kind: "crm", route: "csv", label: "CRM", status: "connected", allowedActions: [] });
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1700)
    INSERT INTO companies (id, source_id, external_id, name) SELECT 'c' || i, 's', i, 'Company ' || i FROM n`).run();
  // Long calls: together over what one step may copy, and one row close to D1's 2 MB limit.
  await db.insert(calls).values({ id: "call", sourceId: "s", externalId: "1", title: "Demo", startedAt: NOW });
  const random = () => { let text = ""; for (let i = 0; i < 14; i++) text += Array.from(crypto.getRandomValues(new Uint8Array(50_000)), (b) => String.fromCharCode(33 + (b % 90))).join(""); return text; };
  for (let i = 0; i < 26; i++) await db.insert(utterances).values({ id: `u${i}`, callId: "call", position: i, speakerRef: "a", isCustomer: true, text: i === 5 ? random() + random() : random() });

  const steps: string[] = [];
  await takeLock(db, "backup", BACKUP_ID, NOW, 60);
  await runBackup(env, BACKUP_ID, (name, work) => { steps.push(name); return work(); });
  const object = await env.FILES.get(`backups/${BACKUP_ID}.backup`);
  expect(object!.size).toBeGreaterThan(8 * 1024 * 1024); // so R2 got more than one part
  expect(steps.filter((name) => name.startsWith("copy")).length).toBeGreaterThan(1);
  const frames = await framesOf(new Uint8Array(await object!.arrayBuffer()));
  expect(rowsOf(frames, "companies").map((row) => row[0])).toEqual(Array.from({ length: 1700 }, (_, i) => `c${i + 1}`));
  expect(rowsOf(frames, "utterances")).toHaveLength(26);
  for (const frame of frames) if (frame.rows) expect(JSON.stringify(frame.rows).length).toBeLessThan(4_000_000);
  // Nothing half-made is left behind.
  expect((await env.FILES.list({ prefix: "backups-unfinished/" })).objects).toHaveLength(0);
}, 60_000);

test("rows added or linked while a backup runs can't leave a row without the one it points to", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "s", kind: "crm", route: "csv", label: "CRM", status: "connected", allowedActions: [] });
  const synced = (id: string) => ({ id, sourceId: "s", externalId: id });
  await db.insert(companies).values({ ...synced("c-old"), name: "Old" });
  await db.insert(people).values([{ ...synced("p-moved"), companyId: "c-old" }, { ...synced("p-stays"), companyId: "c-old" }]);
  await takeLock(db, "backup", BACKUP_ID, NOW, 60);
  await runBackup(env, BACKUP_ID, async (name, work) => {
    const result = await work();
    if (name === "plan") {
      await db.insert(companies).values({ ...synced("c-new"), name: "New" });
      await db.update(people).set({ companyId: "c-new" }).where(eq(people.id, "p-moved"));
      await db.insert(deals).values({ ...synced("d-new"), companyId: "c-new", name: "New", stage: "open", createdOn: NOW, isOpen: true, isWon: false });
    }
    return result;
  });
  const frames = await framesOf(new Uint8Array(await (await env.FILES.get(`backups/${BACKUP_ID}.backup`))!.arrayBuffer()));
  expect(rowsOf(frames, "companies").map((row) => row[0])).toEqual(["c-old"]);
  expect(rowsOf(frames, "deals")).toEqual([]);
  const link = (id: string) => rowsOf(frames, "people").find((row) => row[0] === id)!;
  expect(link("p-moved")).not.toContain("c-new");
  expect(link("p-stays")).toContain("c-old");
});

test("two starts at once make one backup", async () => {
  await addWorkspace();
  const create = vi.fn(async () => ({}));
  const using = { ...env, BACKUP: { create } } as unknown as Env;
  const started = await Promise.all([startBackup(using, db, nobody, NOW), startBackup(using, db, nobody, NOW)]);
  expect(started.sort()).toEqual([false, true]);
  expect(create).toHaveBeenCalledTimes(1);
  expect(await db.select().from(auditEvents)).toMatchObject([{ action: "backup.start", result: "ok" }]);
  // One that died stops being in the way after an hour.
  expect(await startBackup(using, db, nobody, new Date(NOW.getTime() + 61 * 60_000))).toBe(true);
});

test("a backup that can't start says so, frees the way and opens an alert", async () => {
  await addWorkspace();
  const using = { ...env, BACKUP: { create: async () => { throw new Error("no"); } } } as unknown as Env;
  expect((await call("POST", "/api/backups", "owner", undefined, using)).body.error.code).toBe("backup_not_started");
  expect(await db.select().from(alerts)).toMatchObject([{ kind: "backup_failed", closedAt: null }]);
  expect(await db.select().from(jobs)).toMatchObject([{ name: "backup", lockToken: null, failuresInARow: 1 }]);
  expect((await db.select().from(auditEvents)).map((event) => `${event.action} ${event.result}`)).toEqual(["backup.start ok", "backup.finish failed"]);
});

test("a failed backup is never listed, keeps the older ones and opens an alert that the next good one closes", async () => {
  await addWorkspace();
  const good = "groundroot-2027-02-28-100000-00000001";
  await makeBackup(good);
  await takeLock(db, "backup", BACKUP_ID, NOW, 60);
  const breaks = (at: string) => runBackup(env, BACKUP_ID, async (name, work) => {
    if (name === at) throw new Error("storage hiccup");
    return work();
  });
  await expect(breaks("check")).rejects.toThrow("storage hiccup");
  const listed = (await call("GET", "/api/backups", "owner")).body;
  expect(listed).toMatchObject({ running: false, backups: [{ key: `${good}.backup` }] });
  expect((await env.FILES.list()).objects).toHaveLength(1);
  expect(await db.select().from(alerts)).toMatchObject([{ kind: "backup_failed", closedAt: null }]);
  const later = "groundroot-2027-03-07-110000-00000002";
  await makeBackup(later);
  expect((await db.select().from(alerts))[0]!.closedAt).not.toBeNull();
  expect((await db.select().from(jobs))[0]).toMatchObject({ failuresInARow: 0, lastErrorCode: null, lockToken: null });
});

test("a backup that doesn't read back correctly is thrown away", async () => {
  await addWorkspace();
  const FILES = new Proxy(env.FILES, {
    get(target, name) {
      if (name === "get") return async (key: string) => {
        const file = await target.get(key);
        if (!key.startsWith("backups/") || !file) return file;
        const bytes = new Uint8Array(await file.arrayBuffer());
        bytes[bytes.length - 1]! ^= 1;
        return { body: new Blob([bytes]).stream() };
      };
      const value = (target as any)[name];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await takeLock(db, "backup", BACKUP_ID, NOW, 60);
  await expect(runBackup({ ...env, FILES } as Env, BACKUP_ID, (_name, work) => work())).rejects.toMatchObject({ code: "backup_not_verified" });
  expect((await env.FILES.list()).objects).toHaveLength(0);
});

test("a backup that lost its lock stops", async () => {
  await addWorkspace();
  await takeLock(db, "backup", "another", NOW, 60);
  await expect(runBackup(env, BACKUP_ID, (_name, work) => work())).rejects.toMatchObject({ code: "backup_lost_lock" });
  expect((await db.select().from(jobs))[0]).toMatchObject({ lockToken: "another", failuresInARow: 0 });
});

test("the newest eight backups are kept", async () => {
  await addWorkspace();
  for (let day = 1; day <= 9; day++) await env.FILES.put(`backups/groundroot-2027-02-0${day}-100000-0000000${day}.backup`, "old");
  await env.FILES.put("backups/something-else.txt", "not ours to delete");
  await makeBackup();
  const { backups } = (await call("GET", "/api/backups", "owner")).body;
  expect(backups).toHaveLength(8);
  expect(backups[0].key).toBe(`${BACKUP_ID}.backup`);
  expect(backups[7].key).toContain("2027-02-03");
  expect(await env.FILES.head("backups/something-else.txt")).not.toBeNull();
});

test("the Workflow makes a backup from start to finish", async () => {
  await fillEveryTable();
  await using workflow = await introspectWorkflow(env.BACKUP);
  expect((await post("/api/backups", "owner")).body).toEqual({ ok: true });
  expect((await call("GET", "/api/backups", "owner")).body.running).toBe(true);
  const [instance] = await workflow.get();
  await instance!.waitForStatus("complete");
  const { backups, running } = (await call("GET", "/api/backups", "owner")).body;
  expect(running).toBe(false);
  expect(backups).toHaveLength(1);
  const file = await request("GET", `/api/backups/${backups[0].key}`, "owner");
  expect(rowsOf(await framesOf(new Uint8Array(await file.arrayBuffer())), "companies")).toHaveLength(3);
  const events = (await db.select().from(auditEvents)).filter((event) => event.action.startsWith("backup."));
  expect(events.map((event) => [event.action, event.actorId, event.targetId]).sort()).toEqual([
    ["backup.download", "person-owner", backups[0].key], ["backup.finish", null, backups[0].key], ["backup.start", "person-owner", backups[0].key],
  ]);
});

test("a step of the Workflow that fails once is repeated, and one that keeps failing leaves an alert and no text", async () => {
  await addWorkspace();
  await using workflow = await introspectWorkflow(env.BACKUP);
  await workflow.modifyAll(async (m) => { await m.disableRetryDelays(); await m.mockStepError({ name: "join" }, new Error("hiccup"), 1); });
  await startBackup(env, db, nobody);
  await (await workflow.get())[0]!.waitForStatus("complete");
  // A column name we refuse to put in a query fails for real, on every try.
  await env.DB.prepare("ALTER TABLE changes RENAME COLUMN title TO \"odd name\"").run();
  await startBackup(env, db, nobody);
  const failed = (await workflow.get())[1]!;
  await failed.waitForStatus("errored");
  expect((await failed.getError()).message).toMatch(/^(AppError: )?internal$/);
  expect((await call("GET", "/api/backups", "owner")).body.backups).toHaveLength(1);
  expect((await db.select().from(alerts))).toMatchObject([{ kind: "backup_failed", closedAt: null }]);
});

test("the reason a Workflow failed reaches the error table as a code", async () => {
  await addWorkspace();
  await using workflow = await introspectWorkflow(env.BACKUP);
  await workflow.modifyAll(async (m) => { await m.disableRetryDelays(); });
  await env.BACKUP.create({ id: BACKUP_ID }); // without the lock
  await (await workflow.get())[0]!.waitForStatus("errored");
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "backup_lost_lock", route: "job:backup" }]);
});

test("only an owner can see, start or download backups", async () => {
  await addWorkspace();
  await makeBackup();
  for (const role of ROLES_AND_NOBODY) {
    for (const [method, path] of [["GET", "/api/backups"], ["GET", `/api/backups/${BACKUP_ID}.backup`], ["POST", "/api/backups"]] as const) {
      const response = await request(method, path, role, undefined, { ...env, BACKUP: { create: async () => ({}) } } as unknown as Env);
      expect([method, path, role, response.status]).toEqual([method, path, role, role === "owner" ? 200 : role ? 403 : 401]);
      await response.body?.cancel();
    }
  }
});

test("only a finished backup can be downloaded, and nothing else in storage", async () => {
  await addWorkspace();
  const file = await makeBackup();
  await env.FILES.put("backups/secret.backup", "x");
  const response = await request("GET", `/api/backups/${BACKUP_ID}.backup`, "owner");
  expect(response.headers.get("content-disposition")).toBe(`attachment; filename="${BACKUP_ID}.backup"`);
  expect(response.headers.get("content-length")).toBe(String(file.length));
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(file);
  for (const key of ["secret.backup", "..%2Fbackups%2Fsecret.backup", BACKUP_ID, "groundroot-2027-03-07-100000-ffffffff.backup"]) {
    expect((await call("GET", `/api/backups/${key}`, "owner")).body.error.code).toBe("backup_missing");
  }
  // While it is still being checked, it isn't offered.
  await takeLock(db, "backup", BACKUP_ID, new Date(), 60);
  expect((await call("GET", `/api/backups/${BACKUP_ID}.backup`, "owner")).body.error.code).toBe("backup_missing");
  expect((await call("GET", "/api/backups", "owner")).body).toEqual({ backups: [], running: true });
});

test("a frame opens only in its own place in its own backup", async () => {
  const start: Frame = { head: { kind: "start", appVersion: "0.0.1", createdAt: NOW.toISOString(), tables: [{ name: "a", columns: ["id"] }] } };
  const rows = (id: string): Frame => ({ head: { kind: "rows", table: "a" }, rows: [[id]] });
  const end = (count: number): Frame => ({ head: { kind: "end", rows: { a: count } } });
  const seal = (index: number, frame: Frame, id = BACKUP_ID) => sealFrame(env.ENCRYPTION_SECRET, id, index, frame);
  const header = new TextEncoder().encode(`GROUNDROOT BACKUP 1 ${BACKUP_ID}\n`);
  const read = async (...parts: Uint8Array[]) => framesOf(new Uint8Array(await new Blob([header, ...parts] as BlobPart[]).arrayBuffer()));
  const [s, one, two, e] = [await seal(0, start), await seal(1, rows("1")), await seal(2, rows("2")), await seal(3, end(2))];
  expect(await read(s, one, two, e)).toHaveLength(4);
  for (const parts of [[s, two, one, e], [s, one, e], [s, one, one, e], [s, one, two], [s, one, two, e, new Uint8Array(1)], [s, one, await seal(2, rows("2"), "other"), e], [s, one, two, await seal(3, end(3))], [s, one, await seal(2, { head: { kind: "rows", table: "b" }, rows: [["2"]] }), e], [s, one, await seal(2, { head: { kind: "rows", table: "a" }, rows: [["2", 3]] }), e]]) {
    await expect(read(...parts)).rejects.toMatchObject({ code: "backup_damaged" });
  }
});
