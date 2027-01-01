// A ready draft goes into the person's own mail program, and nowhere else.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import packages from "../../package.json";
import { loadSample } from "../../sample/index.ts";
import { type Service, checkAllowed } from "../connectors/allowed.ts";
import { buildApp, type Role } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import { auditEvents, facts, outputs, user, workspace } from "../db/schema.ts";
import { writeRoutes } from "./routes.ts";

const ZONE = "America/New_York";
const db = openDb(env);
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `u-${role}`, name: `Test ${role}`, email: `${role}@quillmere.example`, role });
  await loadSample(env, { timeZone: ZONE }, new Date("2027-03-10T15:00:00Z"));
});
afterEach(() => void vi.restoreAllMocks());

async function send(role: Role | null, method: string, path: string, body?: object, more: object = {}): Promise<{ status: number; body: any }> {
  const app = buildApp(writeRoutes, { getActor: async () => role && { id: `u-${role}`, name: "x", email: "x@quillmere.example", role, sessionId: "s", twoStep: true } });
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`https://hub.example${path}`, { method, headers: { origin: "https://hub.example", "content-type": "application/json" }, body: body && JSON.stringify(body) }), { ...env, ...more } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.json() };
}
let made = 0;
const at = (draft: { id: string }, path = "") => `/api/write/drafts/${draft.id}${path}`;
async function withText(text: string) {
  const { body } = await send("editor", "POST", "/api/write/drafts", { id: `handed-${String(++made).padStart(6, "0")}`, recipe: "cold-email", how: "hand", answers: [], campaign: null, company: null, answer: null });
  return (await send("editor", "POST", at(body), { title: "Secret name of the draft", text, mark: body.mark })).body;
}
const ready = async (draft: any) => (await send("editor", "POST", at(draft, "/ready"), { ready: true, mark: draft.mark })).body;
const handOver = (draft: any, role: Role | null = "editor", more: object = {}, AI: object = {}) => send(role, "POST", at(draft, "/hand-over"), { mark: draft.mark, subject: 0, part: 0, ...more }, AI);
/** As if it were marked ready by some other way. The server has to look again all the same. */
async function forced(text: string) {
  const draft = await withText(text);
  await db.update(outputs).set({ status: "approved" }).where(eq(outputs.id, draft.id));
  return (await send("editor", "GET", at(draft))).body;
}
const logged = () => db.select().from(auditEvents).where(like(auditEvents.action, "draft.hand_over"));

const CLEAN = "Staff get their shifts by text message.";
const email = (text: string) => `## Subject line\n\nYour schedule for Monday\n\n## Email\n\n${text}`;

describe("handing a draft over", () => {
  test("a ready draft gives its subject and text to an owner or editor, and the log gets no word of it", async () => {
    const draft = await ready(await withText(email(`**${CLEAN}**`)));
    for (const role of ["owner", "editor"] as const) expect(await handOver(draft, role)).toEqual({ status: 200, body: { subject: "Your schedule for Monday", text: CLEAN } });
    for (const role of ["reader", null] as const) expect((await handOver(draft, role)).status).toBe(role ? 403 : 401);
    const rows = await logged();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ targetKind: "draft", targetId: draft.id, result: "ok" });
    expect(JSON.stringify(rows)).not.toMatch(/for Monday|shifts|Secret name/);
  });

  test("the server refuses one that isn't ready, was changed, or has no such part", async () => {
    const draft = await withText(email(CLEAN));
    expect((await handOver(draft)).body.error.code).toBe("draft_not_ready");
    const open = await ready(draft);
    expect((await handOver({ ...open, mark: draft.mark })).body.error.code).toBe("draft_changed");
    expect((await handOver(open, "editor", { part: 5 })).body.error.code).toBe("draft_no_part");
    expect((await handOver(open, "editor", { part: -1 })).status).toBe(400);
    // An edit takes the yes back.
    const edited = (await send("editor", "POST", at(draft), { title: "x", text: email(`${CLEAN} ${CLEAN}`), mark: open.mark })).body;
    expect((await handOver(edited)).body.error.code).toBe("draft_not_ready");
    expect(await logged()).toEqual([]);
  });

  test("an open claim, a missing sign-off or a blank stops even a draft that is marked ready", async () => {
    for (const [text, code] of [
      [`${CLEAN} Clinics cut overtime by 31% with us.`, "draft_open_claims"], [`${CLEAN} Ask your lawyer before you change a contract.`, "draft_needs_sign_off"], [`${CLEAN} [Your name]`, "draft_blanks"],
    ] as const) expect((await handOver(await forced(email(text)))).body.error.code, text).toBe(code);
    // Also when the claim stands in a part that wasn't picked.
    expect((await handOver(await forced(`${email(CLEAN)}\n\n## Nudge\n\nClinics cut overtime by 31% with us.`))).body.error.code).toBe("draft_open_claims");
    expect(await logged()).toEqual([]);
  });

  test("a fact that is retired after the draft was marked ready stops it", async () => {
    const draft = await ready(await withText(email("The Standard plan is $9 per person per month.")));
    expect(draft.status).toBe("approved");
    expect((await handOver(draft)).status).toBe(200);
    await db.update(facts).set({ status: "retired" }).where(eq(facts.type, "price"));
    expect((await handOver(draft)).body.error.code).toBe("draft_open_claims");
  });
});

