import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { readAccount } from "../accounts/account.ts";
import { accountsRoutes } from "../accounts/routes.ts";
import * as schema from "../db/schema.ts";
import { freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { tidyUp } from "../ops/tidy.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { count } from "../sync/test-kit.ts";
import { listFollowups } from "./list.ts";
import { addCall, addCompany, addTeam, as, db, NOW } from "./test-kit.ts";

const { calls, followupMarks, quotes, utterances } = schema;
async function mark(quote: string, done: unknown = true, role: (typeof ROLES_AND_NOBODY)[number] = "editor") {
  const response = await request("POST", `/api/promises/${quote}`, role, { body: JSON.stringify({ done }), headers: { "content-type": "application/json" } }, env, accountsRoutes);
  return { status: response.status, body: (await response.json()) as any };
}
const promises = async (role: "editor" | "reader" = "editor") => { const { workspace } = await as(role); return (await readAccount({ db, workspace, now: NOW, role }, "c-lark"))!.promises; };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  await freshInstall();
  await addTeam();
  await addCompany("lark");
  await addCall("k1", "03-08 10:00", { companyId: "c-lark", consentConfirmed: true });
  await db.insert(utterances).values({ id: "line-0001", callId: "k1", position: 1, speakerRef: "Ed Mock", isCustomer: false, text: "I'll send you the security answers." });
  await db.insert(quotes).values([{ id: "q1", utteranceId: "line-0001", companyId: "c-lark", callId: "k1", topic: "promise", text: "I'll send you the security answers." }, { id: "q2", utteranceId: "line-0001", companyId: "c-lark", callId: "k1", topic: "objection", text: "I'll send you the security answers." }]);
  return () => vi.useRealTimers();
});

test("a promise is ticked off and back again, and doing it twice changes nothing", async () => {
  expect(await promises()).toMatchObject([{ id: "q1", done: false, callId: "k1" }]);
  for (let i = 0; i < 2; i++) expect(await mark("q1")).toEqual({ status: 200, body: { ok: true } });
  expect(await promises()).toMatchObject([{ done: true }]);
  expect([await count("followup_marks"), await count("audit_events", "action = 'promise.done'")]).toEqual([1, 1]);
  // It is no follow-up, so those lists stay as they were.
  expect(JSON.stringify(await listFollowups(await as("owner"), "all"))).not.toContain("promise:");
  for (let i = 0; i < 2; i++) expect((await mark("q1", false)).status).toBe(200);
  expect(await promises()).toMatchObject([{ done: false }]);
  expect([await count("followup_marks"), await count("audit_events", "action = 'promise.undo'")]).toEqual([0, 1]);
});

test("only owners and editors can, only for a promise, and only from a call that was agreed to", async () => {
  for (const role of ROLES_AND_NOBODY) expect((await mark("q1", true, role)).status, String(role)).toBe(role === null ? 401 : role === "reader" ? 403 : 200);
  for (const id of ["q2", "nope"]) expect((await mark(id)).body.error.code).toBe("promise_gone");
  for (const bad of ["yes", undefined, null]) expect((await mark("q1", bad === undefined ? {} : bad)).status).toBe(400);
  await db.update(calls).set({ consentConfirmed: false });
  expect((await mark("q1", false)).body.error.code).toBe("promise_gone");
  // A reader who may not open calls gets no way to this one.
  await db.update(calls).set({ consentConfirmed: true });
  await db.update(quotes).set({ approvedForUse: true }).where(eq(quotes.id, "q1"));
  expect((await promises("reader")).map(({ callId }) => callId)).toEqual([null]);
});

test("the tick stays when the call is read again, for as long as the call is here, and goes with it", async () => {
  await mark("q1");
  await db.delete(quotes);
  // A night between two readings, long after the day it was ticked.
  await tidyUp(db, new Date("2027-08-20T09:00:00Z"));
  expect(await count("followup_marks")).toBe(1);
  await db.insert(quotes).values({ id: "q9", utteranceId: "line-0001", companyId: "c-lark", callId: "k1", topic: "promise", text: "I'll send you the security answers." });
  expect(await promises()).toMatchObject([{ id: "q9", done: true }]);
  // An ordinary mark still goes after its 120 days.
  await db.insert(followupMarks).values({ id: "old", item: "deal:d-lark", action: "done", userId: "person-editor", createdAt: NOW, updatedAt: NOW });
  await tidyUp(db, new Date("2027-08-20T09:00:00Z"));
  expect((await db.select().from(followupMarks)).map(({ item }) => item)).toEqual(["promise:line-0001"]);
  await db.delete(quotes);
  await db.delete(utterances);
  // Through the real job, which may touch only the tables on its list.
  for (let i = 0; i < 26 && (await count("followup_marks")) > 0; i++) await runDueJobs(env, new Date(NOW.getTime() + i * 60 * 60_000));
  expect(await count("followup_marks")).toBe(0);
});
