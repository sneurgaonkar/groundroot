import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import type { MeetingRecord } from "../connectors/types.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { meetings, outputs, user } from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { company, type Script } from "./fake-connector.ts";
import { addSource, later, runOf, sourceOf, sync, TUESDAY } from "./test-kit.ts";

const meeting = (id: string, day: string, ...guests: string[]): MeetingRecord => ({ externalId: `${id}|priya@company1.example`, title: `Title ${id}`, startsAt: `${day}T15:00:00.000Z`, guests: guests.length > 0 ? guests : ["priya@company1.example"] });
const run = (script: Script, now = TUESDAY) => sync(script, { id: "cal", now });
const saved = async () => (await db.select().from(meetings).orderBy(meetings.startsAt, meetings.title)).map(({ title, companyId, startsAt }) => [title, companyId !== null, startsAt.toISOString().slice(5, 10)]);
const brief = (of: string) => db.insert(outputs).values({ id: `${of}-brief`, module: "accounts", kind: "brief", subjectRef: of, bodyJson: {}, sourcesJson: [], status: "draft", createdBy: "ai" });

beforeEach(async () => {
  await addWorkspace();
  await db.insert(user).values({ id: "u1", name: "Maya", email: "maya@quillmere.example", role: "owner" });
  await addSource("s1");
  await sync({ companies: [company(1), company(2)] });
  await addSource("cal", { kind: "google_calendar", label: "Google Calendar" });
});

test("meetings with someone from outside are kept, without a single address", async () => {
  const { status, runId } = await run({ meetings: [meeting("a", "2027-01-13"), meeting("b", "2027-01-14", "x@nowhere.example"), meeting("us", "2027-01-14", "dev@quillmere.example"), meeting("two", "2027-01-15", "a@company1.example", "b@company2.example")] });
  expect(status).toBe("ok");
  // A title is only kept for a company we know.
  expect(await saved()).toEqual([["Title a", true, "01-13"], ["Meeting", false, "01-14"], ["Meeting", false, "01-15"]]);
  const rows = await db.select().from(meetings).orderBy(meetings.startsAt);
  expect(rows[0]!.guestsHashJson).toEqual([await emailFingerprint(env.ENCRYPTION_SECRET, "priya@company1.example")]);
  expect(JSON.stringify([rows, await runOf(runId)])).not.toContain("@");
});

test("one that moves is updated, and one that is canceled goes with its brief, however many they are", async () => {
  const all = Array.from({ length: 12 }, (_, i) => meeting(`m${i}`, "2027-01-20"));
  await run({ meetings: [meeting("a", "2027-01-13"), meeting("old", "2027-01-06"), ...all] });
  const before = await db.select().from(meetings);
  await brief(before.find((one) => one.title === "Title m3")!.id);
  const kept = before.find((one) => one.title === "Title a")!.id;
  await brief(kept);
  // Two days later, "old" lies before the days that are read, and stays.
  await run({ meetings: [meeting("a", "2027-01-15")] }, later(2));
  expect(await saved()).toEqual([["Title old", true, "01-06"], ["Title a", true, "01-15"]]);
  expect((await db.select().from(outputs)).map((row) => row.subjectRef)).toEqual([kept]);
  expect((await sourceOf("cal")).lastOkAt).toEqual(later(2));
});

test("a calendar that can't be read any more is named, and its meetings go", async () => {
  await run({ meetings: [meeting("a", "2027-01-13"), meeting("b", "2027-01-13")] });
  const { status, runId } = await run({ meetings: [meeting("a", "2027-01-13")], skipped: { meetings: [{ ref: "Calendar 2", why: "It isn't shared any more." }] } }, later(1));
  expect(status).toBe("partial");
  expect(await saved()).toEqual([["Title a", true, "01-13"]]);
  expect((await runOf(runId)).errorPlain).toContain("- Calendar 2: It isn't shared any more.");
});

test("someone who asked to be forgotten is no guest any more", async () => {
  await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "priya@company1.example")]));
  await run({ meetings: [meeting("a", "2027-01-13", "priya@company1.example", "sam@company1.example")] });
  const [row] = await db.select().from(meetings);
  expect(row).toMatchObject({ title: "Name removed", guestsHashJson: [await emailFingerprint(env.ENCRYPTION_SECRET, "sam@company1.example")] });
});
