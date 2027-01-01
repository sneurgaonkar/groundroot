import { env } from "cloudflare:workers";
import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { API } from "../core/contract.ts";
import { addDays, localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import { campaigns, changes, dailyMetrics, leads, meetings, people, sources, user } from "../db/schema.ts";
import { job } from "../modules/campaigns/job.ts";
import { output } from "../modules/campaigns/output.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { getWorkspace } from "../core/settings.ts";
import { PLACES, tagOf } from "./links.ts";
import { tagLink } from "./manage.ts";
import { campaignsRoutes } from "./routes.ts";

const ZONE = "America/New_York";
const today = () => localDay(new Date(), ZONE);
const PLAN = { name: "Clinics: Spring", goal: "40 demo requests", audience: "", channel: "LinkedIn", startsOn: null as string | null, endsOn: null as string | null, budget: 500_000, linkTag: "", ownerId: null as string | null };

async function send(method: string, path: string, body?: object, role: Role | null = "editor", using: Env = env) {
  const response = await request(method, path, role, { ...(body && { body: JSON.stringify(body) }), headers: { "content-type": "application/json" } }, using, campaignsRoutes);
  return { status: response.status, body: (await response.json()) as any };
}
const add = async (more: Partial<typeof PLAN> = {}) => (await send("POST", "/api/campaigns", { ...PLAN, ...more })).body.id as string;
const move = (id: string, to: string, on = today()) => send("POST", `/api/campaigns/${id}/status`, { to, on });
const row = async (id: string) => (await db.select().from(campaigns).where(eq(campaigns.id, id)))[0]!;
const audit = async () => (await env.DB.prepare("SELECT action FROM audit_events ORDER BY happened_at, rowid").all<{ action: string }>()).results.map((one) => one.action);
const page = async (role: Role = "editor") => output.parse(await job.read({ db, env, now: new Date(), workspace: await getWorkspace(db), role }));

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE });
  await db.insert(user).values([{ id: "person-owner", name: "Maya Ortiz", email: "maya@quillmere.example", role: "owner" }, { id: "person-editor", name: "Dev Kowalczyk", email: "dev@quillmere.example", role: "editor" }, { id: "person-reader", name: "Priya Nair", email: "priya@quillmere.example", role: "reader" }]);
});

describe("plans", () => {
  test("adding one saves the plan, makes a tag from its name and starts its launch list", async () => {
    const id = await add({ ownerId: "person-owner" });
    expect(await row(id)).toMatchObject({ name: "Clinics: Spring", status: "planned", linkTag: "clinics-spring", audience: null, budget: 500_000, currency: "USD", linksJson: [] });
    const { campaigns: [shown], people } = await page();
    expect(shown).toMatchObject({ owner: "Maya Ortiz", status: "planned" });
    expect(shown!.steps).toHaveLength(6);
    expect(people).toHaveLength(3);
    expect(await audit()).toEqual(["campaign.add"]);
    expect(await db.select().from(changes)).toEqual([]); // planning isn't something that happened to the numbers
  });

  test("bad input is explained at its field and saves nothing", async () => {
    const tries: [object, string][] = [
      [{ name: " " }, "name"], [{ channel: "Import" }, "channel"], [{ budget: -1 }, "budget"], [{ budget: 1.5 }, "budget"], [{ linkTag: "Spring 2027" }, "linkTag"], [{ linkTag: "a--b" }, "linkTag"],
      [{ name: "春" }, "linkTag"], [{ startsOn: "2027-03-05", endsOn: "2027-03-01" }, "endsOn"], [{ startsOn: "2027-02-30" }, "startsOn"],
    ];
    for (const [more, field] of tries) expect(Object.keys((await send("POST", "/api/campaigns", { ...PLAN, ...more })).body.error.fields ?? {}), JSON.stringify(more)).toEqual([field]);
    expect((await send("POST", "/api/campaigns", { ...PLAN, ownerId: "gone" })).body.error.code).toBe("campaign_owner");
    expect(await db.select().from(campaigns)).toEqual([]);
  });

  test("two campaigns can't share a tag, so pressing Add twice saves one", async () => {
    await add();
    expect((await send("POST", "/api/campaigns", PLAN)).body.error.code).toBe("campaign_tag_used");
    expect(await db.select().from(campaigns)).toHaveLength(1);
    // The sample's numbers never mix with real ones, so its tags are free to use.
    await db.insert(campaigns).values({ id: "smp_x", name: "Made up", channel: "Email", linkTag: "newsletter", status: "running" });
    expect((await send("POST", "/api/campaigns", { ...PLAN, name: "Newsletter" })).status).toBe(200);
  });

  test("an edit on top of someone else's is refused once, and saving again replaces it", async () => {
    const id = await add();
    const seen = (await page()).campaigns[0]!.version;
    expect((await send("PATCH", `/api/campaigns/${id}`, { ...PLAN, goal: "First", linkTag: "clinics-spring", seen })).status).toBe(200);
    expect((await send("PATCH", `/api/campaigns/${id}`, { ...PLAN, goal: "Second", linkTag: "clinics-spring", seen })).body.error.code).toBe("campaign_changed");
    expect((await row(id)).goal).toBe("First");
    // The same edit again, as after a lost answer, is fine.
    expect((await send("PATCH", `/api/campaigns/${id}`, { ...PLAN, goal: "First", linkTag: "clinics-spring", seen })).status).toBe(200);
    expect((await send("PATCH", `/api/campaigns/${id}`, { ...PLAN, goal: "Second", linkTag: "clinics-spring", seen: (await page()).campaigns[0]!.version })).status).toBe(200);
    expect(await audit()).toEqual(["campaign.add", "campaign.edit", "campaign.edit"]);
  });

  test("deleting keeps what happened in the log of changes", async () => {
    const id = await add();
    await move(id, "running");
    expect((await send("DELETE", `/api/campaigns/${id}`)).status).toBe(200);
    expect((await send("DELETE", `/api/campaigns/${id}`)).body.error.code).toBe("not_found");
    expect(await db.select().from(campaigns)).toEqual([]);
    expect(await db.select().from(changes)).toHaveLength(1);
  });
});

