import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { generateSample } from "../../sample/generate.ts";
import { EVENT_KEY } from "../../sample/people-lists.ts";
import { campaignsRoutes } from "../campaigns/routes.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { addDays, localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import { activities, campaigns, companies, deals, eventPeople, meetings, moduleSettings, outputs, owners, people, sources, user } from "../db/schema.ts";
import { eventDay, readCampaignReport } from "../metrics/index.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { yourDataRoutes } from "../your-data/routes.ts";
import { partFor, saysTooMuch } from "./draft.ts";
import { eventRoutes } from "./routes.ts";

const ZONE = "America/New_York", PATH = "/api/campaigns/c1/event", DAY = 86_400_000;
const today = localDay(new Date(), ZONE), ago = (days: number) => addDays(today, -days), noon = (days: number) => new Date(`${ago(days)}T17:00:00Z`);
const ask = async (method: string, path = PATH, body?: object | string, role: Role | null = "editor", more: object = {}) => {
  const file = typeof body === "string";
  const response = await request(method, path, role, { ...(body !== undefined && { body: file ? body : JSON.stringify(body) }), headers: { "content-type": file ? "application/octet-stream" : "application/json" } }, { ...env, ...more } as Env, [...eventRoutes, ...campaignsRoutes, ...yourDataRoutes]);
  const text = await response.text();
  return { status: response.status, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
};
const load = (list: string, csv: string) => ask("POST", `${PATH}/lists/${list}`, csv);
const report = async (id = "c1", names = true) => { const space = await getWorkspace(db); return readCampaignReport({ db, workspace: space, now: new Date() }, id, names); };
const steps = async (id?: string) => Object.fromEntries((await report(id)).more.find((one) => one.id === "event")?.rows.map((row) => [row.id, row.value]) ?? []);
const INVITED = "Email,Name,Company\nida@tarn.example,Ida Moss,Tarn Clinic\nlee@elm.example,Lee Park,Elm\nbo@oak.example,Bo Oak,Oak\nsam@gmail.com,Sam Gray,Elm\n";

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `person-${role}`, name: "Maya", email: `${role}@quillmere.example`, role });
  await db.insert(campaigns).values({ id: "c1", name: "Open day", channel: "Events", status: "running", startsOn: ago(12), endsOn: ago(10), budget: 300_000 });
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], lastOkAt: new Date() });
  await db.insert(owners).values({ id: "o1", sourceId: "crm", externalId: "1", name: "Dev Kowalczyk" });
  await db.insert(companies).values([{ id: "tarn", sourceId: "crm", externalId: "1", name: "Tarn Clinic, Inc.", domain: "tarn.example" }, { id: "elm", sourceId: "crm", externalId: "2", name: "Elm", domain: "elm.example" }]);
  await db.insert(people).values({ id: "p1", sourceId: "crm", externalId: "1", companyId: "tarn", name: "Ida Moss", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "ida@tarn.example") });
  await db.insert(deals).values([
    { id: "won", sourceId: "crm", externalId: "1", companyId: "tarn", name: "Tarn 2025", stage: "Won", createdOn: noon(200), isOpen: false, isWon: true, ownerId: "o1" },
    { id: "open", sourceId: "crm", externalId: "2", companyId: "elm", name: "Elm pilot", stage: "Demo", createdOn: noon(40), isOpen: true, isWon: false },
  ]);
});

