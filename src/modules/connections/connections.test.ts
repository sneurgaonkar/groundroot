import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { WANTED } from "../../connectors/attio/fields.ts";
import { WANTED as IN_PIPEDRIVE } from "../../connectors/pipedrive/fields.ts";
import { sealSettings, TOOLS } from "../../connectors/index.ts";
import { openDb } from "../../db/index.ts";
import { jobs, sources, syncRuns } from "../../db/schema.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";
import { missingHelp } from "./ways.ts";
import { KEY_HOME, readsSheets } from "./words.ts";

const db = openDb(env);
const NOW = new Date("2027-03-01T15:00:00Z");
const read = async () => output.parse(await job.read({ db, env, now: NOW, workspace: { timeZone: "America/New_York" } as never, role: "editor" }));
const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => ({ id, kind, route: "direct" as const, label: "HubSpot", status: "connected" as const, allowedActions: [], createdAt: new Date(0), ...more });

test("a new install lists every tool, how to connect it, and nothing as connected", async () => {
  await db.insert(sources).values(source("smp_source", "sample", { route: "sample" }));
  const { tools } = await read();
  // Uploaded calls are nothing to connect. They show here once there are some.
  expect(tools.map((tool) => tool.kind)).toEqual(Object.keys(TOOLS).filter((kind) => kind !== "call_files"));
  expect(tools.every((tool) => tool.connection === null)).toBe(true);
  expect(tools[0]!.routes.map((way) => way.route)).toEqual(["direct", "csv"]);
  // The steps ask for reading and nothing else.
  const scopes = tools[0]!.routes[0]!.needsKey!.steps.join(" ").match(/crm\.[\w.]+\w/g)!;
  expect(scopes).toHaveLength(4);
  expect(scopes.every((scope) => scope.endsWith(".read"))).toBe(true);
});

test("every tool that takes only files can read a Google Sheet too, with the steps to share it", async () => {
  const { tools } = await read();
  const sheets = tools.filter(readsSheets);
  expect(sheets.map((tool) => tool.kind)).toEqual(Object.values(TOOLS).filter((tool) => tool.sheet).map((tool) => tool.kind));
  for (const { kind, routes } of sheets) {
    expect(routes.map((way) => way.route)).toEqual(["csv", "direct"]);
    expect(routes[1]!.needsKey!.letIn!.steps.join(" ")).toContain("choose Viewer");
    expect(routes[1]!.access.wider).toContain("every spreadsheet that is shared");
    expect(KEY_HOME[kind]).toContain("Google Cloud");
  }
});

test("uploaded calls show once there are some, so that they can be deleted", async () => {
  await db.insert(sources).values(source("s1", "call_files", { route: "csv" }));
  expect((await read()).tools.find((tool) => tool.kind === "call_files")).toMatchObject({ routes: [], uploads: [], connection: { state: "connected", late: false } });
});

test("a stopped tool says why, how late it is and what is missing, and never shows its key", async () => {
  const late = new Date(NOW.getTime() - 27 * 60 * 60_000);
  await db.insert(sources).values(source("s1", "hubspot", { status: "needs_attention", lastOkAt: late, secretEncrypted: await sealSettings(env, "s1", { key: "very-secret" }) }));
  await db.insert(jobs).values({ id: "j", name: "sync:s1", lastErrorCode: "no_access" });
  await db.insert(syncRuns).values([
    { id: "r1", sourceId: "s1", started: new Date(1), status: "ok" },
    { id: "r2", sourceId: "s1", started: new Date(2), finished: new Date(3), status: "partial", rowsIn: 40, rowsSkipped: 2, errorPlain: "Deals didn't come in." },
  ]);
  const page = await read();
  expect(page.tools[0]!.connection).toMatchObject({
    state: "needs_attention", late: true, problem: { what: "Your role doesn't allow that." }, sync: { id: "r2", status: "partial", missing: "Deals didn't come in.", rowsSkipped: 2 },
  });
  expect(JSON.stringify(page)).not.toContain("very-secret");
});

