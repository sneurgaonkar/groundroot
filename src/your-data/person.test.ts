import { env } from "cloudflare:workers";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample, sampleRoutes } from "../../sample/index.ts";
import type { Answer } from "../ask/answer.ts";
import { saveAnswer, seal } from "../ask/saved.ts";
import { updateIndex } from "../ask/words.ts";
import { addSource as addCsvSource, streamOf } from "../connectors/csv/fixture.ts";
import { importUpload } from "../connectors/csv/import.ts";
import { find } from "../connectors/csv/store.ts";
import { guessMatch } from "../connectors/csv/table.ts";
import { takeUpload } from "../connectors/csv/upload.ts";
import { TOOLS } from "../connectors/tools.ts";
import type { TableObject, ToolKind } from "../connectors/types.ts";
import { decryptText, emailFingerprint, encryptText } from "../core/crypto.ts";
import { API } from "../core/contract.ts";
import { newId } from "../core/ids.ts";
import { crmText } from "../crm-text/store.ts";
import * as schema from "../db/schema.ts";
import { routineColumns } from "../automations/routine.ts";
import type { Routine } from "../core/api/routines.ts";
import { addWorkspace, allTables, as, db, fillEveryTable, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { activity as crmActivity, company, contact, deal, owner as crmOwner, pipeline } from "../sync/fake-connector.ts";
import { addSource, count, later, runOf, sync, TUESDAY } from "../sync/test-kit.ts";
import { countForgotten, isForgotten, leaveOutForgotten, recordPrint } from "./forgotten.ts";
import { goneOf, pointsTo } from "./person.ts";
import { yourDataRoutes } from "./routes.ts";
import { LIST_COLUMNS } from "../lists/check.ts";
import { readList, saveList } from "../lists/store.ts";
import { readPeople } from "../lists/table.ts";
import { everything, tableNames, whereIs } from "./test-kit.ts";

const EASTERN = "America/New_York";
const NAME = "Odalys Vantrell";
const EMAIL = "odalys@vantrell.example";
const LINE = "Honestly, we lost two days a week to the old spreadsheet and nobody noticed.";
const THEM = { email: EMAIL, name: "", picked: [] as string[] };

const lookUp = (who = THEM) => send("/api/your-data/look-up", who);
const forget = (who = THEM, using: Env = env) => send("/api/your-data/forget", { ...who, confirm: "forget" }, "owner", using);
async function send(path: string, body: object, role: "owner" | "editor" | "reader" | null = "owner", using: Env = env) {
  const response = await request("POST", path, role, { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, using, [...yourDataRoutes, ...sampleRoutes]);
  return { status: response.status, body: (await response.json()) as any };
}

async function addPerson(id: string, name: string | null, email: string | null, values: Partial<typeof schema.people.$inferInsert> = {}) {
  await db.insert(schema.people).values({
    id, sourceId: "s1", externalId: `ext-${id}`, name, ...values,
    ...(email && { emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, email), emailEncrypted: await encryptText(env.ENCRYPTION_SECRET, `person:${id}`, email) }),
  });
}

/** One person with a trace in every kind of place, beside others who must not change. */
async function addTraces() {
  const { ENCRYPTION_SECRET: secret } = env;
  await db.insert(schema.companies).values([{ id: "c1", sourceId: "s1", externalId: "co1", name: "Larkhollow Clinic" }, { id: "c2", sourceId: "s1", externalId: "co2", name: `${NAME} Consulting` }]);
  await addPerson("p1", NAME, EMAIL, { companyId: "c1" });
  await addPerson("p2", "Bram Tallowell", "bram@larkhollow.example", { companyId: "c1" });
  await db.insert(schema.leads).values([
    { id: "l1", sourceId: "s1", externalId: "ext-p1", companyId: "c1", createdOn: new Date("2027-01-05T03:12:45Z"), qualifiedOn: new Date("2027-01-06T19:00:01Z"), source: "LinkedIn" },
    { id: "l2", sourceId: "s1", externalId: "ext-p2", companyId: "c1", createdOn: new Date("2027-01-05T03:12:45Z"), source: "LinkedIn" },
  ]);
  await db.insert(schema.deals).values({ id: "d1", sourceId: "s1", externalId: "deal1", companyId: "c1", name: `Renewal, ${NAME}`, stage: "Demo", createdOn: new Date("2027-01-05T03:12:45Z"), isOpen: true, isWon: false });
  await env.FILES.put("calls/call1.txt", `${NAME}: ${LINE}`);
  await db.insert(schema.calls).values({ id: "call1", sourceId: "s1", externalId: "x1", companyId: "c1", title: `Intro with ${NAME}`, startedAt: TUESDAY, minutes: 30, consentConfirmed: true, fileKey: "calls/call1.txt" } as never);
  await db.insert(schema.utterances).values([
    { id: "u1-theirs", callId: "call1", position: 1, speakerRef: "p1", isCustomer: true, startSecond: 1, text: LINE },
    { id: "u2-theirs", callId: "call1", position: 2, speakerRef: NAME, isCustomer: true, startSecond: 9, text: "Not this quarter." },
    { id: "u3-others", callId: "call1", position: 3, speakerRef: "p2", isCustomer: true, startSecond: 12, text: `As ${NAME} said, it is slow.` },
    { id: "u4-others", callId: "call1", position: 4, speakerRef: "p2", isCustomer: true, startSecond: 15, text: "Not this quarter." },
  ] as never);
  await db.insert(schema.quotes).values([
    { id: "q1-theirs", utteranceId: "u1-theirs", topic: "objection", text: LINE },
    { id: "q2-others", utteranceId: "u4-others", topic: "timing", text: "Not this quarter." },
  ] as never);
  await db.insert(schema.meetings).values({ id: "m1", sourceId: "s1", externalId: "m1", companyId: "c1", startsAt: TUESDAY, title: `Demo for ${NAME}`, guestsHashJson: [await emailFingerprint(secret, EMAIL), await emailFingerprint(secret, "bram@larkhollow.example")] } as never);
  await db.insert(schema.facts).values([
    { id: "f1", key: "proof.odalys_vantrell", type: "proof", statement: `${NAME} is happy.`, status: "draft" },
    { id: "f2", key: "proof.time", type: "proof", statement: `One clinic said: "${LINE}"`, status: "draft" },
  ] as never);
  await db.insert(schema.outputs).values([
    { id: "o1", module: "ask", kind: "answer", subjectRef: "user:person-owner", bodyJson: { lines: [[{ kind: "quote", text: LINE, source: "s1" }]] }, sourcesJson: [], status: "draft" },
    { id: "o2", module: "ask", kind: "answer", subjectRef: "user:person-editor", bodyJson: { lines: [[{ kind: "text", text: `${NAME} is one of 3 leads.`, source: null }]] }, sourcesJson: [], status: "draft" },
    { id: "o3", module: "ask", kind: "answer", subjectRef: "user:person-editor", bodyJson: { lines: [[{ kind: "text", text: "12 leads last week.", source: null }]] }, sourcesJson: [], status: "draft" },
    // A meeting brief holds no names or words. It knows its guests and quotes by ID.
    { id: "m1-brief", module: "accounts", kind: "brief", subjectRef: "m1", bodyJson: { inputs: "x", words: null, ai: "off" }, sourcesJson: ["m1", "c1", "q1-theirs"], status: "draft" },
    { id: "m2-brief", module: "accounts", kind: "brief", subjectRef: "m2", bodyJson: { inputs: "x", words: null, ai: "off" }, sourcesJson: ["m2", "c1", "q2-others"], status: "draft" },
  ] as never);
  // Chats of two people on the team. Whoever typed the name, it goes.
  await db.insert(schema.user).values({ id: "chatter", name: "Someone", email: "someone@quillmere.example", role: "editor" });
  await db.insert(schema.chats).values({ id: "chat1", userId: "chatter", title: `What did ${NAME} say?`, lastAt: TUESDAY });
  const turn = (id: string, position: number, question: string, answerJson: object, lookups: object[] = []) => ({ id, chatId: "chat1", position, question, answerJson, lookedAtJson: { lookups, reading: null, sawCalls: true } });
  await db.insert(schema.chatTurns).values([
    turn("t1", 1, `What did ${NAME} say?`, { lines: [[{ kind: "quote", text: LINE, source: "s1" }]] }),
    turn("t2", 2, `Is ${EMAIL} a lead?`, { lines: [[{ kind: "text", text: `${NAME} is one of 3 leads.`, source: null }]] }, [{ kind: "company", text: NAME }]),
    turn("t3", 3, "How many leads last week?", { lines: [[{ kind: "text", text: "12 leads last week.", source: null }]] }),
  ] as never);
  await db.insert(schema.invites).values({ id: "i1", email: EMAIL, role: "reader", purpose: "invite", tokenHash: "h", expiresAt: later(3), createdBy: "x" } as never);
  await env.FILES.put("exports/old/file", "an export");
}

beforeEach(async () => {
  await freshInstall();
  await addWorkspace();
  await addSource("s1", { label: "Our CRM" });
});

test("shows what would go without changing anything, and then takes exactly that", async () => {
  await addTraces();
  await env.DB.prepare("INSERT INTO report_cache (id, report, built_at, body_json, created_at, updated_at) VALUES ('funnel', 'funnel', 1, '{}', 1, 1)").run();
  await updateIndex(env);
  expect((await whereIs([NAME])).length).toBeGreaterThan(8);
  const before = await everything();

  const seen = await lookUp();
  expect(seen.status).toBe(200);
  expect(() => API.lookUpPerson.returns.parse(seen.body)).not.toThrow();
  expect(seen.body.people).toEqual([{ id: "p1", name: NAME, company: "Larkhollow Clinic", source: "Our CRM", hasEmail: true, sure: true }]);
  expect(seen.body.names).toEqual([NAME]);
  expect(seen.body.counts).toMatchObject({ records: 1, leads: 1, meetings: 1, lines: 2, quotes: 1, answers: 3, uploads: 1 });
  expect((await everything()).filter(([place]) => !place.startsWith("DB attempts"))).toEqual(before);

  const done = await forget();
  expect(done).toEqual({ status: 200, body: { counts: seen.body.counts } });
  expect(await whereIs([NAME, "Vantrell", EMAIL, await emailFingerprint(env.ENCRYPTION_SECRET, EMAIL), "two days a week to the old", "u1-theirs", "ext-p1"])).toEqual([]);
  expect(await env.FILES.get("calls/call1.txt")).toBeNull();

  // The copies of reports were counted with them in it.
  expect(await env.DB.prepare("SELECT count(*) AS n FROM report_cache").first<number>("n")).toBe(0);
  // Others keep everything of theirs.
  const row = (table: string, id: string) => env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?1`).bind(id).first<any>();
  expect(await row("people", "p2")).toMatchObject({ name: "Bram Tallowell" });
  expect((await row("utterances", "u3-others")).text).toBe("As [removed] said, it is slow.");
  expect((await row("utterances", "u4-others")).text).toBe("Not this quarter.");
  expect((await row("quotes", "q2-others")).text).toBe("Not this quarter.");
  expect(JSON.parse((await row("meetings", "m1")).guests_hash_json)).toEqual([await emailFingerprint(env.ENCRYPTION_SECRET, "bram@larkhollow.example")]);
  expect([await row("outputs", "o1"), (await row("outputs", "o2")).body_json, (await row("outputs", "o3")).body_json]).toEqual([null, expect.stringContaining("[removed] is one of 3 leads."), expect.stringContaining("12 leads last week.")]);
  expect([await row("outputs", "m1-brief"), (await row("outputs", "m2-brief"))?.id]).toEqual([null, "m2-brief"]);
  // A turn that quotes them goes whole. In the others, only the name and the email do.
  expect((await env.DB.prepare("SELECT title FROM chats").first("title"))).toBe("What did [removed] say?");
  expect([await row("chat_turns", "t1"), await row("chat_turns", "t2"), (await row("chat_turns", "t3")).answer_json]).toMatchObject([
    null, { question: "Is [removed] a lead?", answer_json: expect.stringContaining("[removed] is one of 3 leads."), looked_at_json: expect.stringContaining('"text":"[removed]"') }, expect.stringContaining("12 leads last week."),
  ]);
  expect(await row("facts", "f1")).toBeNull();
  expect((await row("facts", "f2")).statement).toBe('One clinic said: "[removed]."');
  // The lead still counts, on the same day and channel, and leads nowhere.
  const lead = await row("leads", "l1");
  expect(lead).toMatchObject({ company_id: null, source: "LinkedIn", created_on: Date.parse("2027-01-04T05:00:00Z"), qualified_on: Date.parse("2027-01-06T05:00:00Z") });
  expect(lead.external_id).toMatch(/^removed-/);
  expect(await row("leads", "l2")).toMatchObject({ external_id: "ext-p2", company_id: "c1" });
  // The word search finds the others' lines and not theirs.
  expect((await env.SEARCH.prepare("SELECT ref FROM search_text WHERE kind = 'line' ORDER BY ref").all<any>()).results.map(({ ref }) => ref)).toEqual(["u3-others", "u4-others"]);
  await updateIndex(env);
  expect(await whereIs([NAME, "two days a week to the old"])).toEqual([]);
  // The log says who did it and when, and not to whom.
  expect(await env.DB.prepare("SELECT actor_id, target_id, result FROM audit_events WHERE action = 'person.forget'").first()).toEqual({ actor_id: "person-owner", target_id: null, result: "ok" });
});

test("their place in a deal, at an event, in email results and on the list of who wants no emails goes, and others keep theirs", async () => {
  await addTraces();
  const [hash, other] = await Promise.all([EMAIL, "bram@larkhollow.example"].map((email) => emailFingerprint(env.ENCRYPTION_SECRET, email)));
  await db.insert(schema.deals).values({ id: "d9", sourceId: "s1", externalId: "ext-d9", name: "New clinic", stage: "Demo", createdOn: new Date(), isOpen: true, isWon: false });
  await db.insert(schema.dealPeople).values([{ id: "dp1", dealId: "d9", personId: "p1", inCrm: true, crmRole: "Decision maker", role: "pays" }, { id: "dp2", dealId: "d9", personId: "p2", inCrm: true }]);
  await db.insert(schema.campaigns).values({ id: "k9", name: "Dinner", channel: "event", status: "ended" });
  const expiresAt = new Date(Date.now() + 86_400_000);
  // One of them isn't linked to the record, and is found by the email alone.
  await db.insert(schema.eventPeople).values([{ id: "e1", campaignId: "k9", emailHash: hash!, emailEncrypted: "x", came: true, expiresAt }, { id: "e2", campaignId: "k9", emailHash: other!, emailEncrypted: "x", personId: "p2", expiresAt }]);
  await db.insert(schema.emailResults).values([{ id: "r1", campaignId: "k9", emailHash: hash!, personId: "p1", step: 1, version: "A", event: "replied" }, { id: "r2", campaignId: "k9", emailHash: other!, step: 1, version: "A", event: "replied" }]);
  await db.insert(schema.optOuts).values([{ id: "x1", emailHash: hash!, origin: "person", optedOutAt: new Date() }, { id: "x2", emailHash: other!, origin: "person", optedOutAt: new Date() }]);
  await env.DB.prepare("UPDATE leads SET person_id = 'p1' WHERE id = 'l1'").run();

  await env.DB.prepare("UPDATE people SET job_title = 'Chief of splints' WHERE id = 'p1'").run();
  expect((await whereIs(["Chief of splints", "Decision maker"])).length).toBe(2);

  const seen = await lookUp();
  expect(seen.body.counts.records).toBe(4);
  expect((await forget()).body).toEqual({ counts: seen.body.counts });
  for (const [table, left] of [["deal_people", "dp2"], ["event_people", "e2"], ["email_results", "r2"], ["opt_outs", "x2"]]) {
    expect((await env.DB.prepare(`SELECT id FROM ${table}`).all<{ id: string }>()).results, table).toEqual([{ id: left }]);
  }
  expect(await env.DB.prepare("SELECT person_id FROM leads WHERE id = 'l1'").first("person_id")).toBeNull();
  expect(await whereIs(["Chief of splints", "Decision maker"])).toEqual([]);
});

test("a watched page that names them loses its saved text, its changes lose the name, and a page about them goes", async () => {
  await addPerson("p1", NAME, EMAIL);
  const page = (id: string, url: string) => ({ id, url, kind: "partner", title: "Team", lastHash: "h", lastState: "ok" as const, lastSeenAt: TUESDAY });
  await db.insert(schema.watchedPages).values([page("w1", "https://partner.example/team"), page("w2", "https://partner.example/prices"), page("w3", `https://partner.example/people/${NAME.toLowerCase().replaceAll(" ", "-")}`)]);
  await db.insert(schema.outputs).values({ id: "o1", module: "signals", kind: "page_change", subjectRef: "w1", bodyJson: { url: "https://partner.example/team", title: "Team", added: [`${NAME} joins the team`], removed: [], more: 0, summary: `${NAME} is new.` }, sourcesJson: [{ kind: "website", ref: "https://partner.example/team" }], status: "draft" });
  await env.FILES.put("watched/w1.txt", `Our team\n${NAME}, head of sales`);
  await env.FILES.put("watched/w2.txt", "From $9");
  await env.FILES.put("watched/w3.txt", NAME);
  const seen = await lookUp();
  expect(seen.body.counts).toMatchObject({ uploads: 2 });
  expect(await env.FILES.head("watched/w1.txt")).not.toBeNull();
  expect((await forget()).body).toEqual({ counts: seen.body.counts });
  expect(await whereIs([NAME, NAME.replace(" ", "-")])).toEqual([]);
  expect((await env.FILES.list({ prefix: "watched/" })).objects.map(({ key }) => key)).toEqual(["watched/w2.txt"]);
  expect((await db.select().from(schema.watchedPages)).map(({ id }) => id).sort()).toEqual(["w1", "w2"]);
  expect((await db.select().from(schema.outputs))[0]!.bodyJson).toMatchObject({ added: ["[removed] joins the team"] });
});

test("what the nightly look made of their words goes, also when somebody has decided, and what others said stays", async () => {
  await addTraces();
  const change = (id: string, line: string, status: "open" | "rejected") => ({ id, kind: "new" as const, changeJson: { key: `product.${id}`, type: "product", statement: "It is slow.", value: null }, evidenceJson: [{ line }], fingerprint: id, status });
  await db.insert(schema.proposedChanges).values([change("theirs", "u1-theirs", "open"), change("theirs2", "u2-theirs", "rejected"), change("others", "u4-others", "open")]);
  const asked = (id: string, line: string) => ({ id, kind: "current", question: "Which one is right?", optionAJson: { label: "It stays" }, optionBJson: { label: "It changed" }, evidenceJson: { about: `price.x:current:${id}`, facts: ["price.x"], items: [{ label: "A customer", line }] }, status: "open" as const });
  await db.insert(schema.decisions).values([asked("d-theirs", "u1-theirs"), asked("d-others", "u4-others")]);
  expect((await forget()).status).toBe(200);
  expect((await db.select().from(schema.proposedChanges)).map(({ id }) => id)).toEqual(["others"]);
  expect((await db.select().from(schema.decisions)).map(({ id }) => id)).toEqual(["d-others"]);
});

test("a name in any text column of any table goes, also in tables that don't exist yet", async () => {
  await freshInstall();
  await fillEveryTable(1);
  // Accounts, invites and connected assistants are the team's own. What a program says about itself is public. The audit log can't be changed, and holds only codes.
  const teams = new Set(["user", "account", "session", "verification", "oauth_clients", "oauth_consents", "oauth_tokens", "two_factor", "invites", "attempts", "workspace", "forgotten", "audit_events", "people", "jobs"]);
  const spots: string[] = [];
  for (const table of allTables) {
    const { name, columns, foreignKeys } = getTableConfig(table);
    if (teams.has(name)) continue;
    const links = new Set(foreignKeys.flatMap((key) => key.reference().columns.map((column) => column.name)));
    for (const column of columns) {
      if (column.name === "id" || column.name === "secret_encrypted" || column.name === "speaker_ref" /* that would make the words theirs */ || links.has(column.name) || column.getSQLType() !== "text" || column.enumValues?.length) continue;
      const value = column.dataType === "json" ? JSON.stringify({ deep: [{ text: `with ${NAME}.` }] }) : `with ${NAME}.`;
      await env.DB.prepare(`UPDATE "${name}" SET "${column.name}" = ?1`).bind(value).run();
      spots.push(`${name}.${column.name}`);
    }
  }
  await env.DB.prepare("CREATE TABLE later_table (id TEXT PRIMARY KEY, words TEXT)").run();
  await env.DB.prepare("INSERT INTO later_table VALUES ('t1', ?1)").bind(`with ${NAME}.`).run();
  expect(spots.length).toBeGreaterThan(50);

  expect((await forget({ email: "", name: NAME, picked: [] })).status).toBe(200);
  expect(await whereIs([NAME])).toEqual([]);
  // Rows lose the name, and stay.
  const empty = (await Promise.all((await tableNames(env.DB)).map(async (name) => [name, await count(`"${name}"`)] as const))).filter(([, n]) => n === 0).map(([name]) => name);
  expect(empty.sort()).toEqual(["activity_text", "deal_histories", "deal_steps", "documents", "fact_sources", "facts", "proposed_changes", "report_cache", "search_rows", "site_pages", "team_messages", "watched_pages"]); // what was written about them in the CRM, a fact with what was proposed for it, a document, a search, a watched page and a page of the own website whose short name or address is the person, the copies of reports, which are counted anew, and a sentence from the team chat about them
});

/** What was written in the CRM: by them, about them, and beside them. */
async function addTexts() {
  await env.DB.prepare("UPDATE sources SET activity_kinds = '[\"note\",\"note_text\"]' WHERE id = 's1'").run();
  await addSource("s2", { label: "Another CRM", activityKinds: ["note", "note_text"] });
  await db.insert(schema.activities).values([
    { id: "a1", sourceId: "s1", externalId: "note:1", kind: "note", happenedAt: TUESDAY, personId: "p1" }, { id: "a2", sourceId: "s1", externalId: "note:2", kind: "note", happenedAt: TUESDAY, personId: "p2" },
    { id: "a3", sourceId: "s2", externalId: "note:3", kind: "note", happenedAt: TUESDAY }, { id: "a4", sourceId: "s2", externalId: "note:4", kind: "note", happenedAt: TUESDAY },
  ]);
  await db.insert(schema.activityText).values([
    { id: "x1", activityId: "a1", text: "She dislikes the zebra plan.", expiresAt: later(90) }, { id: "x2", activityId: "a2", text: "The other contact was at the table too: giraffe.", expiresAt: later(90) },
    { id: "x3", activityId: "a3", text: `Met ${NAME} at the fair.`, expiresAt: later(90) }, { id: "x4", activityId: "a4", text: "A calm meeting about onboarding.", expiresAt: later(90) },
  ]);
  await db.insert(schema.syncCursors).values(["s1", "s2"].map((sourceId) => ({ id: `cursor-${sourceId}`, sourceId, object: "activity_note:text", position: "all" })));
  // An answer of a colleague that quotes a note without any name in it.
  await db.insert(schema.outputs).values({ id: "crm-answer", module: "ask", kind: "answer", subjectRef: "user:person-editor", bodyJson: { lines: [[{ kind: "quote", text: "giraffe", source: "s1" }]] }, sourcesJson: [{ id: "s1", kind: "quote", label: "Note", detail: null, link: null, crm: "s1:note_text" }], status: "draft" } as never);
  await crmText.tidy(env);
}

test("what was written in the CRM by them or about them goes, with its copies, and doesn't come back", async () => {
  await addTraces();
  await addTexts();
  const { counts } = (await lookUp()).body;
  expect((await everything()).filter(([place]) => place === "DB activity_text.text")).toHaveLength(4);
  expect((await forget()).body.counts).toEqual(counts);
  // Any text of a CRM that knows them may be about them, because only one contact is kept with each. The other CRM loses the one with the name.
  expect(await whereIs([NAME, "zebra", "giraffe", "crm-answer"])).toEqual([]);
  expect((await everything()).filter(([place]) => /activity_(text\.text|search\.body)/.test(place)).map(([, text]) => text)).toEqual(["A calm meeting about onboarding.", "A calm meeting about onboarding."]);
  // So the first CRM is read again, without theirs, and the text with the name stays away.
  expect((await db.select().from(schema.syncCursors)).map(({ sourceId }) => sourceId)).toEqual(["s2"]);
  expect(await isForgottenText("note:3")).toBe(true);
  // A second time changes nothing.
  const before = await everything();
  await forget();
  expect((await everything()).filter(([place]) => /activity_/.test(place))).toEqual(before.filter(([place]) => /activity_/.test(place)));
});
const isForgottenText = async (ref: string) => (await env.DB.prepare("SELECT count(*) AS n FROM forgotten WHERE fingerprint = ?1").bind(await recordPrint(env.ENCRYPTION_SECRET, "hubspot", "activity_text", ref)).first<number>("n")) === 1;

test("a daily number under their name loses it in both places, and keeps its value", async () => {
  await freshInstall();
  await fillEveryTable(1);
  const dimensions = { campaign: `Dinner with ${NAME}` };
  await env.DB.prepare("UPDATE daily_metrics SET dimensions_json = ?1, external_id = ?2, value = 7").bind(JSON.stringify(dimensions), JSON.stringify(["2027-01-05", "x", "sessions", ...Object.entries(dimensions).flat()])).run();
  expect((await forget({ email: "", name: NAME, picked: [] })).status).toBe(200);
  expect(await whereIs([NAME])).toEqual([]);
  expect((await env.DB.prepare("SELECT value FROM daily_metrics").all()).results).toEqual([{ value: 7 }]);
});

test("a row that names something of theirs is found wherever the ID stands", () => {
  const id = "k3v9q2m7x1c8b5n4";
  const gone = goneOf(new Set([id, "short"]));
  for (const text of [id, `/calls/a1#${id}`, `["other-id-1","${id}"]`, `${id}.`, `See ${id}`, `short and ${id}`, `${"a".repeat(64)}${id}`]) expect(pointsTo({ body: text }, gone), text).toBe(true);
  for (const text of ["", "k3v", `x${id}`, `${id}x`, "k3v9 is not it", "in short, no"]) expect(pointsTo({ body: text, other: null }, gone), text).toBe(false);
});

test("their name leaves topics, comments on drafts and a colleague's stories, and the rest of those stays", async () => {
  await addTraces();
  await db.insert(schema.user).values({ id: "u-writer", name: "Test writer", email: "writer@groundroot.example", role: "editor" });
  await db.insert(schema.topics).values({ id: "topic-1", title: `What ${NAME} asked about trades`, brief: `Ask ${NAME} first.`, status: "idea", origin: "person", fingerprint: "print-1" });
  await db.insert(schema.outputs).values({ id: "draft-1", module: "write", kind: "draft", bodyJson: {}, sourcesJson: {}, status: "draft" });
  await db.insert(schema.reviewComments).values({ id: "comment-1", outputId: "draft-1", textHash: "hash", pass: "buyer", grade: "must", quote: `As ${NAME} says, it works.`, note: "Says who?", status: "open" });
  await db.insert(schema.voiceProfiles).values({ id: "voice-1", userId: "u-writer", howJson: { about: "", how: "Short.", avoid: [] }, storiesJson: [{ title: "A call", text: `I called ${NAME} at six.` }], approvedAt: TUESDAY });
  expect((await forget()).status).toBe(200);
  const left = JSON.stringify([await db.select().from(schema.topics), await db.select().from(schema.reviewComments), await db.select().from(schema.voiceProfiles)]);
  expect(left).not.toContain("Vantrell");
  expect(left).toContain("asked about trades");
  expect(left).toContain("Says who?");
  expect(left).toContain("at six.");
});

test("the sample: forgetting a customer leaves the past numbers alone, and loading it again doesn't bring them back", async () => {
  const now = new Date();
  await loadSample(env, { timeZone: EASTERN }, now);
  await updateIndex(env, 50);
  const speaker = (await env.DB.prepare("SELECT speaker_ref AS id, p.name, p.email_encrypted AS sealed FROM utterances u JOIN people p ON p.id = u.speaker_ref WHERE is_customer = 1 GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1").first<any>())!;
  const email = await decryptText(env.ENCRYPTION_SECRET, `person:${speaker.id}`, speaker.sealed);
  const said = (await env.DB.prepare("SELECT text FROM utterances WHERE speaker_ref = ?1").bind(speaker.id).all<any>()).results.length;
  const numbers = () => Promise.all(["leads", "deals", "companies", "daily_metrics", "metric_snapshots"].map((table) => count(table)));
  const before = await numbers();
  const { body } = await forget({ email: email.toUpperCase(), name: "", picked: [] });
  expect(body.counts).toMatchObject({ records: 1, lines: said });
  const left = () => whereIs([speaker.name, email, speaker.id]);
  expect(await left()).toEqual([]);
  expect(await numbers()).toEqual(before);
  await env.DB.prepare("UPDATE sync_cursors SET position = 'old' WHERE id = 'smp_cursor'").run();
  expect((await send(API.loadSample.path, {})).status).toBe(200);
  expect((await env.DB.prepare("SELECT position FROM sync_cursors WHERE id = 'smp_cursor'").first<string>("position"))).not.toBe("old");
  expect(await left()).toEqual([]);
});

describe("what comes in afterwards", () => {
  const theirs = contact(1, { name: NAME, email: EMAIL });
  const script = { companies: [company(1), company(9, { name: `${NAME} LLC` })], contacts: [theirs, contact(2)], deals: [deal(1, { name: `For ${NAME}` }), deal(2)], counts: { contacts: 2 } };

  test("a sync leaves them out, by email and by the tool's own ID, whichever way the tool is connected", async () => {
    await sync(script);
    await forget();
    expect(await whereIs([NAME, EMAIL])).toEqual([]);
    const { runId, status, results } = await sync(script, { now: later(1) });
    expect(status).toBe("ok");
    expect(await whereIs([NAME, EMAIL])).toEqual([]);
    expect(await env.DB.prepare("SELECT name FROM companies WHERE external_id = 'c9'").first("name")).toBe("Name removed");
    expect(JSON.stringify(results)).not.toMatch(/vantrell/i);
    expect((await runOf(runId)).errorPlain).toBeNull();
    expect(await count("alerts", "kind = 'sync_gap' AND closed_at IS NULL")).toBe(0); // two at the tool, one here, and that is right
    expect([await count("people"), await count("leads", "external_id LIKE 'removed-%'"), await count("leads")]).toEqual([1, 1, 2]);

    // The other way to connect the same tool, and the same record with a new address.
    await env.DB.prepare("DELETE FROM sync_cursors").run();
    await addSource("s2", { route: "private_app" as never });
    await sync({ contacts: [contact(1, { name: NAME, email: "new@vantrell.example" }), contact(77, { name: "O. V.", email: ` ${EMAIL.toUpperCase()}`.trim() })] }, { id: "s2", now: later(1) });
    expect(await count("people", "source_id = 's2'")).toBe(0);
    expect(await count("leads", "source_id = 's2'")).toBe(0);
  });

  test("a merge at the tool, which gives a new ID, doesn't bring them back", async () => {
    await sync({ contacts: [contact(1, { externalId: "gone", email: EMAIL }), contact(2)] });
    expect((await forget()).status).toBe(200);
    // Merged into a contact with another email, so only the old ID tells.
    await sync({ contacts: [contact(2), contact(9, { name: NAME, email: "other@vantrell.example", mergedFrom: ["gone", "p8"] })] }, { now: later(1) });
    expect(await count("people")).toBe(1);
    // The lead they once were stays counted, without a name.
    expect([await count("leads", "external_id LIKE 'removed-%'"), await count("leads")]).toEqual([1, 2]);
  });

  test.each([1, 2, 3, 4])("a sync that is reading at that very moment doesn't bring them back (forgotten during contacts read %i)", async (nth) => {
    const many = { contacts: [contact(5), theirs, contact(2), contact(3)], pageSize: 1 };
    let forgotten = false;
    const { status } = await sync({ ...many, before: async (read) => { if (read.action === "contacts.page" && read.nth === nth) { forgotten = true; expect((await forget()).status).toBe(200); } } });
    expect([forgotten, status]).toEqual([true, "ok"]);
    expect(await whereIs([NAME, EMAIL])).toEqual([]);
    expect(await count("people")).toBe(3);
  });

  test("someone forgotten between the check and the save is taken out by the save itself", async () => {
    let batches = 0;
    const racing = { ...env, DB: new Proxy(env.DB, { get: (target, key) => {
      if (key !== "batch") return (Reflect.get(target, key) as (...args: unknown[]) => unknown).bind(target);
      return async (list: D1PreparedStatement[]) => {
        // The batch that saves contacts is the one with the guard in it, so it comes after the list was read.
        if (batches === 0 && (await count("sync_runs", "status = 'running'")) === 1 && list.length > 8) { batches++; await forget(); }
        return target.batch(list);
      };
    } }) } as Env;
    await sync({ contacts: [theirs, contact(2)] }, { using: racing });
    expect(batches).toBe(1);
    expect(await count("people")).toBe(1);
    expect(await whereIs([NAME, EMAIL])).toEqual([]);
  });

  async function upload(kind: ToolKind, object: TableObject, content: string, during?: () => Promise<unknown>) {
    const source = await addCsvSource(kind);
    const wanted = TOOLS[kind].uploads.find((one) => one.object === object)!;
    const fileId = newId();
    const taken = await takeUpload(env, source.id, fileId, wanted, streamOf(content));
    await during?.();
    const [workspace] = await db.select().from(schema.workspace);
    await importUpload(env, { id: source.id, kind }, { fileId, object, upload: wanted, match: guessMatch(wanted, taken.columns), workspace: workspace!, now: TUESDAY });
    return { source, fileId, taken };
  }
  const CONTACTS = `Record ID,First Name,Last Name,Email,Create Date\n9001,Odalys,Vantrell,${EMAIL},1/4/2027\n9002,Bram,Tallowell,bram@larkhollow.example,1/4/2027\n`;

  test("an upload leaves them out and says so, and its stored copy never holds them", async () => {
    await forget();
    const { source, fileId, taken } = await upload("hubspot", "contacts", CONTACTS);
    expect(JSON.stringify(taken)).not.toMatch(/vantrell/i);
    expect(await whereIs([EMAIL, "Vantrell"])).toEqual([]);
    expect((await find(env, source.id, fileId, "rejected"))!.rows).toEqual([{ ref: "Row 2", why: "This person asked to be forgotten, so the row was left out." }]);
    expect((await find(env, source.id, fileId, "page-0"))!.records).toHaveLength(1);
  });

  test("an upload that is already here loses them, before and after the import", async () => {
    const { source, fileId } = await upload("hubspot", "contacts", CONTACTS, async () => { expect((await forget()).body.counts.uploads).toBe(1); });
    expect(await whereIs([EMAIL, "Vantrell"])).toEqual([]);
    expect((await find(env, source.id, fileId, "page-0"))!.records).toHaveLength(1);
    await env.DB.prepare("DELETE FROM forgotten").run();
    await db.insert(schema.people).values({ id: "px", sourceId: "s1", externalId: "zz", name: "Bram Tallowell" });
    await forget({ email: "bram@larkhollow.example", name: "", picked: [] });
    expect(await whereIs(["bram@larkhollow.example"])).toEqual([]);
  });

  test("a list that was checked for a campaign loses their row, and the next one never takes them in", async () => {
    await db.insert(schema.user).values({ id: "lister", name: "Someone", email: "lister@quillmere.example", role: "editor" });
    await db.insert(schema.campaigns).values({ id: "k1", name: "Clinics", channel: "Email", status: "planned" });
    const list = async () => saveList(env, db, { id: "lister", ipHash: "x" }, "k1", await readPeople(streamOf(`Email,Name\n${EMAIL},Someone\nold@mail.example,${NAME}\nbram@larkhollow.example,Bram Tallowell\n`), LIST_COLUMNS), new Date());
    await list();
    expect((await whereIs(["old@mail.example"]))).toHaveLength(1);
    expect((await forget({ email: EMAIL, name: NAME, picked: [] })).body.counts.uploads).toBe(2);
    expect(await whereIs([EMAIL, "Vantrell", "old@mail.example"])).toEqual([]);
    expect((await readList(env, db, "k1", new Date()))!.file!.rows.map((row) => [row.n, row.out ?? null, row.cells.length])).toEqual([[2, "forgotten", 0], [3, "forgotten", 0], [4, null, 2]]);
    // By email now. A name alone is no proof, so the row with another email is someone else.
    expect((await list()).file.rows.map((row) => row.out ?? null)).toEqual(["forgotten", null, null]);
  });

  test("an email in another kind of file loses only the email", async () => {
    await forget();
    const { source, fileId } = await upload("hubspot", "deals", `Record ID,Deal Name,Deal Stage,Amount,Create Date,Contact\n1,Renewal,Demo,100,1/4/2027,${EMAIL}\n`);
    expect(await whereIs([EMAIL])).toEqual([]);
    expect((await find(env, source.id, fileId, "page-0"))!.records).toHaveLength(1);
  });

  test("the check that other ways in can use", async () => {
    await forget();
    expect([await isForgotten(env, ` ${EMAIL.toUpperCase()} `), await isForgotten(env, "bram@larkhollow.example")]).toEqual([true, false]);
    expect(await leaveOutForgotten(env, "zoom", [{ externalId: "1", email: EMAIL }, { externalId: "2", email: null }])).toEqual([{ externalId: "2", email: null }]);
  });

  test("an answer still open on a screen can't be saved any more", async () => {
    const answer: Answer = { question: "What did they say?", kind: "answer", lines: [[{ kind: "quote", text: LINE, source: null }]], sources: [], notes: [], table: null, next: null, askedAt: TUESDAY.toISOString(), sample: false };
    const sealed = await seal(env, "person-owner", answer, await countForgotten(env));
    await forget();
    await expect(saveAnswer(env, db, as("owner")!, "ip", sealed)).rejects.toMatchObject({ code: "answer_changed" });
  });
});

describe("who it is", () => {
  test("a record without an email is found by name and has to be picked", async () => {
    await addPerson("p1", NAME, null);
    await addPerson("p3", "vantrell, odalys", null);
    await addPerson("p4", "Odalys Vantrellis", null);
    const who = { email: "", name: NAME, picked: [] as string[] };
    const seen = await lookUp(who);
    expect(seen.body.people.map((one: any) => [one.id, one.sure, one.hasEmail])).toEqual([["p1", false, false], ["p3", false, false]]);
    expect(seen.body.counts.records).toBe(0);
    expect((await lookUp({ ...who, picked: ["p1", "p4"] })).body.counts.records).toBe(1); // p4 wasn't offered, so it can't be picked
    await forget({ ...who, picked: ["p1"] });
    expect((await env.DB.prepare("SELECT id FROM people ORDER BY id").all<any>()).results.map(({ id }) => id)).toEqual(["p3", "p4"]);
    // It has no email, so its record ID keeps it out.
    await sync({ contacts: [contact(1, { externalId: "ext-p1", name: NAME, email: null }), contact(2)] });
    expect(await count("people", "external_id = 'ext-p1'")).toBe(0);
  });

  test("someone who signs in is refused, by their own email and by a record that has it", async () => {
    await db.insert(schema.user).values({ id: "u1", name: "Maya", email: "maya@quillmere.example", role: "editor" } as never);
    await addPerson("p1", "Maya Ashdowne", "maya@quillmere.example");
    for (const who of [{ email: "Maya@Quillmere.example", name: "", picked: [] }, { email: "", name: "Maya Ashdowne", picked: ["p1"] }]) {
      for (const answer of [await lookUp(who), await forget(who)]) expect([answer.status, answer.body.error.code, answer.body.error.next]).toEqual([409, "person_is_member", expect.stringContaining("Open People")]);
    }
    expect([await count("people"), await count("forgotten"), await count("audit_events")]).toEqual([1, 0, 0]);
  });

  test("an unknown email is still kept out from now on, and doing it twice changes nothing", async () => {
    expect((await forget()).body.counts).toEqual({ records: 0, leads: 0, activities: 0, meetings: 0, lines: 0, quotes: 0, mentions: 0, answers: 0, uploads: 0 });
    await forget();
    expect(await count("forgotten")).toBe(1);
    expect(await whereIs([EMAIL])).toEqual([]);
  });

  test("only owners, only with the word typed, and not without limit", async () => {
    for (const role of ROLES_AND_NOBODY) {
      const status = role === "owner" ? 200 : role ? 403 : 401;
      expect((await send("/api/your-data/look-up", THEM, role)).status).toBe(status);
      expect((await send("/api/your-data/forget", { ...THEM, confirm: "forget" }, role)).status).toBe(status);
    }
    const refused = await send("/api/your-data/forget", { ...THEM, confirm: "yes" });
    expect([refused.status, refused.body.error.fields]).toEqual([400, { confirm: "Type the word forget." }]);
    expect((await send("/api/your-data/look-up", { email: "", name: " ", picked: [] })).body.error.fields).toEqual({ email: "Enter an email address, or a name if there is none." });
    let last = 200;
    for (let i = 0; i < 25; i++) last = (await forget()).status;
    expect(last).toBe(429);
  });
});

test("their activity goes, their name leaves other titles, and a colleague who owns deals loses the name there", async () => {
  const { ENCRYPTION_SECRET: secret } = env;
  await addPerson("p1", NAME, EMAIL);
  await addPerson("p2", "Bram Tallowell", "bram@larkhollow.example");
  const owner = (id: string, name: string, email: string) => emailFingerprint(secret, email).then((emailHash) => db.insert(schema.owners).values({ id, sourceId: "s1", externalId: `ext-${id}`, name, emailHash }));
  await owner("o1", "Wren Castellow", "wren@quillmere.example");
  await owner("o2", "Ada Birch", "ada@quillmere.example");
  await db.insert(schema.deals).values({ id: "d1", sourceId: "s1", externalId: "deal1", ownerId: "o1", ownerRef: "Wren Castellow", name: "Renewal", stage: "Demo", createdOn: TUESDAY, isOpen: true, isWon: false });
  await db.insert(schema.dealEvents).values({ id: "e1", sourceId: "s1", externalId: "e1", dealId: "d1", field: "owner", oldValue: "Ada Birch", newValue: "Wren Castellow", happenedAt: TUESDAY, origin: "crm" });
  const activity = (id: string, personId: string | null, subject: string | null) => ({ id, sourceId: "s1", externalId: id, kind: "email" as const, happenedAt: TUESDAY, ownerId: "o1", personId, subject });
  await db.insert(schema.activities).values([activity("a1", "p1", "Your trial"), activity("a2", "p2", `Lunch with ${NAME}`), activity("a3", "p2", "Your trial"), activity("a4", "p1", null)]);

  const seen = await lookUp();
  expect(seen.body.counts).toMatchObject({ records: 1, activities: 2, mentions: 1 });
  expect((await forget()).body.counts).toEqual(seen.body.counts);
  expect((await db.select().from(schema.activities).orderBy(schema.activities.id)).map(({ id, subject }) => [id, subject])).toEqual([["a2", "Lunch with [removed]"], ["a3", "Your trial"]]);

  // A colleague is no contact, only an owner. Their email is enough.
  const colleague = { email: "wren@quillmere.example", name: "", picked: [] };
  const theirs = await lookUp(colleague);
  expect(theirs.body.names).toEqual(["Wren Castellow"]);
  expect((await forget(colleague)).body.counts).toEqual(theirs.body.counts);
  expect(await whereIs(["Castellow", await emailFingerprint(secret, colleague.email)])).toEqual([]);
  expect(await db.select().from(schema.owners).orderBy(schema.owners.id)).toMatchObject([{ id: "o1", name: "Name removed", emailHash: null }, { id: "o2", name: "Ada Birch" }]);
  expect(await db.select().from(schema.activities)).toHaveLength(2);

  // The next sync brings all of it again, under the same IDs.
  const pipelines = [pipeline(1, ["Demo"])];
  await sync({
    pipelines, contacts: [contact(1, { externalId: "ext-p1", name: NAME, email: EMAIL }), contact(2, { externalId: "ext-p2", name: "Bram Tallowell", email: "bram@larkhollow.example" })],
    owners: [crmOwner(1, { externalId: "ext-o1", name: "Wren Castellow", email: "wren@quillmere.example" }), crmOwner(2, { externalId: "ext-o2", name: "Ada Birch" })],
    deals: [deal(1, { externalId: "deal1", ownerRef: null, ownerExternalId: "ext-o1", history: [{ field: "owner", value: null, ref: "ext-o2", happenedAt: "2027-01-04T15:00:00.000Z" }, { field: "owner", value: null, ref: "ext-o1", happenedAt: "2027-01-05T15:00:00.000Z" }] })],
    activity: [crmActivity(1, { externalId: "a1", contactExternalIds: ["ext-p1"] }), crmActivity(2, { externalId: "a2", contactExternalIds: ["ext-p2"], subject: `Lunch with ${NAME}` })],
  }, { now: later(1) });
  expect(await whereIs(["Castellow", "Vantrell", EMAIL, await emailFingerprint(secret, colleague.email)])).toEqual([]);
  expect(await db.select({ owner: schema.deals.ownerRef }).from(schema.deals)).toEqual([{ owner: "Name removed" }]);
});

test("if it stops anywhere partway, the same button finishes it, and nothing typed is logged", async () => {
  await addTraces();
  await updateIndex(env);
  const logged = vi.spyOn(console, "log");
  const errors = vi.spyOn(console, "error");
  let tries = 0;
  for (let allowed = 1; ; allowed += 2) {
    let left = allowed;
    const dying = { ...env, DB: new Proxy(env.DB, { get: (target, key) => {
      const own = (Reflect.get(target, key) as (...args: unknown[]) => unknown).bind(target);
      return key !== "batch" ? own : async (list: D1PreparedStatement[]) => { if (left-- <= 0) throw new Error(`lost ${EMAIL}`); return own(list); };
    } }) } as Env;
    const { status, body } = await forget(THEM, dying);
    await env.DB.prepare("DELETE FROM attempts").run();
    if (status === 200) break;
    tries++;
    expect(["forget_unfinished", "internal"]).toContain(body.error.code);
    expect(JSON.stringify(body)).not.toMatch(/vantrell/i);
  }
  expect(tries).toBeGreaterThan(2);
  expect(await whereIs([NAME, EMAIL, "two days a week to the old", "ext-p1"])).toEqual([]);
  expect(JSON.stringify([...logged.mock.calls, ...errors.mock.calls])).not.toMatch(/vantrell/i);
});

test("they are gone from routines too: the instruction, its versions, what it wrote and a note that waits", async () => {
  await addTraces();
  const routine = { title: "Weekly", instruction: `Write what ${NAME} said last week.`, when: "set_time", days: null, move: null, at: { weekdays: [1], clock: "09:00" }, tool: null, only: [], reads: ["quotes" as const], to: { to: "chat" as const }, names: true, limit: 0.5, anytime: false } satisfies Routine;
  await db.insert(schema.automations).values({ id: "r1", ...routineColumns(routine, "https://hub.example", "USD"), enabled: false });
  await db.insert(schema.automationVersions).values({ id: "v1", automationId: "r1", version: 1, bodyJson: { mode: "routine", ...routine } });
  const body = (text: string) => ({ kind: "answer", lines: [[{ kind: "text", text, source: null }]], sawCalls: true, looked: [], note: text });
  await db.insert(schema.outputs).values([["r-theirs", `${NAME} was unhappy.`], ["r-quote", LINE], ["r-others", "12 leads last week."]].map(([id, text]) => ({ id: id!, module: "automations", kind: "routine_result", subjectRef: "automation:r1", bodyJson: body(text!), sourcesJson: [], status: "draft" as const })));
  await db.insert(schema.notesWaiting).values({ id: "n1", automationId: "r1", eventKey: "set_time:x@0", targetKind: "channel", targetRef: "chat", text: `${NAME} was unhappy.`, dueAt: later(1), status: "waiting" });
  expect((await forget()).status).toBe(200);
  expect(await whereIs([NAME, LINE])).toEqual([]);
  expect((await db.select().from(schema.outputs)).filter(({ module }) => module === "automations").map(({ id }) => id)).toEqual(["r-theirs", "r-others"]); // the first one without the name
});