describe("the plan behind the report", () => {
  test("leads, other names and forms are saved, and an older page that doesn't know them changes nothing", async () => {
    const more = { plannedLeads: 40, matchRules: ["Q1 push", "q1-push", "Clinics West"], formIds: ["f1"] };
    const id = (await send("POST", "/api/campaigns", { ...PLAN, ...more })).body.id as string;
    expect(await row(id)).toMatchObject({ plannedLeads: 40, matchRules: ["q1-push", "Clinics West"], formIds: ["f1"] }); // One name, however it's written.
    const edit = async (change: object) => send("PATCH", `/api/campaigns/${id}`, { ...PLAN, linkTag: "clinics-spring", seen: (await row(id)).updatedAt.getTime(), ...change });
    expect((await edit({ goal: "Other" })).status).toBe(200);
    expect(await row(id)).toMatchObject({ goal: "Other", plannedLeads: 40, matchRules: ["q1-push", "Clinics West"], formIds: ["f1"] });
    expect((await edit({ goal: "Other", plannedLeads: null, matchRules: [], formIds: [] })).status).toBe(200);
    expect(await row(id)).toMatchObject({ plannedLeads: null, matchRules: [], formIds: [] });
    expect(await audit()).toEqual(["campaign.add", "campaign.edit", "campaign.edit"]);
  });

  test("one name can't stand for two campaigns", async () => {
    await add();
    const second = (names: string[]) => send("POST", "/api/campaigns", { ...PLAN, name: "Autumn", matchRules: names });
    expect((await second(["Clinics – SPRING"])).body.error.fields.matchRules).toBe('"Clinics – SPRING" already belongs to the campaign "Clinics: Spring".');
    expect((await second(["!!"])).body.error.fields).toHaveProperty("matchRules");
    expect((await second(["Autumn ads"])).status).toBe(200);
  });

  test("everyone signed in can open the report, and only owners and editors see who the contacts are", async () => {
    await db.insert(sources).values([{ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() }, { id: "cal", kind: "google_calendar", route: "direct", label: "Calendar", status: "connected", allowedActions: [], lastOkAt: new Date() }]);
    const id = await add(), key = { sourceId: "crm", externalId: "a" };
    await db.insert(people).values({ id: "a", ...key, name: "Sam Whitlow", emailHash: "h" });
    await db.insert(leads).values({ id: "a", ...key, campaign: "Clinics Spring", createdOn: new Date(Date.now() - 86_400_000) });
    await db.insert(meetings).values({ id: "m", sourceId: "cal", externalId: "m", startsAt: new Date(Date.now() - 9 * 86_400_000), title: "Someone else", guestsHashJson: [] });
    for (const role of ROLES_AND_NOBODY) {
      const { status, body } = await send("GET", `/api/campaigns/${id}/report`, undefined, role);
      expect(status, String(role)).toBe(role ? 200 : 401);
      if (role) expect(body.waiting.rows, role).toEqual([expect.objectContaining({ person: role === "reader" ? null : "Sam Whitlow" })]);
      if (role !== "owner" && role !== "editor") expect(JSON.stringify(body)).not.toContain("Whitlow");
    }
    expect((await send("GET", "/api/campaigns/gone/report")).status).toBe(404);
  });
});

