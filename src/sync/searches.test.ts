import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { searchRows, sitePages, workspace } from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { day, fakeConnector, searched } from "./fake-connector.ts";
import { startDelete } from "./index.ts";
import { runSync } from "./run.ts";
import { addSource, later, noted, runOf, sourceOf, sync, TUESDAY } from "./test-kit.ts";

const PAGE = "https://quillmere.example/guides/a";
beforeEach(async () => { await addWorkspace(); });
const rows = async () => (await db.select().from(searchRows).orderBy(searchRows.weekStart, searchRows.page, searchRows.query)).map((one) => [one.weekStart, one.page, one.query, one.clicks]);
const google = () => addSource("s1", { kind: "search_console" });
const dayOf = () => day("2027-01-10", { source: "search_console", metric: "search_clicks", dimensions: { brand: "no" } });

test("26 whole weeks the first time, then only what can still change", async () => {
  await google();
  const tool = fakeConnector({ days: [dayOf()], searches: [searched("2027-01-04", PAGE, "", 9)] });
  const ran = await sync(tool, { twice: true });
  expect(await runOf(ran.runId)).toMatchObject({ status: "ok", rowsIn: 2 });
  const asked = () => tool.reads.filter((one) => one.action === "searches.page").at(-1);
  expect(asked()).toMatchObject({ from: "2026-07-13", to: "2027-01-10" });
  await sync(tool, { now: later(1) });
  expect(asked()).toMatchObject({ from: "2027-01-04", to: "2027-01-10" });
  await sync(tool, { now: later(4) });
  // By Sunday the last week has settled, so there is nothing left to ask.
  await sync(tool, { now: later(5) });
  expect(asked()!.from! > asked()!.to!).toBe(true);
  expect(await rows()).toEqual([["2027-01-04", PAGE, "", 9]]);
});

test("a week that is read again keeps only today's rows, and old weeks go", async () => {
  await google();
  await sync({ days: [dayOf()], searches: [searched("2026-07-13", PAGE, "", 1), searched("2027-01-04", PAGE, "", 9), searched("2027-01-04", "", "fell out", 1)] });
  await sync({ days: [dayOf()], searches: [searched("2027-01-04", PAGE, "", 12)] }, { now: later(1) });
  expect(await rows()).toEqual([["2026-07-13", PAGE, "", 1], ["2027-01-04", PAGE, "", 12]]);
  await sync({ days: [dayOf()], searches: [searched("2027-01-11", PAGE, "", 3)] }, { now: later(7) });
  expect((await rows()).map(([week]) => week)).toEqual(["2027-01-04", "2027-01-11"]);
});

test("when weeks start on another day, all of them are read again", async () => {
  await google();
  await sync({ days: [dayOf()], searches: [searched("2027-01-04", PAGE, "", 9)] });
  await db.update(workspace).set({ weekStartsOn: 0 });
  const tool = fakeConnector({ days: [dayOf()], searches: [searched("2027-01-03", PAGE, "", 8)] });
  await sync(tool, { now: later(1) });
  expect(tool.reads.find((one) => one.action === "searches.page")).toMatchObject({ from: "2026-07-12", to: "2027-01-09" });
  expect(await rows()).toEqual([["2027-01-03", PAGE, "", 8]]);
});

test("a search that was deleted because it named someone doesn't come back", async () => {
  await google();
  await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "search_console", "searches", "ana bell quillmere")]));
  await sync({ days: [dayOf()], searches: [searched("2027-01-04", "", "ana bell quillmere", 1), searched("2027-01-04", "", "shift planner", 2)] });
  expect(await rows()).toEqual([["2027-01-04", "", "shift planner", 2]]);
});

test("links land on the website's own pages, and leave the day a page was read alone", async () => {
  await addSource("s1", { kind: "seo_files", route: "csv", label: "Links" }, { file: { id: "f1", object: "links" } });
  await db.insert(sitePages).values(["a", "b"].map((one) => ({ id: one, url: `https://www.quillmere.example/guides/${one}/`, firstSeenAt: TUESDAY, lastSeenAt: TUESDAY, updatedAt: new Date(5) })));
  const ran = await sync({ links: [{ page: PAGE, sites: 7, on: "2027-01-12" }, { page: "http://www.quillmere.example/guides/a", sites: 3, on: "2027-01-12" }, { page: "https://elsewhere.example/", sites: 1, on: "2027-01-12" }] });
  expect(ran.status).toBe("ok");
  expect((await sourceOf()).lastOkAt).toEqual(TUESDAY);
  expect(await db.select({ in: sitePages.linksIn, on: sitePages.linksOn, read: sitePages.updatedAt }).from(sitePages).orderBy(sitePages.id)).toEqual([{ in: 7, on: "2027-01-12", read: new Date(5) }, { in: null, on: null, read: new Date(5) }]);
});

test("deleting the file's data takes its counts off the website's pages, and leaves the sample's", async () => {
  await addSource("s1", { kind: "seo_files", route: "csv", label: "Links" }, { file: { id: "f1", object: "links" } });
  await db.insert(sitePages).values(["a", "smp_a"].map((one) => ({ id: one, url: `https://quillmere.example/${one}`, firstSeenAt: TUESDAY, lastSeenAt: TUESDAY, updatedAt: new Date(5), linksIn: 4, linksOn: "2027-01-12" })));
  const { env: using, started } = noted();
  await startDelete(using, db, "s1", TUESDAY);
  expect(await runSync(env, started[0]!, { run: (_name, work) => work(), sleep: async () => {} }, () => { throw new Error("a removal must not open a connector"); }, () => TUESDAY)).toEqual({ status: "deleted" });
  expect(await db.select({ id: sitePages.id, in: sitePages.linksIn, on: sitePages.linksOn, read: sitePages.updatedAt }).from(sitePages).orderBy(sitePages.id)).toEqual([{ id: "a", in: null, on: null, read: new Date(5) }, { id: "smp_a", in: 4, on: "2027-01-12", read: new Date(5) }]);
});
