import { env } from "cloudflare:workers";
import Papa from "papaparse";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { generateSample } from "../../sample/generate.ts";
import { COLD_KEY, COLD_SERIES } from "../../sample/people-lists.ts";
import { localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { EmailSeries } from "../core/api/outreach.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { campaigns, checkedLists, companies, deals, emailResults, meetings, optOuts, outputs, people, sources, user } from "../db/schema.ts";
import { campaignsRoutes } from "../campaigns/routes.ts";
import { listRoutes } from "../lists/routes.ts";
import { readCampaignReport } from "../metrics/index.ts";
import { getWorkspace } from "../core/settings.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { yourDataRoutes } from "../your-data/routes.ts";
import { HEADINGS } from "./file.ts";
import { eventOf } from "./results.ts";
import { outreachRoutes } from "./routes.ts";

const ZONE = "America/New_York", PATH = "/api/campaigns/c1/outreach";
const ask = async (method: string, path = PATH, body?: object | string, role: Role | null = "editor", more: object = {}) => {
  const file = typeof body === "string";
  const response = await request(method, path, role, { ...(body !== undefined && { body: file ? body : JSON.stringify(body) }), headers: { "content-type": file ? "application/octet-stream" : "application/json" } }, { ...env, ...more } as Env, [...outreachRoutes, ...listRoutes, ...campaignsRoutes, ...yourDataRoutes]);
  const text = await response.text();
  return { status: response.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
};
const hash = (email: string) => emailFingerprint(env.ENCRYPTION_SECRET, email);
const list = (csv: string) => ask("POST", "/api/campaigns/c1/list", csv);
const save = async (series: EmailSeries) => ask("PATCH", PATH, { seen: (await ask("GET")).body.saved?.mark ?? null, series });
const load = (csv: string) => ask("POST", `${PATH}/results`, csv);
const withText = (text: string, more: Partial<EmailSeries> = {}): EmailSeries => ({ ...COLD_SERIES, other: null, ...more, emails: [{ ...COLD_SERIES.emails[0]!, text: `${text}\n\n{{senderName}}\n{{postalAddress}}\n{{optOut}}` }, COLD_SERIES.emails[2]!] });
const code = async (name: "people" | "emails" = "people") => { const { status, body } = await ask("GET", `${PATH}/${name}`); return status === 200 ? "ok" : body.error.code; };
const PEOPLE = "Email,Name,Company,Job title\nida@tarn.example,Ida Moss,Tarn Clinic,Office manager\nlee@elm.example,Lee Park,Elm Clinic,Owner\n";

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `person-${role}`, name: "Maya", email: `${role}@quillmere.example`, role });
  await db.insert(campaigns).values({ id: "c1", name: "Clinics: Winter", channel: "Cold email", status: "planned", audience: "Office managers" });
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() });
  await db.insert(companies).values({ id: "tarn", sourceId: "crm", externalId: "1", name: "Tarn Clinic", domain: "tarn.example" });
  await db.insert(people).values({ id: "p1", sourceId: "crm", externalId: "1", companyId: "tarn", name: "Ida Moss", emailHash: await hash("ida@tarn.example") });
});