describe("the lists", () => {
  test("before: whom to greet, from the CRM, and nobody becomes a contact", async () => {
    await db.update(campaigns).set({ startsOn: addDays(today, 3), endsOn: null });
    expect((await load("invited", INVITED)).body).toEqual({ rows: 4, people: 4, added: 4, skipped: 0, own: 0 });
    await load("signed_up", "Email\nLEE@elm.example\n");
    const { body } = await ask("GET");
    expect(body).toMatchObject({ counts: { invited: 4, signedUp: 1, came: 0, talked: 0 }, people: 4, known: 3, isOver: false, after: null });
    expect(body.greet.total).toBe(3);
    expect(body.greet.rows.map((one: any) => [one.name, one.company, one.say])).toEqual([
      ["Lee Park", "Elm", "Open deal: Elm pilot. Signed up."], ["Sam Gray", "Elm", "Open deal: Elm pilot. Invited."], ["Ida Moss", "Tarn Clinic, Inc.", "A customer. Dev Kowalczyk looks after them. Invited."],
    ]);
    expect(await db.select().from(people)).toHaveLength(1);
    const kept = JSON.stringify(await db.select().from(eventPeople));
    expect(kept).not.toMatch(/@|Moss|Sam/);
  });

  test("after: each person in one group, without those who heard from us since", async () => {
    await load("invited", INVITED);
    await load("signed_up", INVITED);
    // Over, but nobody said who came. So nobody is called missing.
    expect((await ask("GET")).body).toMatchObject({ isOver: true, after: null, greet: { total: 0 } });
    expect((await ask("POST", `${PATH}/draft`, { id: "draft-000001", group: "missed", how: "hand", about: "", next: "" })).body.error.code).toBe("event_group_empty");
    await load("came", "Email\nida@tarn.example\nlee@elm.example\n");
    await load("talked", "Email\nida@tarn.example\nwalk@in.example\n");
    const groups = async () => Object.fromEntries((await ask("GET")).body.after.map((one: any) => [one.id, one.rows.map((row: any) => row.email).sort()]));
    expect((await ask("GET")).body.counts).toEqual({ invited: 4, signedUp: 4, came: 3, talked: 2 });
    expect(await groups()).toEqual({ talked: ["ida@tarn.example", "walk@in.example"], came: ["lee@elm.example"], missed: ["bo@oak.example", "sam@gmail.com"] });
    const act = (id: string, days: number, more: object) => ({ id, sourceId: "crm", externalId: id, kind: "email" as const, direction: "out" as const, happenedAt: noon(days), ...more });
    // An email before the event, and one from them, are no answer of ours.
    await db.insert(activities).values([act("a0", 15, { personId: "p1" }), act("a1", 3, { personId: "p1", direction: "in" })]);
    expect((await groups()).talked).toHaveLength(2);
    await db.insert(activities).values(act("a2", 2, { personId: "p1" }));
    expect((await groups()).talked).toEqual(["walk@in.example"]);
    await db.insert(meetings).values({ id: "m1", sourceId: "crm", externalId: "m1", companyId: "elm", startsAt: noon(1), title: "Call", guestsHashJson: [] });
    expect(await groups()).toEqual({ talked: ["walk@in.example"], came: [], missed: ["bo@oak.example"] });
  });

  test("someone came only if a list says yes", async () => {
    await load("signed_up", "Email,Attended\na@fir.example,Yes\nb@fir.example,No\nc@fir.example,\nd@fir.example,maybe\n");
    expect((await ask("GET")).body.counts).toEqual({ invited: 0, signedUp: 4, came: 1, talked: 0 });
    // A list of everyone who registered, loaded as the wrong kind, still doesn't make them guests.
    await load("came", "Email,Attended\nb@fir.example,No\ne@fir.example,No\nf@fir.example,yes\n");
    expect((await ask("GET")).body.counts).toEqual({ invited: 0, signedUp: 5, came: 2, talked: 0 });
  });

  test("the same list twice changes nothing, and our own team and forgotten people stay out", async () => {
    await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "bo@oak.example")]));
    const file = `${INVITED}maya@quillmere.example,Maya,\nbroken,Bea,\n`;
    expect((await load("came", file)).body).toEqual({ rows: 6, people: 3, added: 3, skipped: 2, own: 1 });
    const before = await db.select().from(eventPeople);
    expect((await load("came", file)).body).toMatchObject({ people: 3, added: 0 });
    const after = await db.select().from(eventPeople);
    expect(after.map(({ updatedAt: _, ...row }) => row)).toEqual(before.map(({ updatedAt: _, ...row }) => row));
    expect((await load("came", "Email\nbo@oak.example\n")).body.error.code).toBe("event_nobody");
    expect((await load("left", INVITED)).status).toBe(404);
    await db.update(campaigns).set({ channel: "Email" });
    expect((await load("came", INVITED)).body.error.code).toBe("event_wrong_channel");
    expect((await ask("GET")).body.error.code).toBe("event_wrong_channel");
  });
});

