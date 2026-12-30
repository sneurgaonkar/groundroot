import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample, removeSample } from "../../sample/index.ts";
import { MEANING } from "../ai/models.ts";
import { joined, searchWords } from "../ask/words.ts";
import type { Workspace } from "../core/module.ts";
import { aiRuns, appErrors, calls, companies, people, quotes, sources, utterances, workspace } from "../db/schema.ts";
import { addWorkspace, db, freshInstall } from "../ops/test-helpers.ts";
import { runDelete } from "../sync/remove.ts";
import { deleteLock } from "../sync/locks.ts";
import { takeLock } from "../ops/locks.ts";
import { runErase, startErase } from "../your-data/erase.ts";
import { sweep } from "../your-data/person.ts";
import { listed, pretendMeaning } from "./test-kit.ts";
import { addVectors, forgetAllVectors, forgetOrphans, forgetVectors, nearest, tidyVectors } from "./vectors.ts";

const ZONE = "America/New_York";
const NOW = new Date("2027-03-10T15:00:00Z");
let space: Workspace;
const LINES = { u1: "Honestly your product is pricey.", u2: "The rota takes me all Sunday.", u3: "We will decide in spring." };

async function addRows() {
  await db.insert(sources).values(["s1", "s2"].map((id) => ({ id, kind: "calls", route: "csv" as const, label: id, status: "connected" as const, allowedActions: [] })));
  await db.insert(companies).values(["c1", "c2"].map((id) => ({ id, sourceId: "s2", externalId: id, name: `Company ${id}` })));
  await db.insert(people).values({ id: "p1", sourceId: "s2", externalId: "p1", name: "Odalys Vantrell" });
  await db.insert(calls).values(["k1", "k2"].map((id, i) => ({ id, sourceId: `s${i + 1}`, externalId: id, companyId: `c${i + 1}`, title: id, startedAt: new Date("2027-03-08T15:00:00Z"), consentConfirmed: true })));
  await db.insert(utterances).values([
    { id: "u0", callId: "k1", position: 0, speakerRef: "rep", isCustomer: false, text: "Our plans aren't expensive." },
    { id: "u1", callId: "k1", position: 1, speakerRef: "x", isCustomer: true, text: LINES.u1 },
    { id: "u2", callId: "k2", position: 1, speakerRef: "p1", isCustomer: true, text: LINES.u2 },
    { id: "u3", callId: "k2", position: 2, speakerRef: "y", isCustomer: true, text: `${LINES.u3} Odalys Vantrell agrees.` },
  ]);
  await db.insert(quotes).values([
    { id: "q1", utteranceId: "u1", companyId: "c1", topic: "price", text: LINES.u1 }, { id: "q2", utteranceId: "u2", companyId: "c2", topic: "objection", text: LINES.u2 },
    { id: "q3", callId: "k1", topic: "timing", text: "Its line is long gone.", approvedForUse: true }, { id: "q0", utteranceId: "u0", topic: "promise", text: "Our plans aren't expensive." },
  ]);
}
const ALL = ["q1", "q2", "q3", "u1", "u2", "u3"];
const search = (using: Env, phrase: string, more: object = {}) => searchWords({ env: using, db, now: NOW, workspace: space, role: "owner", phrases: [phrase], topic: null, period: null, ...more });

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE } as never);
  [space] = (await db.select().from(workspace)) as [Workspace];
});

test("only customers' words go in, without any text, once, and again after a new version", async () => {
  await addRows();
  const { env: using, state } = pretendMeaning();
  expect(await addVectors({ env: using, db, now: NOW }, { most: 4 })).toBe(false);
  expect(await addVectors({ env: using, db, now: NOW }, { most: 100 })).toBe(true);
  expect([[...state.held.keys()].sort(), await listed()]).toEqual([ALL, ALL]);
  expect(JSON.stringify(state.saved)).not.toMatch(/pricey|rota|Vantrell/);
  for (const row of state.saved as { values: number[] }[]) expect(row).toEqual({ id: expect.any(String), values: expect.any(Array), namespace: `v${MEANING.version}` });
  const before = state.embedded;
  await addVectors({ env: using, db, now: NOW }, { most: 100 });
  expect(state.embedded).toBe(before);
  await env.SEARCH.prepare("UPDATE vectors SET version = 77 WHERE ref = 'u1'").run();
  await addVectors({ env: using, db, now: NOW }, { most: 100 });
  expect(state.embedded).toBe(before + 1);
  expect((await db.select().from(aiRuns)).every((run) => run.model === MEANING.model.id && run.costEstimate! > 0)).toBe(true);
});