describe("there is no file", () => {
  test("without emails, without a list, or with one whose file is gone", async () => {
    expect(await code()).toBe("outreach_words");
    expect((await ask("GET")).body).toMatchObject({ saved: null, list: null, results: null, series: { who: "Office managers" } });
    expect((await save(COLD_SERIES)).status).toBe(200);
    expect([await code(), await code("emails")]).toEqual(["list_none", "list_none"]);
    await list(PEOPLE);
    expect([await code(), await code("emails")]).toEqual(["ok", "ok"]);
    await db.update(checkedLists).set({ expiresAt: new Date(Date.now() - 1) });
    expect([await code(), await code("emails")]).toEqual(["list_gone", "list_gone"]);
    // Seven days hold even if a file were ever kept for longer.
    await db.update(checkedLists).set({ expiresAt: new Date(Date.now() + 1e9), createdAt: new Date(Date.now() - 7 * 86_400_000 - 1_000) });
    expect(await code()).toBe("list_gone");
    await db.update(checkedLists).set({ createdAt: new Date(Date.now() - 7 * 86_400_000 + 60_000) });
    expect(await code()).toBe("ok");
    await db.update(checkedLists).set({ verdict: "stop" });
    expect(await code()).toBe("outreach_list_stop");
  });

  test("with a claim that has no source, in any of the emails", async () => {
    await list(PEOPLE);
    const claim = "Our customers cut overtime by 31 percent.";
    const { body } = await save(withText(`Hi {{firstName}},\n\n${claim}`));
    expect(body.checks.find((one: any) => one.id === "claims")).toMatchObject({ ok: false, items: [{ where: "Email 1", text: claim }] });
    expect([await code(), await code("emails")]).toEqual(["outreach_claims", "outreach_claims"]);
    // Typing it as the reason is no proof.
    await save(withText(`Hi {{firstName}},\n\n${claim}`, { whyNow: claim }));
    expect(await code()).toBe("outreach_claims");
    const inB = await save({ ...COLD_SERIES, other: { subject: "Hi", text: `${claim}\n\n{{postalAddress}}\n{{optOut}}` } });
    expect(inB.body.checks.find((one: any) => one.id === "claims").items[0].where).toBe("Email 1, version B");
    expect(await code()).toBe("outreach_claims");
  });

  test("without a postal address, a way to opt out, or with a place nobody fills", async () => {
    await list(PEOPLE);
    for (const [series, says] of [
      [{ ...COLD_SERIES, address: "" }, /postal address/], [{ ...COLD_SERIES, sender: " " }, /who the emails are from/],
      [{ ...COLD_SERIES, emails: COLD_SERIES.emails.map((one, i) => (i === 2 ? { ...one, text: one.text.replace("{{optOut}}", "") } : one)) }, /Email 3.*opt out/],
      [{ ...COLD_SERIES, emails: COLD_SERIES.emails.map((one, i) => (i === 1 ? { ...one, text: one.text.replace("{{postalAddress}}", "") } : one)) }, /Email 2.*address/],
      [withText("Hi {{first_name}}, is it you who finds the cover?"), /first_name.*no such column/], [withText("Hi, call me at [Your phone number]."), /phone number.*Fill in/], [withText("Hi {{firstName, is it you?"), /two braces/],
      [{ ...withText("Hi, is it you?"), emails: [{ ...COLD_SERIES.emails[0]!, subject: "" }, COLD_SERIES.emails[1]!] }, /subject/],
    ] as [EmailSeries, RegExp][]) {
      const { body } = await save(series), words = body.checks.find((one: any) => one.id === "words");
      expect(words.items.map((one: any) => `${one.where} ${one.text} ${one.why}`).join("\n")).toMatch(says);
      expect(await code()).toBe("outreach_words");
    }
  });

  test("with a sensitive topic, until someone signs off these very words", async () => {
    await list(PEOPLE);
    const { body } = await save(withText("Hi {{firstName}}, could we talk about what your lawyer said?"));
    expect(await code()).toBe("outreach_topics");
    expect((await ask("POST", `${PATH}/sign-off`, { mark: "old" })).body.error.code).toBe("outreach_changed");
    const signed = await ask("POST", `${PATH}/sign-off`, { mark: body.saved.mark });
    expect(signed.body.signedOff.by).toBe("Maya");
    expect(await code()).toBe("ok");
    expect((await ask("POST", `${PATH}/sign-off`, { mark: body.saved.mark })).status).toBe(200);
    await save(withText("Hi {{firstName}}, could we talk about what your lawyer said today?"));
    expect(await code()).toBe("outreach_topics");
    await save(COLD_SERIES);
    expect((await ask("POST", `${PATH}/sign-off`, { mark: (await ask("GET")).body.saved.mark })).body.error.code).toBe("outreach_nothing_to_sign");
  });
});