test("a key with fewer rights: what is missing because of it, and which boxes to tick", async () => {
  const shown = async () => (await read()).tools[0]!.connection!;
  await db.insert(sources).values(source("s1", "hubspot", { missingRights: ["owners", "activity_email", "something_newer"], activityKinds: ["email", "call"] }));
  const { state, problem, missing, activity } = await shown();
  expect([state, problem]).toEqual(["connected", null]);
  expect(missing).toMatchObject({ stillWorks: expect.stringContaining("Companies, contacts and deals come in"), what: ["Owners. Your deals show no owner.", "Emails. You picked them, but none come in."] });
  expect(missing!.steps[1]).toContain("tick crm.objects.owners.read and sales-email-read. Then");
  expect(activity!.filter((one) => one.chosen).map((one) => one.label)).toEqual(["Emails", "Calls"]);
  // A file has no key, so none of this is said about it.
  await db.update(sources).set({ route: "csv" });
  expect(await shown()).toMatchObject({ missing: null, activity: null });
  await db.update(sources).set({ route: "direct", missingRights: null, activityKinds: null });
  expect(await shown()).toMatchObject({ missing: null, activity: expect.arrayContaining([{ kind: "note", label: "Notes", chosen: false, text: false }, { kind: "task", label: "Tasks", chosen: false, text: null }]) });
  // The records come in, and only what was written in them doesn't.
  await db.update(sources).set({ missingRights: ["text_note", "text_email"], activityKinds: ["note", "note_text", "email", "email_text", "call"] });
  const texts = await shown();
  expect(texts.missing!.what).toEqual(["What was written in notes. The notes themselves come in.", "What was written in emails. The emails themselves come in."]);
  expect(texts.missing!.steps[1]).toContain("tick crm.objects.contacts.read and sales-email-read. Then");
  expect(texts.activity!.map((one) => [one.kind, one.text])).toEqual([["email", true], ["call", false], ["meeting", false], ["note", true], ["task", null]]);
});

test("a Salesforce user with fewer permissions: what is missing because of it, and where to tick", async () => {
  const shown = async () => (await read()).tools.find(({ kind }) => kind === "salesforce")!.connection!;
  await db.insert(sources).values(source("s1", "salesforce", { missingRights: ["owners", "activity_call", "something_newer"], activityKinds: ["call"] }));
  const { missing, activity } = await shown();
  expect(missing).toMatchObject({ title: "The Salesforce user can't read everything", what: [expect.stringContaining("Owners"), expect.stringContaining("Calls")] });
  expect(missing!.steps.join(" ")).toMatch(/View All Users.*Access Activities/);
  expect(JSON.stringify(missing)).not.toContain("HubSpot");
  // No notes, and nothing that was written.
  expect(activity).toEqual([["email", "Emails"], ["call", "Calls"], ["meeting", "Meetings"], ["task", "Tasks"]].map(([kind, label]) => ({ kind, label, chosen: kind === "call", text: null })));
  await db.update(sources).set({ missingRights: [] });
  expect((await shown()).missing).toBeNull();
});

