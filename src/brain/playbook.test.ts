import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { look, realDoors } from "../ask/lookups.ts";
import { facts, workspace } from "../db/schema.ts";
import type { Workspace } from "../core/module.ts";
import { checkText, readMaterial } from "../write/material.ts";
import { exportFiles } from "./transfer.ts";
import { proposeFact, proposeOnce, readFacts } from "./index.ts";
import { moreCautious } from "./playbook.ts";
import { all, approved, call, db, FACT, seedPeople } from "./test-helpers.ts";
import { checkValue } from "./values.ts";
import { checkBrain } from "./checks.ts";


beforeEach(seedPeople);
const NOW = new Date("2027-03-01T15:00:00Z");
const feature = (state: string, more: Record<string, unknown> = {}) => ({ ...FACT, key: "feature.trades", type: "feature", statement: "Staff trade shifts by text.", value: { state }, ...more });
const live = () => all("select statement, owner_id, value_json, audience, say_line from facts where key = 'feature.trades' and status = 'approved'");

describe("who may say that a feature is Live", () => {
  test("the person named as its owner, and nobody else", async () => {
    // An owner of the workspace names the editor. The editor can then say Live, and the owner of the workspace can't.
    expect((await call("saveFact", { body: feature("coming", { ownerId: "editor", approve: true }) })).code).toBe("ok");
    const [first] = await all("select id from facts");
    const next = (state: string, more = {}) => feature(state, { basedOn: first!.id, seen: first!.id, ownerId: "editor", approve: true, ...more });
    expect((await call("saveFact", { as: "owner", body: next("live") })).code).toBe("feature_live");
    expect((await call("saveFact", { as: "owner", body: next("live", { ownerId: null }) })).code).toBe("feature_live");
    expect(await live()).toMatchObject([{ value_json: '{"state":"coming"}' }]);
    expect((await call("saveFact", { as: "editor", body: next("live") })).code).toBe("ok");
    expect(await live()).toMatchObject([{ value_json: '{"state":"live"}', owner_id: "editor" }]);
  });

  test("an editor can't name themselves first, in a form, a draft or an import", async () => {
    await approved("feature.trades", "Trades.", { type: "feature", ownerId: "owner", valueJson: { state: "coming" } });
    const own = { as: "editor" as const }, base = { basedOn: "id-feature.trades", seen: "id-feature.trades" };
    expect((await call("saveFact", { ...own, body: feature("live", { ...base, ownerId: "editor", approve: true }) })).code).toMatch(/^feature_/);
    // Naming themselves while the state stays careful is refused as well, or Live would only take two steps.
    expect((await call("saveFact", { ...own, body: feature("coming", { ...base, ownerId: "editor", approve: true }) })).code).toBe("feature_owner");
    const { body: draft } = await call("saveFact", { ...own, body: feature("live", { ...base, ownerId: "editor" }) });
    expect((await call("approveFact", { ...own, id: draft.id, body: { replaces: "id-feature.trades" } })).code).toMatch(/^feature_/);
    const { basedOn: _, ...file } = feature("live", { ownerId: "editor", seen: draft.id, approve: true });
    expect((await call("importBrain", { ...own, body: { facts: [file], documents: [] } })).code).toMatch(/^feature_/);
    // Retiring it first doesn't help either.
    await call("retireFact", { ...own, id: "id-feature.trades" });
    expect((await call("approveFact", { ...own, id: draft.id, body: { replaces: null } })).code).toMatch(/^feature_/);
    expect(await live()).toEqual([]);
  });

  test("an editor may approve a careful state, and doesn't become the owner by it", async () => {
    expect((await call("saveFact", { as: "editor", body: feature("planned", { approve: true }) })).code).toBe("ok");
    expect(await live()).toMatchObject([{ owner_id: null }]);
    const [first] = await all("select id from facts");
    expect((await call("saveFact", { as: "editor", body: feature("live", { basedOn: first!.id, seen: first!.id, approve: true }) })).code).toBe("feature_live");
    // An owner of the workspace who names nobody keeps it right themselves.
    expect((await call("saveFact", { as: "owner", body: feature("live", { basedOn: first!.id, seen: first!.id, approve: true }) })).code).toBe("ok");
    expect(await live()).toMatchObject([{ owner_id: "owner" }]);
  });
});

test("only the details that a page shows can be saved", () => {
  expect(checkValue("feature.x", { state: "live", expected: "2027-05-01" })).toEqual({ value: { state: "live", expected: "2027-05-01" } });
  expect(checkValue("feature.x", null)).toMatchObject({ problem: expect.stringContaining("five states") });
  expect(checkValue("feature.x", { state: "almost" })).toMatchObject({ problem: expect.stringContaining("five states") });
  expect(checkValue("feature.x", { state: "live", launched: true })).toMatchObject({ problem: expect.stringContaining("launched") });
  expect(checkValue("message_rule.x", { kind: "story", order: 1.5 })).toMatchObject({ problem: "Enter a whole number." });
  expect(checkValue("buyer_question.x", { topic: "Price" })).toHaveProperty("problem");
  expect([moreCautious("live", "planned"), moreCautious("not_offered", "not_sure")]).toEqual(["planned", "not_offered"]);
});

