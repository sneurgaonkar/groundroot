import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { openDb } from "../db/index.ts";
import { companies, deals, sources, workspace } from "../db/schema.ts";
import { countTrips, isPlainRead, withOwnNames } from "./trips.ts";

const plain = openDb(env);
async function fill() {
  await plain.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  await plain.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  await plain.insert(companies).values({ id: "c1", sourceId: "s1", externalId: "1", name: "Quillmere" });
  await plain.insert(deals).values({ id: "d1", sourceId: "s1", externalId: "1", companyId: "c1", name: "First deal", stage: "open", createdOn: new Date(0), isOpen: true, isWon: false });
}
const open = (together = true) => { const counted = countTrips(env, together); return { ...counted, db: openDb(counted.env) }; };

test("questions that are ready together travel together, and each gets its own answer", async () => {
  await fill();
  const { db, trips } = open();
  const [spaces, both, raw, one, batch] = await Promise.all([
    db.select().from(workspace),
    // Two columns called "id" and two called "name".
    db.select({ deal: deals.id, company: companies.id, name: deals.name, of: companies.name }).from(deals).innerJoin(companies, eq(companies.id, deals.companyId)),
    db.all<{ n: number }>(sql`select count(*) as n from deals`),
    db.get<{ name: string }>(sql`select name from companies where id = ${"c1"}`),
    db.batch([db.select({ id: sources.id }).from(sources), db.select({ name: deals.name }).from(deals)]),
  ]);
  expect(spaces[0]!.name).toBe("Harbor Lane Software");
  expect(both).toEqual([{ deal: "d1", company: "c1", name: "First deal", of: "Quillmere" }]);
  expect([raw, one, batch]).toEqual([[{ n: 1 }], { name: "Quillmere" }, [[{ id: "s1" }], [{ name: "First deal" }]]]);
  expect(trips).toMatchObject({ count: 1, inRow: 1 });
  await db.select().from(deals);
  expect(trips).toMatchObject({ count: 2, inRow: 2 });
});

test("the same question is asked once, and nobody can change another's rows", async () => {
  await fill();
  const { db, trips } = open();
  const first = await db.all<{ name: string }>(sql`select name from companies`);
  first[0]!.name = "changed by one part of the page";
  expect(await db.all(sql`select name from companies`)).toEqual([{ name: "Quillmere" }]);
  expect(trips.count).toBe(1);
});

test("after a change everything is asked afresh, and so it is once the answer is ready", async () => {
  await fill();
  const { db, trips, end } = open();
  const name = async () => (await db.select({ name: companies.name }).from(companies))[0]!.name;
  expect(await name()).toBe("Quillmere");
  await db.update(companies).set({ name: "Second" });
  expect(await name()).toBe("Second");
  await db.batch([db.update(companies).set({ name: "Third" })]);
  expect(await name()).toBe("Third");
  expect(trips.count).toBe(5);
  end();
  await plain.update(companies).set({ name: "Fourth" });
  expect(await name()).toBe("Fourth");
});

test("one question that can't be answered doesn't take the others along", async () => {
  await fill();
  const { db } = open();
  const [good, bad] = await Promise.allSettled([db.select({ id: deals.id }).from(deals), db.all(sql`select nothing from nowhere`)]);
  expect(good).toMatchObject({ status: "fulfilled", value: [{ id: "d1" }] });
  expect(bad.status).toBe("rejected");
  // And it isn't remembered as failed.
  await expect(db.all(sql`select nothing from nowhere`)).rejects.toThrow();
});

test("a request that saves something asks one question at a time, as written", async () => {
  await fill();
  const { db, trips } = open(false);
  await Promise.all([db.select().from(deals), db.select().from(deals)]);
  expect(trips).toMatchObject({ count: 2, inRow: 1 });
});

test("only what is surely a read counts as one", () => {
  for (const sql of ["select 1", " WITH a AS (select 1) select * from a", "select 'delete' as x, \"update\" from t", "select replace(name, 'a', 'b') as n from t"]) expect(isPlainRead(sql), sql).toBe(true);
  for (const sql of ["insert into t values (1)", "with a as (select 1) delete from t", "update t set a = 1 returning a", "select random() as r", "pragma table_info(t)", "replace into t values (1)"]) expect(isPlainRead(sql), sql).toBe(false);
});

test("each column gets a name of its own, or the question stays as it is", () => {
  expect(withOwnNames('select "a"."id", "b"."id", count(*), coalesce("x", \', from \') as "y" from "a" where "id" in (select "id" from "b")'))
    .toBe('select "a"."id" as "c0", "b"."id" as "c1", count(*) as "c2", coalesce("x", \', from \') as "y" from "a" where "id" in (select "id" from "b")');
  for (const sql of ["select * from a", "select a.* from a", 'select "id" from "a" union select "id" from "b"', "with a as (select 1) select * from a", 'select 1 as "c1", 2 from a']) expect(withOwnNames(sql), sql).toBeNull();
});
