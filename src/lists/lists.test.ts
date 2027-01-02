import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { generateSample } from "../../sample/generate.ts";
import { plantedList } from "../../sample/people-lists.ts";
import { localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import { campaigns, checkedLists, companies, deals, optOuts, people, sources, user } from "../db/schema.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { verdictOf } from "./check.ts";
import { listRoutes } from "./routes.ts";
import { dropLooseLists, dropOldLists } from "./store.ts";
import { isEmail } from "./table.ts";

const ZONE = "America/New_York", PATH = "/api/campaigns/c1/list";
const ask = async (method: string, path = PATH, role: Role | null = "editor", file?: string) => {
  const response = await request(method, path, role, { ...(file !== undefined && { body: file }), headers: { "content-type": "application/octet-stream" } }, env, listRoutes);
  const text = await response.text();
  return { status: response.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
};
const check = (file: string, path = PATH) => ask("POST", path, "editor", file);
const stored = async () => (await env.FILES.list({ prefix: "lists/" })).objects.map(({ key }) => key);

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `person-${role}`, name: "Maya", email: `${role}@quillmere.example`, role });
  await db.insert(campaigns).values({ id: "c1", name: "Clinics: Spring", channel: "Email", status: "planned" });
});

/** A CRM of one's own, next to which the sample counts for nothing. */
async function addCrm() {
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() });
  await db.insert(companies).values([{ id: "won", sourceId: "crm", externalId: "1", name: "Larkhollow Clinic, Inc.", domain: "larkhollow.example" }, { id: "calm", sourceId: "crm", externalId: "2", name: "Tarn Clinic", domain: "tarn.example" }]);
  await db.insert(deals).values({ id: "d1", sourceId: "crm", externalId: "1", companyId: "won", name: "Deal", stage: "Won", createdOn: new Date(), isOpen: false, isWon: true });
  await db.insert(people).values({ id: "p1", sourceId: "crm", externalId: "1", companyId: "calm", name: "Ida Moss", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "ida@tarn.example") });
}

describe("the planted list", () => {
  test("gets the verdict of the answer key, and every row taken out shows its reason", async () => {
    const now = new Date();
    await loadSample(env, { timeZone: ZONE }, now);
    const { csv, key, forgotten } = plantedList(generateSample(localDay(now, ZONE), ZONE));
    await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, forgotten)]));
    const { status, body } = await check(csv, "/api/campaigns/smp_campaign_6/list");
    expect(status).toBe(200);
    expect(body).toMatchObject({ verdict: key.verdict, rows: key.rows, left: key.left, usable: key.usable });
    const counts = (rows: { id: string; count: number }[]) => Object.fromEntries(rows.map(({ id, count }) => [id, count]));
    expect([counts(body.out), counts(body.marked)]).toEqual([key.out, key.marked]);
    const [row] = await db.select().from(checkedLists);
    const file = JSON.stringify(body.file);
    expect(file).not.toMatch(/rowan|forgotten@/i);
    expect(body.file.out.every((one: { say: string }) => one.say.length > 10)).toBe(true);
    expect(Object.keys(key.byRow).map(Number)).toEqual([...body.file.out, ...body.file.marked].map((one: { n: number }) => one.n).sort((a, b) => a - b));
    // Only numbers are in the database.
    expect(JSON.stringify(row!.countsJson)).not.toMatch(/@|clinic/i);

    const taken = (await ask("GET", "/api/campaigns/smp_campaign_6/list/taken-out")).text, clean = (await ask("GET", "/api/campaigns/smp_campaign_6/list/clean")).text;
    expect(taken.trim().split("\r\n")).toHaveLength(1 + key.rows - key.left);
    expect(clean.trim().split("\r\n")).toHaveLength(1 + key.left);
    expect(taken).toContain('"Asked to be forgotten, so the row isn\'t shown."');
    expect(taken + clean).not.toMatch(/rowan/i);
    // A spreadsheet must not run what someone else wrote into a cell.
    expect(clean).toContain(`"'=HYPERLINK(1)"`);
  });
});

test("nothing of the file is left after a day, and reading stops at the very minute", async () => {
  await check("Email\nida@tarn.example\n");
  const [key] = await stored();
  expect(new TextDecoder().decode(await (await env.FILES.get(key!))!.arrayBuffer())).not.toContain("ida");
  const [row] = await db.select().from(checkedLists);
  const day = row!.createdAt.getTime() + 86_400_000;
  expect(row!.expiresAt.getTime()).toBe(day);
  await dropOldLists({ env, db, now: new Date(day - 1_000) });
  expect(await stored()).toHaveLength(1);

  await db.update(checkedLists).set({ expiresAt: new Date(Date.now() - 1) });
  const seen = await ask("GET");
  expect(seen.body.list).toMatchObject({ rows: 1, file: null });
  expect((await ask("GET", `${PATH}/clean`)).body.error.code).toBe("list_gone");
  // The job that runs every few minutes, as it runs in production.
  await runDueJobs(env, new Date());
  expect(await stored()).toEqual([]);
  expect((await db.select().from(checkedLists))[0]).toMatchObject({ fileKey: null, campaignId: "c1" });
  // One that no row knows goes at night.
  await env.FILES.put("lists/loose", "x");
  await dropLooseLists({ env, now: new Date() });
  expect(await stored()).toEqual(["lists/loose"]);
  await dropLooseLists({ env, now: new Date(Date.now() + 86_500_000) });
  expect(await stored()).toEqual([]);
});