test("two facts that give one feature another state open a question, and other details don't", async () => {
  await approved("feature.block", "Blocks a shift.", { type: "feature", valueJson: { state: "live", name: "License block", demo: "a" } });
  await approved("feature.license_block", "Blocks it.", { type: "feature", valueJson: { state: "live", demo: "b" } });
  await checkBrain(db, { timeZone: "America/New_York" }, NOW);
  expect(await all("select question from decisions")).toEqual([]);
  await db.update(facts).set({ valueJson: { state: "planned" } }).where(eq(facts.key, "feature.license_block"));
  await checkBrain(db, { timeZone: "America/New_York" }, NOW);
  expect(await all("select kind from decisions")).toEqual([{ kind: "contradiction" }]);
});

describe("what stays with the team", () => {
  /** Every fact here holds this word where only the team may read it. */
  const SECRET = /ZEBRA/;
  const space = async () => (await db.select().from(workspace))[0] as Workspace;
  const ask = async (text: string, type: (typeof facts.$inferSelect)["type"] | null = null) =>
    look({ env, db, workspace: await space(), now: NOW, role: "owner", doors: realDoors }, { kind: "fact", text, type });
  beforeEach(async () => {
    await approved("proof.names", "ZEBRA clinics refused to be named.", { audience: "internal" });
    await approved("proof.setup", "Setup notes: ZEBRA had trouble.", { sayLine: "A clinic is live nine days after it signs.", valueJson: { days: 9 } });
    await approved("buyer_question.price", "ZEBRA got a discount.", { type: "buyer_question", sayLine: "Nine dollars per person.", valueJson: { question: "What does it cost?", open: "ZEBRA wants less." } });
    await approved("buyer_question.old", "ZEBRA asked this, and nobody knows.", { type: "buyer_question", valueJson: { question: "Can you move old schedules?" } });
    await approved("competitor.brindlecrew", "Brindlecrew asks for a three-year contract.", { valueJson: { name: "Brindlecrew", our_edge: ["ZEBRA left them."], ask_them: "ZEBRA" } });
    await approved("feature.trades", "Staff trade shifts by text.", { type: "feature", valueJson: { state: "live", demo: "Show ZEBRA." } });
    await approved("feature.payroll", "Hours go to payroll without a file.", { type: "feature", valueJson: { state: "coming" } });
    await approved("feature.block", "Blocks a shift when a license ran out.", { type: "feature", valueJson: { state: "live", name: "Block" } });
    await approved("feature.block_pilot", "ZEBRA pilot only.", { type: "feature", audience: "internal", valueJson: { state: "coming", name: "Block" } });
    await approved("message_rule.hospitals", "Whether we sell to hospitals.", { type: "message_rule", valueJson: { kind: "undecided" } });
  });

  test("whoever reads the Brain gets it only by asking for it", async () => {
    expect(JSON.stringify(await readFacts(db, {}))).not.toMatch(SECRET);
    expect((await readFacts(db, { keys: ["feature.block"] }))[0]).toMatchObject({ state: "coming" });
    expect(JSON.stringify(await readFacts(db, { internal: true }))).toMatch(SECRET);
  });

  test("a draft is not written from it, nor from a feature that isn't live or something undecided", async () => {
    const { facts: read } = await readMaterial(db, { facts: ["proof", "competitor", "feature", "buyer_question", "message_rule"], quotes: [] }, "zebra");
    expect(JSON.stringify(read)).not.toMatch(SECRET);
    expect(read.map((fact) => fact.key).toSorted()).toEqual(["buyer_question.price", "competitor.brindlecrew", "feature.trades", "proof.setup"]);
    const [say] = await checkText(db, await space(), "A clinic is live nine days after it signs.", { extras: [], typed: "" });
    expect(say!.sources).toMatchObject([{ link: "/m/brain?fact=proof.setup" }]);
    // Neither an approved internal fact nor a draft of one backs a sentence, or is named as waiting.
    await proposeFact(db, { key: "proof.secret", type: "proof", statement: "Clinics cut overtime by 77 percent.", audience: "internal", sources: [] });
    const claims = await checkText(db, await space(), "Clinics cut overtime by 77 percent. Hours go to payroll without a file for 40 clinics.", { extras: [], typed: "" });
    expect(claims.flatMap((claim) => claim.sources)).toEqual([]);
    expect(JSON.stringify(claims)).not.toMatch(/draft|waiting/i);
    expect(claims.every((claim) => claim.why !== null)).toBe(true);
  });

  test("an answer, and so an assistant, says that there is a note and nothing from it", async () => {
    const setup = await ask("clinic live signs nine", "proof");
    expect(setup.facts.map((fact) => fact.shown)).toEqual(["A clinic is live nine days after it signs."]);
    const named = await ask("clinics refused to be named");
    expect(JSON.stringify(named)).not.toMatch(SECRET);
    expect(JSON.stringify(named)).toContain("internal note");
    for (const text of ["zebra", "discount", "pilot", "old schedules", "Brindlecrew"]) expect(JSON.stringify(await ask(text)), text).not.toMatch(SECRET);
    expect((await ask("payroll hours")).facts.map((fact) => fact.shown)).toEqual(["Coming: Hours go to payroll without a file."]);
    expect((await ask("blocks a shift license")).facts.map((fact) => fact.shown)).toEqual(["Coming: Blocks a shift when a license ran out."]);
  });

  test("no other code reads the words of facts without this check", () => {
    const files = import.meta.glob<string>(["/src/**/*.ts", "!/src/**/*.test.ts"], { query: "?raw", import: "default", eager: true });
    const reading = Object.entries(files).filter(([, code]) => /\bfrom\(facts\)|(leftJoin|innerJoin)\(facts\b|\bfrom facts\b|internal: true/i.test(code)).map(([file]) => file).toSorted();
    // Read each new one before you add it here: may what it reads reach a draft, a shared link or an assistant?
    expect(reading).toEqual([
      // The first two compare only public facts with what an AI model says in public, and read the names of competitors.
      "/src/answers/against.ts", "/src/answers/names.ts", "/src/ask/lookups.ts", "/src/brain/approval.ts", "/src/brain/checks.ts", "/src/brain/facts.ts", "/src/brain/routes.ts", "/src/brain/transfer.ts", "/src/connectors/fathom/index.ts", "/src/connectors/granola/index.ts", "/src/connectors/zoom/index.ts", "/src/current/count.ts", "/src/current/gather.ts", "/src/current/messages.ts", "/src/current/page.ts", "/src/current/pick.ts", "/src/current/run.ts", "/src/followups/setup.ts",
      // Setting up the Brain: only so that it drafts nothing twice. Its AI sees names of facts, never their words, and its web searches neither.
      "/src/learn/read.ts", "/src/metrics/definitions.ts", "/src/metrics/followups.ts", "/src/metrics/moves.ts", "/src/metrics/reports/words.ts", "/src/metrics/targets.ts", "/src/modules/home/job.ts", "/src/review/draft.ts", "/src/review/view.ts", "/src/site/address.ts", "/src/sync/fake-connector.ts", "/src/voices/against.ts", "/src/voices/names.ts", "/src/write/material.ts",
      // Deals at risk: only the names of competitors, to see that a customer named one on a call.
      "/src/followups/at-risk.ts",
      // A plan against a competitor, which only owners and editors open, and the names of competitors to look for on deals. Then
      // the names of features, for lost deals: one that only internal facts know never counts as live there.
      "/src/accounts/plans.ts", "/src/metrics/said-on-deals.ts", "/src/metrics/reopen.ts",
      // A checked list for a campaign, which only owners and editors open: who is a competitor, and which rule for the ideal customer a company doesn't fit.
      "/src/lists/check.ts",
    ].toSorted());
  });
});

test("a file says who may hear a fact, and an old file can't open up an internal one", async () => {
  await approved("proof.names", "Nobody may be named.", { audience: "internal", sayLine: "Ask us for a reference.", lastConfirmedAt: new Date("2027-02-03T00:00:00Z"), ownerId: "owner" });
  let text = "";
  for await (const file of exportFiles(db)) if (file.path === "facts/proof.names.md") text = file.text;
  expect(text).toContain("audience: internal\nlast_confirmed: 2027-02-03\nsay_line: Ask us for a reference.");
  const old = "---\nkey: proof.names\ntype: proof\nstatus: approved\n---\nNobody may be named yet.";
  const preview = await call("previewImport", { raw: old });
  expect(preview.body.facts[0]).toMatchObject({ state: "changed", file: { audience: "internal", sayLine: "Ask us for a reference." } });
  await db.delete(facts);
  const fresh = await call("previewImport", { raw: text });
  await call("importBrain", { body: { facts: [{ ...fresh.body.facts[0].file, seen: null, approve: true }], documents: [] } });
  // The file says when it was confirmed there. Here, approving it is what confirms it.
  expect(await all("select audience, say_line, last_confirmed_at, status from facts")).toEqual([{ audience: "internal", say_line: "Ask us for a reference.", last_confirmed_at: null, status: "approved" }]);
});

test("an old page or a suggestion that doesn't say who may hear it leaves that as it was", async () => {
  await approved("proof.names", "Nobody may be named.", { audience: "internal" });
  const id = "id-proof.names";
  await call("saveFact", { body: { ...FACT, key: "proof.names", type: "proof", statement: "Still nobody.", value: null, basedOn: id, seen: id } });
  await proposeOnce(db, { key: "proof.names", type: "proof", statement: "Two may be named.", sources: [] });
  expect(await db.select({ audience: facts.audience }).from(facts).where(and(eq(facts.key, "proof.names"), eq(facts.status, "draft")))).toEqual([{ audience: "internal" }, { audience: "internal" }]);
  expect((await call("saveFact", { body: { ...FACT, key: "target.leads", type: "target", statement: "Forty.", value: { per_month: 40 }, audience: "internal" } })).body.error.fields.audience).toContain("everyone");
});
