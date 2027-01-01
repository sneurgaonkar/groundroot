import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { importPreview } from "../core/contract.ts";
import { documents, facts } from "../db/schema.ts";
import { readFile, writeDocument, writeFact, type FactText } from "./files.ts";
import { all, approved, audit, call, db, seedPeople } from "./test-helpers.ts";
import { workspace } from "../db/schema.ts";
import { loadDefinitions } from "../metrics/definitions.ts";
import { readTargets } from "../metrics/index.ts";
import { exportFiles, type Preview } from "./transfer.ts";
import { cleanText } from "./values.ts";
import { ZipWriter } from "./zip-writer.ts";
import { LIMITS, readZip } from "./zip.ts";

const zipOf = async (files: Record<string, string>) => {
  const zip = new ZipWriter();
  return new Uint8Array(await new Blob([...Object.entries(files).map(([path, text]) => zip.add(path, text)), zip.end()]).arrayBuffer());
};
const PLAN = `---
key: definition.qualified_lead
type: definition
status: approved
owner: Maya
review_by: 2027-04-11
value:
  crm_field: lifecycle_stage
  equals: sales_qualified
---
A qualified lead is a contact that sales has accepted, dated on the
day the stage was first set.
`;
const PLAN_FACT: FactText = { key: "definition.qualified_lead", type: "definition", status: "approved", owner: "Maya", reviewBy: "2027-04-11", value: { crm_field: "lifecycle_stage", equals: "sales_qualified" }, statement: "A qualified lead is a contact that sales has accepted, dated on the\nday the stage was first set.", audience: null, sayLine: null, confirmedOn: null };
const NASTY = ["---", "yes", "null", "~", "true", "007", "1e5", "-1", ".5", "2027-01-01", "a: b", "a #b", "#x", "- item", "\"", "'", "''", "\\n", "\\", "!!js/function x", "&a *a", "{}", "[]", "| x", "> x", "%TAG", "@x", "`rm`", "${1+1}", "<script>alert(1)</script>", "naïve café", "日本語", "👩‍⚕️", "a\u2028b", "a\u00a0b", "tab\there", "line one\nline two\n---\nkey: tone.fake", "Closed won", " spaced ", "x ", "key:", "O'Brien \"Bob\"", "\ud800", "a\u0000b", "\ufeffx", "", "end:"];