test("Attio: what a token may not read and what the company has no place for, each with what to do", async () => {
  const shown = async () => (await read()).tools.find(({ kind }) => kind === "attio")!.connection!;
  await db.insert(sources).values(source("s1", "attio", { missingRights: ["pipelines", "deals", "people_qualified", "deals_closeDate", "people_source", "stages_lost", "owners", "activity_task", "something_newer"], activityKinds: ["task"] }));
  const { missing, activity } = await shown();
  expect(missing!.what).toEqual([expect.stringContaining("Deals. They are switched off"), expect.stringContaining("The day someone was qualified"), expect.stringContaining("The close date of deals"), expect.stringContaining("The source of people"), expect.stringContaining("A stage for deals you lost"), expect.stringContaining("Owners"), expect.stringContaining("Tasks")]);
  expect(missing!.steps).toEqual([
    expect.stringContaining("Set User management and Tasks to Read"), expect.stringContaining("switches Deals on"), expect.stringContaining("Objects and Deals. Under Attributes, add Close date (type Date)."), expect.stringContaining("Objects and People. Under Attributes, add Qualified on (type Date) and Lead source (type Select)."), expect.stringContaining("the words Won and Lost"), "Come back here and press Sync now.",
  ]);
  expect(activity!.map(({ kind, chosen, text }) => [kind, chosen, text])).toEqual([["call", false, null], ["meeting", false, null], ["task", true, null]]);
  await db.update(sources).set({ missingRights: ["something_newer"] });
  expect((await shown()).missing).toBeNull();
});
test("Pipedrive: what the user may not see and what the company has no field for, each with what to do", async () => {
  const shown = async () => (await read()).tools.find(({ kind }) => kind === "pipedrive")!.connection!;
  await db.insert(sources).values(source("s1", "pipedrive", { missingRights: ["owners", "deals_archived", "owners", "people_qualified", "people_source", "deals_source", "something_newer"], activityKinds: ["call"] }));
  const { missing, activity } = await shown();
  expect(missing!.what).toEqual([expect.stringContaining("owners of some deals"), expect.stringContaining("Deals in the archive"), expect.stringContaining("The day someone was qualified"), expect.stringContaining("The source of people"), expect.stringContaining("The source of deals")]);
  expect(missing!.steps).toEqual([
    expect.stringContaining("ticks See other users' data"), expect.stringContaining("check that you can see these"), expect.stringContaining("Data fields and Deal. Press + Custom field and add Deal source (type Single option)."), expect.stringContaining("Data fields and Person. Press + Custom field and add Qualified on (type Date) and Lead source (type Single option)."), "Come back here and press Sync now.",
  ]);
  expect(activity!.map(({ kind, chosen }) => [kind, chosen])).toEqual([["call", true], ["meeting", false], ["task", false]]);
  await db.update(sources).set({ missingRights: ["something_newer"] });
  expect((await shown()).missing).toBeNull();
});
/** No number is wrong without these, so a gap isn't a warning. The guides name them. */
const NICE_TO_HAVE = ["owner", "optedOut", "lostReason", "wonReason"];
test("Salesforce: a field that is hidden is named, with where to switch it on", () => {
  const help = missingHelp("salesforce", ["people_jobTitle", "deals_people", "something_newer"])!;
  expect(help.what).toEqual(["The titles of contacts or leads.", "The contacts on an opportunity, and their roles."]);
  expect(help.steps.join(" ")).toContain("tick Read for what is named: Contacts and Leads: Title; Opportunities and Contacts: Read and View All Records");
  expect(help.steps.join(" ")).not.toContain("System Permissions");
  expect(missingHelp("salesforce", ["something_newer"])).toBeNull();
  // A field that an owner picked has its own words on the card.
  for (const kind of ["hubspot", "salesforce", "attio", "pipedrive"] as const) expect(missingHelp(kind, ["picked_deals"])).toBeNull();
  expect(missingHelp("pipedrive", ["deals_people"])!.what).toEqual(["The people on a deal, where there is more than one."]);
});
test("what we tell people to name a field in Pipedrive is what we look for, and every gap has its words", () => {
  const all = ["people_source", "people_qualified", "people_campaign", "deals_source"], help = missingHelp("pipedrive", all)!;
  expect(all).toHaveLength(Object.keys(IN_PIPEDRIVE.persons).length + Object.keys(IN_PIPEDRIVE.deals).length - 1);
  expect(help.what).toHaveLength(all.length);
  const names = [...Object.values(IN_PIPEDRIVE.persons), ...Object.values(IN_PIPEDRIVE.deals)].filter((one) => one !== IN_PIPEDRIVE.deals.wonReason).map((one) => one.names[0]);
  const told = [...help.steps.join(" ").matchAll(/(?:add|,|and) ([A-Z][a-z ]+) \(type /g)].map(([, name]) => name!.toLowerCase());
  expect(told.toSorted()).toEqual(names.toSorted());
});
test("what we tell people to name an attribute in Attio is what we look for, and every gap has its words", () => {
  const all = Object.entries(WANTED).filter(([object]) => object !== "companies").flatMap(([object, fields]) => Object.keys(fields).filter((field) => !NICE_TO_HAVE.includes(field)).map((field) => `${object}_${field}`));
  expect(missingHelp("attio", all)!.what).toHaveLength(all.length);
  const told = missingHelp("attio", all)!.steps.join(" ").matchAll(/(?:add|,|and) ([A-Z][a-z ]+) \(type (\w+)\)/g);
  const names = Object.values(WANTED).flatMap((fields) => Object.values(fields).map((one: { names: readonly string[]; types: readonly string[] }) => one));
  const found = [...told].map(([, name, type]) => names.some((one) => one.names.includes(name!.toLowerCase()) && one.types.includes(type!.toLowerCase())));
  expect(found).toEqual(all.map(() => true));
});

test("every way with a key says what to do in steps, and links only to the tools' own pages", async () => {
  for (const { kind, title, routes } of (await read()).tools) {
    const help = routes.find((way) => way.route === "direct")?.needsKey;
    expect(Boolean(help), kind).toBe(TOOLS[kind].routes.includes("direct"));
    if (!help) continue;
    expect(help.steps.length, kind).toBeGreaterThan(2);
    for (const { url } of [...help.links, ...(help.letIn?.links ?? []), ...help.trouble.flatMap((one) => one.links)]) {
      expect(new URL(url).host, url).toMatch(/^(outlook\.office\.com|(support|learn)\.microsoft\.com|(dashboard|docs)\.stripe\.com|(developers|myaccount)\.google\.com|developers\.hubspot\.com|help\.salesforce\.com|attio\.com|support\.pipedrive\.com|(api|docs)\.slack\.(com|dev)|(console|docs)\.cloud\.google\.com|(analytics|search|support|calendar|ads|docs)\.google\.com|knowledge\.workspace\.google\.com|(app|docs|guide)\.fireflies\.ai|fathom\.video|developers\.fathom\.ai|(marketplace|developers)\.zoom\.us|docs\.granola\.ai|developers\.intercom\.com|support\.zendesk\.com|(app\.)?posthog\.com|(platform|developers)\.openai\.com|platform\.claude\.com|(console|docs)\.perplexity\.ai)$/);
    }
    // What Google adds later, each tool explains with its own name.
    if (kind === "google_analytics" || kind === "search_console" || kind === "google_calendar" || kind === "google_ads") expect(help.letIn!.steps.join(" ")).toContain(title.replace("Google ", ""));
  }
});

test("the second Google tool offers the first one's key, while that one works", async () => {
  const offered = async () => (await read()).tools.find((tool) => tool.kind === "search_console")!.routes[0]!.needsKey!.shared?.tool ?? null;
  expect(await offered()).toBeNull();
  await db.insert(sources).values(source("s1", "google_analytics"));
  expect(await offered()).toBe("Google Analytics");
  await db.update(sources).set({ status: "disconnected" });
  expect(await offered()).toBeNull();
});

test("Slack says that its notes have stopped, and never shows an old channel or its address", async () => {
  await db.insert(sources).values(source("s1", "slack", { status: "needs_attention", secretEncrypted: await sealSettings(env, "s1", { key: "very-secret", choice: { id: "C1", label: "#growth" } }) }));
  const shown = (await read()).tools.find((tool) => tool.kind === "slack")!.connection;
  expect(shown).toMatchObject({ state: "needs_attention", choice: null, problem: { what: expect.stringContaining("Slack") } });
  expect(JSON.stringify(shown)).not.toContain("very-secret");
});

test("Teams says what may have happened to its workflow, and never shows its address", async () => {
  await db.insert(sources).values(source("s1", "teams", { status: "needs_attention", secretEncrypted: await sealSettings(env, "s1", { key: "very-secret" }) }));
  const { tools } = await read();
  expect(tools.find((tool) => tool.kind === "teams")!.connection).toMatchObject({ state: "needs_attention", late: false, problem: { what: expect.stringContaining("Teams"), next: expect.stringContaining("Workflows") } });
  expect(JSON.stringify(tools)).not.toContain("very-secret");
});

test("Slack is never late", async () => {
  await db.insert(sources).values(source("s1", "slack"));
  expect((await read()).tools.find((tool) => tool.kind === "slack")!.connection).toMatchObject({ late: false });
});