describe("starting, pausing and ending", () => {
  test("pausing a campaign is found by what the weekly review reads: the week's changes of kind campaign, with a channel", async () => {
    const id = await add({ startsOn: addDays(today(), -30) });
    await move(id, "running", addDays(today(), -30));
    const paused = addDays(today(), -5);
    expect((await move(id, "paused", paused)).status).toBe(200);
    const week = { from: addDays(paused, -3), to: addDays(paused, 3) };
    expect(await db.select({ happenedOn: changes.happenedOn, kind: changes.kind, title: changes.title, channel: changes.channel, origin: changes.origin }).from(changes)
      .where(and(eq(changes.kind, "campaign"), isNotNull(changes.channel), gte(changes.happenedOn, week.from), lte(changes.happenedOn, week.to))))
      .toEqual([{ happenedOn: paused, kind: "campaign", title: '"Clinics: Spring" was paused', channel: "LinkedIn", origin: "manual" }]);
  });

  test("each step is noted once, with its day, and asking twice notes nothing more", async () => {
    const id = await add();
    const [a, b, c, d] = [-9, -6, -4, 0].map((back) => addDays(today(), back)) as [string, string, string, string];
    for (const [to, on] of [["running", a], ["paused", b], ["paused", b], ["running", c], ["ended", d], ["ended", d]] as const) expect((await move(id, to, on)).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: "ended", startsOn: a, endsOn: d });
    expect((await db.select().from(changes).orderBy(changes.happenedOn)).map(({ happenedOn, title }) => [happenedOn, title.replace('"Clinics: Spring" ', "")])).toEqual([[a, "started"], [b, "was paused"], [c, "was started again"], [d, "ended"]]);
    await move(id, "running");
    expect(await row(id)).toMatchObject({ status: "running", endsOn: null });
  });

  test("two people pausing at once leave one note, and a failure in between leaves none", async () => {
    const id = await add();
    await move(id, "running");
    const both = await Promise.all([move(id, "paused"), move(id, "paused")]);
    expect(both.map((one) => one.status)).toEqual([200, 200]);
    expect(await db.select().from(changes)).toHaveLength(2);
    const failing = { ...env, DB: new Proxy(env.DB, { get: (real, key) => key === "batch" ? (list: D1PreparedStatement[]) => real.batch([...list, real.prepare("INSERT INTO sources (id) VALUES ('x')")]) : (Reflect.get(real, key) as (...args: unknown[]) => unknown).bind(real) }) } as Env;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await send("POST", `/api/campaigns/${id}/status`, { to: "ended", on: today() }, "editor", failing)).status).toBe(500);
    expect((await row(id)).status).toBe("paused");
    expect(await db.select().from(changes)).toHaveLength(2);
  });

  test("days in the future or before the start, and steps that make no sense, are refused", async () => {
    const id = await add();
    expect((await move(id, "running", addDays(today(), 1))).body.error.fields).toHaveProperty("on");
    expect((await move(id, "paused")).body.error.code).toBe("campaign_moved");
    await move(id, "running", addDays(today(), -3));
    expect((await move(id, "ended", addDays(today(), -4))).body.error.fields).toHaveProperty("on");
  });

  test("a note about the sample's campaign goes when the sample goes", async () => {
    await db.insert(campaigns).values({ id: "smp_campaign_9", name: "Made up", channel: "Email", status: "running", startsOn: "2026-01-01" });
    await move("smp_campaign_9", "paused");
    expect((await db.select().from(changes))[0]!.id).toMatch(/^smp_/);
  });
});

