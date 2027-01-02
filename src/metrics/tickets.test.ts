import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { ticketsOf } from "../../sample/tickets-key.ts";
import { readAccount } from "../accounts/account.ts";
import { addDays, localDay } from "../core/dates.ts";
import { companies, sources, tickets, workspace } from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { hasUrgentTicket, withUrgentTicket } from "./tickets.ts";

const ZONE = "America/New_York", NOW = new Date("2027-03-02T23:00:00Z"), DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const read = async (id: string) => (await readAccount({ db, workspace: (await db.select().from(workspace))[0]!, role: "reader", now: NOW }, id))!.tickets;
type Source = typeof sources.$inferInsert;
const tool = (values: Partial<Source> = {}): Source => ({ id: "desk", kind: "ticket_files", route: "csv", label: "Desk", status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: ago(30), ...values });
const ticket = (n: number, values: Partial<typeof tickets.$inferInsert> = {}): typeof tickets.$inferInsert => ({ id: `t${n}`, sourceId: "desk", externalId: `${n}`, companyId: "c1", openedAt: ago(n), state: "open", ...values });
async function setUp(...rows: (typeof tickets.$inferInsert)[]) {
  await addWorkspace({ timeZone: ZONE });
  await db.insert(sources).values(tool());
  for (const id of ["c1", "c2", "c3"]) await db.insert(companies).values({ id, sourceId: "desk", externalId: id, name: id });
  for (const row of rows) await db.insert(tickets).values(row);
}

test("every company of the sample has the open tickets that the key says", async () => {
  await addWorkspace({ timeZone: ZONE });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const rows = generateSample(localDay(NOW, ZONE), ZONE);
  const withTickets = [...new Set(rows.tickets.map((one) => one.companyId!))];
  expect(withTickets.length).toBeGreaterThan(20);
  for (const id of withTickets.slice(0, 20)) {
    const key = ticketsOf(rows, id), shown = await read(id);
    expect({ open: shown.open, urgent: shown.urgent, waiting: shown.waiting, day: shown.oldest?.day ?? null, topics: Object.fromEntries(shown.topics.map(({ topic, count }) => [topic ?? "", count])) })
      .toEqual({ open: key.open, urgent: key.urgent, waiting: key.waiting, day: key.oldest && localDay(key.oldest, ZONE), topics: key.topics });
    expect(shown.state).toBe("ok");
  }
  const urgent = await withUrgentTicket(db, rows.companies.map(({ id }) => id));
  expect([...urgent].sort()).toEqual(withTickets.filter((id) => ticketsOf(rows, id).urgent > 0).sort());
});

test("urgent ones come first, then the oldest, and an age counts days where the workspace is", async () => {
  await setUp(ticket(3), ticket(9, { topic: "Billing" }), ticket(1, { isUrgent: true, state: "waiting" }), ticket(20, { state: "closed", isUrgent: true }), ticket(4, { companyId: "c2" }));
  const shown = await read("c1"), today = localDay(NOW, ZONE);
  expect(shown.listed.map(({ id, days }) => [id, days])).toEqual([["t1", 1], ["t9", 9], ["t3", 3]]);
  expect(shown).toMatchObject({ open: 3, urgent: 1, waiting: 1, oldest: { day: addDays(today, -9), days: 9 }, topics: [{ topic: null, count: 2 }, { topic: "Billing", count: 1 }] });
});

test("an urgent ticket counts while it is open, and while its tool is connected", async () => {
  await setUp(ticket(1, { isUrgent: true, state: "waiting" }), ticket(2, { companyId: "c2", isUrgent: true, state: "closed" }), ticket(3, { companyId: "c3" }), ticket(4, { companyId: null, isUrgent: true }));
  expect([...await withUrgentTicket(db, ["c1", "c2", "c3", "c1"])]).toEqual(["c1"]);
  expect(await Promise.all(["c1", "c2", "nobody"].map((id) => hasUrgentTicket(db, id)))).toEqual([true, false, false]);
  expect((await withUrgentTicket(db, [])).size).toBe(0);
  await db.update(sources).set({ status: "disconnected" });
  expect(await hasUrgentTicket(db, "c1")).toBe(false);
  expect(await read("c1")).toMatchObject({ state: "none", open: 0, asOf: null, oldest: null, listed: [] });
});

test("it says when nothing came in yet, and when a file is old", async () => {
  await setUp();
  const after = async (values: Partial<Source>) => { await db.update(sources).set(values); return (await read("c1")).state; };
  expect(await after({ lastOkAt: null })).toBe("waiting");
  expect(await after({ lastOkAt: ago(7) })).toBe("ok");
  expect(await after({ lastOkAt: ago(9) })).toBe("old_file");
});
