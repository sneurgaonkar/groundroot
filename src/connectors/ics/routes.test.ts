import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { auditEvents, companies, jobs, meetings, outputs, sources, syncRuns, user } from "../../db/schema.ts";
import { addWorkspace, db, request } from "../../ops/test-helpers.ts";
import { calendarChoice } from "../google/calendar.ts";
import { openSettings, sealSettings } from "../settings.ts";
import { calendarRoutes } from "./routes.ts";

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2027-03-01T15:00:00Z"), toFake: ["Date"] });
  await addWorkspace();
  await db.insert(user).values({ id: "person-owner", name: "Maya", email: "maya@quillmere.example", role: "owner" });
  await db.insert(sources).values([
    { id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] },
    { id: "cal", kind: "google_calendar", route: "direct", label: "Google Calendar", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "cal", { key: "old-key", choice: calendarChoice(["maya@quillmere.example"]) }) },
  ]);
  await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "c1", name: "Larkhollow", domain: "larkhollow.example" });
});
afterEach(() => void vi.useRealTimers());

const event = (uid: string, day: string, guest: string) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:Secret plans\r\nDTSTART:${day}T150000Z\r\nATTENDEE:mailto:${guest}\r\nEND:VEVENT\r\n`;
const file = (...events: string[]) => `BEGIN:VCALENDAR\r\n${events.join("")}END:VCALENDAR\r\n`;
const upload = async (body: string, role: "owner" | "editor" | "reader" = "owner", id = "cal") => {
  const response = await request("POST", `/api/connections/${id}/calendar-file`, role, { body, headers: { "content-type": "application/octet-stream" } }, env, calendarRoutes);
  return { status: response.status, body: (await response.json()) as any };
};

test("a calendar file replaces the key, and only its meetings are kept", async () => {
  await db.insert(meetings).values(["gone", "past"].map((id) => ({ id, sourceId: "cal", externalId: id, title: "Old", startsAt: new Date(id === "gone" ? "2027-03-03T15:00:00Z" : "2027-01-03T15:00:00Z"), guestsHashJson: [], updatedAt: new Date(0) })));
  await db.insert(outputs).values(["gone", "past"].map((id) => ({ id: `${id}-brief`, module: "accounts", kind: "brief", subjectRef: id, bodyJson: {}, sourcesJson: [], status: "draft" as const, createdBy: "ai" as const })));
  const answer = await upload(file(event("a", "20270302", "priya@larkhollow.example"), event("b", "20270304", "sam@nowhere.example"), event("c", "20270304", "dev@quillmere.example")));
  expect(answer).toEqual({ status: 200, body: { meetings: 2, matched: 1 } });
  const rows = await db.select().from(meetings).orderBy(meetings.startsAt);
  // One that isn't in the file is canceled, with its brief. One before these weeks stays.
  expect(rows.map((row) => [row.title, row.companyId])).toEqual([["Old", null], ["Secret plans", "c1"], ["Meeting", null]]);
  expect((await db.select().from(outputs)).map((row) => row.id)).toEqual(["past-brief"]);
  expect(JSON.stringify(rows)).not.toMatch(/@|nowhere/);
  const [, source] = await db.select().from(sources).orderBy(sources.createdAt, sources.id).then((all) => all.toSorted((a, b) => (a.id < b.id ? 1 : -1)));
  expect([source!.route, source!.status, source!.lastOkAt?.toISOString(), await openSettings(env, source!)]).toEqual(["csv", "connected", "2027-03-01T15:00:00.000Z", {}]);
  expect(await db.select().from(syncRuns)).toMatchObject([{ status: "ok", rowsIn: 2, rowsSkipped: 0 }]);
  expect((await db.select().from(auditEvents)).map((row) => row.action)).toEqual(["upload.import"]);
  expect((await env.FILES.list()).objects).toEqual([]);

  // The same file again changes nothing.
  vi.setSystemTime(new Date("2027-03-01T15:05:00Z"));
  await upload(file(event("a", "20270302", "priya@larkhollow.example"), event("b", "20270304", "sam@nowhere.example")));
  expect((await db.select().from(meetings).orderBy(meetings.startsAt)).map((row) => row.id)).toEqual(rows.map((row) => row.id));
});

test("a wrong file changes nothing, and no error repeats what was in it", async () => {
  for (const [body, code] of [["secret,words", "ics_wrong_file"], [file(event("a", "20200302", "priya@larkhollow.example")), "ics_none_near"], ["", "ics_wrong_file"], [`BEGIN:VCALENDAR\r\n${"x".repeat(20_000_001)}`, "ics_too_large"]] as const) {
    const { body: { error } } = await upload(body);
    expect(error.code).toBe(code);
    expect(JSON.stringify(error)).not.toMatch(/secret,|@/);
  }
  expect((await openSettings(env, (await db.select().from(sources)).find((one) => one.id === "cal")!)).key).toBe("old-key");
  expect(await db.select().from(syncRuns)).toEqual([]);
});

test("only an owner may, only for a calendar, and not while a sync or a removal runs", async () => {
  const good = file(event("a", "20270302", "priya@larkhollow.example"));
  for (const role of ["editor", "reader"] as const) expect((await upload(good, role)).body.error.code).toBe("no_access");
  expect((await upload(good, "owner", "crm")).body.error.code).toBe("upload_wrong_kind");
  await db.insert(jobs).values({ id: "j", name: "sync:cal", lockToken: "t", lockedUntil: new Date(Date.now() + 60_000) });
  expect((await upload(good)).body.error.code).toBe("upload_sync_running");
  await db.delete(jobs);
  await db.insert(jobs).values({ id: "j", name: "delete:cal" });
  expect((await upload(good)).body.error.code).toBe("connection_busy");
  expect(await db.select().from(meetings)).toEqual([]);
});