describe("the launch list", () => {
  test("people add, tick and remove, and doing it twice changes nothing more", async () => {
    const id = await add();
    const post = (text: string | null) => send("POST", `/api/campaigns/${id}/steps`, { text });
    await post("Book the room");
    await post("Book the room");
    await post(null);
    let list = (await row(id)).checklistJson!;
    expect(list).toHaveLength(7);
    const last = list.at(-1)!;
    await send("PATCH", `/api/campaigns/${id}/steps/${last.id}`, { done: true });
    await send("PATCH", `/api/campaigns/${id}/steps/${last.id}`, { done: true });
    list = (await row(id)).checklistJson!;
    expect(list.filter((step) => step.done)).toEqual([{ ...last, done: true }]);
    for (let i = 0; i < 2; i++) expect((await send("DELETE", `/api/campaigns/${id}/steps/${last.id}`)).status).toBe(200);
    expect((await row(id)).checklistJson).toHaveLength(6);
    expect((await send("PATCH", `/api/campaigns/${id}/steps/${last.id}`, { done: true })).body.error.code).toBe("not_found");
    expect(await audit()).toEqual(["campaign.add", "campaign.checklist", "campaign.checklist", "campaign.checklist"]);
  });

  test("two people ticking at once both count", async () => {
    const id = await add();
    const list = (await row(id)).checklistJson!;
    const all = await Promise.all(list.slice(0, 3).map((step) => send("PATCH", `/api/campaigns/${id}/steps/${step.id}`, { done: true })));
    expect(all.map((one) => one.status)).toEqual([200, 200, 200]);
    expect((await row(id)).checklistJson!.filter((step) => step.done)).toHaveLength(3);
  });

  test("it can't grow without end", async () => {
    const id = await add();
    await db.update(campaigns).set({ checklistJson: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, text: `Step ${i}`, done: false })) });
    expect((await send("POST", `/api/campaigns/${id}/steps`, { text: "One more" })).body.error.code).toBe("campaign_full");
  });
});

describe("tagged links", () => {
  test.each([
    ["https://quillmere.example/demo", "https://quillmere.example/demo?utm_source=linkedin&utm_medium=paid-social&utm_campaign=spring"],
    ["quillmere.example", "https://quillmere.example/?utm_source=linkedin&utm_medium=paid-social&utm_campaign=spring"],
    ["https://quillmere.example/demo?plan=a%20b&x=1+2#form", "https://quillmere.example/demo?plan=a%20b&x=1+2&utm_source=linkedin&utm_medium=paid-social&utm_campaign=spring#form"],
    ["https://quillmere.example/?UTM_Source=old&utm_medium=x&utm_campaign=y&utm_content=blue", "https://quillmere.example/?utm_content=blue&utm_source=linkedin&utm_medium=paid-social&utm_campaign=spring"],
    ["http://quillmere.example", null], ["javascript:alert(1)", null], ["https://10.0.0.1/", null], ["https://localhost/", null], ["not an address", null],
  ])("%s", (typed, made) => expect(tagLink(typed, "linkedin_ad", "spring")).toBe(made));

  test("every place has small letters without spaces, and paid ones are read as paid by Google Analytics and HubSpot", () => {
    for (const { source, medium } of Object.values(PLACES)) expect(`${source}|${medium}`).toMatch(/^[a-z]+\|[a-z-]+$/);
    // Google's own rule for a paid medium, from its help page "Default channel group".
    for (const [name, { medium }] of Object.entries(PLACES)) expect(/^(.*cp.*|ppc|retargeting|paid.*)$/.test(medium), name).toBe(name.endsWith("_ad"));
    expect(tagOf("  Été: Clinics & Spring 2027! ")).toBe("ete-clinics-spring-2027");
  });

  test("a link is saved once, can be removed, and holds the tag in place", async () => {
    const id = await add();
    const link = () => send("POST", `/api/campaigns/${id}/links`, { address: "https://quillmere.example/demo", place: "email" });
    expect((await link()).body.url).toBe("https://quillmere.example/demo?utm_source=newsletter&utm_medium=email&utm_campaign=clinics-spring");
    await link();
    const saved = await row(id);
    expect(saved.linksJson).toEqual([{ id: expect.any(String), label: "Email or newsletter", url: expect.stringContaining("clinics-spring") }]);
    const edit = { ...PLAN, linkTag: "other", seen: saved.updatedAt.getTime() };
    expect((await send("PATCH", `/api/campaigns/${id}`, edit)).body.error.fields.linkTag).toContain("clinics-spring");
    await send("DELETE", `/api/campaigns/${id}/links/${saved.linksJson![0]!.id}`);
    expect((await send("PATCH", `/api/campaigns/${id}`, { ...edit, seen: (await row(id)).updatedAt.getTime() })).status).toBe(200);
    expect((await send("POST", `/api/campaigns/${id}/links`, { address: "ftp://x", place: "email" })).body.error.fields).toHaveProperty("address");
  });
});

