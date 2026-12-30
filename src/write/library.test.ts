import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { buildApp, type Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { openDb } from "../db/index.ts";
import { appErrors, auditEvents, companies, libraryItems, people, sources, user, workspace } from "../db/schema.ts";
import { job } from "../modules/write/job.ts";
import { library } from "../modules/write/output.ts";
import { RECIPES } from "../recipes/index.ts";
import { sweep, targetOf } from "../your-data/person.ts";
import { writeRoutes } from "./routes.ts";

const db = openDb(env);
const PEOPLE = { owner: "owner", editor: "editor", other: "editor", reader: "reader" } as const satisfies Record<string, Role>;
type Who = keyof typeof PEOPLE;
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  for (const [id, role] of Object.entries(PEOPLE)) await db.insert(user).values({ id, name: `Test ${id}`, email: `${id}@harborlane.example`, role });
});
async function send(as: Who, method: string, path: string, body?: object) {
  const app = buildApp(writeRoutes, { getActor: async () => ({ id: as, name: "x", email: "x@harborlane.example", role: PEOPLE[as], sessionId: "s", twoStep: true }) });
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`https://hub.example/api/write/library/${path}`, { method, headers: { origin: "https://hub.example", "content-type": "application/json" }, body: body && JSON.stringify(body) }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}
const ID = "file-0001";
const FILE = { kind: "skill", title: "Call notes", purpose: "Turns notes into next steps.", needs: "Your notes", worksWith: ["Any chat tool"], body: "# Call notes\n\nList the next steps.\n", mark: null as string | null };
const save = (as: Who, more: object = {}, id = ID) => send(as, "POST", id, { ...FILE, ...more });
const decide = (as: Who, to: string, mark: string, id = ID) => send(as, "POST", `${id}/decide`, { to, mark });
const page = async (as: Who) => library.parse(await job.read({ db, env, now: new Date(), workspace: {} as Workspace, role: PEOPLE[as], page: "library", personId: as }));
const seen = async (as: Who) => (await page(as)).files.map((file) => `${file.title}: ${file.status}`);
const actions = async () => (await db.select({ action: auditEvents.action, who: auditEvents.actorId }).from(auditEvents).orderBy(auditEvents.happenedAt, auditEvents.id)).map(({ action, who }) => `${action} ${who}`).sort();

test("a planted key or personal data is refused with its line and kind, nothing is saved, and the value is nowhere", async () => {
  const key = "AKIA" + "ABCDEFGHIJKLMNOP";
  const { status, body } = await save("editor", { title: "Ask ana@harborlane.co", body: `One\r\nUse ${key}\r\nThree` });
  expect([status, body.error.code]).toEqual([400, "library_private"]);
  expect(body.error.fields).toEqual({ title: "Line 1 holds an email address.", body: "Line 2 holds an AWS key." });
  expect(JSON.stringify(body)).not.toMatch(/AKIA|harborlane\.co/);
  expect(await db.select().from(libraryItems)).toEqual([]);
  expect(JSON.stringify([await db.select().from(auditEvents), await db.select().from(appErrors)])).not.toMatch(/AKIA|harborlane\.co\b/);
  expect((await save("editor", { body: Array(9).fill("a@harborlane.co").join("\n") })).body.error.fields.body).toMatch(/^Line 1 .*Line 5 holds an email address\. And 4 more\.$/);
});

test("the name of someone in the CRM is refused in every field, and a colleague's isn't", async () => {
  await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  await db.insert(companies).values({ id: "c", sourceId: "s", externalId: "c", name: "Marlow Clinics" });
  for (const [id, name, isInternal] of [["1", "Ana Moreno", false], ["2", "Élodie Ångström", false], ["3", "Dev Kowalczyk", true]] as const) await db.insert(people).values({ id, sourceId: "s", externalId: id, name, companyId: "c", isInternal });
  expect((await save("editor", { needs: "Notes from Ana Moreno", body: "Hello\nas Élodie Ångström said" })).body.error.fields).toEqual({ needs: "Line 1 holds the name of someone in your CRM.", body: "Line 2 holds the name of someone in your CRM." });
  expect((await save("editor", { body: "Moreno, Ana" })).status).toBe(400);
  expect((await save("editor", { body: "Ask Dev Kowalczyk." })).status).toBe(200);
});

test("a file waits, an owner approves what they saw, and then everyone can copy it", async () => {
  const { body: file } = await save("editor");
  expect(file).toMatchObject({ status: "waiting", author: "Test editor", isMine: true, body: FILE.body });
  expect(await seen("owner")).toEqual(["Call notes: waiting"]);
  expect([await seen("other"), await seen("reader")]).toEqual([[], []]);
  for (const who of ["other", "reader"] as const) expect((await send(who, "GET", ID)).status).toBe(404);
  for (const who of ["editor", "reader"] as const) expect((await decide(who, "approved", file.mark)).body.error.code).toBe("no_access");
  // The author changes it while the owner reads.
  const { body: next } = await save("editor", { body: "Another text.", mark: file.mark });
  expect((await decide("owner", "approved", file.mark)).body.error.code).toBe("library_changed");
  expect((await decide("owner", "approved", next.mark)).body).toMatchObject({ status: "approved", isMine: false });
  expect((await decide("owner", "approved", next.mark)).status).toBe(200);
  expect((await send("reader", "GET", ID)).body).toMatchObject({ body: "Another text.", status: "approved" });
  expect(await actions()).toEqual(["library.add editor", "library.approve owner", "library.edit editor"]);
});