describe("the file", () => {
  const rowsOf = (text: string) => Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  test("leaves out whoever opted out, became a customer or was forgotten after the check", async () => {
    await save(COLD_SERIES);
    await list(`${PEOPLE}no@oak.example,No One,Oak,\nnew@birch.example,Ann Birch,Birch,\ngone@fir.example,Rowan Forgotten,Fir,\n${Array.from({ length: 6 }, (_, i) => `p${i}@ash${i}.example,Person ${i},Ash ${i},`).join("\n")}\nbroken,Bo Broken,Broken,\n`);
    const mails = async () => rowsOf((await ask("GET", `${PATH}/people`)).text).data.map((row) => row.email);
    expect(await mails()).toEqual(expect.arrayContaining(["ida@tarn.example", "no@oak.example", "new@birch.example", "gone@fir.example"]));
    expect(await mails()).not.toContain("broken");
    await db.insert(optOuts).values({ id: "o1", emailHash: await hash("no@oak.example"), origin: "results", optedOutAt: new Date() });
    await db.insert(companies).values({ id: "birch", sourceId: "crm", externalId: "2", name: "Birch", domain: "birch.example" });
    await db.insert(deals).values({ id: "d1", sourceId: "crm", externalId: "1", companyId: "birch", name: "Deal", stage: "Won", createdOn: new Date(), isOpen: false, isWon: true });
    await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "gone@fir.example")]));
    const left = await mails();
    expect(left).toHaveLength(8);
    for (const gone of ["no@oak.example", "new@birch.example", "gone@fir.example"]) expect(left).not.toContain(gone);
  });

  // From the help pages of Instantly and lemlist, read on 2027-01-02. docs/campaigns.md names them.
  test("follows the import rules of two common sending tools", async () => {
    await save(COLD_SERIES);
    await list(`Email,First name,Last name,Company,Job title\nida@tarn.example,=Ida,Moss,"{{x}} Tarn, ""Clinic""",+Manager\nlee@elm.example,,,,\n`);
    const response = await request("GET", `${PATH}/people`, "editor", {}, env, outreachRoutes), bytes = new Uint8Array(await response.arrayBuffer());
    // UTF-8 without a mark at the start, which some tools take for part of the first heading.
    expect(bytes[0]).toBe('"'.charCodeAt(0));
    expect(response.headers.get("content-disposition")).toContain("people.csv");
    const { data, meta, errors } = rowsOf(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    expect(errors).toEqual([]);
    expect(meta.fields).toEqual([...HEADINGS]);
    // Instantly: a heading is unique, at most 20 characters, and has no special characters. Both: an email column, and the names they know.
    expect(new Set(meta.fields).size).toBe(meta.fields!.length);
    for (const heading of meta.fields!) expect(heading).toMatch(/^[a-zA-Z]{1,20}$/);
    expect(meta.fields).toEqual(expect.arrayContaining(["email", "firstName", "lastName", "companyName", "jobTitle"]));
    expect(data).toMatchObject([{ email: "ida@tarn.example", firstName: "Ida", companyName: 'x Tarn, "Clinic"', jobTitle: "Manager", senderName: COLD_SERIES.sender, postalAddress: COLD_SERIES.address }, { firstName: "there", companyName: "your company" }]);
    for (const row of data) for (const value of Object.values(row)) expect(value).not.toMatch(/^[=+\-@'\s]|[{}]/);
    // Each place in the templates is a column, and written as both tools write it.
    const emails = (await ask("GET", `${PATH}/emails`)).text, places = [...emails.slice(emails.indexOf("===")).matchAll(/\{\{(.*?)\}\}/g)].map((match) => match[1]);
    expect(new Set(places)).toEqual(new Set(["firstName", "companyName", "senderName", "postalAddress", "optOut"]));
    for (const name of places) expect(meta.fields).toContain(name);
    expect(emails).toMatch(/Email 1, version A, day 1[\s\S]*Email 1, version B, day 1[\s\S]*Email 2, day 5, 4 days after[\s\S]*Email 3, day 12, 7 days after/);
  });

  test("puts each person in one version, the same one each time", async () => {
    await save(COLD_SERIES);
    await list(`Email\n${Array.from({ length: 200 }, (_, i) => `p${i}@ash${i}.example`).join("\n")}\n`);
    const text = (await ask("GET", `${PATH}/people`)).text, versions = rowsOf(text).data.map((row) => row.version);
    expect(versions.filter((one) => one === "A").length).toBeGreaterThan(70);
    expect(versions.filter((one) => one === "B").length).toBeGreaterThan(70);
    expect((await ask("GET", `${PATH}/people`)).text).toBe(text);
    await save({ ...COLD_SERIES, other: null });
    expect(new Set(rowsOf((await ask("GET", `${PATH}/people`)).text).data.map((row) => row.version))).toEqual(new Set(["A"]));
  });
});

describe("no code path can send", () => {
  const files = { ...import.meta.glob<string>("/src/{outreach,lists,campaigns,modules/campaigns}/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) };
  // src/write/hand-over.test.ts looks for a mail service in all of the code, its settings and its packages.
  test("nothing here makes a request or opens a mail program", () => {
    const ours = Object.entries(files).filter(([file]) => !file.includes(".test."));
    expect(ours.length).toBeGreaterThan(15);
    for (const [file, text] of ours) expect(text, file).not.toMatch(/\bfetch\(|sendBeacon|WebSocket|XMLHttpRequest|connectors\/send|postNote|mailto:|\bJOBS\b|\bSYNC\b/);
  });
  test("making the files and loading results uses no request, AI or queue", async () => {
    await list(PEOPLE);
    const out = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("a request left")), used: string[] = [];
    const watched = (name: string) => new Proxy({}, { get: (_, key) => { used.push(`${name}.${String(key)}`); throw new Error("used"); } });
    const none = Object.fromEntries(["JOBS", "SYNC", "BACKUP", "VECTORS"].map((name) => [name, watched(name)]));
    await ask("PATCH", PATH, { seen: null, series: COLD_SERIES }, "editor", none);
    for (const name of ["people", "emails"]) expect((await ask("GET", `${PATH}/${name}`, undefined, "editor", { ...none, AI: watched("AI") })).status).toBe(200);
    expect((await ask("POST", `${PATH}/results`, "Email,Status,Version\nida@tarn.example,replied,A\n", "editor", { ...none, AI: watched("AI") })).status).toBe(200);
    expect(out).not.toHaveBeenCalled();
    expect(used).toEqual([]);
    out.mockRestore();
  });
});

describe("results", () => {
  const FILE = "Email,Delivered,Bounced,Replied,Unsubscribed,Step,Version,Date\nIDA@tarn.example,yes,,2026-12-01,,1,A,2026-12-01\nlee@elm.example,1,0,0,1,1,B,2026-12-02\nbo@oak.example,,x,,,1,B,2026-12-02\nida@tarn.example,1,0,0,0,2,A,2026-12-05\n\nbroken,1,,,,1,A,\nann@fir.example,1,,,,9,A,\nann@fir.example,1,,,,1,,\n";
  test("a file loaded twice counts once, and whoever opted out is off the next list", async () => {
    await save(COLD_SERIES);
    const first = await load(FILE);
    expect(first.body).toEqual({ rows: 7, added: 6, known: 0, skipped: 3, optedOut: 1 });
    const seen = (await ask("GET")).body.results;
    expect(seen).toMatchObject({ emails: [{ step: 1, delivered: 2, bounced: 1, replied: 1, optedOut: 1 }, { step: 2, delivered: 1, bounced: 0, replied: 0, optedOut: 0 }], people: { delivered: 2, replied: 1, optedOut: 1, known: 1, met: 0, deals: 0 } });
    expect(seen.test.versions).toEqual([{ name: "A", delivered: 1, replied: 1 }, { name: "B", delivered: 1, replied: 0 }]);
    expect((await load(FILE)).body).toEqual({ rows: 7, added: 0, known: 6, skipped: 3, optedOut: 1 });
    expect((await ask("GET")).body.results).toEqual(seen);
    expect(await db.select().from(emailResults)).toHaveLength(6);
    expect(await db.select().from(optOuts)).toHaveLength(1);
    // Only a fingerprint is kept, and nobody new is in the contacts.
    expect(JSON.stringify(await db.select().from(emailResults))).not.toContain("@");
    expect(await db.select().from(people)).toHaveLength(1);
    expect((await list(PEOPLE)).body.out).toMatchObject([{ id: "opted_out", count: 1 }]);
    const names = (await ask("GET", `${PATH}/people`)).text;
    expect(names).toContain("ida@tarn.example");
    expect(names).not.toContain("lee@elm.example");
  });

  test("the report goes on from a reply to meetings and deals, and only to later ones", async () => {
    await save({ ...COLD_SERIES, other: null });
    await load("Email,Status,Date\nida@tarn.example,Replied,2026-12-10\nlee@elm.example,Replied,2026-12-10\n");
    const made = (id: string, day: string, more: object = {}) => ({ id, sourceId: "crm", externalId: id, companyId: "tarn", name: id, stage: "New", createdOn: new Date(`${day}T15:00:00Z`), isOpen: true, isWon: false, amount: 50_000, ...more });
    await db.insert(deals).values([made("before", "2026-12-01"), made("after", "2026-12-12"), made("euro", "2026-12-13", { currency: "EUR" }), made("gone", "2026-12-13", { deletedAt: new Date() })]);
    await db.insert(meetings).values([{ id: "m0", sourceId: "crm", externalId: "m0", startsAt: new Date("2026-12-01T15:00:00Z"), title: "Early", guestsHashJson: [await hash("ida@tarn.example")] }]);
    expect((await ask("GET")).body.results.people).toEqual({ delivered: 2, replied: 2, optedOut: 0, known: 1, met: 0, deals: 2, amount: 50_000 });
    await db.insert(meetings).values({ id: "m1", sourceId: "crm", externalId: "m1", startsAt: new Date("2026-12-11T15:00:00Z"), title: "Call", guestsHashJson: [await hash("ida@tarn.example")] });
    const { results } = (await ask("GET")).body;
    expect(results.people.met).toBe(1);
    expect(results.notes.join(" ")).toMatch(/1 person who replied isn't.*1 deal is in another currency/);
    const report = await readCampaignReport({ db, workspace: await getWorkspace(db), now: new Date() }, "c1", true);
    expect(report.more).toMatchObject([{ id: "emails", rows: [{ id: "delivered", value: 2 }, { id: "replied", value: 2 }, { id: "opted_out", value: 0 }, { id: "met", value: 1 }, { id: "deals", value: 2 }, { id: "amount", value: 50_000, unit: "money" }] }]);
  });

  test("a file that can't be used says what it needs", async () => {
    expect((await load("Email,Status\na@b.example,sent\n")).body.error.code).toBe("results_no_series");
    await save(COLD_SERIES);
    expect((await load("Email,Status\na@b.example,sent\n")).body.error.code).toBe("results_no_version");
    expect((await load("Email,Name\na@b.example,Ann\n")).body.error.code).toBe("results_no_event");
    expect((await load("Email,Status,Version\na@b.example,opened,A\n")).body.error.code).toBe("results_nothing");
    expect((await load("Name,Status\nAnn,sent\n")).body.error.code).toBe("list_no_email");
    await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "a@b.example")]));
    expect((await load("Email,Status,Version\na@b.example,sent,A\n")).body.error.code).toBe("results_nothing");
    expect(await db.select().from(emailResults)).toEqual([]);
  });

  test("the words of a tool", () => {
    for (const [text, event] of [["Email sent", "delivered"], ["emails_sent", "delivered"], ["Delivered", "delivered"], ["hard bounce", "bounced"], ["Undelivered", "bounced"], ["Not delivered", "bounced"], ["replied", "replied"], ["emailsReplied", "replied"], ["Interested", "replied"], ["Unsubscribed", "opted_out"], ["opted out", "opted_out"], ["No reply", null], ["Not sent", null], ["Opened", null], ["", null]] as const) expect(eventOf(text), text).toBe(event);
  });

  test("the sample's campaign matches the answer key", async () => {
    const now = new Date();
    await loadSample(env, { timeZone: ZONE }, now);
    const { body } = await ask("GET", "/api/campaigns/smp_campaign_7/outreach");
    expect(body.results.emails).toEqual(COLD_KEY.emails);
    expect(body.results.people).toMatchObject(COLD_KEY.people);
    expect(body.results.test.versions).toEqual([{ name: "A", ...COLD_KEY.versions[0] }, { name: "B", ...COLD_KEY.versions[1] }]);
    expect(body.results.test.title).toMatch(/^Too early/);
    // Its words are fine, so only the list is missing.
    expect(body.checks.map((one: any) => [one.id, one.ok, one.items])).toEqual([["list", false, []], ["words", true, []], ["claims", true, []], ["topics", true, []]]);
    const { deals: all, people: everyone, emailResults: rows } = generateSample(localDay(now, ZONE), ZONE), first = everyone.find((one) => one.email === rows[0]!.email)!;
    const since = all.filter((deal) => deal.companyId === first.companyId && localDay(deal.createdOn, ZONE) >= rows[1]!.happenedOn!);
    expect(since.length).toBeGreaterThan(0);
    expect(body.results.people.deals).toBe(since.length);
    expect(body.results.people.amount).toBe(since.reduce((sum, deal) => sum + deal.amount!, 0));
  });
});

