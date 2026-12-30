// The size in docs/plan.md, "Speed and size targets", against Cloudflare's limits.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { updateIndex } from "../ask/words.ts";
import { addSource as addCsvSource, streamOf } from "../connectors/csv/fixture.ts";
import { takeUpload } from "../connectors/csv/upload.ts";
import { TOOLS } from "../connectors/tools.ts";
import { emailFingerprint, encryptText } from "../core/crypto.ts";
import { user } from "../db/schema.ts";
import { addWorkspace, db, request } from "../ops/test-helpers.ts";
import { addSource, count, measured, range } from "../sync/test-kit.ts";
import { runErase, startErase } from "./erase.ts";
import { runExport, startExport } from "./export.ts";
import { yourDataRoutes } from "./routes.ts";
import { whereIs } from "./test-kit.ts";

const PEOPLE = 50_000, COMPANIES = 20_000, DEALS = 10_000, EVENTS = 120_000, LINES = 60_000, ANSWERS = 1_000;
const emailOf = (n: number) => `person${n}@company${(n % COMPANIES) + 1}.example`;

async function insert(table: string, columns: string[], rows: unknown[][]) {
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) SELECT ${columns.map((_, i) => `value ->> ${i}`).join(", ")} FROM json_each(?1)`;
  for (let at = 0; at < rows.length; at += 5_000) await env.DB.batch(range(10, (i) => rows.slice(at + i * 500, at + i * 500 + 500), 0).filter((part) => part.length > 0).map((part) => env.DB.prepare(sql).bind(JSON.stringify(part))));
}

test("forget, export and delete at full size, within every limit", async () => {
  await addWorkspace();
  await addSource("s1");
  const at = Date.UTC(2026, 8, 1);
  await insert("companies", ["id", "source_id", "external_id", "name", "domain"], range(COMPANIES, (n) => [`c${n}`, "s1", `c${n}`, `Company ${n}`, `company${n}.example`]));
  const people: unknown[][] = [];
  for (let from = 1; from <= PEOPLE; from += 1_000) people.push(...await Promise.all(range(1_000, async (n) => [`p${n}`, "s1", `p${n}`, `Odalys${n} Vantrell${n}`, await emailFingerprint(env.ENCRYPTION_SECRET, emailOf(n)), await encryptText(env.ENCRYPTION_SECRET, `person:p${n}`, emailOf(n)), `c${(n % COMPANIES) + 1}`], from)));
  await insert("people", ["id", "source_id", "external_id", "name", "email_hash", "email_encrypted", "company_id"], people);
  await insert("leads", ["id", "source_id", "external_id", "company_id", "created_on", "source"], range(PEOPLE, (n) => [`l${n}`, "s1", `p${n}`, `c${(n % COMPANIES) + 1}`, at + n * 60_000, "LinkedIn"]));
  await insert("deals", ["id", "source_id", "external_id", "company_id", "name", "stage", "amount", "currency", "created_on", "is_open", "is_won"], range(DEALS, (n) => [`d${n}`, "s1", `d${n}`, `c${n}`, `Deal ${n}`, "Demo", 1_240_000, "USD", at + n * 60_000, 1, 0]));
  await insert("deal_events", ["id", "source_id", "external_id", "deal_id", "field", "new_value", "happened_at", "origin"], range(EVENTS, (n) => [`e${n}`, "s1", `e${n}`, `d${(n % DEALS) + 1}`, "stage", "Demo", at + n * 60_000, "crm"]));
  await insert("calls", ["id", "source_id", "external_id", "title", "started_at", "consent_confirmed"], range(1_000, (n) => [`k${n}`, "s1", `k${n}`, `Call ${n}`, at + n * 60_000, 1]));
  await insert("utterances", ["id", "call_id", "position", "speaker_ref", "is_customer", "text"], range(LINES, (n) => [`line-${n}`, `k${(n % 1_000) + 1}`, n, `p${(n % 1_000) + 1}`, 1, `Line number ${n} says that the evening shift ${n} takes ${n} minutes to plan.`]));
  await insert("outputs", ["id", "module", "kind", "subject_ref", "body_json", "sources_json", "status"], range(ANSWERS, (n) => [`o${n}`, "ask", "answer", "user:x", JSON.stringify({ lines: [[{ kind: "quote", text: `Line number ${n} says that the evening shift ${n} takes ${n} minutes to plan.` }], [{ kind: "text", text: "word ".repeat(400) }]] }), "[]", "draft"]));
  await updateIndex(env, 100);
  const source = await addCsvSource("other_crm");
  const upload = TOOLS.other_crm.uploads.find((one) => one.object === "contacts")!;
  await takeUpload(env, source.id, "f".repeat(32), upload, streamOf(`Record ID,Name,Email,Create Date\n${range(PEOPLE, (n) => `p${n},Odalys${n} Vantrell${n},${emailOf(n)},1/4/2027`).join("\n")}\n`));

  const seconds: Record<string, number> = {};
  const timed = async <T>(name: string, work: () => Promise<T>): Promise<T> => { const from = Date.now(); const result = await work(); seconds[name] = Math.round((Date.now() - from) / 100) / 10; return result; };
  const send = async (path: string, body: object, using: Env) => { const response = await request("POST", path, "owner", { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, using, yourDataRoutes); return { status: response.status, body: (await response.json()) as any }; };
  const within = (d1: ReturnType<typeof measured>) => { expect(d1.most.bound).toBeLessThanOrEqual(100); expect(d1.most.sqlBytes).toBeLessThan(100_000); expect(d1.most.valueBytes).toBeLessThan(2_000_000); };

  const who = { email: emailOf(7), name: "", picked: [] };
  const look = measured();
  const seen = await timed("look up", () => send("/api/your-data/look-up", who, look.using));
  expect(seen.body.counts).toMatchObject({ records: 1, leads: 1, lines: 60, answers: 1, uploads: 1 });
  const forget = measured();
  const done = await timed("forget", () => send("/api/your-data/forget", { ...who, confirm: "forget" }, forget.using));
  expect(done).toEqual({ status: 200, body: { counts: seen.body.counts } });
  within(forget);
  expect(forget.queries()).toBeLessThan(1_000); // D1's limit for one request
  expect(await whereIs(["Odalys7 ", emailOf(7), "evening shift 6 takes"])).toEqual([]);
  expect([await count("people"), await count("leads"), await count("utterances")]).toEqual([PEOPLE - 1, PEOPLE, LINES - 60]);

  const run = async (name: string, work: (step: <T>(name: string, work: () => Promise<T>) => Promise<T>) => Promise<unknown>) => {
    const most = { seconds: 0, result: 0 };
    let steps = 0;
    await timed(name, () => work(async (_step, part) => {
      const from = Date.now();
      const result = await part();
      steps++;
      most.seconds = Math.max(most.seconds, (Date.now() - from) / 1000);
      most.result = Math.max(most.result, JSON.stringify(result).length);
      return result;
    }));
    expect(steps).toBeLessThan(1_000);
    expect(most.result).toBeLessThan(10_000);
    return { steps, slowestStep: most.seconds };
  };
  const ids: string[] = [];
  const starter = { ...env, BACKUP: { create: async ({ id }: { id: string }) => { ids.push(id); } } } as unknown as Env;
  await startExport(starter, db, { actorId: "person-owner", ipHash: "ip" });
  const exported = measured();
  const exportRun = await run("export", (step) => runExport(exported.using, ids[0]!, step as never));
  within(exported);
  const bytes = await timed("download", async () => { let sum = 0; const { body } = await request("GET", "/api/your-data/export", "owner", {}, env, yourDataRoutes); for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) sum += chunk.length; return sum; });
  expect(bytes).toBeGreaterThan(30_000_000);
  expect(Math.max(...(await env.FILES.list({ prefix: "exports/" })).objects.map((file) => file.size))).toBeLessThan(12_000_000); // held in memory twice at most

  await db.insert(user).values({ id: "u1", name: "Maya", email: "maya@quillmere.example", role: "owner" });
  await startErase(starter, db, { actorId: "u1", ipHash: "ip" });
  const erased = measured();
  const eraseRun = await run("delete", (step) => runErase(erased.using, ids[1]!, step as never, async () => {}));
  expect([await count("people"), await count("deal_events"), (await env.FILES.list()).objects.length]).toEqual([0, 0, 0]);
  console.info(JSON.stringify({ seconds, megabytes: Math.round(bytes / 1e6), queries: { lookUp: look.queries(), forget: forget.queries(), export: exported.queries(), delete: erased.queries() }, exportRun, eraseRun }));
}, 600_000);
