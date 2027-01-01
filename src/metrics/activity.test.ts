import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { openDb } from "../db/index.ts";
import { calls, companies, dealEvents, deals, leads, meetings, sources, workspace } from "../db/schema.ts";
import { readActivity, type MetricsContext } from "./index.ts";

const db = openDb(env);
const NOW = new Date("2027-03-16T15:00:00Z"); // two days after the clocks went forward
let ctx: MetricsContext;
let made = 0;
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const base = () => ({ id: `r${++made}`, sourceId: "crm", externalId: `r${made}` });
const lead = (companyId: string, days: number, more: Partial<typeof leads.$inferInsert> = {}) => db.insert(leads).values({ ...base(), companyId, createdOn: ago(days), source: "LinkedIn", ...more });
const company = (id: string, name = id) => db.insert(companies).values({ id, sourceId: "crm", externalId: id, name });
/** Something small for another company, so that there are nine weeks of history. */
const history = async () => { await company("old"); await lead("old", 100); };
const active = async () => (await readActivity(ctx)).accounts;

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
});

test("counts leads, calls, meetings and deal updates of seven days, and says why in one line", async () => {
  await history();
  for (const [kind, table] of [["call", calls], ["meeting", meetings]] as const) await db.insert(table).values({ ...base(), companyId: "old", title: kind, startedAt: ago(100), startsAt: ago(100), guestsHashJson: [] } as never);
  await company("a", "Larkhollow Clinic");
  await db.insert(deals).values({ ...base(), id: "d", companyId: "a", name: "Larkhollow: all sites", stage: "x", createdOn: ago(100), isOpen: true, isWon: false });
  await db.insert(dealEvents).values([[100, "created"], [2, "stage"], [2, "stage"], [2, "amount"], [1, "stage"]].map(([days, field]) => ({ ...base(), dealId: "d", field: field as "stage", happenedAt: ago(days as number), origin: "crm" })));
  await lead("a", 1);
  await lead("a", 6);
  await lead("a", 3, { createdByImport: true });
  await db.insert(calls).values({ ...base(), companyId: "a", title: "Secret title", startedAt: ago(1) });
  await db.insert(meetings).values([{ ...base(), companyId: "a", title: "Secret title", startsAt: ago(0), guestsHashJson: [] }, { ...base(), companyId: "a", title: "Tomorrow", startsAt: ago(-1), guestsHashJson: [] }]);
  const { period, accounts, notes } = await readActivity(ctx);
  expect(period).toEqual({ from: "2027-03-10", to: "2027-03-16" });
  expect(notes).toEqual([]);
  expect(accounts).toMatchObject([{ id: "a", name: "Larkhollow Clinic", count: 6, why: "2 leads, 1 call, 1 meeting, and 2 deal updates in 7 days. Nothing in the eight weeks before." }]);
  expect(accounts[0]!.rows).toHaveLength(6);
  expect(JSON.stringify(accounts)).not.toContain("Secret title");
  expect(accounts[0]!.rows.filter((row) => row.kind === "deal")).toEqual([{ kind: "deal", on: "2027-03-15", title: "Larkhollow: all sites" }, { kind: "deal", on: "2027-03-14", title: "Larkhollow: all sites" }]);
});

test.each<[string, number, number[], boolean]>([
  ["four is too few to mean anything", 4, [], false], ["five out of nothing", 5, [], true], ["three times the usual week", 6, [2, 2, 2, 2, 2, 2, 2, 2], true], ["just under three times", 6, [3, 2, 2, 2, 2, 2, 2, 2], false],
  ["not more than an earlier week", 5, [0, 0, 5, 0, 0, 0, 0, 0], false], ["a week before the eight doesn't count", 5, [0, 0, 0, 0, 0, 0, 0, 0, 9], true],
])("%s", async (_, now, before, listed) => {
  await history();
  await company("a");
  for (let n = 0; n < now; n++) await lead("a", n % 6);
  for (const [week, count] of before.entries()) for (let n = 0; n < count; n++) await lead("a", 7 * (week + 1) + 1 + (n % 5));
  expect((await active()).map(({ id }) => id)).toEqual(listed ? ["a"] : []);
});

test("without nine weeks of history nothing is claimed, and a tool that is new is left out and named", async () => {
  await company("a");
  for (let n = 0; n < 6; n++) await lead("a", n);
  await lead("a", 40);
  expect(await readActivity(ctx)).toEqual({ period: null, accounts: [], notes: [expect.stringContaining("nine weeks of history")] });
  await history();
  for (let n = 0; n < 6; n++) await db.insert(calls).values({ ...base(), companyId: "old", title: "x", startedAt: ago(n) });
  const { accounts, notes } = await readActivity(ctx);
  expect(accounts.map(({ id }) => id)).toEqual(["a"]);
  expect(notes).toEqual(["Calls are left out until there are nine weeks of them."]);
});

test("the seven days end where the newest row is, and old news isn't sudden", async () => {
  await history();
  await company("a");
  for (let n = 0; n < 5; n++) await lead("a", 3 + n);
  expect((await readActivity(ctx)).period).toEqual({ from: "2027-03-07", to: "2027-03-13" });
  expect(await active()).toHaveLength(1);
  ctx = { ...ctx, now: new Date(NOW.getTime() + 20 * 86_400_000) };
  expect(await readActivity(ctx)).toEqual({ period: null, accounts: [], notes: [expect.stringContaining("more than two weeks")] });
});

test("says so when nothing belongs to a company, and the sample steps aside for real companies", async () => {
  await db.delete(sources);
  expect((await readActivity(ctx)).notes).toEqual([expect.stringContaining("Nothing here belongs to a company yet")]);
  for (const day of ["2027-03-15", "2027-03-18", "2027-03-21"]) {
    const now = new Date(`${day}T15:00:00Z`);
    await loadSample(env, { timeZone: "America/New_York" }, now);
    expect((await readActivity({ ...ctx, now })).accounts, day).toHaveLength(1);
  }
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  await history();
  expect((await readActivity(ctx)).accounts).toEqual([]);
});
