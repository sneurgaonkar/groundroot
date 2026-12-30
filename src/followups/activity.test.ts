import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { doneBy } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { API } from "../core/contract.ts";
import { owners, sources, syncCursors, workspace } from "../db/schema.ts";
import { LEAST_PEOPLE } from "../metrics/index.ts";
import { request } from "../ops/test-helpers.ts";
import { COLUMNS } from "../your-data/columns.ts";
import { showOwnActivity, showTeamActivity } from "./activity.ts";
import { linkOwner } from "./people.ts";
import { followupsRoutes } from "./routes.ts";
import { add, addCompany, addDeal, addTeam, as, at, db, NOW, read, ZONE } from "./test-kit.ts";

const by = { id: "person-owner", ipHash: "ip" };
/** The week of Monday, March 1. */
const lastWeek = <T extends { weekStart: string }>({ weeks }: { weeks: T[] }) => weeks.find((week) => week.weekStart === "2027-03-01");
const addOwner = (id: string, more: Partial<typeof owners.$inferInsert> = {}) => db.insert(owners).values({ id, sourceId: "crm", externalId: id, name: id, emailHash: `hash-${id}`, ...more });

describe("your own weeks", () => {
  beforeEach(async () => { await addTeam(); await addCompany("harbor"); });
  test("count what you sent, called, held and won, and nothing of a colleague", async () => {
    await add("email", "03-02 10:00", "harbor"); await add("email", "03-02 10:05", "harbor", { subject: "Accepted: Demo" }); await add("email", "03-02 11:00", "harbor", { direction: "in" });
    await add("call", "03-03 10:00", "harbor");
    await add("meeting", "03-04 10:00", "harbor"); await add("meeting", "03-04 10:05", "harbor"); await add("meeting", "03-04 15:00", "harbor", { outcome: "Canceled" });
    await add("call", "03-03 10:00", "harbor", { ownerId: "rea" }); await add("note", "03-03 10:00", "harbor");
    await addDeal("won", { ownerId: "ed", isOpen: false, isWon: true, closedAt: at("03-05 10:00") });
    // Sunday evening in New York is Monday in UTC, and belongs to the week before.
    await add("call", "03-07 23:00", "harbor"); await add("call", "03-09 10:00", "harbor");
    const mine = await showOwnActivity(await as("editor"));
    expect(mine).toMatchObject({ linked: "yes", late: false });
    expect(mine.weeks).toHaveLength(13);
    expect(lastWeek(mine)).toEqual({ weekStart: "2027-03-01", complete: true, email: 1, call: 2, meeting: 1, won: 1 });
    expect(mine.weeks.at(-1)).toEqual({ weekStart: "2027-03-08", complete: false, email: 0, call: 1, meeting: 0, won: 0 });
    expect(lastWeek(await showOwnActivity(await as("reader")))).toMatchObject({ call: 1, email: 0 });
  });
  test("a kind that isn't copied is unknown and not zero, and a week the CRM hasn't finished isn't complete", async () => {
    await db.update(sources).set({ activityKinds: ["call", "meeting"] }).where(eq(sources.id, "crm"));
    await db.delete(syncCursors).where(eq(syncCursors.object, "activity_meeting"));
    const mine = await showOwnActivity(await as("editor"));
    expect(mine.kinds).toEqual([{ kind: "email", state: "off" }, { kind: "call", state: "ok" }, { kind: "meeting", state: "reading" }]);
    expect(lastWeek(mine)).toMatchObject({ email: null, call: 0, meeting: null });
    await read(at("03-06 10:00"));
    expect(lastWeek(await showOwnActivity(await as("editor")))).toMatchObject({ complete: false });
  });
  test("an owner of the workspace can't look at a colleague by linking themselves", async () => {
    await add("call", "03-03 10:00", "harbor", { ownerId: "zoe" });
    await linkOwner(db, "zoe", "person-owner", by);
    const seen = await showOwnActivity(await as("owner"));
    expect(seen.linked).toBe("chosen");
    expect(seen.weeks.every((week) => !week.call && !week.won)).toBe(true);
    // For someone who can't link anyone, the owner's choice counts.
    await linkOwner(db, "zoe", "person-new", by);
    expect(lastWeek(await showOwnActivity(await as("editor", { id: "person-new" })))).toMatchObject({ call: 1 });
  });
});

