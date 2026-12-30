import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { API } from "../../core/contract.ts";
import { user, auditEvents, sources } from "../../db/schema.ts";
import { as, db, request } from "../../ops/test-helpers.ts";
import { openSettings, RETIRED_ROUTE, sealSettings } from "../settings.ts";
import type { SourceRow } from "../types.ts";
import { addSource } from "./fixture.ts";
import { openCsv } from "./index.ts";
import { importRoute, uploadRoutes } from "./routes.ts";

// The engine has its own tests. Here it only says whether a sync could start.
const sync = { startSync: vi.fn(async (..._: unknown[]) => true) };
const routes = [...uploadRoutes.filter(({ path }) => path !== API.importFile.path), importRoute(sync.startSync)];

beforeEach(async () => {
  sync.startSync.mockReset().mockResolvedValue(true);
  await db.insert(user).values({ id: as("owner")!.id, name: "Maya", email: "maya@quillmere.example", role: "owner" });
});

const COMPANIES = "Record ID,Company name,Phone\n1,Harbor Lane,555-0100\n2,Fernhill Clinic,\n3,,\n";
const MATCH = { externalId: "Record ID", name: "Company name" };
type Role = Parameters<typeof request>[2];

async function call(path: string, init: RequestInit = {}, role: Role = "owner", using: Env = env) {
  const response = await request(init.method ?? "GET", path, role, init, using, routes);
  const body = (await response.json()) as any;
  return { status: response.status, body, code: (body.error?.code ?? "ok") as string };
}
const upload = (id: string, content: BodyInit = COMPANIES, object = "companies", role?: Role, using?: Env) => call(`/api/connections/${id}/files?object=${object}`, { method: "POST", body: content }, role, using);
const importIt = (id: string, fileId: string, match: Record<string, string> = MATCH, object = "companies", role?: Role) =>
  call(`/api/connections/${id}/imports`, { method: "POST", body: JSON.stringify({ fileId, object, match }), headers: { "content-type": "application/json" } }, role);
const rejected = (id: string, role?: Role) => call(`/api/connections/${id}/rejected`, {}, role);
const row = async (id: string) => (await db.select().from(sources).where(eq(sources.id, id)))[0] as SourceRow;
const stored = async (id: string) => (await env.FILES.list({ prefix: `uploads/${id}/` })).objects.map(({ key }) => key.split("/").slice(2).join("/")).sort();
const audit = async () => (await db.select().from(auditEvents)).map(({ action, actorId, targetId, result }) => ({ action, actorId, targetId, result }));

test("upload, match, import, then read every page", async () => {
  const { id } = await addSource("hubspot");
  const first = await upload(id);
  expect(API.uploadFile.returns.parse(first.body)).toEqual({
    fileId: expect.stringMatching(/^[0-9a-f]{32}$/), rows: 3, columns: ["Record ID", "Company name", "Phone"],
    examples: [["1", "Harbor Lane", "555-0100"], ["2", "Fernhill Clinic", ""], ["3", "", ""]], match: MATCH, fixed: {},
  });
  // Nothing changes before the owner confirms the match.
  expect(await row(id)).toMatchObject({ status: "disconnected", secretEncrypted: null });
  expect(sync.startSync).not.toHaveBeenCalled();

  const { fileId } = first.body;
  expect((await importIt(id, fileId)).body).toEqual({ next: "syncing", id });
  expect(sync.startSync).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), id);
  const source = await row(id);
  expect(source).toMatchObject({ status: "connected", route: "csv" });
  expect(await openSettings(env, source)).toEqual({ file: { id: fileId, object: "companies" }, matches: { companies: MATCH }, fixed: { companies: {} } });

  const connector = await openCsv({ env, db }, source);
  const page = await connector.read("companies.page", { position: null });
  expect(page.records.map(({ externalId, name }) => [externalId, name])).toEqual([["1", "Harbor Lane"], ["2", "Fernhill Clinic"]]);
  expect((await rejected(id)).body).toEqual({ rows: [{ ref: "Row 4", why: "Company name: this is empty." }], more: 0 });

  // The upload with its unmatched columns is gone. Only our own records are left.
  expect(await stored(id)).toEqual([`${fileId}/page-0`, `${fileId}/ready`, `${fileId}/rejected`]);
  expect(await audit()).toEqual(["upload.file", "upload.import"].map((action) => ({ action, actorId: "person-owner", targetId: id, result: "ok" })));
});