describe("the report", () => {
  test("goes from the invitation to the cost of a meeting and the deals that followed", async () => {
    await load("invited", INVITED);
    await load("signed_up", INVITED);
    await load("came", "Email\nida@tarn.example\nlee@elm.example\n");
    expect(await steps()).toEqual({ invited: 4, signed_up: 4, came: 2, talked_there: 0, met: 0, cost: null, deals: 0 });
    const made = (id: string, companyId: string | null, days: number, more: object = {}) => ({ id, sourceId: "crm", externalId: id, companyId, name: id, stage: "New", createdOn: noon(days), isOpen: true, isWon: false, amount: 90_000, ...more });
    await db.insert(companies).values({ id: "oak", sourceId: "crm", externalId: "3", name: "Oak", domain: "oak.example" });
    // One after the event, one on its last day, one of someone who didn't come, and one in another currency.
    await db.insert(deals).values([made("after", "elm", 5), made("during", "elm", 10), made("missed", "oak", 5), made("euro", "tarn", 4, { currency: "EUR", isOpen: false, isWon: true })]);
    await db.insert(meetings).values([
      { id: "m1", sourceId: "crm", externalId: "m1", startsAt: noon(3), title: "Call", guestsHashJson: [await emailFingerprint(env.ENCRYPTION_SECRET, "ida@tarn.example")] },
      { id: "m2", sourceId: "crm", externalId: "m2", companyId: "oak", startsAt: noon(3), title: "Call", guestsHashJson: [] }, { id: "m3", sourceId: "crm", externalId: "m3", companyId: "elm", startsAt: noon(-3), title: "Planned", guestsHashJson: [] },
    ]);
    expect(await steps()).toEqual({ invited: 4, signed_up: 4, came: 2, talked_there: 0, met: 1, cost: 300_000, deals: 2, amount: 90_000 });
    await db.update(campaigns).set({ startsOn: null, endsOn: null });
    expect(await steps()).toMatchObject({ came: 2, met: null, cost: null, deals: null });
  });

  test("the sample matches the answer key", async () => {
    const now = new Date(), { webinar, house } = EVENT_KEY;
    await loadSample(env, { timeZone: ZONE }, now);
    const { body } = await ask("GET", "/api/campaigns/smp_campaign_5/event");
    expect(body).toMatchObject({ people: webinar.people, known: webinar.known, isOver: true, counts: { invited: webinar.invited, signedUp: webinar.signedUp, came: webinar.came, talked: webinar.talked } });
    const rows = generateSample(localDay(now, ZONE), ZONE), came = rows.eventPeople.filter((one) => one.came), firms = new Set(came.flatMap((one) => one.companyId ?? []));
    const campaign = rows.campaigns.find((one) => one.id === "smp_campaign_5")!, day = eventDay({ startsOn: campaign.startsOn!, endsOn: campaign.endsOn! })!;
    const since = (at: Date) => localDay(at, ZONE) > day && at <= now;
    const followed = rows.deals.filter((deal) => firms.has(deal.companyId!) && localDay(deal.createdOn, ZONE) > day);
    const met = came.filter((one) => one.companyId && (rows.meetings.some((m) => (m.companyId === one.companyId || m.guests.includes(one.email)) && since(m.startsAt)) || rows.calls.some((c) => c.companyId === one.companyId && since(c.startedAt)) || rows.activities.some((a) => ["meeting", "call"].includes(a.kind) && (a.companyId === one.companyId || a.personId === one.personId) && since(a.happenedAt))));
    const values = await steps("smp_campaign_5");
    expect(values).toMatchObject({ invited: webinar.invited, signed_up: webinar.signedUp, came: webinar.came, talked_there: webinar.talked, met: met.length, deals: followed.length });
    expect(values.cost).toBe(met.length === 0 ? null : Math.round(350_000 / met.length));
    const open = (await ask("GET", "/api/campaigns/smp_campaign_6/event")).body;
    expect(open).toMatchObject({ isOver: false, counts: { invited: house.invited, signedUp: house.signedUp, came: 0, talked: 0 }, after: null, greet: { total: house.greet } });
  });
});