describe("the team's weeks", () => {
  beforeEach(async () => { await addTeam(); await addCompany("harbor"); });
  const calls = async () => lastWeek(await showTeamActivity(await as("owner")))?.call;
  test("a total needs four people, for each week and kind", async () => {
    for (const id of ["ed", "rea", "zoe"]) { await add("call", "03-03 10:00", "harbor", { ownerId: id }); await add("call", "03-04 10:00", "harbor", { ownerId: id }); }
    expect(LEAST_PEOPLE).toBe(4);
    expect(await calls()).toBe(null);
    await addOwner("ann"); await add("call", "03-05 10:00", "harbor", { ownerId: "ann" }); await add("email", "03-05 10:00", "harbor", { ownerId: "ann" });
    const team = await showTeamActivity(await as("owner"));
    expect(lastWeek(team)).toEqual({ weekStart: "2027-03-01", call: 7, email: null, meeting: null });
    expect(team.weeks.filter((week) => week.call !== null)).toHaveLength(1);
    // This week isn't over, so it isn't there. And no name or ID is anywhere in it.
    expect(team.weeks.at(-1)!.weekStart).toBe("2027-03-01");
    expect(JSON.stringify(team)).not.toMatch(/Mock|"ed"|"ann"|owner/);
  });
  test("one person with two names in the CRM is one person, by email or because an owner said so", async () => {
    await addOwner("rea-old", { emailHash: (await db.select().from(owners).where(eq(owners.id, "rea")))[0]!.emailHash });
    for (const id of ["ed", "rea", "rea-old", "zoe"]) await add("call", "03-03 10:00", "harbor", { ownerId: id });
    expect(await calls()).toBe(null);
    await addOwner("ann"); await add("call", "03-03 10:00", "harbor", { ownerId: "ann" });
    expect(await calls()).toBe(5);
    await linkOwner(db, "ann", "person-new", by); await linkOwner(db, "zoe", "person-new", by);
    expect(await calls()).toBe(null);
  });
});

describe("nobody sees a colleague's", () => {
  beforeEach(addTeam);
  test("the routes take no name, and only owners get the team", async () => {
    for (const route of [API.ownActivity, API.teamActivity]) expect(["query", "body"].some((key) => key in route) || route.path.includes(":")).toBe(false);
    const status = async (path: string, role: "owner" | "editor" | "reader" | null) => (await request("GET", path, role, {}, env, followupsRoutes)).status;
    for (const role of ["owner", "editor", "reader"] as const) expect(await status(API.ownActivity.path, role)).toBe(200);
    expect(await status(API.ownActivity.path, null)).toBe(401);
    expect([await status(API.teamActivity.path, "owner"), await status(API.teamActivity.path, "editor"), await status(API.teamActivity.path, "reader")]).toEqual([200, 403, 403]);
  });
  test("an export doesn't say who did an activity, and Ask and assistants can't reach any", () => {
    expect(COLUMNS.activities!.refused).toContain("owner_id");
    expect(COLUMNS.activities!.out).not.toContain("owner_id");
    const files = import.meta.glob<string>(["../ask/**/*.ts", "../assistant/**/*.ts", "../ai/**/*.ts", "../modules/ask/*.ts"], { query: "?raw", import: "default", eager: true });
    const code = Object.entries(files).filter(([name]) => !name.endsWith(".test.ts"));
    expect(code.length).toBeGreaterThan(10);
    for (const [name, text] of code) expect(text, name).not.toMatch(/\bactivities\b|followup|OwnActivity|TeamActivity|readOwners/i);
  });
});

test("the sample's weeks are the ones in the answer key", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: ZONE });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const rows = generateSample("2027-03-10", ZONE);
  const people = [...new Set(rows.owners.map((one) => one.id))];
  const key = people.map((id) => doneBy(rows, id, ZONE, "2027-03-01"));
  const team = lastWeek(await showTeamActivity(await as("owner")))!;
  for (const kind of ["email", "call", "meeting"] as const) {
    const busy = key.filter((one) => one[kind] > 0);
    expect(team[kind], kind).toBe(busy.length < LEAST_PEOPLE ? null : busy.reduce((sum, one) => sum + one[kind], 0));
  }
  expect(key.reduce((sum, one) => sum + one.email + one.call + one.meeting, 0)).toBeGreaterThan(5);
});
