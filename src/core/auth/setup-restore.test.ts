import { expect, test } from "vitest";
import { alerts, jobs, user, workspace } from "../../db/schema.ts";
import { Browser, db, interrupt, join, setUp, SETUP } from "./test-client.ts";

const ghost = { id: "ghost", name: "Old Owner", email: "old@quillmere.example", role: "owner" as const };

test("setup clears the accounts a crashed restore left behind", async () => {
  await db.insert(user).values(ghost);
  await db.insert(jobs).values({ id: "r", name: "restore", lockToken: "dead", lockedUntil: new Date(Date.now() - 1000) });
  await setUp();
  expect((await db.select({ email: user.email }).from(user)).map((row) => row.email)).toEqual([SETUP.email]);
});

test("setup waits for a restore that is still running, and changes nothing", async () => {
  await db.insert(jobs).values({ id: "r", name: "restore", lockToken: "live", lockedUntil: new Date(Date.now() + 60_000) });
  expect((await new Browser().call("setup", SETUP)).code).toBe("restore_running");
  expect(await db.select().from(workspace)).toEqual([]);
});

test("a restore that starts in the middle of setup stops the setup", async () => {
  const late = interrupt(/insert into "workspace"/, () => db.insert(jobs).values({ id: "r", name: "restore", lockToken: "live", lockedUntil: new Date(Date.now() + 60_000) }));
  expect((await new Browser(undefined, undefined, late).call("setup", SETUP)).code).toBe("restore_running");
  expect([(await db.select().from(workspace)).length, (await db.select().from(user)).length]).toEqual([0, 0]);
});

test("a new owner opens an alert, which ends when they stop being one", async () => {
  const owner = await setUp();
  const open = async () => (await db.select().from(alerts)).filter((alert) => alert.kind === "new_owner" && !alert.closedAt).map((alert) => alert.subject);
  expect(await open()).toEqual([]);
  const invited = await join(owner, "owner");
  const promoted = await join(owner, "reader");
  expect(await open()).toEqual([invited.id]);
  await owner.call("changeRole", { role: "owner" }, { id: promoted.id });
  expect((await open()).sort()).toEqual([invited.id, promoted.id].sort());
  await owner.call("changeRole", { role: "reader" }, { id: promoted.id });
  await owner.call("removePerson", {}, { id: invited.id });
  expect(await open()).toEqual([]);
});
