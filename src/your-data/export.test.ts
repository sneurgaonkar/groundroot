import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { isZip, readZip } from "../brain/zip.ts";
import { addSource as addCsvSource, csvFixture } from "../connectors/csv/fixture.ts";
import { save } from "../connectors/csv/store.ts";
import { encryptText } from "../core/crypto.ts";
import * as schema from "../db/schema.ts";
import { addWorkspace, db, fillEveryTable, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { addSource, count } from "../sync/test-kit.ts";
import { COLUMNS, REFUSED_TABLES } from "./columns.ts";
import { dropExports, exportState, findExport, KEPT_HOURS, runExport, startExport, tidyExports } from "./export.ts";
import { yourDataRoutes } from "./routes.ts";
import { tableNames } from "./test-kit.ts";

const by = { actorId: "person-owner", ipHash: "ip" };
const PATH = "/api/your-data/export";
const get = (role: (typeof ROLES_AND_NOBODY)[number] = "owner") => request("GET", PATH, role, {}, env, yourDataRoutes);

/** An env whose Workflow only notes what it was asked to run. */
function noted(): { env: Env; ids: string[] } {
  const ids: string[] = [];
  return { ids, env: { ...env, BACKUP: { create: async ({ id, params }: { id: string; params: unknown }) => { expect(params).toEqual({ work: "export" }); ids.push(id); return {}; } } } as unknown as Env };
}
type Watch = { twice?: boolean; before?: (name: string) => Promise<void>; results?: unknown[]; using?: Env };
async function make({ twice, before, results = [], using = env }: Watch = {}): Promise<string> {
  const starter = noted();
  expect(await startExport(starter.env, db, by)).toBe(true);
  await runExport(using, starter.ids[0]!, async (name, work) => {
    await before?.(name);
    let result = await work();
    if (twice && name !== "finish") result = await work();
    results.push(result);
    return JSON.parse(JSON.stringify(result));
  });
  return starter.ids[0]!;
}
async function open(): Promise<Map<string, string>> {
  const response = await get();
  expect(response.status).toBe(200);
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([String(bytes.length), isZip(bytes)]).toEqual([response.headers.get("content-length"), true]);
  return new Map((await readZip(bytes)).map(({ path, text }) => [path, text!]));
}
/** A small CSV reader of its own, so that a mistake in ours shows. null is a cell with nothing at all in it. */
function readCsv(text: string): (string | null)[][] {
  const rows: (string | null)[][] = [[]];
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/gy;
  for (let match; (match = cell.exec(text));) {
    rows.at(-1)!.push(match[1] !== undefined ? match[1].replaceAll('""', '"') : match[2] || null);
    if (match[3] === "\r\n") rows.push([]);
  }
  expect(rows.pop()).toEqual([]);
  return rows;
}
const records = (text: string) => { const [names, ...rows] = readCsv(text); return rows.map((row) => Object.fromEntries(row.map((value, i) => [names![i]!, value]))); };

beforeEach(freshInstall);

test("every column of every table is either let out or refused, and none that could open something is let out", async () => {
  const known = Object.keys(COLUMNS);
  expect([...known, ...REFUSED_TABLES].sort()).toEqual((await tableNames(env.DB)).sort());
  for (const name of known) {
    const { results } = await env.DB.prepare(`PRAGMA table_info("${name}")`).all<{ name: string }>();
    const { out, refused } = COLUMNS[name]!;
    expect([...out, ...refused].sort(), name).toEqual(results.map((column) => column.name).sort());
    expect(out.filter((column) => /secret|token(?!s_)|password|hash|print|encrypted|code$/.test(column) && !["email_encrypted", "name_encrypted", "last_error_code", "error_code", "code"].includes(column)), name).toEqual([]);
  }
});

test("holds every row of every table, with exact values, and nothing secret", async () => {
  await fillEveryTable(3);
  for (const n of [0, 1]) await env.DB.prepare("UPDATE people SET email_encrypted = ?2 WHERE id = ?1").bind(`people-id-${n}`, await encryptText(env.ENCRYPTION_SECRET, `person:people-id-${n}`, `maya${n}@quillmere.example`)).run();
  for (const n of [0, 1, 2]) {
    const seal = (tie: string, value: string) => encryptText(env.ENCRYPTION_SECRET, `${tie}:event_people-id-${n}`, value);
    await env.DB.prepare("UPDATE event_people SET email_encrypted = ?2, name_encrypted = CASE WHEN name_encrypted IS NULL THEN NULL ELSE ?3 END WHERE id = ?1").bind(`event_people-id-${n}`, await seal("event-email", `maya${n}@quillmere.example`), await seal("event-name", `Maya ${n}`)).run();
  }
  const results: unknown[] = [];
  await make({ results });
  const files = await open();
  for (const [name, { out }] of Object.entries(COLUMNS)) {
    const rows = records(files.get(`tables/${name}.csv`)!);
    const where = name === "audit_events" ? "id NOT LIKE 'export-%' AND action <> 'export.start' AND action <> 'export.download'" : name === "jobs" ? "name <> 'export'" : "1";
    const saved = (await env.DB.prepare(`SELECT * FROM "${name}" WHERE ${where} ORDER BY rowid`).all<Record<string, string | number | null>>()).results;
    const found = name === "audit_events" || name === "jobs" ? rows.filter((row) => row.action !== "export.start" && row.name !== "export") : rows;
    expect(found.length, name).toBe(saved.length);
    for (const [i, row] of saved.entries()) for (const column of out) {
      const value = row[column]!;
      const shown = found[i]![column.replace(/_encrypted$/, "")]!;
      const at = `${name}.${column}`;
      if (value === null) expect(shown, at).toBeNull();
      else if (column === "email_encrypted") expect(shown).toBe(`maya${i}@quillmere.example`);
      else if (column === "name_encrypted") expect(shown).toBe(`Maya ${i}`);
      else if (typeof value === "string") expect(shown?.replace(/^'/, "") ?? "", at).toBe(value.replace(/^'/, ""));
      else expect([String(value), new Date(value).toISOString(), value ? "yes" : "no"], at).toContain(shown);
    }
  }
  const all = [...files.values()].join("\n");
  for (const secret of ["password ", "token_hash ", "secret_encrypted ", "backup_codes ", "lock_token ", "email_hash ", "ip_hash ", "access_token "]) expect(all, secret).not.toContain(`${secret}0`);
  // Steps return places and sizes, never what is in the files or what they are called.
  expect(JSON.stringify(results)).not.toMatch(/maya|quoted|\.csv|facts\//);
});

test("a formula, a quotation mark, an empty text and nothing at all each come out right", async () => {
  await addWorkspace();
  await addSource("s1", { label: '=HYPERLINK("http://x.example")' });
  await db.insert(schema.companies).values([
    { id: "c1", sourceId: "s1", externalId: "1", name: "+1 Clinic, \"North\"\nEast", domain: null, employees: -5 },
    { id: "c2", sourceId: "s1", externalId: "2", name: "", domain: "@home.example", employees: 9_007_199_254_740_991 },
  ]);
  await make();
  const files = await open();
  expect(files.get("tables/sources.csv")).toContain(`"'=HYPERLINK(""http://x.example"")"`);
  const text = files.get("tables/companies.csv")!;
  // readZip drops the mark that tells Excel about the letters, so look for it in the file itself.
  const raw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await (await get()).arrayBuffer());
  expect(raw).toContain('tables/companies.csv\ufeff"id",');
  expect(records(text)).toMatchObject([{ name: "'+1 Clinic, \"North\"\nEast", domain: null, employees: "-5" }, { name: "", domain: "'@home.example", employees: "9007199254740991" }]);
  expect(text).toContain('"2","",');
});

test("holds the brain, the uploads and the watched pages, and leaves out chats and answers people saved for themselves", async () => {
  await addWorkspace();
  await db.insert(schema.facts).values({ id: "f1", key: "price.start", type: "price", statement: "Plans start at $9.", status: "draft" } as never);
  await db.insert(schema.documents).values({ id: "d1", slug: "our-story", title: "Our story", markdown: "Hello.", version: 1 });
  await db.insert(schema.outputs).values([{ id: "r1", module: "automations", kind: "routine_by_hand", createdBy: "u2", bodyJson: { q: "private-question" }, sourcesJson: [], status: "draft" }, { id: "o1", module: "ask", kind: "answer", subjectRef: "user:u2", bodyJson: { q: "private-question" }, sourcesJson: [], status: "draft" }, { id: "o2", module: "home", kind: "brief", bodyJson: { q: "a brief" }, sourcesJson: [], status: "draft" }, { id: "k1-write-up", module: "voices", kind: "write_up", subjectRef: "k1", bodyJson: { summary: [{ text: "They lose time." }] }, sourcesJson: ["k1"], status: "draft" }] as never);
  await db.insert(schema.user).values({ id: "u2", name: "Kim", email: "kim@quillmere.example", role: "reader" });
  await db.insert(schema.chats).values({ id: "c1", userId: "u2", title: "private-question", lastAt: new Date() });
  await db.insert(schema.chatTurns).values({ id: "t1", chatId: "c1", position: 1, question: "private-question", lookedAtJson: {} });
  const { source, fileId } = await csvFixture("hubspot", "companies", "Record ID,Company name\n1,=One\n2,Two\n");
  const waiting = await addCsvSource("other_crm");
  await save(env, waiting.id, "f".repeat(32), "waiting", { object: "deals", columns: ["ID", "Deal, name"], rows: 2, parts: 1 });
  await save(env, waiting.id, "f".repeat(32), "part-0", [{ n: 2, cells: ["1", "a"] }, { n: 3, cells: [], fault: "forgotten" }]);
  await env.FILES.put("watched/w1.txt", "Plans\n=From $9");
  await make({ twice: true });
  const files = await open();
  expect(files.get("watched/w1.txt")).toBe("Plans\n=From $9");
  expect(files.get("brain/facts/drafts/price.start.md")).toContain("Plans start at $9.");
  expect(files.get("brain/documents/our-story.md")).toContain("Hello.");
  expect(files.get(`uploads/${waiting.id}-${"f".repeat(32)}.csv`)).toBe('"ID","Deal, name"\r\n"1","a"\r\n');
  expect(readCsv(files.get(`uploads/${source.id}-${fileId}.csv`)!).map((row) => row.slice(0, 2))).toEqual([["Record ID", "Company name"], ["1", "'=One"], ["2", "Two"]]);
  expect(records(files.get("tables/outputs.csv")!).map((row) => row.id).toSorted()).toEqual(["k1-write-up", "o2"]);
  expect([...files.values()].join("")).not.toContain("private-question");
  expect(files.get("README.txt")).toContain("Chats with Ask, and answers people saved for themselves");
  expect([...files.keys()].filter((name) => name.includes("chat"))).toEqual([]);
});

test("a table larger than one step comes out whole and in order", async () => {
  await addWorkspace();
  const long = "word ".repeat(60_000); // 300 KB
  for (let i = 0; i < 60; i++) await db.insert(schema.documents).values({ id: `d${String(i).padStart(3, "0")}`, slug: `doc-${i}`, title: `Paper ${i}`, markdown: i < 40 ? long : "short", version: 1 });
  const steps: string[] = [];
  await make({ twice: true, before: async (name) => void steps.push(name) });
  expect(steps.filter((name) => name.startsWith("copy")).length).toBeGreaterThan(1);
  // readZip refuses files over 1 MB on purpose, so the parts are checked by the system's unzip in scripts/export-zip.test.mjs and by hand here.
  const bytes = new Uint8Array(await (await get()).arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  const csv = text.slice(text.indexOf("tables/documents.csv") + "tables/documents.csv".length);
  const ids = [...csv.matchAll(/"(d\d{3})",/g)].map((match) => match[1]);
  expect(ids.slice(0, 60)).toEqual(Array.from({ length: 60 }, (_, i) => `d${String(i).padStart(3, "0")}`));
});

describe("who and when", () => {
  test("only owners can start, see and download one, and each is in the activity log", async () => {
    await addWorkspace();
    await make();
    for (const role of ROLES_AND_NOBODY) {
      const status = role === "owner" ? 200 : role ? 403 : 401;
      expect((await get(role)).status).toBe(status);
      expect((await request("GET", "/api/your-data", role, {}, env, yourDataRoutes)).status).toBe(status);
      expect((await request("POST", PATH, role, {}, noted().env, yourDataRoutes)).status).toBe(status);
    }
    const events = (await db.select().from(schema.auditEvents)).map((event) => `${event.action} ${event.actorId} ${event.result}`);
    expect(events.sort()).toEqual(["export.download person-owner ok", "export.finish null ok", "export.start person-owner ok", "export.start person-owner ok"]);
  });

  test("it is encrypted where it is stored", async () => {
    await addWorkspace({ name: "Quillmere Shifts" });
    await make();
    for (const { key } of (await env.FILES.list({ prefix: "exports/" })).objects) expect(await (await env.FILES.get(key))!.text()).not.toContain("Quillmere");
  });

  test("a second press while one runs starts nothing, and the state follows", async () => {
    const starter = noted();
    expect((await exportState(env, db)).state).toBe("none");
    await startExport(starter.env, db, by);
    expect([await startExport(starter.env, db, by), starter.ids.length, (await exportState(env, db)).state]).toEqual([false, 1, "running"]);
    expect(await exportState(env, db, new Date(Date.now() + 2 * 3_600_000))).toMatchObject({ state: "failed", problem: { what: "The last export stopped partway." } });
  });

  test("it runs out by itself, a newer one replaces it, and what a dead one left goes too", async () => {
    await addWorkspace();
    const first = await make();
    const second = await make();
    expect((await findExport(env))!.id).toBe(second);
    expect((await env.FILES.list({ prefix: `exports/${first}/` })).objects).toEqual([]);
    await env.FILES.put("exports/dead/part", "x");
    await tidyExports(env, db, new Date());
    expect((await env.FILES.list({ prefix: "exports" })).objects.some(({ key }) => key.includes("dead"))).toBe(false);
    expect((await get()).status).toBe(200);
    const later = new Date(Date.now() + (KEPT_HOURS + 1) * 3_600_000);
    expect([await findExport(env, later), (await exportState(env, db, later)).state]).toEqual([null, "none"]);
    await tidyExports(env, db, later);
    expect((await env.FILES.list({ prefix: "exports" })).objects).toEqual([]);
    const gone = await get();
    expect([gone.status, ((await gone.json()) as any).error.code]).toEqual([404, "export_missing"]);
  });

  test("if someone is forgotten while it runs or after, it is gone", async () => {
    await addWorkspace();
    await make();
    await dropExports(env);
    expect([(await get()).status, (await exportState(env, db)).state]).toEqual([404, "none"]);
    for (const at of ["copy 1", "finish"]) {
      await expect(make({ before: async (name) => { if (name === at) await dropExports(env); } })).rejects.toMatchObject({ code: "export_lost_lock" });
      expect((await env.FILES.list({ prefix: "exports" })).objects).toEqual([]);
      expect(await exportState(env, db)).toMatchObject({ state: "failed", problem: { what: expect.stringContaining("someone was forgotten") } });
    }
  });

  test("a failure is told, and leaves no half file", async () => {
    await addWorkspace();
    const broken = { ...env, FILES: new Proxy(env.FILES, { get: (target, key) => (key === "put" ? async () => { throw new Error("maya@quillmere.example"); } : (Reflect.get(target, key) as (...args: unknown[]) => unknown).bind(target)) }) } as Env;
    await expect(make({ using: broken })).rejects.toThrow();
    expect(await exportState(env, db)).toMatchObject({ state: "failed", bytes: null });
    expect(await count("app_errors", "code = 'internal' AND route = 'job:export'")).toBe(1);
    const refused = await request("POST", PATH, "owner", {}, { ...env, BACKUP: { create: async () => { throw new Error("down"); } } } as unknown as Env, yourDataRoutes);
    expect([refused.status, ((await refused.json()) as any).error.code]).toEqual([503, "export_not_started"]);
    await make(); // and it can be started again right away
    expect((await exportState(env, db)).state).toBe("ready");
  });
});
