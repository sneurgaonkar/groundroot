// A leadership page, from every side that could give it away. No page of ours is
// one, so a dummy module with one stands in.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { AskModel } from "../ai/index.ts";
import { newestApprovedReview } from "../assistant/review.ts";
import { assistantServer } from "../assistant/tools.ts";
import { answerQuestion, answerReady, type Answer } from "../ask/answer.ts";
import { realDoors, type Doors } from "../ask/lookups.ts";
import { listAnswers, saveAnswer, seal } from "../ask/saved.ts";
import { openDb } from "../db/index.ts";
import { moduleRuns, ROLES, sharedLinks, user, workspace } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { openLink, shareReview } from "../review/links.ts";
import { addSample, makeWeek } from "../review/test-kit.ts";
import { approveReview } from "../review/store.ts";
import { API } from "./contract.ts";
import { buildApp, type Actor, type Role } from "./http.ts";
import type { LoadedModule } from "./module.ts";
import { buildModuleRoutes, listModules, openPages } from "./modules.ts";
import { findPages } from "./find-pages.ts";
import { getWorkspace } from "./settings.ts";

const ORIGIN = "https://hub.example";
const NOW = new Date("2027-03-10T15:00:00Z");
const db = openDb(env);
const read = vi.fn(async () => ({ n: 1 }));
const page = { section: "Leadership", description: "The quarterly cash, for the board." };
const dummy: LoadedModule = {
  manifest: {
    name: "money", title: "Money", description: "For tests.", release: 1, roles: [...ROLES], needs: [], enabledByDefault: true, order: 1,
    pages: [{ ...page, name: "bills", title: "Bills", section: "Daily", description: "Invoices to pay." }, { ...page, name: "payroll", title: "Payroll", description: "What the leadership team is paid.", min_role: "editor" }, { ...page, name: "runway", title: "Runway", min_role: "owner" }],
  },
  job: { schedule: null, read }, output: z.object({ n: z.number() }), recipe: "",
};
const list = [...modules, dummy];
const doors: Doors = { ...realDoors, openPages: (at, role) => openPages(at, role, list) };
const actorOf = (role: Role): Actor => ({ id: `u-${role}`, name: "x", email: "x@quillmere.example", role, sessionId: "s", twoStep: true });
/** What each role may know of. */
const KNOWN = { owner: ["bills", "payroll", "runway"], editor: ["bills", "payroll"], reader: ["bills"] } as const;

async function get(role: Role, path: string) {
  const ctx = createExecutionContext();
  const response = await buildApp(buildModuleRoutes(list), { getActor: async () => actorOf(role) }).fetch(new Request(`${ORIGIN}/api/modules/${path}`), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as any };
}

beforeEach(async () => {
  read.mockClear();
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts" });
  for (const role of ROLES) await db.insert(user).values({ id: `u-${role}`, name: `Test ${role}`, email: `${role}@quillmere.example`, role });
});

describe.each(ROLES)("a page with a lowest role, as %s", (role) => {
  const known: readonly string[] = KNOWN[role];
  const hidden = KNOWN.owner.filter((name) => !known.includes(name));

  test("the menu, the search and every module's data name only what is open", async () => {
    const mine = (await listModules(db, role, list)).find((module) => module.name === "money")!;
    expect(mine.pages.map((one) => one.name)).toEqual(known);
    expect(mine.pages[0]).not.toHaveProperty("min_role");
    const found = findPages(await openPages(db, role, list), "leadership quarterly cash", { part: 0.1 }).map((one) => one.to);
    for (const name of hidden) expect(found).not.toContain(`/m/money/${name}`);
    if (role !== "reader") expect(found).toContain("/m/money/payroll");
    // The module's own page carries its list of pages too.
    const { body } = await get(role, "money");
    expect(body.module.pages.map((one: { name: string }) => one.name)).toEqual(known);
  });

  test("a closed page answers as one that doesn't exist, and nothing is read", async () => {
    for (const name of known) expect((await get(role, `money/${name}`)).status, name).toBe(200);
    read.mockClear();
    const plain = ({ status, body: { error: { ref: _ref, ...error } } }: Awaited<ReturnType<typeof get>>) => ({ status, error });
    const nothing = plain(await get(role, "money/no-such-page"));
    expect(nothing.status).toBe(404);
    for (const name of hidden) expect(plain(await get(role, `money/${name}`)), name).toEqual(nothing);
    expect(read).not.toHaveBeenCalled();
  });

  test("Ask and an assistant don't name it", async () => {
    const ctx = { env, db, workspace: await getWorkspace(db), role, now: NOW, doors, ask: (async () => ({ refuse: null, missing: "other", lookups: [] })) as AskModel };
    const asked = JSON.stringify(await answerQuestion(ctx, "Which page shows the quarterly cash for the board?"));
    const told = (await assistantServer({ ...ctx, personId: "someone", origin: ORIGIN }).call("find_page", { text: "quarterly cash for the board" }))!.text;
    for (const said of [asked, told]) {
      expect(said.includes("/m/money/runway")).toBe(role === "owner");
      for (const name of hidden) expect(said).not.toMatch(new RegExp(name, "i"));
    }
  });
});