describe("searching", () => {
  test("finds the same thing in other words, and counts only companies whose words matched", async () => {
    await addRows();
    const { env: using } = pretendMeaning();
    expect((await search(env, "honestly expensive product")).said).toEqual([]);
    await addVectors({ env: using, db, now: NOW }, { most: 100 });
    const found = await search(using, "honestly expensive product");
    expect(found).toMatchObject({ meaning: "used", companies: 0, said: [{ text: LINES.u1, quoteId: "q1" }] });
    expect(await search(using, "pricey")).toMatchObject({ companies: 1 });
    expect((await search(using, "rota pricey", { companyId: "c2" })).said.map((one) => one.quoteId)).not.toContain("q1");
    // A reader still gets only what was marked safe.
    expect(await search(using, "honestly expensive product", { role: "reader" })).toMatchObject({ said: [], hidden: true });
  });

  test("without the index, without AI, over the limit or out of order, the word search answers alone", async () => {
    await addRows();
    const { env: using, state } = pretendMeaning();
    await addVectors({ env: using, db, now: NOW }, { most: 100 });
    const wordsOnly = await search({ ...using, VECTORS: undefined } as never, "pricey");
    expect(wordsOnly).toMatchObject({ meaning: "off", companies: 1, said: [{ text: LINES.u1 }] });
    for (const other of [{ ...using, AI: undefined }, { ...using, AI_MONTHLY_LIMIT_USD: "0" }, env]) expect(await search(other as Env, "pricey")).toEqual(wordsOnly);
    expect(await db.select().from(appErrors)).toEqual([]);
    state.down = true;
    expect(await search(using, "pricey")).toEqual({ ...wordsOnly, meaning: "failed" });
    // Its own words could hold a customer's.
    expect(await db.select().from(appErrors)).toMatchObject([{ code: "meaning_unavailable", route: "voices:search" }]);
  });

  test("a slow answer isn't waited for", async () => {
    const { env: using } = pretendMeaning();
    const slow = { ...using, AI: { run: () => new Promise(() => {}) } } as unknown as Env;
    const from = Date.now();
    expect(await nearest({ env: slow, db, now: NOW }, "pricey")).toEqual({ ids: [], state: "failed" });
    expect(Date.now() - from).toBeLessThan(4_000);
  });

  test("a row that is gone never shows, even while the index still has it", async () => {
    await addRows();
    const { env: using } = pretendMeaning();
    await addVectors({ env: using, db, now: NOW }, { most: 100 });
    await env.DB.prepare("DELETE FROM quotes WHERE id = 'q1'").run();
    await env.DB.prepare("DELETE FROM utterances WHERE id = 'u1'").run();
    expect((await search(using, "honestly expensive product")).said).toEqual([]);
  });

  test("one order stays as it is, and what both orders hold comes first", () => {
    expect(joined(0, undefined)).toBeGreaterThan(joined(1, undefined));
    expect(joined(3, 3)).toBeGreaterThan(joined(0, undefined));
    expect(joined(undefined, undefined)).toBe(0);
  });
});

describe("forgetting", () => {
  const filled = async () => { const pretend = pretendMeaning(); await addVectors({ env: pretend.env, db, now: NOW }, { most: 100_000 }); return pretend; };

  test("some, and everything", async () => {
    await addRows();
    const { env: using, state } = await filled();
    expect(await forgetVectors(using, ["u1", "q1", "unknown"])).toBe(true);
    expect([[...state.held.keys()].sort(), await listed()]).toEqual([["q2", "q3", "u2", "u3"], ["q2", "q3", "u2", "u3"]]);
    expect(await forgetAllVectors(using)).toBe(true);
    expect(await forgetAllVectors(using)).toBe(false);
    expect([state.held.size, await listed()]).toEqual([0, []]);
  });

  test("when Vectorize doesn't answer, the list stays, and the night finishes the work", async () => {
    await addRows();
    const { env: using, state } = await filled();
    state.down = true;
    await env.DB.prepare("DELETE FROM quotes WHERE id = 'q1'").run();
    expect(await forgetVectors(using, ["q1"])).toBe(false);
    expect(await forgetAllVectors(using)).toBe(false); // it ends, instead of trying forever
    expect((await listed())).toEqual(ALL);
    state.down = false;
    expect(await tidyVectors({ env: using, db, now: NOW })).toEqual({ finished: true });
    expect([[...state.held.keys()].sort(), await listed()]).toEqual([ALL.slice(1), ALL.slice(1)]);
  });

  test("a person: their lines and quotes go, and a line that named them is made again without the name", async () => {
    await addRows();
    const { env: using, state } = await filled();
    const target = { records: [{ id: "p1", sourceId: "s2", externalId: "p1", tool: "calls", source: "s2", name: "Odalys Vantrell", company: null, hasEmail: false, sure: true }], emails: [], names: ["Odalys Vantrell"] };
    await sweep(using, target, ZONE, false);
    expect(state.held.size).toBe(ALL.length);
    await sweep(using, target, ZONE, true);
    expect([[...state.held.keys()].sort(), await listed()]).toEqual([["q1", "q3", "u1"], ["q1", "q3", "u1"]]);
    await tidyVectors({ env: using, db, now: NOW });
    expect(await listed()).toEqual(["q1", "q3", "u1", "u3"]);
  });

  test("a source", async () => {
    await addRows();
    const { env: using, state } = await filled();
    await takeLock(db, deleteLock("s1"), "run", NOW, 60);
    expect(await runDelete(using, { sourceId: "s1", runId: "run", work: "delete" } as never, { run: (_name, work) => work(), sleep: async () => {} }, () => NOW)).toEqual({ status: "deleted" });
    // The quote that only knew its call went too.
    expect([[...state.held.keys()].sort(), await listed()]).toEqual([["q2", "u2", "u3"], ["q2", "u2", "u3"]]);
  });

  test("the sample, and nothing else", async () => {
    await addRows();
    await loadSample(env, { timeZone: ZONE }, NOW);
    const { env: using, state } = await filled();
    expect(state.held.size).toBeGreaterThan(300);
    await removeSample(using);
    expect([[...state.held.keys()].sort(), await listed()]).toEqual([ALL, ALL]);
    expect(await forgetOrphans(using)).toBe(true);
  });

  test("everything", async () => {
    await addRows();
    const { env: using, state } = await filled();
    await env.DB.prepare("INSERT INTO user (id, name, email, email_verified, role) VALUES ('o', 'O', 'o@quillmere.example', 1, 'owner')").run();
    const started: { id: string }[] = [];
    await startErase({ ...using, BACKUP: { create: async (one: { id: string }) => { started.push(one); } } } as never, db, { actorId: "o", ipHash: "ip" });
    const step = <T>(_name: string, work: () => Promise<T>) => work();
    await runErase(using, started[0]!.id, step as never, async () => {});
    expect([state.held.size, await listed()]).toEqual([0, []]);
  });
});