describe("how long they are kept", () => {
  test("an owner sets it, it counts for lists that are here, and the numbers outlive the people", async () => {
    await load("came", INVITED);
    const until = async () => (await db.select().from(eventPeople))[0]?.expiresAt.getTime();
    const loaded = (await db.select().from(eventPeople))[0]!.createdAt.getTime();
    expect(await until()).toBe(loaded + 60 * DAY);
    for (const role of ["editor", "reader"] as const) expect((await ask("PATCH", "/api/event-lists", { days: 5 }, role)).status).toBe(403);
    expect((await ask("PATCH", "/api/event-lists", { days: 0 }, "owner")).status).toBe(400);
    expect((await ask("PATCH", "/api/event-lists", { days: 5 }, "owner")).status).toBe(200);
    expect(await until()).toBe(loaded + 5 * DAY);
    expect((await ask("GET")).body.keep.days).toBe(5);
    // The event moves into the future, and its people stay until after it.
    const [plan] = await db.select().from(campaigns), ends = addDays(today, 20);
    const edited = await ask("PATCH", "/api/campaigns/c1", { name: plan!.name, goal: null, audience: null, channel: "Events", startsOn: today, endsOn: ends, budget: 300_000, linkTag: "open-day", ownerId: null, seen: plan!.updatedAt.getTime() });
    expect(edited.status).toBe(200);
    expect(await until()).toBe(Date.parse(`${ends}T00:00:00Z`) + 6 * DAY);

    await db.update(eventPeople).set({ expiresAt: new Date(Date.now() - 1_000) });
    // Not to be read from that very moment, also before the job ran.
    expect((await ask("GET")).body).toMatchObject({ counts: null, people: 0 });
    await runDueJobs(env, new Date());
    expect(await db.select().from(eventPeople)).toEqual([]);
    expect(await steps()).toMatchObject({ came: 4, invited: 0 });
    expect((await report()).more[0]!.note).toContain("deleted");
    expect(JSON.stringify(await db.select().from(outputs))).not.toMatch(/@|Moss/);
    // A new list starts from nothing.
    await load("came", "Email\nida@tarn.example\n");
    expect(await steps()).toMatchObject({ came: 1 });
    expect(await db.select().from(outputs)).toEqual([]);
  });

  test("deleting them, or the campaign, leaves nothing, and a forgotten person leaves every list", async () => {
    await load("came", INVITED);
    expect((await ask("POST", "/api/your-data/forget", { email: "sam@gmail.com", name: "", picked: [], confirm: "forget" }, "owner")).status).toBe(200);
    expect(await db.select().from(eventPeople)).toHaveLength(3);
    expect((await load("came", INVITED)).body).toMatchObject({ people: 3, skipped: 1 });
    expect((await ask("DELETE")).status).toBe(200);
    expect((await ask("DELETE")).status).toBe(200);
    expect([await db.select().from(eventPeople), (await report()).more]).toEqual([[], []]);
    await load("came", INVITED);
    await ask("DELETE", "/api/campaigns/c1");
    expect(await db.select().from(eventPeople)).toEqual([]);
    expect(await db.select().from(moduleSettings).where(eq(moduleSettings.id, "event-lists"))).toEqual([]);
  });
});