test("a change to an approved file needs a new yes, and out of use means gone for the others", async () => {
  const { body: file } = await save("editor");
  const { body: approved } = await decide("owner", "approved", file.mark);
  const { body: changed } = await save("editor", { title: "Call notes 2", mark: approved.mark });
  expect(changed.status).toBe("waiting");
  expect(await db.select({ by: libraryItems.approvedBy, at: libraryItems.approvedAt }).from(libraryItems)).toEqual([{ by: null, at: null }]);
  expect(await seen("reader")).toEqual([]);
  const { body: again } = await decide("owner", "approved", changed.mark);
  expect((await decide("owner", "refused", again.mark)).body.error.code).toBe("library_changed");
  expect((await decide("owner", "retired", again.mark)).body.status).toBe("retired");
  expect([await seen("reader"), await seen("editor")]).toEqual([[], ["Call notes 2: retired"]]);
});

test("only the author and an owner change or delete a file", async () => {
  const { body: file } = await save("editor");
  await decide("owner", "approved", file.mark);
  const mark = (await send("other", "GET", ID)).body.mark;
  expect((await save("other", { title: "Mine now", mark })).body.error.code).toBe("no_access");
  expect((await send("other", "DELETE", ID)).body.error.code).toBe("no_access");
  for (const [method, body] of [["POST", FILE], ["DELETE", undefined]] as const) expect((await send("reader", method, ID, body)).body.error.code).toBe("no_access");
  expect((await save("owner", { title: "Better", mark })).body).toMatchObject({ title: "Better", author: "Test editor", status: "waiting" });
  expect([(await send("editor", "DELETE", ID)).status, (await send("editor", "DELETE", ID)).status]).toEqual([200, 200]);
  expect(await actions()).toEqual(["library.add editor", "library.approve owner", "library.delete editor", "library.edit owner"]);
});

test("the same request twice saves once, and an old page overwrites nothing", async () => {
  const { body: one } = await save("editor");
  expect((await save("editor")).body).toEqual(one);
  expect((await save("other")).body.error.code).toBe("library_changed");
  const { body: two } = await save("editor", { title: "Two", mark: one.mark });
  expect((await save("editor", { title: "Two", mark: one.mark })).body).toEqual(two);
  expect((await save("owner", { title: "Three", mark: one.mark })).body.error.code).toBe("library_changed");
  expect((await save("editor", { mark: "5" }, "file-0002")).status).toBe(404);
  expect(await actions()).toEqual(["library.add editor", "library.edit editor"]);
});

test("someone who became a contact after it was saved keeps the file from being approved", async () => {
  const { body: file } = await save("editor", { body: "As Ana Moreno says." });
  await db.insert(sources).values({ id: "s", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  await db.insert(people).values({ id: "1", sourceId: "s", externalId: "1", name: "Ana Moreno" });
  expect((await decide("owner", "approved", file.mark)).body.error.code).toBe("library_unsafe");
  expect((await decide("owner", "refused", file.mark)).body.status).toBe("refused");
});

test("what ships with the app is there for everyone, as text, and nobody can change it", async () => {
  expect((await page("reader")).ours).toHaveLength(RECIPES.size);
  const { body } = await send("reader", "GET", "ours:cold-email");
  expect(body).toMatchObject({ kind: "recipe", status: "approved", author: null, title: RECIPES.get("cold-email")!.title });
  expect(body.body).toMatch(/^---\ntitle: /);
  expect((await send("reader", "GET", "ours:nothing")).status).toBe(404);
  expect([(await save("owner", {}, "ours:cold-email")).status, (await decide("owner", "retired", "ours", "ours:cold-email")).status]).toEqual([404, 404]);
});

test("the library has a limit, and a file that is no text or too long is refused", async () => {
  for (const body of ["", " \n", "x".repeat(40_001)]) expect((await save("editor", { body })).body.error.fields).toHaveProperty("body");
  await env.DB.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO library_items (id, kind, title, purpose, works_with, body, status) SELECT 'full-' || i, 'prompt', 't', 'p', '[]', 'b', 'approved' FROM n").run();
  expect((await save("editor")).body.error.code).toBe("library_full");
});

test("forgetting a person takes them out of the files, and one whose author left stays", async () => {
  await save("editor", { body: "Ask Rosa Delacourt first." });
  await sweep(env, await targetOf(env, { email: "", name: "Rosa Delacourt", picked: [] }), "America/New_York", true);
  expect((await db.select().from(libraryItems))[0]!.body).toBe("Ask [removed] first.");
  await db.delete(user).where(eq(user.id, "editor"));
  expect((await page("owner")).files[0]).toMatchObject({ author: null, isMine: false });
});