test("the match is remembered for next time, for each kind of record", async () => {
  const { id } = await addSource("other_crm");
  const mine = { externalId: "Phone", name: "Company name" };
  await importIt(id, (await upload(id)).body.fileId, mine);
  await importIt(id, (await upload(id, "ID,Created,Name\n1,3/1/2027,Ana\n", "contacts")).body.fileId, { externalId: "ID", createdAt: "Created", name: "" }, "contacts");
  expect((await upload(id)).body.match).toEqual(mine);
  expect((await openSettings(env, await row(id))).matches).toEqual({ companies: mine, contacts: { externalId: "ID", createdAt: "Created" } });
});

test("the key, the choice and the brand words of a source survive an import", async () => {
  const { id } = await addSource("search_console", { route: RETIRED_ROUTE, status: "connected" });
  const settings = { choice: { id: "site", label: "quillmere.example" }, brandWords: ["quillmere"] };
  await db.update(sources).set({ secretEncrypted: await sealSettings(env, id, settings) }).where(eq(sources.id, id));
  const { body } = await upload(id, "Date,Clicks\n2026-03-01,3\n", "days");
  expect(await row(id)).toMatchObject({ route: RETIRED_ROUTE }); // the old connection stays until the import
  expect((await importIt(id, body.fileId, { day: "Date", clicks: "Clicks" }, "days")).code).toBe("ok");
  const after = await row(id);
  expect(after.route).toBe("csv");
  expect(await openSettings(env, after)).toMatchObject(settings);
});

test("only the newest upload waits, and an import replaces the file before it", async () => {
  const { id } = await addSource("hubspot");
  const one = (await upload(id)).body.fileId;
  const two = (await upload(id)).body.fileId;
  expect(new Set((await stored(id)).map((key) => key.split("/")[0]))).toEqual(new Set([two]));
  expect((await importIt(id, one)).code).toBe("upload_gone");
  await importIt(id, two);
  const three = (await upload(id)).body.fileId;
  expect(new Set((await stored(id)).map((key) => key.split("/")[0]))).toEqual(new Set([two, three]));
  await importIt(id, three);
  expect(new Set((await stored(id)).map((key) => key.split("/")[0]))).toEqual(new Set([three]));
});

test("a refused file leaves nothing behind, and an earlier upload still waits", async () => {
  const { id } = await addSource("hubspot");
  const { fileId } = (await upload(id)).body;
  const before = await stored(id);
  expect((await upload(id, `Record ID,Company name\n${"1,a\n".repeat(600)}2,"never closed`)).code).toBe("upload_broken_quotes");
  expect((await upload(id, "")).code).toBe("upload_empty");
  expect(await stored(id)).toEqual(before);
  expect((await importIt(id, fileId)).code).toBe("ok");
});

test("an import can be repeated after its answer got lost", async () => {
  const { id } = await addSource("hubspot");
  const { fileId } = (await upload(id)).body;
  await importIt(id, fileId);
  sync.startSync.mockResolvedValue(false); // the one it started is still running
  expect((await importIt(id, fileId)).body).toEqual({ next: "syncing", id });
  expect((await importIt(id, fileId, { externalId: "Record ID", name: "Phone" })).code).toBe("upload_gone");
  expect((await row(id)).status).toBe("connected");
});

test("the platform can be said once for a whole file, and is filled in next time", async () => {
  const { id } = await addSource("ad_spend");
  // Google's own "Network" column isn't the ad platform, but its heading looks like it.
  const file = "Day,Network,Campaign,Cost\n2026-03-01,Search,Spring,10.50\n2026-03-01,Display,Spring,2\n";
  const day = { day: "Day", campaign: "Campaign", spend: "Cost" };
  const send = async (fileId: string, match: object, fixed?: object) => call(`/api/connections/${id}/imports`, { method: "POST", body: JSON.stringify({ fileId, object: "days", match, fixed }), headers: { "content-type": "application/json" } });
  const first = (await upload(id, file, "days")).body;
  expect(first).toMatchObject({ match: { ...day, platform: "Network" }, fixed: {} });

  expect((await send(first.fileId, day)).body.error.fields).toEqual({ platform: "Pick the column that holds this." });
  expect((await send(first.fileId, day, { platform: "  " })).body.error.fields).toEqual({ platform: "Pick the column that holds this." });
  expect((await send(first.fileId, first.match, { platform: "Google Ads" })).body.error.fields).toEqual({ platform: expect.stringContaining("not both") });
  expect((await send(first.fileId, day, { platform: "Google Ads", campaign: "Spring", nope: "x" })).body.error.fields)
    .toEqual({ campaign: expect.stringContaining("can't be the same"), nope: expect.stringContaining("can't be the same") });
  expect((await send(first.fileId, day, { platform: "x".repeat(301) })).code).toBe("bad_input");
  expect((await send(first.fileId, day, { platform: "--" })).body.error).toMatchObject({ code: "upload_nothing_usable", fields: { platform: "This has no letters or numbers in it." } });

  expect((await send(first.fileId, day, { platform: " Google Ads " })).code).toBe("ok");
  const { records } = await (await openCsv({ env, db }, await row(id))).read("days.page", { position: null, from: "2026-01-01", to: "2026-12-31" });
  expect(records).toMatchObject([{ source: "google_ads", metric: "ad_spend", value: 1250 }]);
  // The same answer again is a repeat. Another platform isn't.
  expect((await send(first.fileId, day, { platform: "Google Ads" })).code).toBe("ok");
  expect((await send(first.fileId, day, { platform: "LinkedIn Ads" })).code).toBe("upload_gone");
  expect((await send(first.fileId, day)).code).toBe("upload_gone");

  const second = (await upload(id, file, "days")).body;
  expect(second).toMatchObject({ match: day, fixed: { platform: "Google Ads" } });
  expect(second.match).not.toHaveProperty("platform");
  // Picking a column after all forgets the answer.
  expect((await send(second.fileId, { ...day, platform: "Network" })).code).toBe("ok");
  expect((await upload(id, file, "days")).body).toMatchObject({ match: { platform: "Network" }, fixed: {} });
});

