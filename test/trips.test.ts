// Opens every page with the databases a little way off, as on Cloudflare, and
// counts how often a page has to wait for one trip before it can start the next.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../sample/index.ts";
import { Browser, join, setUp } from "../src/core/auth/test-client.ts";
import { openDb } from "../src/db/index.ts";
import { reportCache, workspace } from "../src/db/schema.ts";
import { REPORTS } from "../src/metrics/index.ts";
import { manifests } from "../src/modules/manifests.gen.ts";
import { refreshReport } from "../src/reports/saved.ts";
import worker from "../src/worker.ts";
import { far } from "./load/far.ts";

/** Each costs about as much as the way to the database and back. If a page needs more, ask for more at once. */
const MOST_IN_A_ROW = 6;
const AWAY_MS = 2;

/** Without the query, a page that can show one thing of many shows its list. */
const MORE = ["/api/modules/numbers?metric=leads", "/api/modules/numbers?bridge=new", "/api/numbers?period=last_4_weeks", "/api/modules/voices?when=26w"];
const BESIDE = ["/api/campaigns/smp_campaign_5/event", "/api/campaigns/smp_campaign_6/event", "/api/campaigns/smp_campaign_5/report", "/api/campaigns/smp_campaign_7/outreach", "/api/campaigns/smp_campaign_7/report", "/api/campaigns/smp_campaign_5/list", "/api/calls/smp_call_0001/write-up", "/api/accounts/smp_company_0001", "/api/session", "/api/alerts", "/api/followups", "/api/followups?who=all", "/api/followups/count", "/api/followups/at-risk?who=all", "/api/followups/leads", "/api/accounts/smp_company_0001", "/api/followups/setup", "/api/followups/reopen", "/api/followups/activity", "/api/followups/activity/team", "/api/health", "/api/people", "/api/sessions", "/api/runs", "/api/your-data", "/api/audit", "/api/backups", "/api/chats", "/api/answers", "/api/calls", "/api/calls/state", "/api/voices", "/api/accounts", "/api/customers", "/api/customers/smp_company_0181/renewal", "/api/page-groups", "/api/brain/learn", "/api/assistant", "/api/copy-out", "/api/account-lists", "/api/account-lists/smp_list_1", "/api/account-lists/smp_list_1/similar"];
const PAGES = manifests.flatMap(({ manifest }) => [`/api/modules/${manifest.name}`, ...(manifest.pages ?? []).filter((page) => !page.only_if).map((page) => `/api/modules/${manifest.name}/${page.name}`)]);

async function tripsOf(browser: Browser, path: string) {
  let back = 0;
  const trips = { count: 0, inRow: 0 };
  const starts: number[] = [];
  const seen = (trip: { leaves: true } | { back: true }) => {
    if ("leaves" in trip) { trips.count++; starts.push(back + 1); } else { back = Math.max(back, starts.shift()!); trips.inRow = back; }
  };
  const ctx = createExecutionContext();
  const using = { ...env, DB: far(env.DB, AWAY_MS, seen), SEARCH: far(env.SEARCH, AWAY_MS, seen) };
  const answer = (await worker.fetch(new Request(`https://hub.example${path}`, { headers: { cookie: browser.cookie } }) as never, using, ctx)) as Response;
  await answer.text();
  const timing = answer.headers.get("server-timing");
  await waitOnExecutionContext(ctx);
  return { path, status: answer.status, ...trips, timing };
}

test("no page waits for more than six trips one after another", async () => {
  const owner = await setUp();
  const { browser: reader } = await join(owner, "reader");
  const db = openDb(env);
  const [settings] = await db.select().from(workspace);
  await loadSample(env, settings!, new Date());

  const all = async (browser: Browser, paths: readonly string[]) => { const found = []; for (const path of paths) found.push(await tripsOf(browser, path)); return found; };
  const first = await all(owner, [...BESIDE, ...PAGES, ...MORE]);
  for (const id of REPORTS) await refreshReport({ db, workspace: settings!, now: new Date() }, id);
  expect(await db.select().from(reportCache)).toHaveLength(REPORTS.length);
  const saved = await all(owner, PAGES.filter((path) => path.includes("/reports")));
  const found = [...first, ...saved];

  expect(found.filter(({ status }) => status !== 200)).toEqual([]);
  expect(found.filter(({ inRow }) => inRow > MOST_IN_A_ROW).map(({ path, inRow }) => `${path}: ${inRow}`)).toEqual([]);
  // What is ready at the same moment goes in one trip, so there are hardly more than that in all.
  expect(found.filter(({ count }) => count > MOST_IN_A_ROW + 2).map(({ path, count }) => `${path}: ${count}`)).toEqual([]);
  // Who is asking takes one. Every request starts with it.
  expect(await tripsOf(owner, "/api/session")).toMatchObject({ count: 2, inRow: 2 });

  // An owner can look up the times of a slow page in the browser. Nobody else is told.
  for (const { timing } of found) expect(timing).toMatch(/^app;dur=\d+, db;dur=\d+;desc="\d+ trips, \d+ in a row"$/);
  expect((await tripsOf(reader, "/api/modules/home")).timing).toBeNull();
});
