import { beforeEach, describe, expect, test } from "vitest";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { API } from "../core/contract.ts";
import { facts, FACT_TYPES, ROLES, user } from "../db/schema.ts";
import { FACT_TYPE_NAMES } from "../core/contract.ts";
import { loadSample, removeSample } from "../../sample/load.ts";
import { interrupt } from "../core/auth/test-client.ts";
import { openDb } from "../db/index.ts";
import { approveFact, saveFact } from "./approval.ts";
import { openDecision, proposeFact, readFacts } from "./index.ts";
import { brainRoutes } from "./routes.ts";
import { all, approved, audit, BRAIN_KEYS, call, db, FACT, seedPeople } from "./test-helpers.ts";

beforeEach(seedPeople);
const rows = (key = FACT.key) => all(`select id, statement, status, approved_by, supersedes_id, owner_id, review_by from facts where key = '${key}' order by created_at, rowid`);
const add = async (more: Partial<typeof FACT> & Record<string, unknown> = {}, as: "owner" | "editor" = "owner") => (await call("saveFact", { as, body: { ...FACT, ...more } }));

describe("who may change facts", () => {
  test("the routes are the contract's, and each lets in only the roles it names", async () => {
    expect(brainRoutes.map(({ method, path, access }) => ({ method, path, access }))).toEqual(BRAIN_KEYS.map((key) => ({ method: API[key].method, path: API[key].path, access: API[key].access })));
    for (const key of BRAIN_KEYS) for (const role of [...ROLES, null]) {
      const { code } = await call(key, { as: role });
      if (role && (API[key].access as readonly string[]).includes(role)) expect(code, `${key} as ${role}`).not.toMatch(/^(signed_out|no_access|no_rule)$/);
      else expect(code, `${key} as ${role}`).toBe(role ? "no_access" : "signed_out");
    }
  });

  test("the contract and the database name the same types", () => expect(FACT_TYPE_NAMES).toEqual(FACT_TYPES));

  test("no other code can approve: only routes.ts reaches approval.ts, and nothing else writes the word", () => {
    const files = import.meta.glob<string>(["/src/**/*.ts", "/src/**/*.tsx", "/sample/**/*.ts", "!/src/**/*.test.ts"], { query: "?raw", import: "default", eager: true });
    expect(Object.keys(files).length).toBeGreaterThan(80);
    const importing = Object.entries(files).filter(([, code]) => /(from|import)\s*\(?\s*["'][^"']*\/approval(\.ts)?["']/.test(code)).map(([file]) => file);
    expect(importing).toEqual(["/src/brain/routes.ts"]);
    // The sample brings its own made-up approved facts. A restore puts back rows that people approved.
    const setting = /set\(\s*\{[^}]*status:\s*"approved"|status\s*=\s*'approved'\s*[,w]|values\([^;]*status:\s*"approved"/s;
    const writing = Object.entries(files).filter(([, code]) => /\bfacts\b/.test(code) && setting.test(code)).map(([file]) => file);
    expect(writing.filter((file) => !file.endsWith("test-helpers.ts"))).toEqual(["/src/brain/approval.ts"]);
    // The scheduled check and the website suggestions only know how to ask and to propose.
    for (const file of ["checks", "transfer", "facts", "decisions", "website"]) expect(files[`/src/brain/${file}.ts`], file).not.toMatch(/\.update\(facts\)|\.delete\(facts\)|update facts|delete from facts/i);
  });

  test("an id that isn't an owner's or editor's account approves nothing", async () => {
    const id = await proposeFact(db, { key: "tone.short", type: "tone", statement: "We keep it short.", sources: [] });
    for (const nobody of ["reader", "job", "ai", ""]) await expect(approveFact(db, { id: nobody, ipHash: "x" }, id, null, new Date(), "2027-03-01")).rejects.toMatchObject({ code: "no_access" });
    // Someone who loses the role while the request is on its way.
    const late = openDb(interrupt(/json\(iif/, () => db.update(user).set({ role: "reader" }).where(eq(user.id, "editor"))));
    await expect(approveFact(late, { id: "editor", ipHash: "x" }, id, null, new Date(), "2027-03-01")).rejects.toMatchObject({ code: "no_access" });
    expect((await rows("tone.short"))[0]).toMatchObject({ status: "draft" });
    expect(await audit()).toEqual([]);
  });
});

describe("proposing", () => {
  test("adds a draft that asks for a person, once, however often it is proposed", async () => {
    const draft = { key: "tone.short", type: "tone" as const, statement: " We keep it short.\r\n", status: "approved", sources: [{ kind: "website" as const, ref: "https://quillmere.example/", quote: "We keep it short." }] };
    const [one, two] = await Promise.all([proposeFact(db, draft), proposeFact(db, draft)]);
    expect(two).toBe(one);
    expect(await all("select status, statement, approved_by, approved_at from facts")).toEqual([{ status: "draft", statement: "We keep it short.", approved_by: null, approved_at: null }]);
    expect(await all("select kind, ref, quote from fact_sources")).toEqual([{ kind: "website", ref: "https://quillmere.example/", quote: "We keep it short." }]);
    // Turned down once is turned down for good.
    await call("retireFact", { id: one });
    expect(await proposeFact(db, draft)).toBe(one);
    expect(await all("select status from facts")).toEqual([{ status: "retired" }]);
  });
  test("refuses a bad key and a value that numbers couldn't follow", async () => {
    await expect(proposeFact(db, { key: "tone.Short one", type: "tone", statement: "x", sources: [] })).rejects.toMatchObject({ code: "bad_input" });
    await expect(proposeFact(db, { key: "price.one", type: "tone", statement: "x", sources: [] })).rejects.toMatchObject({ code: "bad_input" });
    await expect(proposeFact(db, { key: "definition.won", type: "definition", statement: "x", value: { crm_field: "deal_stage", equals: "Demo" }, sources: [] })).rejects.toMatchObject({ code: "fact_value" });
  });
});

describe("reading", () => {
  test("gives approved facts only, by type, key and words, and marks those in question", async () => {
    await db.batch([approved("price.standard", "The Standard plan is $9."), approved("price.group", "The Group plan is 100% yearly_billed."), approved("tone.plain", "Plain words.")]);
    await proposeFact(db, { key: "tone.new", type: "tone", statement: "A draft.", sources: [] });
    const keys = async (filter: Parameters<typeof readFacts>[1]) => (await readFacts(db, filter)).map((fact) => fact.key);
    expect(await keys({})).toEqual(["price.group", "price.standard", "tone.plain"]);
    expect(await keys({ types: ["tone"] })).toEqual(["tone.plain"]);
    expect(await keys({ keys: ["price.group", "tone.new", ...Array.from({ length: 300 }, (_, i) => `tone.n${i}`)] })).toEqual(["price.group"]);
    expect(await keys({ search: "PLAN standard" })).toEqual(["price.standard"]);
    expect(await keys({ search: "100% yearly_" })).toEqual(["price.group"]);
    expect(await keys({ search: "'; drop" })).toEqual([]);
    expect(await keys({ types: [] })).toEqual([]);
    await openDecision(db, { kind: "data", about: "price.group+tone.plain:x", question: "?", optionA: "a", optionB: "b", evidence: [] });
    expect((await readFacts(db, {})).filter((fact) => fact.questioned).map((fact) => fact.key)).toEqual(["price.group", "tone.plain"]);
  });
});

describe("editing and approving", () => {
  test("a draft, its approval, an edit and its approval keep every version", async () => {
    const { body: first } = await add({}, "editor");
    expect((await call("approveFact", { id: first.id, body: { replaces: null } })).code).toBe("ok");
    const { body: second } = await add({ statement: "The Standard plan is $10.", basedOn: first.id, seen: first.id }, "editor");
    expect((await rows()).map((row) => row.status)).toEqual(["approved", "draft"]);
    expect((await call("approveFact", { as: "editor", id: second.id, body: { replaces: first.id } })).code).toBe("ok");
    expect(await rows()).toMatchObject([
      { id: first.id, status: "retired", approved_by: "owner", supersedes_id: null, owner_id: "owner" },
      { id: second.id, status: "approved", approved_by: "editor", supersedes_id: first.id, statement: "The Standard plan is $10.", review_by: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) },
    ]);
    expect(await audit()).toEqual(["fact.add editor", "fact.approve owner", "fact.edit editor", "fact.approve editor"]);
    expect(await all("select approved_at from facts where approved_at is null")).toEqual([]);
    expect(JSON.stringify(await all("select * from audit_events"))).not.toMatch(/Standard|price|Maya/);
    // Asking twice, as after a lost answer, adds nothing.
    expect((await call("approveFact", { as: "editor", id: second.id, body: { replaces: first.id } })).code).toBe("ok");
    expect(await audit()).toHaveLength(4);
    const { body } = await call("factHistory", { id: first.id });
    expect(API.factHistory.returns.parse(body).versions.map((version) => version.status)).toEqual(["approved", "retired"]);
  });

  test("save and approve in one step replaces the old one, and starting over is told apart from an edit", async () => {
    const { body: first } = await add({ approve: true });
    const { body: second } = await add({ approve: true, statement: "It is $11.", basedOn: first.id, seen: first.id });
    expect(await rows()).toMatchObject([{ status: "retired" }, { status: "approved", supersedes_id: first.id }]);
    await call("retireFact", { id: second.id });
    expect((await add({ approve: true, statement: "It is $12." })).code).toBe("ok");
    expect((await rows()).map((row) => row.supersedes_id)).toEqual([null, first.id, null]);
    expect(await all("select key, count(*) n from facts where status = 'approved' group by key")).toEqual([{ key: FACT.key, n: 1 }]);
  });

  test("two people edit the same fact: the second is told, and saves on top of what they then saw", async () => {
    await approved(FACT.key, "Nine dollars.");
    const seen = { basedOn: `id-${FACT.key}`, seen: `id-${FACT.key}` };
    const [one, two] = await Promise.all([add({ ...seen, statement: "Ten dollars.", approve: true }, "owner"), add({ ...seen, statement: "Eleven dollars.", approve: true }, "editor")]);
    expect([one.code, two.code].sort()).toEqual(["fact_changed", "ok"]);
    const [winner] = await rows().then((list) => list.filter((row) => row.status === "approved"));
    expect((await rows())).toHaveLength(2);
    const again = await add({ basedOn: winner!.id, seen: winner!.id, statement: "Eleven dollars.", approve: true }, "editor");
    expect(again.code).toBe("ok");
    expect((await rows()).map((row) => row.status)).toEqual(["retired", "retired", "approved"]);
  });

  test("the same save sent twice is saved once", async () => {
    const one = await add();
    expect((await add()).body.id).toBe(one.body.id);
    expect((await add({ statement: "Something else." })).code).toBe("fact_exists");
    expect(await rows()).toHaveLength(1);
  });

  test("an approval is refused when what it replaces has changed, and drafts can't be approved twice", async () => {
    const { body: draft } = await add();
    await db.batch([approved(FACT.key, "Someone was faster.")]);
    expect((await call("approveFact", { id: draft.id, body: { replaces: null } })).code).toBe("approval_stale");
    await call("retireFact", { id: draft.id });
    expect((await call("approveFact", { id: draft.id, body: { replaces: `id-${FACT.key}` } })).code).toBe("fact_not_draft");
    expect((await call("approveFact", { id: "nope", body: { replaces: null } })).code).toBe("not_found");
  });

  test("an edited draft replaces the draft, keeps its source, and a wrong owner is refused", async () => {
    const id = await proposeFact(db, { key: "tone.short", type: "tone", statement: "We keep it short.", sources: [{ kind: "website", ref: "https://quillmere.example/", quote: "We keep it short." }] });
    const edit = { key: "tone.short", type: "tone", value: null, statement: "We write short emails.", basedOn: id, seen: id };
    expect((await add({ ...edit, ownerId: "gone" } as never)).code).toBe("person_unknown");
    expect((await add(edit as never)).code).toBe("ok");
    expect((await rows("tone.short")).map((row) => row.status)).toEqual(["retired", "draft"]);
    expect(await all("select kind, quote from fact_sources s join facts f on f.id = s.fact_id where f.status = 'draft' order by kind")).toEqual([{ kind: "person", quote: null }, { kind: "website", quote: "We keep it short." }]);
  });

  test("if anything in the batch fails, nothing is saved", async () => {
    await approved(FACT.key, "Nine dollars.");
    const failing = openDb({ DB: new Proxy(env.DB, { get: (d1, key) => key === "batch" ? (list: D1PreparedStatement[]) => d1.batch([...list, d1.prepare("insert into sources (id) values ('x')")]) : (Reflect.get(d1, key) as Function).bind(d1) }) } as never);
    await expect(saveFact(failing, { id: "owner", ipHash: "x" }, { ...FACT, basedOn: `id-${FACT.key}`, seen: `id-${FACT.key}`, approve: true }, new Date(), "2027-03-01")).rejects.toThrow();
    expect((await rows()).map((row) => row.status)).toEqual(["approved"]);
    expect(await audit()).toEqual([]);
  });

  test.each([
    ["definition.won", { crm_field: "deal_stage", equals: "Demo" }, "Closed won"],
    ["definition.won", null, "needs its details"],
    ["definition.qualified_lead", { crm_field: "lifecycle_stage", equals: "lead" }, "sales qualified"],
    ["definition.lead", { leave_out: "everyone" }, "imported contacts"],
    ["definition.brand_search_terms", { contains: [] }, "at least one word"],
    ["definition.brand_search_terms", { contains: ["q"] }, "two letters"],
    ["target.leads", { per_month: 0 }, "above zero"],
    ["target.leads", { per_month: 4.5 }, "whole number"],
    ["target.leads", { per_week: 4 }, "can't count by"],
    ["target.leads", { cents_per_month: 400 }, "not an amount of money"],
    ["target.leads_quarter", { per_month: 4 }, "says how long it is for"],
    ["target.leads", { in_all: 4, from: "2027-03-31", to: "2027-01-01" }, "last day that isn't before"],
    ["target.leads", { in_all: 4, from: "2027-02-30", to: "2027-03-31" }, "first day"],
  ])("%s refuses %j in plain words", async (key, value, says) => {
    const answer = await call("saveFact", { body: { ...FACT, key, type: key.split(".")[0], value } });
    expect(answer.code).toBe("fact_value");
    expect(answer.body.error.fields.value).toContain(says);
  });
  test.each([
    ["definition.won", { crm_field: "deal_stage", equals: "Closed won" }], ["definition.lead", { crm_field: "createdate", leave_out: "nothing" }],
    ["definition.brand_search_terms", { contains: ["quillmere"] }], ["target.qualified_leads", { per_month: 45 }], ["target.won_revenue", { cents_per_month: 5_000_000 }],
    ["target.leads_quarter", { per_quarter: 140 }], ["target.leads_2027_01_01_to_2027_03_31", { in_all: 140, from: "2027-01-01", to: "2027-03-31" }], ["target.mood", { per_month: 7 }],
  ])("%s takes %j", async (key, value) => expect((await call("saveFact", { body: { ...FACT, key, type: key.split(".")[0], value } })).code).toBe("ok"));
});

describe("approving many together", () => {
  const draft = (key: string, more: Partial<Parameters<typeof proposeFact>[1]> = {}) => proposeFact(db, { key, type: key.split(".")[0] as "price", statement: `About ${key}.`, sources: [{ kind: "website", ref: "https://quillmere.example/", quote: "x" }], ...more });
  const approve = (facts: { id: string; replaces: string | null }[], as: "owner" | "editor" = "owner") => call("approveFacts", { as, body: { facts } });
  test("all of them, with who and when, replacing what they name, and asking twice changes nothing", async () => {
    await approved("price.old", "The old price.");
    const ids = [await draft("price.old", { statement: "The new price." }), await draft("tone.short")];
    const facts = [{ id: ids[0]!, replaces: "id-price.old" }, { id: ids[1]!, replaces: null }];
    expect((await approve(facts, "editor")).body).toEqual({ approved: 2 });
    expect(await all("select id, status, approved_by from facts order by key, created_at desc")).toEqual(expect.arrayContaining([{ id: ids[0], status: "approved", approved_by: "editor" }, { id: "id-price.old", status: "retired", approved_by: "owner" }, { id: ids[1], status: "approved", approved_by: "editor" }]));
    const before = await audit();
    expect(before).toEqual(["fact.approve editor", "fact.approve editor"]);
    expect((await approve(facts, "editor")).body).toEqual({ approved: 2 });
    expect(await audit()).toEqual(before);
  });
  test("one that can't be approved stops all of them", async () => {
    const good = { id: await draft("tone.short"), replaces: null };
    await approved("price.taken", "Approved by someone else just now.");
    const bad: [string, { id: string; replaces: string | null }, ("owner" | "editor")?][] = [
      ["approval_stale", { id: await draft("price.taken", { statement: "Another price." }), replaces: null }],
      ["approve_web", { id: await draft("competitor.brindlecrew", { sources: [{ kind: "web", ref: "https://reviews.example/", quote: "x" }] }), replaces: null }],
      ["feature_live", { id: await draft("feature.swaps", { value: { state: "live" } }), replaces: null }, "editor"],
      ["fact_not_draft", { id: "nothing", replaces: null }], ["approve_twice", { id: await draft("tone.short", { statement: "Other words." }), replaces: null }],
    ];
    for (const [code, one, as] of bad) expect((await approve([good, one], as)).code).toBe(code);
    expect(await all("select count(*) n from facts where status = 'approved'")).toEqual([{ n: 1 }]);
  });
});

describe("questions", () => {
  const ask = async (more: Partial<Parameters<typeof openDecision>[1]> = {}) => {
    await openDecision(db, { kind: "contradiction", about: "price.standard+price.group:x", question: "Which one?", optionA: { label: "Nine", effects: [{ do: "retire", factId: "id-price.group", key: "price.group" }] }, optionB: { label: "Ten", effects: [{ do: "renew", factId: "id-price.standard", key: "price.standard" }] }, evidence: [], ...more });
    return (await all("select id from decisions order by rowid desc"))[0]!.id as string;
  };
  beforeEach(async () => { await db.batch([approved("price.standard", "Nine."), approved("price.group", "Ten.")]); });

  test("opens once, also when two notice at the same moment, and never again once answered", async () => {
    await Promise.all([ask(), ask(), ask()]);
    const id = await ask();
    expect(await all("select count(*) n from decisions")).toEqual([{ n: 1 }]);
    expect((await call("answerDecision", { id, body: { answer: "neither", reason: "" } })).body.error.fields.reason).toContain("Say why");
    expect((await call("answerDecision", { id, body: { answer: "neither", reason: "Both are fine." } })).code).toBe("ok");
    await ask();
    expect(await all("select status, chosen, reason, decided_by from decisions")).toEqual([{ status: "dismissed", chosen: null, reason: "Both are fine.", decided_by: "owner" }]);
    expect(await audit()).toEqual(["decision.dismiss owner"]);
  });

  test("choosing a side does what it said, in one step, and a repeat changes nothing", async () => {
    const id = await ask();
    for (let i = 0; i < 2; i++) expect((await call("answerDecision", { as: "editor", id, body: { answer: "a", reason: null } })).code).toBe("ok");
    expect(await all("select key, status from facts order by key")).toEqual([{ key: "price.group", status: "retired" }, { key: "price.standard", status: "approved" }]);
    expect(await audit()).toEqual(["fact.retire editor", "decision.choose editor"]);
    expect((await call("answerDecision", { id, body: { answer: "b", reason: null } })).code).toBe("decision_closed");
  });

  test("renewing moves the review date and makes no new version", async () => {
    const id = await ask();
    await db.update(facts).set({ reviewBy: "2020-01-01" });
    expect((await call("answerDecision", { id, body: { answer: "b", reason: null } })).code).toBe("ok");
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(row!.review_by > "2026-12-31").toBe(true);
  });

  test("a side that names a fact that changed does nothing, and changing the fact answers the question", async () => {
    const id = await ask({ about: "count:x" });
    await call("retireFact", { id: "id-price.group" });
    expect((await call("answerDecision", { id, body: { answer: "a", reason: null } })).code).toBe("decision_stale");
    expect(await all("select status from decisions")).toEqual([{ status: "open" }]);
    await ask();
    expect((await readFacts(db, {}))[0]).toMatchObject({ key: "price.standard", questioned: true });
    await add({ basedOn: "id-price.standard", seen: "id-price.standard", statement: "Twelve.", approve: true });
    expect((await readFacts(db, {}))[0]).toMatchObject({ questioned: false });
    expect(await all("select status, decided_by from decisions where evidence_json like '%price.standard%'")).toEqual([{ status: "dismissed", decided_by: "owner" }]);
  });
});

test("facts, documents and questions made from sample ones never stop the sample from leaving or coming back", async () => {
  const zone = { timeZone: "America/New_York" };
  const now = new Date("2026-12-29T15:00:00Z");
  await loadSample(env, zone, now);
  const [sample] = await all("select id, type, value_json from facts where key = 'price.standard'");
  expect((await add({ basedOn: sample!.id, seen: sample!.id, statement: "Ours is $10.", approve: true })).code).toBe("ok");
  const [draft] = await all("select id from facts where key = 'tone.short'");
  expect((await call("approveFact", { id: draft!.id, body: { replaces: null } })).code).toBe("ok");
  const { body: doc } = await call("document", { id: "sample-price-list" });
  expect((await call("saveDocument", { body: { slug: doc.slug, title: doc.title, markdown: "Changed.", seen: 1 } })).body.version).toBe(2);
  await openDecision(db, { kind: "review", about: "tone.plain_words:review:smp_fact_27", question: "?", optionA: 1, optionB: 2, evidence: [] });
  expect((await removeSample(env)).loaded).toBe(false);
  expect(await all("select key, statement, status from facts")).toEqual([{ key: "price.standard", statement: "Ours is $10.", status: "approved" }]);
  expect(await all("select count(*) n from decisions")).toEqual([{ n: 0 }]);
  expect(await all("PRAGMA foreign_key_check")).toEqual([]);
  // A document brought in by hand holds the address and version that the sample wants.
  await env.DB.prepare("insert into documents (id, slug, title, markdown, version) values ('mine', 'sample-messaging-guide', 'Mine', 'Mine', 1)").run();
  expect((await loadSample(env, zone, now)).counts.documents).toBe(4);
  expect(await all("select title from documents where slug = 'sample-messaging-guide'")).toEqual([{ title: "Mine" }]);
  expect(await all("select status from facts where key = 'price.standard' order by status")).toEqual([{ status: "approved" }, { status: "draft" }]);
});