test("while another sync runs, the older file stays readable and the import can be finished later", async () => {
  const { id } = await addSource("hubspot");
  const one = (await upload(id)).body.fileId;
  await importIt(id, one);
  const running = await openCsv({ env, db }, await row(id));
  const two = (await upload(id, "Record ID,Company name\n9,Later\n")).body.fileId;
  sync.startSync.mockResolvedValue(false);
  expect((await importIt(id, two)).code).toBe("upload_sync_running");
  expect((await running.read("companies.page", { position: `${one}:0` })).records).toHaveLength(2);
  sync.startSync.mockResolvedValue(true);
  expect((await importIt(id, two)).code).toBe("ok");
  expect(new Set((await stored(id)).map((key) => key.split("/")[0]))).toEqual(new Set([two]));
});

test("a match is checked against the file", async () => {
  const { id } = await addSource("hubspot");
  const { fileId } = (await upload(id)).body;
  const answer = await importIt(id, fileId, { externalId: "Nope" });
  expect(answer.body.error).toMatchObject({ code: "upload_match", fields: { externalId: expect.stringContaining("no column with this name"), name: "Pick the column that holds this." } });
  expect((await importIt(id, fileId, MATCH, "deals")).code).toBe("upload_wrong_kind");
  expect(await row(id)).toMatchObject({ status: "disconnected", secretEncrypted: null });
  expect((await importIt(id, "0".repeat(32))).code).toBe("upload_gone");
});

test("only an owner may upload, import and see rejected rows", async () => {
  const { id } = await addSource("hubspot");
  for (const role of ["editor", "reader", null] as const) {
    const code = role ? "no_access" : "signed_out";
    expect((await upload(id, COMPANIES, "companies", role)).code).toBe(code);
    expect((await importIt(id, "0".repeat(32), MATCH, "companies", role)).code).toBe(code);
    expect((await rejected(id, role)).code).toBe(code);
  }
  expect(await stored(id)).toEqual([]);
});

test("a source we don't have, the sample's and a kind the tool doesn't take are refused", async () => {
  const sample = await addSource("hubspot", { route: "sample" });
  const platform = await addSource("ad_spend", { kind: "platform" });
  for (const id of ["nope", sample.id, platform.id]) {
    expect((await upload(id)).code).toBe("not_found");
    expect((await rejected(id)).code).toBe("not_found");
  }
  expect((await upload((await addSource("ad_spend")).id)).code).toBe("upload_wrong_kind");
  expect((await rejected((await addSource("hubspot")).id)).body).toEqual({ rows: [], more: 0 });
});

test("one person can upload 20 times in 15 minutes", async () => {
  const { id } = await addSource("hubspot");
  for (let i = 0; i < 20; i++) expect((await upload(id, "")).code).toBe("upload_empty");
  expect((await upload(id)).code).toBe("too_many_tries");
});

test("a store that fails halfway is an error, never a finished upload", async () => {
  const { id } = await addSource("hubspot");
  const FILES = new Proxy(env.FILES, { get: (files, key) => (key === "put" ? async () => { throw new Error("R2 is away"); } : (Reflect.get(files, key) as Function).bind(files)) });
  expect(await upload(id, COMPANIES, "companies", "owner", { ...env, FILES } as Env)).toMatchObject({ status: 500, code: "internal" });
  expect(await stored(id)).toEqual([]);
  expect(await audit()).toEqual([]);
});