test("a new file takes the place of the one before, and nobody becomes a contact", async () => {
  await check("Email\na@tarn.example\n");
  await check("Email\nb@tarn.example\n");
  await check("Email\nb@tarn.example\n");
  expect(await db.select().from(checkedLists)).toHaveLength(1);
  expect(await stored()).toHaveLength(1);
  expect(await db.select().from(people)).toEqual([]);
  expect((await ask("DELETE")).status).toBe(200);
  expect((await ask("DELETE")).status).toBe(200);
  expect([await stored(), (await ask("GET")).body]).toEqual([[], { list: null }]);
});

test("your own CRM decides, by email, website and name, and someone who opted out anywhere stays out", async () => {
  await addCrm();
  await db.insert(optOuts).values({ id: "o1", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "no@elm.example"), origin: "results", optedOutAt: new Date() });
  const { body } = await check("Email,Name,Organization\nx@larkhollow.example,X Y,\ny@gmail.com,Y Z,LARKHOLLOW clinic\nno@elm.example,N O,Elm\nida@tarn.example,Ida Moss,Tarn\nz@gmail.com,Z Z,Gmail\n");
  expect(body.file.out.map((one: any) => [one.n, one.say])).toEqual([[2, "Larkhollow Clinic, Inc. is a customer."], [3, "Larkhollow Clinic, Inc. is a customer."], [4, "Opted out of emails."]]);
  expect(body.left).toBe(2);
  expect(body.verdict).toBe("stop");
  await db.update(people).set({ optedOutAt: new Date() });
  expect((await check("Email\nida@tarn.example\n")).body).toMatchObject({ verdict: "stop", left: 0, out: [{ id: "opted_out", count: 1 }] });
});

test("without a CRM it never says go, and it says what it couldn't check", async () => {
  const { body } = await check("Email\na@tarn.example\n");
  expect(body.verdict).toBe("fix");
  expect(body.notes.join(" ")).toMatch(/No contacts from a CRM.*opted out yet.*no approved competitors.*ideal customer/s);
  await addCrm();
  expect((await check("Email\na@tarn.example\n")).body.verdict).toBe("go");
  await db.update(sources).set({ lastOkAt: new Date(Date.now() - 3 * 86_400_000) });
  expect((await check("Email\na@tarn.example\n")).body.notes[0]).toContain("older than a day");
});

test("the verdict", () => {
  const counts = { rows: 10, left: 9, usable: 9, out: {}, marked: {}, gaps: [] };
  expect(verdictOf(counts).verdict).toBe("go");
  expect(verdictOf({ ...counts, usable: 4, out: { duplicate: 6 } }).verdict).toBe("go");
  expect(verdictOf({ ...counts, out: { customer: 5 } }).verdict).toBe("go");
  expect(verdictOf({ ...counts, out: { customer: 6 } }).verdict).toBe("stop");
  expect(verdictOf({ ...counts, usable: 0 }).verdict).toBe("stop");
  expect(verdictOf({ ...counts, marked: { broken_email: 1 } }).verdict).toBe("fix");
});

test("emails that can't be right", () => {
  for (const good of ["a@b.example", "first.last+tag@mail.b-c.example"]) expect(isEmail(good), good).toBe(true);
  for (const bad of ["", "a", "a@b", "a b@c.example", "a@@b.example", "a..b@c.example", "=a@b.example", "-a@b.example", "a@b.example,c@d.example", "<a@b.example>", "a@-b.example"]) expect(isEmail(bad), bad).toBe(false);
});

test("files that can't be used are refused in plain words", async () => {
  for (const [file, code] of [["", "upload_empty"], ["Email\n", "upload_no_rows"], ["Name,Company\nIda,Tarn\n", "list_no_email"], ["PK\u0003\u0004zip", "upload_zip"], [`Email\n${"a@b.example\n".repeat(5_001)}`, "list_too_large"], [`Email,Note\n${`a@b.example,${"x".repeat(900_000)}\n`.repeat(6)}`, "list_too_large"]] as const) {
    expect((await check(file)).body.error.code, code).toBe(code);
  }
  expect(await stored()).toEqual([]);
  // The heading may say anything, if the column holds emails.
  expect((await check("Kontakt,Firma\nida@tarn.example,Tarn\n")).body.rows).toBe(1);
  expect((await check("Email\na@b.example\n", "/api/campaigns/nope/list")).status).toBe(404);
});

test("someone who is forgotten while the file is read stops it", async () => {
  const put = env.FILES.put.bind(env.FILES);
  const spy = vi.spyOn(env.FILES, "put").mockImplementationOnce(async (...args: Parameters<typeof put>) => { await env.DB.batch(addPrints(env.DB, ["someone"])); return put(...args); });
  expect((await check("Email\na@b.example\n")).body.error.code).toBe("upload_again");
  spy.mockRestore();
  expect([await stored(), await db.select().from(checkedLists)]).toEqual([[], []]);
});

test("only owners and editors, for every address", async () => {
  for (const role of ROLES_AND_NOBODY) {
    const want = role === null ? 401 : role === "reader" ? 403 : 200;
    expect((await ask("POST", PATH, role, "Email\na@b.example\n")).status).toBe(want);
    for (const path of [PATH, `${PATH}/clean`, `${PATH}/taken-out`]) expect((await ask("GET", path, role)).status, `${path} ${role}`).toBe(want);
    expect((await ask("DELETE", PATH, role)).status).toBe(want);
  }
  // A role that ended since the page was opened.
  await db.update(user).set({ role: "reader" }).where(eq(user.id, "person-editor"));
  expect((await check("Email\na@b.example\n")).status).toBe(403);
  expect(await stored()).toEqual([]);
});