test("a source keeps its words and loses its link when its page is closed, in a new answer and in a saved one", async () => {
  await db.delete(workspace);
  await addSample();
  const space = await getWorkspace(db);
  const closed: Doors = { ...realDoors, openPages: async (at, role) => (await openPages(at, role)).filter((one) => role !== "reader" || one.to !== "/m/numbers") };
  const ask = (role: Role) => answerReady({ env, db, workspace: space, role, now: NOW, doors: closed }, "Leads?", [{ kind: "metric", metric: "leads", when: { from: "2027-03-01", to: "2027-03-07" }, compare: null, part: null } as never]);
  const [open, shut] = [await ask("editor"), await ask("reader")];
  expect(open.sources[0]!.link).toMatch(/^\/m\/numbers/);
  expect(shut.sources).toEqual(open.sources.map((source) => ({ ...source, link: null })));

  const answer: Answer = { ...open, page: { title: "Numbers", description: "x", link: "/m/numbers" }, lines: [...open.lines, [{ kind: "text", text: "Numbers, under Pages: ", source: null }, { kind: "fact", text: "Leads, pipeline and spend.", source: "s9" }]], sources: [...open.sources, { id: "s9", kind: "page", label: "The page Numbers", detail: null, link: "/m/numbers" }] };
  await saveAnswer(env, db, actorOf("editor"), "ip", await seal(env, "u-editor", answer, 0));
  expect((await listAnswers(db, actorOf("editor"), space, closed.openPages))[0]!.answer).toEqual(answer);
  // The same person, a reader by now.
  const [kept] = await listAnswers(db, { ...actorOf("editor"), role: "reader" }, space, closed.openPages);
  expect(JSON.stringify(kept)).not.toContain("/m/numbers");
  expect(kept!.answer).not.toHaveProperty("page");
  expect(kept!.answer.lines).toEqual([...open.lines, [{ kind: "text", text: "[Your role no longer sees this page]", source: null }]]);
});

test("a review page that isn't for every role has no links outside, old ones included, and no assistant reads it", async () => {
  await db.delete(workspace);
  await addSample();
  const space = await getWorkspace(db);
  const by = { id: "u-owner", ipHash: "ip" };
  const review = await makeWeek(26);
  await approveReview(db, by, review.id, 0, NOW);
  const { url } = await shareReview(env, db, by, review.id, false, ORIGIN, new Date());
  const token = url.split("#")[1]!;
  expect(await openLink(env, db, space, token, "ip", new Date())).toMatchObject({ namesHidden: true });

  const leaders = modules.map((module) => (module.manifest.name === "weekly-review" ? { ...module, manifest: { ...module.manifest, roles: ["owner" as const] } } : module));
  await expect(openLink(env, db, space, token, "ip", new Date(), leaders)).rejects.toMatchObject({ code: "review_link_dead" });
  await expect(shareReview(env, db, by, review.id, false, ORIGIN, new Date(), leaders)).rejects.toMatchObject({ code: "review_not_for_all" });
  expect(await db.select().from(sharedLinks)).toHaveLength(1);
  expect(await newestApprovedReview(db, "owner", leaders)).not.toBeNull();
  for (const role of ["editor", "reader"] as const) expect(await newestApprovedReview(db, role, leaders)).toBeNull();
});

test("Home doesn't name a page whose last run went wrong to someone it is closed to", async () => {
  await db.insert(moduleRuns).values(["connections", "gone"].map((module) => ({ id: module, module, started: NOW, status: "failed" as const, inputIdsJson: [], errorPlain: "It stopped." })));
  const home = modules.find((module) => module.manifest.name === "home")!;
  const runs = async (role: Role) => ((await home.job.read({ db, env, now: NOW, workspace: await getWorkspace(db), role })) as { runs: { module: string }[] }).runs.map((run) => run.module);
  const closed = modules.find((module) => module.manifest.name === "connections")!.manifest.roles.includes("reader");
  expect(closed).toBe(false);
  expect([await runs("owner"), await runs("reader")]).toEqual([["connections"], []]);
});

test("whole exports are for owners only, so no lowest role has to be checked in them", () => {
  for (const name of ["startExport", "downloadExport", "exportAudit"] as const) expect(API[name].access).toEqual(["owner"]);
});