describe("no code path can send", () => {
  const files = import.meta.glob<string>(["/src/**/*.ts", "/src/**/*.tsx", "/sample/**/*.ts", "!/src/**/*.test.ts", "!/src/**/index.gen.ts"], { query: "?raw", import: "default", eager: true });
  const settings = Object.values(import.meta.glob<string>("/wrangler.jsonc", { query: "?raw", import: "default", eager: true }));
  const MAIL = /cloudflare:email|send_email|\bsmtp|nodemailer|sendgrid|mailgun|mailchannels|postmark|resend\.com|amazonses|sendmail|email\/sending|messages\/send|drafts\/send|single[-_]?send|transactional/i;

  test("handing over makes no request and uses no AI, queue or other service", async () => {
    const draft = await ready(await withText(email(CLEAN)));
    const out = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("a request left"));
    const used: string[] = [];
    const watched = (name: string) => new Proxy({}, { get: (_, key) => { used.push(`${name}.${String(key)}`); throw new Error("used"); } });
    expect((await handOver(draft, "editor", {}, Object.fromEntries(["AI", "JOBS", "SYNC", "BACKUP", "FILES", "VECTORS"].map((name) => [name, watched(name)])))).status).toBe(200);
    expect(out).not.toHaveBeenCalled();
    expect(used).toEqual([]);
  });

  test("there is no mail service in the code, the settings or the packages", () => {
    expect(Object.keys(files).length).toBeGreaterThan(200);
    expect(Object.entries(files).filter(([, text]) => MAIL.test(text)).map(([file]) => file)).toEqual([]);
    expect(settings).toHaveLength(1);
    expect(settings[0]).not.toMatch(MAIL);
    expect(Object.keys(packages.dependencies).filter((name) => /mail|smtp|sendgrid|resend|postmark/i.test(name))).toEqual([]);
    // The pattern works at all.
    for (const line of ['import { EmailMessage } from "cloudflare:email"', "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "https://api.resend.com/emails"]) expect(line).toMatch(MAIL);
  });

  test("nothing under Write makes a request, and one file makes the link, without an address", () => {
    const write = Object.entries(files).filter(([file]) => /^\/src\/(?:modules\/)?write\//.test(file));
    expect(write.length).toBeGreaterThan(20);
    for (const [file, text] of write) expect(text, file).not.toMatch(/\bfetch\(|sendBeacon|WebSocket|XMLHttpRequest|connectors\/send|postNote/);
    // Two other files know the word: one reads a calendar, and one shows links that stand in a text.
    const links = Object.entries(files).flatMap(([file, text]) => [...text.matchAll(/["'`](mailto:[^"'`].{0,8})/g)].map((match) => `${file} ${match[1]}`));
    expect(links).toEqual(["/src/modules/write/mail.ts mailto:?subject="]);
  });

  test("the list of allowed requests holds none that sends a mail or saves one in a mailbox", () => {
    const services: Service[] = ["hubspot", "google_sign_in", "google_calendar", "slack", "slack_channels"];
    for (const address of [
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "https://gmail.googleapis.com/gmail/v1/users/me/drafts", "https://www.googleapis.com/gmail/v1/users/me/messages/send", "https://graph.microsoft.com/v1.0/me/sendMail", "https://graph.microsoft.com/v1.0/me/messages",
      "https://api.hubapi.com/crm/objects/2026-09/emails", "https://api.hubapi.com/crm/objects/2026-09/tasks", "https://api.hubapi.com/marketing/v3/emails/1/publish", "https://api.hubapi.com/marketing/v3/transactional/single-email/send",
    ]) for (const service of services) expect(() => checkAllowed(service, "POST", address, {}), `${service} ${address}`).toThrow();
  });
});