describe("changes noted by hand", () => {
  const NOTE = { kind: "website", title: "New price page went live", happenedOn: "2026-12-01", channel: null };
  test("a change is saved once and can be removed, but one from a tool can't", async () => {
    const [first, second] = [await send("POST", "/api/changes", NOTE), await send("POST", "/api/changes", NOTE)];
    expect(second.body).toEqual(first.body);
    await db.insert(changes).values({ id: "tool", happenedOn: "2026-12-02", kind: "import", title: "300 contacts were imported", origin: "crm" });
    expect((await page("reader")).changes.map((one) => [one.title, one.byHand])).toEqual([["300 contacts were imported", false], ["New price page went live", true]]);
    expect((await send("DELETE", "/api/changes/tool")).body.error.code).toBe("change_not_yours");
    for (let i = 0; i < 2; i++) expect((await send("DELETE", `/api/changes/${first.body.id}`)).status).toBe(200);
    expect((await db.select().from(changes)).map((one) => one.id)).toEqual(["tool"]);
    expect(await audit()).toEqual(["change.log", "change.remove"]);
  });
  test("a day in the future is refused", async () => {
    expect((await send("POST", "/api/changes", { ...NOTE, happenedOn: addDays(today(), 1) })).body.error.fields).toHaveProperty("happenedOn");
  });
});

describe("what an ad tool runs without a plan here", () => {
  beforeEach(async () => {
    await db.insert(sources).values([{ id: "ads", kind: "ad_spend", route: "csv", label: "Ad spend", status: "connected", allowedActions: [], lastOkAt: new Date() }, { id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() }]);
    await db.insert(dailyMetrics).values([-20, -10, -2].map((back) => ({ id: `d${back}`, sourceId: "ads", externalId: `d${back}`, day: addDays(today(), back), source: "linkedin_ads", metric: "ad_spend", dimensionsJson: { campaign: "Clinics West", currency: "USD" }, value: 10_000, isFinal: true })));
  });
  test("shows up with what it spent, and one press gives it a plan from its first day, once", async () => {
    expect((await page()).unplanned).toEqual([{ label: "Clinics West", platform: "linkedin_ads", channel: "LinkedIn", spend: 30_000, currency: "USD", firstDay: addDays(today(), -20) }]);
    const adopt = () => send("POST", "/api/campaigns/adopt", { label: "Clinics West", platform: "linkedin_ads" });
    const [first, second] = [await adopt(), await adopt()];
    expect(second.body.id).toBe(first.body.id);
    expect(await row(first.body.id)).toMatchObject({ name: "Clinics West", channel: "LinkedIn", linkTag: "clinics-west", status: "running", startsOn: addDays(today(), -20) });
    expect(await db.select().from(changes)).toEqual([]);
    const now = await page();
    expect(now.unplanned).toEqual([]);
    expect(now.campaigns[0]!.result.spend).toBe(30_000);
    expect(await audit()).toEqual(["campaign.add"]);
    expect((await send("POST", "/api/campaigns/adopt", { label: "Made up", platform: "x" })).body.error.code).toBe("campaign_not_running");
  });
  test("leads join by the tag, and the cost per qualified lead follows", async () => {
    await send("POST", "/api/campaigns/adopt", { label: "Clinics West", platform: "linkedin_ads" });
    await db.insert(leads).values([0, 1, 2, 3].map((n) => ({ id: `l${n}`, sourceId: "crm", externalId: `l${n}`, createdOn: new Date(Date.now() - 5 * 86_400_000), qualifiedOn: n < 2 ? new Date(Date.now() - 86_400_000) : null, source: "LinkedIn", campaign: n === 3 ? "something-else" : "clinics-west" })));
    expect((await page("reader")).campaigns[0]!.result).toMatchObject({ leads: 3, qualified: 2, spend: 30_000, costPerQualified: 15_000 });
  });
});

test("readers and strangers change nothing on any of these addresses, and an editor who lost the role is stopped too", async () => {
  const id = await add();
  const before = await page();
  for (const key of ["addCampaign", "editCampaign", "moveCampaign", "deleteCampaign", "addStep", "tickStep", "removeStep", "addLink", "removeLink", "adoptCampaign", "logChange", "removeChange"] as const) {
    const { method, path } = API[key];
    for (const role of ROLES_AND_NOBODY.slice(2)) expect((await send(method, path.replace(":id", id).replace(/:\w+/, "x"), method === "DELETE" ? undefined : {}, role)).body.error.code, key).toBe(role ? "no_access" : "signed_out");
  }
  await db.update(user).set({ role: "reader" }).where(eq(user.id, "person-editor"));
  expect((await move(id, "running")).body.error.code).toBe("no_access");
  expect(await page()).toEqual(before);
  expect((await page("reader")).people).toEqual([]);
});