describe("writing with AI", () => {
  const model = (email: string) => {
    const sent: any[] = [];
    return { sent, AI: { run: async (_: string, body: any) => { sent.push(body); return { choices: [{ message: { content: JSON.stringify({ title: "x", sections: [{ heading: "Subject lines", text: "- Sick calls\n- Six o'clock\n- Early calls" }, { heading: "Email", text: email }, { heading: "Nudge", text: "One more thought for you." }] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }; } } };
  };
  const TEXT = `Hi [First name],\n\n${"who picks up the phone at [Company] when someone is sick at six? ".repeat(9).trim()}\n\n[Your name]`;
  test("uses the recipe for cold emails, tells it the place in the series, and saves nothing", async () => {
    const { AI, sent } = model(TEXT);
    const { status, body } = await ask("POST", `${PATH}/write`, { series: COLD_SERIES, step: 3, version: "A" }, "editor", { AI });
    expect(status).toBe(200);
    expect(body.subject).toBe("Sick calls");
    expect(body.text).toMatch(/^Hi \{\{firstName\}\},[\s\S]*\{\{companyName\}\}[\s\S]*\{\{senderName\}\}\n\n\{\{postalAddress\}\}\n\{\{optOut\}\}$/);
    const told = JSON.stringify(sent[0]);
    expect(told).toMatch(/email 3 of 3 to the same person/);
    expect(told).toContain("say goodbye politely");
    expect(told).toContain("writing down for a week");
    expect(told).not.toContain("second version");
    expect(await db.select().from(outputs)).toEqual([]);
    const other = model(TEXT);
    await ask("POST", `${PATH}/write`, { series: COLD_SERIES, step: 1, version: "B" }, "editor", { AI: other.AI });
    expect(JSON.stringify(other.sent[0])).toContain("second version");
  });
  test("is refused without AI, and for an email that isn't there", async () => {
    expect((await ask("POST", `${PATH}/write`, { series: COLD_SERIES, step: 1, version: "A" }, "editor", { AI: undefined })).body.error.code).toBe("ai_off");
    expect((await ask("POST", `${PATH}/write`, { series: COLD_SERIES, step: 4, version: "A" }, "editor", model(TEXT))).status).toBe(400);
  });
});

test("two people can't overwrite each other, and the same save twice is fine", async () => {
  const first = await ask("PATCH", PATH, { seen: null, series: COLD_SERIES });
  expect((await ask("PATCH", PATH, { seen: null, series: COLD_SERIES })).status).toBe(200);
  expect((await ask("PATCH", PATH, { seen: null, series: { ...COLD_SERIES, who: "Others" } })).body.error.code).toBe("outreach_changed");
  expect((await ask("PATCH", PATH, { seen: first.body.saved.mark, series: { ...COLD_SERIES, who: "Others" } })).body.series.who).toBe("Others");
  expect((await ask("PATCH", PATH, { seen: null, series: { ...COLD_SERIES, emails: [COLD_SERIES.emails[0]] } })).status).toBe(400);
  await db.update(campaigns).set({ channel: "Email" });
  for (const path of [PATH, `${PATH}/people`]) expect((await ask("GET", path)).body.error.code).toBe("outreach_wrong_channel");
  await ask("DELETE", "/api/campaigns/c1");
  expect(await db.select().from(outputs).where(eq(outputs.subjectRef, "c1"))).toEqual([]);
});

test("only owners and editors get in", async () => {
  await save(COLD_SERIES);
  await list(PEOPLE);
  const calls: [string, string, (object | string)?][] = [["GET", PATH], ["PATCH", PATH, { seen: null, series: COLD_SERIES }], ["POST", `${PATH}/write`, { series: COLD_SERIES, step: 1, version: "A" }], ["POST", `${PATH}/sign-off`, { mark: "x" }], ["GET", `${PATH}/people`], ["GET", `${PATH}/emails`], ["POST", `${PATH}/results`, "Email,Status,Version\na@b.example,sent,A\n"]];
  for (const role of ROLES_AND_NOBODY) for (const [method, path, body] of calls) {
    const { status } = await ask(method, path, body, role);
    if (role === "owner" || role === "editor") expect([401, 403], `${role} ${method} ${path}`).not.toContain(status);
    else expect(status, `${role} ${method} ${path}`).toBe(role === null ? 401 : 403);
  }
});

test("someone who is forgotten leaves the results too", async () => {
  await save({ ...COLD_SERIES, other: null });
  await load("Email,Status\nida@tarn.example,replied\nlee@elm.example,unsubscribed\n");
  const { body, status } = await ask("POST", "/api/your-data/forget", { email: "lee@elm.example", name: "", picked: [], confirm: "forget" }, "owner");
  expect([status, body?.error]).toEqual([200, undefined]);
  expect((await db.select().from(emailResults)).map((row) => row.emailHash)).toEqual([await hash("ida@tarn.example")]);
  // A file with them in it brings them back to no place.
  await load("Email,Status\nida@tarn.example,replied\nlee@elm.example,unsubscribed\n");
  expect(await db.select().from(emailResults)).toHaveLength(1);
});