describe("one file", () => {
  test("is written exactly as the plan shows, and read back", () => {
    expect(writeFact(PLAN_FACT)).toBe(PLAN);
    expect(readFile(PLAN)).toEqual({ kind: "fact", fact: PLAN_FACT });
    expect(readFile(`\ufeff${PLAN.replaceAll("\n", "\r\n")}`)).toEqual({ kind: "fact", fact: PLAN_FACT });
  });

  test("any text, number or list comes back the same", () => {
    // A fixed seed, so a failure can be repeated.
    let state = 7;
    const dice = (n: number) => (state = (state * 48271) % 2147483647) % n;
    const pick = () => Array.from({ length: 1 + dice(3) }, () => NASTY[dice(NASTY.length)]).join(["", " ", "\n"][dice(3)]);
    const scalar = () => (dice(4) === 0 ? [0, -1, 1.5, 1e21, 1e-7, 9007199254740991, true, false][dice(8)]! : cleanText(pick()));
    for (let i = 0; i < 2000; i++) {
      const value = dice(5) === 0 ? null : Object.fromEntries(Array.from({ length: 1 + dice(4) }, (_, n) => [["name", "a", "x_1", "states"][n], dice(3) === 0 ? Array.from({ length: dice(4) }, scalar) : scalar()]));
      const statement = cleanText(pick()) || "x";
      const fact: FactText = { key: "tone.any", type: "tone", status: dice(2) ? "draft" : "approved", owner: dice(3) ? pick() : null, reviewBy: dice(2) ? "2028-02-29" : null, value: value as FactText["value"], statement, audience: dice(2) ? "internal" : null, sayLine: dice(2) ? cleanText(pick()) || null : null, confirmedOn: dice(2) ? "2027-02-28" : null };
      expect(readFile(writeFact(fact)), JSON.stringify(fact)).toEqual({ kind: "fact", fact });
      const document = { slug: "a-b", title: cleanText(pick()).replaceAll(/[\n\t]/g, " ") || "x", markdown: cleanText(pick()) };
      expect(readFile(writeDocument(document)), JSON.stringify(document)).toEqual({ kind: "document", document });
    }
  });

  test.each([
    ["no details", "Just text.", "start with a line"], ["never closed", "---\nkey: tone.x\n", "start with a line"],
    ["a tag that builds something", PLAN.replace("Maya", "!!js/function 'x'"), "quotes"], ["an anchor", PLAN.replace("Maya", "&a x"), "quotes"], ["a multi-line block", PLAN.replace("Maya", "|"), "quotes"],
    ["an open quote", PLAN.replace("Maya", '"Maya'), "isn't closed"], ["a half quote", PLAN.replace("Maya", '"Ma" ya'), "isn't closed"],
    ["an unknown detail", PLAN.replace("owner:", "approved_by:"), "approved_by"], ["the same detail twice", PLAN.replace("type:", "owner: Bo\ntype:"), "twice"],
    ["deeper levels", PLAN.replace("  equals: sales_qualified", "  equals:\n    deep: 1"), "can't read the line"], ["a value on one line", PLAN.replace("value:\n", "value: 5\n"), "own line"],
    ["a type that doesn't fit", PLAN.replace("type: definition", "type: price"), "first part of the key"], ["a bad key", PLAN.replace("definition.qualified_lead", "../../etc"), "short name"],
    ["a retired fact", PLAN.replace("approved", "retired"), "retired"], ["an odd audience", PLAN.replace("owner:", "audience: friends\nowner:"), "public or internal"], ["a number kept inside", PLAN.replace("owner:", "audience: internal\nowner:"), "can't be internal"], ["an odd day of confirming", PLAN.replace("owner:", "last_confirmed: soon\nowner:"), "last confirmed"], ["an odd status", PLAN.replace("approved", "final"), "draft or approved"],
    ["a day that doesn't exist", PLAN.replace("2027-04-11", "2027-02-30"), "review date"], ["a value that breaks the numbers", PLAN.replace("sales_qualified", "anyone"), "can count only"],
    ["no text", PLAN.split("---\nA")[0] + "---\n", "1 to 2,000"], ["__proto__", PLAN.replace("crm_field", "__proto__"), "can't read the line"], ["constructor", PLAN.replace("crm_field", "constructor"), "can count only"],
  ])("%s is refused in plain words", (_, text, says) => {
    const read = readFile(text);
    expect(read).toMatchObject({ kind: "refused", why: expect.stringContaining(says) });
  });
});