describe("a draft for a group", () => {
  /** A stand-in AI that fills the parts of the recipe for webinars or trade shows. */
  const model = (subjects: string, first: string, second: string) => ({ AI: { run: async (_: string, body: { messages: { content: string }[] }) => {
    const show = body.messages[0]!.content.includes("Email after a real talk"), names = show ? ["Email after a real talk", "Email after a quick hello"] : ["Email to people who came", "Email to people who missed it"];
    return { choices: [{ message: { content: JSON.stringify({ title: "x", sections: [{ heading: "Subject lines", text: subjects }, { heading: names[0], text: first }, { heading: names[1], text: second }] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
  } } });
  const FILL = "Write down who you call first when someone is sick, and who says yes. ".repeat(6).trim();
  const SUBJECTS = "- For people who came: thanks for coming\n- For people who missed it: who covers a sick day\n- Covering sick days";
  const draft = (group: string, more: object = {}, how = "ai", id = `draft-${group}-0001`) => ask("POST", `${PATH}/draft`, { id, group, how, about: "Who covers a sick day.", next: "Reply with a yes." }, "editor", more);
  const textOf = async (id: string) => (await db.select().from(outputs).where(eq(outputs.id, id)))[0]!.bodyJson as { title: string; text: string };
  beforeEach(async () => {
    await load("signed_up", INVITED);
    await load("came", "Email\nida@tarn.example\nlee@elm.example\n");
    await load("talked", "Email\nida@tarn.example\n");
  });

  test("who signed up and didn't come gets their own email, and never a thanks for coming", async () => {
    const good = model(SUBJECTS, `Hi [First name],\n\nthank you for coming. ${FILL}`, `Hi [First name],\n\nhere is the most useful point. ${FILL}`);
    expect((await draft("missed", good)).body).toEqual({ id: "draft-missed-0001" });
    const { title, text } = await textOf("draft-missed-0001");
    expect(title).toBe("People who signed up and didn't come: Open day");
    expect(text).toContain("the most useful point");
    expect(text).not.toMatch(/thank|coming|who came/i);
    expect(text).toContain("Covering sick days");
    // Again with the same ID makes no second one.
    expect((await draft("missed", good)).status).toBe(200);
    expect(await db.select().from(outputs)).toHaveLength(1);

    const bad = model(SUBJECTS, FILL, `Hi [First name],\n\nthanks so much for joining us on Tuesday. ${FILL}`);
    const refused = await draft("missed", bad, "ai", "draft-missed-0002");
    expect(refused.body.error.code).toBe("event_draft_wrong");
    expect(await db.select().from(outputs)).toHaveLength(1);
    await draft("missed", {}, "hand", "draft-missed-0003");
    expect((await textOf("draft-missed-0003")).text).not.toMatch(/thank|who came/i);
  });

  test("who came is thanked, and only who talked to us reads about a talk", async () => {
    const ai = model(SUBJECTS, `Hi [First name],\n\nthank you for coming. ${FILL}`, FILL);
    await draft("came", ai);
    expect((await textOf("draft-came-0001")).text).toMatch(/thank you for coming/);
    expect((await textOf("draft-came-0001")).text).not.toContain("missed it");
    expect((await draft("came", model(SUBJECTS, `It was great talking to you. ${FILL}`, FILL), "ai", "draft-came-0002")).body.error.code).toBe("event_draft_wrong");
    await draft("talked", model("- After our talk", `Hi [First name],\n\nwhen we talked, sick days came up. ${FILL}`, FILL));
    expect((await textOf("draft-talked-0001")).text).toContain("when we talked");
  });

  test("the words that give it away", () => {
    for (const text of ["Thanks for coming!", "Thank you so much for joining us yesterday.", "Thank you for attending.", "We appreciate you stopping by.", "It was great to see you.", "Great meeting you on Tuesday.", "Since you came, here is more.", "As we discussed, here is the link.", "You asked us about sick days.", "Thanks for being there.", "Our conversation stayed with me.", "You attended our webinar.", "Thank you for your time yesterday."]) expect(saysTooMuch("missed", text), text).toBe(true);
    for (const text of ["You signed up for our webinar and couldn't make it.", "Here is the point most people wrote down.", "Would you like the recording?", "Thank you for signing up.", "Your team may find this useful.", "If you come across this again, reply here."]) expect(saysTooMuch("missed", text), text).toBe(false);
    for (const text of ["Great talking to you.", "As we discussed, here it is."]) expect(saysTooMuch("came", text), text).toBe(true);
    expect(saysTooMuch("came", "Thanks for coming!")).toBe(false);
    expect(() => partFor("missed", { title: "x", text: "## Email to people who came\n\nThanks" })).toThrow();
  });
});

test("only owners and editors see the people, and readers get the numbers without names", async () => {
  await load("came", INVITED);
  for (const role of ROLES_AND_NOBODY) for (const [method, path, body] of [["GET", PATH], ["POST", `${PATH}/lists/came`, INVITED], ["POST", `${PATH}/draft`, { id: "draft-000009", group: "came", how: "hand", about: "", next: "" }], ["DELETE", PATH]] as [string, string, (object | string)?][]) {
    const { status } = await ask(method, path, body, role);
    if (role === "owner" || role === "editor") expect([401, 403], `${role} ${method}`).not.toContain(status);
    else expect(status, `${role} ${method} ${path}`).toBe(role === null ? 401 : 403);
  }
  await load("came", INVITED);
  const seen = await ask("GET", "/api/campaigns/c1/report", undefined, "reader");
  expect(seen.body.more[0].rows[2]).toMatchObject({ id: "came", value: 4 });
  expect(JSON.stringify(seen.body)).not.toMatch(/Moss|@/);
});