describe("a .zip", () => {
  test("comes back the same, packed or not, with any names", async () => {
    const files = await zipOf({ "facts/tone.x.md": "é👩‍⚕️\n", "documents/a.md": "" });
    expect(await readZip(files)).toEqual([{ path: "facts/tone.x.md", text: "é👩‍⚕️\n" }, { path: "documents/a.md", text: "" }]);
  });
  test("a broken, cut or changed one is refused, never half read", async () => {
    const good = await zipOf({ "facts/tone.x.md": "hello there" });
    const changed = good.slice(); changed[46] = changed[46]! ^ 1;
    const locked = good.slice(); new DataView(locked.buffer).setUint16(new Uint8Array(good).findIndex((_, i) => good[i] === 0x50 && good[i + 1] === 0x4b && good[i + 2] === 1) + 8, 1, true);
    for (const bad of [good.slice(0, 30), good.slice(0, -10), good.slice(10), changed, locked, new Uint8Array([0x50, 0x4b, 3, 4])]) await expect(readZip(bad)).rejects.toMatchObject({ code: "import_unreadable" });
  });
  test("a small file that unpacks to a huge one stops at the limit", async () => {
    // Made by hand: the same .zip layout, with the content packed.
    const huge = new Uint8Array(await new Response(new Blob([new Uint8Array(30_000_000)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const plain = await zipOf({ "facts/a.md": "" });
    const view = new DataView(plain.buffer), central = plain.length - 22 - 56, name = 10;
    const local = plain.slice(0, 30 + name), index = plain.slice(central, plain.length - 22), end = plain.slice(-22);
    expect(view.getUint32(central, true)).toBe(0x02014b50);
    new DataView(index.buffer).setUint16(10, 8, true); new DataView(index.buffer).setUint32(20, huge.length, true);
    new DataView(end.buffer).setUint32(16, local.length + huge.length, true);
    const file = new Uint8Array(await new Blob([local, huge, index, end]).arrayBuffer());
    expect(file.length).toBeLessThan(100_000);
    expect(await readZip(file)).toEqual([{ path: "facts/a.md", text: null }]);
    const many = await zipOf(Object.fromEntries(Array.from({ length: LIMITS.files + 1 }, (_, i) => [`facts/${i}.md`, ""])));
    await expect(readZip(many)).rejects.toMatchObject({ code: "import_too_large" });
  });
});

describe("import and export", () => {
  beforeEach(seedPeople);
  const preview = async (raw: BodyInit) => { const { body, code } = await call("previewImport", { raw }); expect(code).toBe("ok"); return importPreview.parse(body); };
  const choose = (seen: Preview, approve: boolean) => ({
    facts: seen.facts.filter((item) => item.state === "new" || item.state === "changed").map((item) => ({ ...item.file!, seen: item.seen, approve: approve && item.asksApproval })),
    documents: seen.documents.filter((item) => item.state === "new" || item.state === "changed").map((item) => ({ ...item.file!, seen: item.seen })),
  });
  const brain = async () => {
    const found: Record<string, string> = {};
    for await (const { path, text } of exportFiles(db)) found[path] = text;
    return found;
  };
  const wipe = () => db.batch([db.delete(facts), db.delete(documents)]);

  test("the whole sample brain comes back the same in an empty one", async () => {
    await loadSample(env, { timeZone: "America/New_York" }, new Date("2026-12-29T15:00:00Z"));
    // Features that say Live can be approved only by the person they name.
    await db.update(facts).set({ ownerId: sql`iif(type = 'feature', 'owner', 'editor')` });
    const before = await brain();
    expect(Object.keys(before)).toHaveLength(1 + 52 + 6);
    expect(before["facts/definition.won.md"]).toContain("owner: Dev Kowalczyk");
    const { body: file } = await call("exportBrain");
    // Importing a brain into itself has nothing to do.
    const same = await preview(file);
    expect(new Set([...same.facts, ...same.documents].map((item) => item.state))).toEqual(new Set(["same"]));
    await wipe();
    const seen = await preview(file);
    expect(seen.facts.map((item) => item.state)).toEqual(Array.from({ length: 52 }, () => "new"));
    expect(await all("select count(*) n from facts")).toEqual([{ n: 0 }]);
    const done = await call("importBrain", { body: choose(seen, true) });
    expect(done.body).toEqual({ facts: 52, approved: 49, documents: 6 });
    expect(await brain()).toEqual(before);
  });

  const targetFile = (key: string, value: string[]) => `---\nkey: ${key}\ntype: target\nstatus: approved\nvalue:\n${value.map((line) => `  ${line}`).join("\n")}\n---\nWhat we aim for.`;
  test("targets for a month, a quarter and exact days come back the same, and so does what stands beside the numbers", async () => {
    const now = new Date("2027-02-15T15:00:00Z");
    await loadSample(env, { timeZone: "America/New_York" }, now);
    const beside = async () => readTargets({ db, workspace: (await db.select().from(workspace))[0]!, now });
    await db.delete(facts);
    const DAYS = { from: "2027-01-01", to: "2027-03-31" };
    const targets = {
      "target.qualified_leads": { per_month: 45 }, "target.leads_quarter": { per_quarter: 700 }, "target.leads": { per_month: 250 }, "target.deals_created_value": { cents_per_quarter: 90_000_050 },
      "target.won_revenue_2027_01_01_to_2027_03_31": { cents_in_all: 40_000_000, ...DAYS }, "target.sessions": { in_all: 60_000, ...DAYS }, "target.demo_mood": { per_month: 7 },
    };
    await db.batch(Object.entries(targets).map(([key, valueJson]) => approved(key, `About ${key}.`, { ownerId: "owner", valueJson })) as never);
    const before = await brain(), shown = await beside();
    expect(shown.map(({ id, goal }) => [id, goal])).toEqual([["leads", 700], ["qualified_leads", 45], ["deals_created_value", 90_000_050], ["won_revenue", 40_000_000], ["sessions", 60_000]]);
    expect(shown.every(({ value }) => value !== null && value > 0)).toBe(true);
    const { body: file } = await call("exportBrain");
    expect((await preview(file)).facts.map(({ state, note }) => [state, note])).toEqual(Object.keys(targets).map(() => ["same", null]));
    await wipe();
    expect(await beside()).toEqual([]);
    const done = await call("importBrain", { body: choose(await preview(file), true) });
    expect(done.body).toEqual({ facts: 7, approved: 7, documents: 6 });
    expect(await brain()).toEqual(before);
    expect(await beside()).toEqual(shown);
  });

  test("a file from before targets had a length still comes in, and counts for each month", async () => {
    await loadSample(env, { timeZone: "America/New_York" }, new Date("2027-02-15T15:00:00Z"));
    await db.delete(facts);
    // Word for word as 0.1.1 wrote it.
    const old = "---\nkey: target.qualified_leads\ntype: target\nstatus: approved\nreview_by: 2027-06-01\nvalue:\n  per_month: 45\n---\nWe aim for 45 qualified leads each month.\n";
    expect(writeFact({ key: "target.qualified_leads", type: "target", status: "approved", owner: null, reviewBy: "2027-06-01", value: { per_month: 45 }, statement: "We aim for 45 qualified leads each month.", audience: "public", sayLine: null, confirmedOn: null })).toBe(old);
    const seen = await preview(await zipOf({ "facts/target.qualified_leads.md": old }));
    expect(seen.facts).toMatchObject([{ state: "new", note: null, asksApproval: true }]);
    expect((await call("importBrain", { body: choose(seen, true) })).body).toMatchObject({ facts: 1, approved: 1 });
    expect(await readTargets({ db, workspace: (await db.select().from(workspace))[0]!, now: new Date("2027-02-15T15:00:00Z") })).toMatchObject([{ id: "qualified_leads", goal: 45, period: { from: "2027-02-01", to: "2027-02-28" } }]);
  });

  test("a bad target in a file is refused, and one that no number goes with is marked, as in the form", async () => {
    const ends = (from: string, to: string) => ["in_all: 140", `from: ${from}`, `to: ${to}`];
    const seen = await preview(await zipOf({
      "facts/backwards.md": targetFile("target.leads", ends("2027-03-31", "2027-01-01")), "facts/no-such-day.md": targetFile("target.leads", ends("2027-02-30", "2027-03-31")),
      "facts/unit.md": targetFile("target.leads", ["cents_per_month: 4500"]), "facts/money.md": targetFile("target.won_revenue", ["per_month: 45"]), "facts/other-days.md": targetFile("target.leads_2027_01_01_to_2027_03_31", ends("2027-01-01", "2027-02-28")),
      "facts/mood.md": targetFile("target.demo_mood", ["per_month: 7"]), "facts/level.md": targetFile("target.open_pipeline", ["cents_per_month: 700"]).replace("status", "owner: Nobody Here\nstatus"),
    }));
    const said = (path: string) => { const { state, note } = seen.facts.find((one) => one.path === `facts/${path}.md`)!; return `${state}: ${note}`; };
    expect(said("backwards")).toMatch(/^refused: .*last day that isn't before/);
    expect(said("no-such-day")).toMatch(/^refused: .*first day/);
    expect(said("unit")).toMatch(/^refused: .*not an amount of money/);
    expect(said("money")).toMatch(/^refused: .*amount of money/);
    expect(said("other-days")).toMatch(/^refused: .*says how long it is for/);
    expect(said("mood")).toMatch(/^new: No number goes by this name\./);
    expect(said("level")).toMatch(/^new: Nobody here has the name of its owner.* can't show a target/);
    // Someone who skips the preview gets no further.
    const bad = { key: "target.leads", type: "target" as const, statement: "We aim high.", value: { cents_per_month: 4500 }, ownerId: null, reviewBy: null, audience: "public" as const, sayLine: null, seen: null, approve: true };
    expect((await call("importBrain", { body: { facts: [bad], documents: [] } })).code).not.toBe("ok");
    expect(await all("select count(*) n from facts where key = 'target.leads'")).toEqual([{ n: 0 }]);
  });

  test("a brain full of nasty text comes back the same", async () => {
    const texts = NASTY.map(cleanText).filter(Boolean);
    await db.batch(texts.map((text, i) => approved(`tone.n${i}`, text, { ownerId: "owner", valueJson: { name: text, list: [text, 1, true] } })) as never);
    await db.insert(documents).values(texts.slice(0, 20).map((text, i) => ({ id: `d${i}`, slug: `d-${i}`, title: text.replaceAll(/[\n\t]/g, " "), markdown: texts.slice(i).join("\n\n"), version: 3 })));
    const before = await brain();
    const { body: file } = await call("exportBrain");
    await wipe();
    await call("importBrain", { body: choose(await preview(file), true) });
    expect(await brain()).toEqual(before);
  });

  test("\"status: approved\" in a file is only a draft until a person ticks it, and each one they tick is logged", async () => {
    const file = await zipOf({ "facts/a.md": PLAN, "facts/b.md": "---\nkey: tone.x\ntype: tone\nstatus: approved\n---\nPlain.", "facts/c.md": "---\nkey: tone.y\ntype: tone\nstatus: approved\n---\nShort." });
    const seen = await preview(file);
    expect(seen.facts[0]).toMatchObject({ state: "new", asksApproval: true, note: expect.stringContaining("owner") });
    const chosen = choose(seen, false);
    expect((await call("importBrain", { body: chosen })).body).toEqual({ facts: 3, approved: 0, documents: 0 });
    expect(await all("select distinct status, approved_by from facts")).toEqual([{ status: "draft", approved_by: null }]);
    expect((await preview(file)).facts.map(({ state, note }) => [state, note])).toEqual(Array.from({ length: 3 }, () => ["same", "It is already waiting here as a draft."]));
    // Sent again, as after a lost answer.
    expect((await call("importBrain", { body: chosen })).code).toBe("import_stale");
    expect(await all("select count(*) n from facts")).toEqual([{ n: 3 }]);

    await db.delete(facts);
    chosen.facts.forEach((fact, i) => { fact.approve = i < 2; });
    expect((await call("importBrain", { as: "editor", body: chosen })).body).toEqual({ facts: 3, approved: 2, documents: 0 });
    expect(await all("select key, status, approved_by from facts order by key")).toEqual([
      { key: "definition.qualified_lead", status: "approved", approved_by: "editor" }, { key: "tone.x", status: "approved", approved_by: "editor" }, { key: "tone.y", status: "draft", approved_by: null }]);
    expect((await audit()).filter((line) => line.endsWith("editor")).sort()).toEqual(["brain.import editor", "fact.approve editor", "fact.approve editor"]);
    expect((await call("importBrain", { as: "reader", body: chosen })).code).toBe("no_access");
  });

  test("a preview tells new, changed, same and refused apart, and says why", async () => {
    await approved("tone.x", "Plain.", { reviewBy: null });
    await approved("tone.old", "Old words.", { reviewBy: null });
    await db.insert(documents).values({ id: "d", slug: "guide", title: "Guide", markdown: "One", version: 4 });
    const fact = (key: string, text: string) => `---\nkey: ${key}\ntype: tone\nstatus: approved\n---\n${text}`;
    const files = {
      "facts/x.md": fact("tone.x", "Plain."), "facts/old.md": fact("tone.old", "New words."), "facts/new.md": fact("tone.new", "Fresh."), "facts/twice.md": fact("tone.new", "Other."),
      "facts/bad.md": "hello", "documents/guide.md": "---\ntitle: Guide\nslug: guide\n---\nTwo", "facts/run.exe": "x", "../evil.md": "x", "facts/../../evil.md": "x", "/etc/passwd": "x", "facts\\evil.md": "x", "C:evil.md": "x",
      "facts/.DS_Store": "x", "__MACOSX/facts/._x.md": "x",
    };
    const seen = await preview(await zipOf(files));
    expect(seen.facts.map(({ path, state }) => [path, state])).toEqual([
      ["facts/x.md", "same"], ["facts/old.md", "changed"], ["facts/new.md", "new"], ["facts/twice.md", "refused"], ["facts/bad.md", "refused"],
      ["facts/run.exe", "refused"], ["../evil.md", "refused"], ["facts/../../evil.md", "refused"], ["/etc/passwd", "refused"], ["facts\\evil.md", "refused"], ["C:evil.md", "refused"]]);
    expect(seen.facts.every((item) => (item.state === "refused") === (item.file === null) && (item.state !== "refused" || !!item.note))).toBe(true);
    expect(seen.facts[1]).toMatchObject({ now: "Old words.", seen: "id-tone.old" });
    expect(seen.documents).toMatchObject([{ state: "changed", seen: 4 }]);
    await call("importBrain", { body: choose(seen, true) });
    expect(await all("select key, statement from facts where status = 'approved' order by key")).toEqual([{ key: "tone.new", statement: "Fresh." }, { key: "tone.old", statement: "New words." }, { key: "tone.x", statement: "Plain." }]);
    expect(await all("select version, markdown from documents where slug = 'guide' order by version")).toEqual([{ version: 4, markdown: "One" }, { version: 5, markdown: "Two" }]);
  });

  test("a folder zipped with its own name, and a single .md file, work too", async () => {
    expect((await preview(await zipOf({ "my brain/facts/a.md": PLAN, "my brain/README.md": "x" }))).facts).toMatchObject([{ path: "facts/a.md", state: "new" }]);
    expect((await preview(PLAN)).facts).toMatchObject([{ state: "new" }]);
    for (const [raw, code] of [[new Uint8Array(LIMITS.allBytes + 1), "import_too_large"], [await zipOf({ "README.md": "x" }), "import_empty"], [new Uint8Array([0x50, 0x4b, 1, 1, 1]), "import_unreadable"]] as const) expect((await call("previewImport", { raw })).code).toBe(code);
  });

  test("a thousand facts go in at once, inside D1's limits", async () => {
    const list = Array.from({ length: 1000 }, (_, i) => ({ key: `tone.n${i}`, type: "tone", statement: "word ".repeat(300), value: { n: i }, ownerId: "owner", reviewBy: null, seen: null, approve: true }));
    expect((await call("importBrain", { body: { facts: list, documents: [] } })).body).toEqual({ facts: 1000, approved: 1000, documents: 0 });
    expect(await all("select count(*) n from audit_events where action = 'fact.approve'")).toEqual([{ n: 1000 }]);
  });
});

test("documents keep every version, the second of two editors is told, and readers get the newest only", async () => {
  await seedPeople();
  const body = { slug: "guide", title: "Guide", markdown: "One\r\n", seen: null as number | null };
  expect((await call("saveDocument", { body })).body.version).toBe(1);
  expect((await call("saveDocument", { body })).body.version).toBe(1); // Sent twice.
  expect((await call("saveDocument", { body: { ...body, markdown: "Other" } })).code).toBe("document_exists");
  const both = await Promise.all((["owner", "editor"] as const).map((as) => call("saveDocument", { as, body: { ...body, seen: 1, markdown: `By ${as}` } })));
  expect(both.map(({ code }) => code).sort()).toEqual(["document_changed", "ok"]);
  const { body: now } = await call("document", { id: "guide" });
  expect(now).toMatchObject({ version: 2, versions: [{ version: 2 }, { version: 1, savedByName: "Maya Ortiz" }] });
  expect((await call("document", { id: "guide", query: "?version=1" })).body.markdown).toBe("One");
  expect((await call("document", { as: "reader", id: "guide", query: "?version=1" })).body).toMatchObject({ version: 2, versions: [{ version: 2 }] });
  expect((await call("document", { id: "none" })).code).toBe("not_found");
  expect((await call("saveDocument", { body: { ...body, slug: "../x" } })).code).toBe("bad_input");
});

test("whatever the Brain accepts for a definition, Numbers follows without falling back", async () => {
  await seedPeople();
  const values = {
    "definition.lead": { leave_out: "nothing" }, "definition.qualified_lead": { crm_field: "lifecycle_stage", equals: "sales_qualified" }, "definition.won": { crm_field: "deal_stage", equals: "closed won" },
    "definition.lost": { crm_field: "deal_stage", equals: "Closed lost" }, "definition.brand_search_terms": { contains: [" quillmere ", "quilmere"] },
  };
  for (const [key, value] of Object.entries(values)) expect((await call("saveFact", { body: { key, type: "definition", statement: "Ours.", value, ownerId: null, reviewBy: null, basedOn: null, seen: null, approve: true } })).code).toBe("ok");
  const before = await loadDefinitions({ db });
  expect(before.settings).toEqual({ countImports: true, brandTerms: ["quillmere", "quilmere"] });
  expect(Object.values(before.all).flatMap((one) => one.notes)).toEqual([]);
  // An edit through the Brain is a new version of the number. A review isn't.
  const [won] = await all<{ id: string }>("select id from facts where key = 'definition.won'");
  await call("saveFact", { body: { key: "definition.won", type: "definition", statement: "Paid.", value: values["definition.won"], ownerId: null, reviewBy: null, basedOn: won!.id, seen: won!.id, approve: true } });
  const after = await loadDefinitions({ db });
  expect(after.all.won_revenue.definition).toMatchObject({ version: before.all.won_revenue.definition.version + 1, text: "Paid." });
  expect(await all("select approved_at is not null as kept, status from facts where key = 'definition.won' order by status")).toEqual([{ kept: 1, status: "approved" }, { kept: 1, status: "retired" }]);
});
