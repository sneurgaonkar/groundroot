// Follow-ups: the list, taking someone off it, what the page says when it can't know, and who is who.
import type { Returns } from "../../src/core/contract.ts";
import { looksRight } from "./looks.ts";
import { EDITOR, expect, HOME, homePage, NEVER, OWNER, READER, REFUSED, Refusal, test, WITH_CONNECTIONS, type Answers, type Api_, type Asked } from "./mock.ts";
import { REOPENS, reopenPage, withReopen } from "./reopen-answers.ts";

type List = Returns<"followups">;
const setupPage = { name: "setup", title: "Who is who", description: "Which person here is which owner in the CRM.", section: "Set up", needs: [], reads: [], dataReady: true };
const activityPage = { name: "activity", title: "Your activity", description: "Your own emails, calls, meetings and won deals, week by week. Nobody else sees them.", section: "Look back", needs: [], reads: [], dataReady: true };
const followUps = { ...OWNER.modules[0]!, name: "follow-ups", title: "Follow-ups", description: "Which customers wait to hear from you.", menu: { group: "work" as const, note: "Who waits to hear from you" }, release: 3, needs: ["deals"], pages: [activityPage, setupPage] };
const withFollowUps = (session: Returns<"session">): Returns<"session"> => ({ ...session, sampleLoaded: false, modules: [...session.modules, { ...followUps, pages: session.person!.role === "owner" ? [activityPage, setupPage] : [activityPage] }] });

const item = (n: number, more: Partial<List["items"][number]> = {}): List["items"][number] => ({ item: `deal:d${n}`, kind: "deal", company: { id: `c${n}`, name: `Aspenfield Clinic ${n}` }, deal: { id: `d${n}`, name: `Aspenfield ${n}: all sites`, stage: "Proposal" }, person: null, title: null, since: "2027-02-18", lead: null, owners: null, ...more });
const LIST: List = {
  state: "ok", missing: [], through: "2027-03-01T14:10:00.000Z", late: false, sample: false, noShows: true, silent: [], crms: ["HubSpot"], rules: { replyDays: 1, meetingDays: 3, quietDays: 7, leadHours: 4 }, rulesFrom: "standard",
  linked: true, who: "mine", people: null, canMark: true, total: 5, today: "2027-03-01",
  items: [item(1, { item: "email:e1", kind: "answer", title: "A question about the start", person: "Dana Reyes", since: "2027-02-25" }), item(2, { item: "meeting:m2", kind: "meeting", title: "Demo", since: "2027-02-22" }), item(3, { since: null }),
    item(4, { item: "lead:l4", kind: "lead", company: null, deal: null, person: "Sam Birch", since: "2027-02-26", lead: { channel: "Website form", hours: 9.4 } }), item(5, { item: "meeting:m5", kind: "no_show", title: "First call", deal: null, since: "2027-02-25" })],
};
const TEAM: List = { ...LIST, who: "all", people: [{ id: "o1", name: "Ari Falk" }, { id: "o2", name: "Bea Lund" }], items: LIST.items.map((one, i) => ({ ...one, owners: i === 2 ? [] : ["Ari Falk"] })) };
const SETUP: Returns<"followupSetup"> = {
  rules: LIST.rules, rulesFrom: "standard", ruleFact: null, people: [{ id: "u1", name: "Maya Ortiz" }, { id: "u2", name: "Dev Kowalczyk" }],
  owners: [{ id: "o1", name: "Ari Falk", isActive: true, personId: null, how: null }, { id: "o2", name: "Dev K.", isActive: true, personId: "u2", how: "email" }],
};
const starts = Array.from({ length: 13 }, (_, i) => new Date(Date.parse("2026-12-07") + i * 7 * 24 * 60 * 60_000).toISOString().slice(0, 10));
const seen = { sample: false, late: false, through: "2027-03-01T14:10:00.000Z", kinds: (["email", "call", "meeting"] as const).map((kind) => ({ kind, state: "ok" as const })) };
const OWN: Returns<"ownActivity"> = { linked: "yes", ...seen, weeks: starts.map((weekStart, i) => ({ weekStart, complete: i < 12, email: 10 + i, call: i % 4, meeting: 2, won: i === 11 ? 1 : 0 })) };
const TOTALS: Returns<"teamActivity"> = { least: 4, ...seen, weeks: starts.slice(0, 12).map((weekStart, i) => ({ weekStart, email: 90 + i, call: i === 11 ? null : 40, meeting: null })) };
type Body = { list: List | null; setup: Returns<"followupSetup"> | null; own: Returns<"ownActivity"> | null; team: Returns<"teamActivity"> | null; reopen: null };
const page_ = (name: string | undefined, body: Partial<Body>): Returns<"module"> => ({ module: followUps, page: name === "setup" ? setupPage : name ? activityPage : undefined, state: "ready", asOf: null, sample: false, body: { list: null, setup: null, own: null, team: null, reopen: null, ...body } });
const answers: Answers = { session: withFollowUps(EDITOR), followups: LIST, followupSetup: SETUP, followupCount: { mine: 3, all: null }, ownActivity: OWN, teamActivity: TOTALS };
type Start = (given?: Answers) => Promise<Api_>;
/** Each page comes with what it starts with. Here it is the same as what it gets when it asks again. */
const pagesOf = (api: Start): Start => async (given = {}) => {
  const now: Answers = { ...answers, ...given };
  const whole = (one: unknown) => one instanceof Refusal || one === NEVER;
  const the = <K extends "followups" | "followupSetup" | "ownActivity" | "teamActivity">(key: K, asked: Asked) => { const answer = now[key] as Returns<K> | ((asked: Asked) => Returns<K>); return typeof answer === "function" ? (answer as (asked: Asked) => Returns<K>)(asked) : answer; };
  const server = await api({
    ...now,
    module: (asked) => { if (asked.params.name === "home") return homePage(); const list = the("followups", asked); return whole(list) ? (list as unknown as Refusal) : page_(undefined, { list }); },
    subPage: (asked) => {
      const [first, second] = asked.params.page === "setup" ? [the("followupSetup", asked), null] : [the("ownActivity", asked), the("teamActivity", asked)];
      if (whole(first)) return first as unknown as Refusal;
      return page_(asked.params.page, asked.params.page === "setup" ? { setup: first as Returns<"followupSetup"> } : { own: first as Returns<"ownActivity">, team: (now.session as Returns<"session">).person?.role === "owner" ? second : null });
    },
  });
  return { ...server, now: (more) => { Object.assign(now, more); server.now(more); } };
};
const ok = { ok: true } as const;

test("each reason, in words that blame nobody, and Done takes someone off with the keyboard", async ({ page, api }) => {
  const server = await pagesOf(api)({ markFollowup: ok, unmarkFollowup: ok });
  await page.goto("/m/follow-ups");
  for (const name of ["Waiting for an answer", "New leads nobody has answered", "The guest didn't come", "After a meeting", "Gone quiet"]) await expect(page.getByRole("heading", { name })).toBeVisible();
  const first = page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 1" });
  await expect(first).toContainText("“A question about the start”, Feb 25, 2027 · Aspenfield 1: all sites, Proposal");
  await expect(page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 3" })).toContainText("No contact that we can see");
  await expect(page.getByRole("listitem").filter({ hasText: "Sam Birch" })).toContainText("Came in Feb 26, 2027, through Website form, has waited 9 working hours");
  await expect(page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 5" })).toContainText("“First call”, Feb 25, 2027");
  await expect(page.locator("main")).toContainText("HubSpot is read every few hours, not all the time. This is what we saw on Mar 1, 2027");
  await expect(page.locator("main")).not.toContainText("We can't know who didn't come");
  await expect(page.locator("main")).not.toContainText(/fail|forgot|too late|overdue|should have/i);
  server.now({ followups: { ...LIST, total: 2, items: LIST.items.slice(1) } });
  await page.getByRole("button", { name: "Done: Aspenfield Clinic 1" }).focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveCount(0);
  expect(server.sent.find((one) => one.key === "markFollowup")!.body).toEqual({ item: "email:e1", action: "done", until: null });
  const undo = page.getByRole("group", { name: "Aspenfield Clinic 1: done." });
  await expect(undo).toBeFocused();
  server.now({ followups: LIST });
  await undo.getByRole("button", { name: "Put it back" }).click();
  await expect(first).toBeVisible();
  await expect(undo).toHaveCount(0);
});

test("a new lead can be done, and without the CRM's meetings nobody can say who didn't come", async ({ page, api }) => {
  const server = await pagesOf(api)({ markFollowup: ok, followups: { ...LIST, noShows: false, items: LIST.items.filter((one) => one.kind !== "no_show") } });
  await page.goto("/m/follow-ups");
  await expect(page.locator("main")).toContainText("We can't know who didn't come to a meeting, because your CRM's meetings aren't copied.");
  await page.getByRole("button", { name: "Done: Sam Birch" }).click();
  await expect(page.getByRole("group", { name: "Sam Birch: done." })).toBeFocused();
  expect(server.sent.find((one) => one.key === "markFollowup")!.body).toEqual({ item: "lead:l4", action: "done", until: null });
});

test("with Salesforce it names Salesforce, and says why nobody is listed for a meeting they missed", async ({ page, api }) => {
  await pagesOf(api)({ followups: { ...LIST, noShows: false, silent: ["Salesforce"], crms: ["Salesforce"], items: LIST.items.filter((one) => one.kind !== "no_show") } });
  await page.goto("/m/follow-ups");
  await expect(page.locator("main")).toContainText("because Salesforce doesn't tell us. A meeting that a guest missed may stand under After a meeting.");
  await expect(page.locator("main")).toContainText("Salesforce is read every few hours");
  await expect(page.locator("main")).not.toContainText("HubSpot");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/follow-ups-salesforce.png`, fullPage: true });
});

test("later asks for a day, and says what is wrong with one", async ({ page, api }) => {
  const server = await pagesOf(api)({ markFollowup: new Refusal(400, "followup_until", "It can't wait until that day.", "Pick a day after today, at most 90 days from now.") });
  await page.goto("/m/follow-ups");
  await page.getByRole("button", { name: "Later: Aspenfield Clinic 2" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Back on the list on")).toHaveValue("2027-03-04");
  await dialog.getByRole("button", { name: "Take it off until then" }).click();
  await expect(dialog.getByRole("alert")).toContainText("It can't wait until that day.");
  server.now({ markFollowup: ok, followups: { ...LIST, items: [], total: 0 } });
  await dialog.getByRole("button", { name: "Take it off until then" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Aspenfield Clinic 2: off the list until Mar 4, 2027." })).toBeVisible();
  await expect(page.getByText("Nobody is waiting")).toBeVisible();
});

test("a failed Done keeps the line and says so", async ({ page, api }) => {
  await pagesOf(api)({ markFollowup: REFUSED });
  await page.goto("/m/follow-ups");
  await page.getByRole("button", { name: "Done: Aspenfield Clinic 1" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByText("Aspenfield Clinic 1", { exact: true })).toBeVisible();
});

test("without the CRM's activity it says that it can't know, and lists nobody", async ({ page, api }) => {
  const none = { ...LIST, items: [], total: 0, through: null };
  const server = await pagesOf(api)({ session: withFollowUps(WITH_CONNECTIONS), followups: { ...none, state: "off", missing: ["email", "call"] } });
  await page.goto("/m/follow-ups");
  await expect(page.getByText("We can't tell who is waiting")).toBeVisible();
  await expect(page.locator("main")).toContainText("Your CRM doesn't share emails and calls with Groundroot. Someone may well have answered");
  await expect(page.getByRole("link", { name: "Choose what to copy" })).toHaveAttribute("href", "/m/connections");
  await expect(page.getByText("Nobody is waiting")).toHaveCount(0);
  server.now({ followups: { ...none, state: "none", missing: ["email"] } });
  await page.reload();
  await expect(page.locator("main")).toContainText("Only HubSpot or Salesforce, connected with a key, tells us that. Uploaded files don't, and Attio and Pipedrive don't give us their emails.");
  server.now({ followups: { ...none, state: "reading" } });
  await page.reload();
  await expect(page.getByText("Your CRM's activity is still coming in")).toBeVisible();
  server.now({ followups: { ...LIST, late: true } });
  await page.reload();
  await expect(page.getByText("Some of this may be out of date.")).toBeVisible();
});

test("while it loads, when it fails, for someone the CRM doesn't know, and for a reader", async ({ page, api }) => {
  const server = await pagesOf(api)({ followups: NEVER });
  await page.goto("/m/follow-ups");
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ followups: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ followups: { ...LIST, linked: false, items: [], total: 0 } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("We don't know yet who you are in the CRM")).toBeVisible();
  await expect(page.locator("main")).toContainText("Ask an owner of this workspace");
  server.now({ session: withFollowUps(READER), followups: { ...LIST, canMark: false } });
  await page.reload();
  await expect(page.locator("main")).toContainText("To mark one as done, you need the editor role.");
  await expect(page.getByRole("button", { name: /^(Done|Later)/ })).toHaveCount(0);
});

test("an owner sees everyone's, picks one person, and says who is who", async ({ page, api }) => {
  const server = await pagesOf(api)({ session: withFollowUps(WITH_CONNECTIONS), followups: ({ query }) => ({ ...TEAM, who: query.who ?? "all" }), linkOwner: ok, saveFact: { id: "f1" } });
  await page.goto("/m/follow-ups");
  await expect(page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 3" })).toContainText("Nobody owns it in the CRM");
  await page.getByLabel("Whose list").selectOption("Bea Lund");
  await expect(page).toHaveURL(/who=o2/);
  await expect(page.getByLabel("Whose list")).toHaveValue("o2");
  await page.goto("/m/follow-ups/setup");
  await page.getByRole("button", { name: "Change who Ari Falk is" }).click();
  await page.getByRole("dialog").getByLabel("The person in Groundroot").selectOption("Maya Ortiz");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(server.sent.find((one) => one.key === "linkOwner")).toMatchObject({ params: { id: "o1" }, body: { personId: "u1" } });
  await page.getByLabel("Days without contact").fill("1");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter a whole number from 2 to 90.")).toBeVisible();
  expect(server.sent.map((one) => one.key)).not.toContain("saveFact");
  await page.getByLabel("Days without contact").fill("10");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The list follows the new numbers.")).toBeAttached();
  expect(server.sent.find((one) => one.key === "saveFact")!.body).toMatchObject({ key: "definition.follow_up", approve: true, basedOn: null, value: { reply_business_days: 1, meeting_business_days: 3, quiet_days: 10 } });
  const facts = () => server.sent.filter((one) => one.key === "saveFact").map((one) => one.body as { value: object; statement: string });
  // The usual hours stay out of the fact, so that the version before this one can still read it.
  expect(facts()[0]!.value).not.toHaveProperty("lead_hours");
  await page.getByLabel("Working hours to get in touch").fill("81");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter a whole number from 1 to 80.")).toBeVisible();
  await page.getByLabel("Working hours to get in touch").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => facts().length).toBe(2);
  expect(facts()[1]).toMatchObject({ value: { lead_hours: 2 }, statement: expect.stringContaining("get in touch with a new lead within 2 working hours") });
});

test("your activity: your own weeks, and the team only for an owner", async ({ page, api }) => {
  const server = await pagesOf(api)();
  await page.goto("/m/follow-ups/activity");
  const emails = page.getByRole("article").filter({ hasText: "Emails sent" });
  await expect(emails).toContainText("21");
  await expect(emails).toContainText("20 the week before");
  await expect(page.getByRole("region", { name: "Your weeks" }).getByRole("row")).toHaveCount(14);
  await expect(page.getByText("The whole team")).toHaveCount(0);
  expect(server.sent.map((one) => one.key)).not.toContain("teamActivity");
  server.now({ session: withFollowUps(WITH_CONNECTIONS) });
  await page.reload();
  const team = page.getByRole("region", { name: "The team's weeks" });
  await expect(team.getByRole("row").nth(1)).toContainText("101Too few peopleToo few people");
  await expect(page.locator("main")).toContainText("no total where fewer than 4 people did something");
});

test("your activity while it loads, when it fails, and when something can't be known", async ({ page, api }) => {
  const server = await pagesOf(api)({ ownActivity: NEVER });
  await page.goto("/m/follow-ups/activity");
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ ownActivity: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ ownActivity: { ...OWN, late: true, kinds: [{ kind: "email", state: "off" }, { kind: "call", state: "ok" }, { kind: "meeting", state: "reading" }], weeks: OWN.weeks.map((week) => ({ ...week, email: null, meeting: null })) } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Your CRM doesn't share emails with Groundroot")).toBeVisible();
  await expect(page.getByText("Your meetings are still coming in")).toBeVisible();
  await expect(page.getByText("Some of this may be out of date.")).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "Emails sent" })).toHaveCount(0);
  for (const [linked, words] of [["no", "We don't know yet who you are in the CRM"], ["chosen", "Your email in the CRM is a different one"]] as const) {
    server.now({ ownActivity: { ...OWN, linked } });
    await page.reload();
    await expect(page.getByText(words)).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(0);
  }
});

test("Home counts them, and says so when it couldn't", async ({ page, api }) => {
  const server = await pagesOf(api)();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "3 customers wait to hear from you" })).toHaveAttribute("href", "/m/follow-ups");
  server.now({ followupCount: { mine: 0, all: null } });
  await page.reload();
  await expect(page.getByText(HOME.waiting.questions.newest!)).toBeVisible();
  await expect(page.getByText(/wait to hear/)).toHaveCount(0);
  server.now({ followupCount: REFUSED });
  await page.reload();
  await expect(page.getByText("We couldn't count your follow-ups just now")).toBeVisible();
});

for (const [name, path] of [["follow-ups", "/m/follow-ups"], ["follow-ups-setup", "/m/follow-ups/setup"], ["follow-ups-activity", "/m/follow-ups/activity"]] as const) {
  test(`${name} is accessible in light and dark, and fits a phone`, async ({ page, api }) => {
    await pagesOf(api)({ session: withFollowUps(WITH_CONNECTIONS), followups: TEAM });
    await page.goto(path);
    await expect(page.locator(".inbox > li, .rows > li, .card").first()).toBeVisible();
    await looksRight(page, name, true);
  });
}

test("lost deals: what changed, a draft to start from, Done and Later, by keyboard", async ({ page, api }) => {
  const server = await api({ session: withReopen(OWNER), subPage: reopenPage(), reopens: REOPENS, markFollowup: ok, unmarkFollowup: ok, draftReopen: { id: "draft-1" } });
  await page.goto("/m/follow-ups/reopen");
  await expect(page.getByText("3 lost deals worth another look.")).toBeVisible();
  const first = page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 1" });
  for (const words of ["Aspenfield 1: all sites, $18,400, lost Oct 2, 2026", "Shift trades is live now", "They got active again: 6 leads", "The reason then: Missing feature: shift trades", "Last quote, Sep 24, 2026", "Ari Falk"]) await expect(first).toContainText(words);
  await expect(page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic 3" })).toContainText("Your CRM has no reason for it.");
  await expect(page.getByText("4 lost deals are left out, because the feature they missed isn't live")).toBeVisible();
  await expect(page.getByRole("link", { name: "Pick the field that holds it, in the settings of your CRM" })).toHaveAttribute("href", "/m/connections");
  await looksRight(page, "lost-deals", true);
  await page.setViewportSize({ width: 1280, height: 720 });

  server.now({ reopens: { ...REOPENS, total: 2, items: REOPENS.items.slice(1) } });
  await page.getByRole("button", { name: "Done: Aspenfield Clinic 1" }).press("Enter");
  await expect(page.getByRole("group", { name: "Aspenfield Clinic 1: done." })).toBeFocused();
  await expect(page.getByText("2 lost deals worth another look.")).toBeVisible();
  server.now({ reopens: REOPENS });
  await page.getByRole("button", { name: "Put it back: Aspenfield Clinic 1" }).press("Enter");
  await expect(page.getByText("3 lost deals worth another look.")).toBeVisible();
  await page.getByRole("button", { name: "Later: Aspenfield Clinic 2" }).press("Enter");
  await expect(page.getByLabel("Back on the list on")).toHaveValue("2027-03-31");
  await page.getByRole("button", { name: "Take it off until then" }).press("Enter");
  await expect(page.getByRole("group", { name: /^Aspenfield Clinic 2: off the list until Mar 31, 2027/ })).toBeVisible();
  await page.getByRole("button", { name: "Start a draft: Aspenfield Clinic 1" }).press("Enter");
  await expect(page).toHaveURL(/\/m\/write\?draft=draft-1$/);
  expect(server.sent.filter((one) => /markFollowup|unmarkFollowup|draftReopen/.test(one.key)).map((one) => [one.key, one.body])).toEqual([
    ["markFollowup", { item: "reopen:d1", action: "done", until: null }], ["unmarkFollowup", { item: "reopen:d1" }], ["markFollowup", { item: "reopen:d2", action: "snooze", until: "2027-03-31" }], ["draftReopen", { item: "reopen:d1" }],
  ]);
});

test("lost deals: for a reader, for someone the CRM doesn't know, when there are none, while it loads and when it fails", async ({ page, api }) => {
  const asReader = { ...REOPENS, canMark: false, all: null, items: REOPENS.items.map((one) => ({ ...one, reason: null, reasonHidden: true, quote: null, owner: null })) };
  const server = await api({ session: withReopen(READER), subPage: reopenPage(asReader), reopens: asReader });
  await page.goto("/m/follow-ups/reopen");
  await expect(page.getByText("Your role doesn't see the reason.").first()).toBeVisible();
  await expect(page.getByText("To mark one as done, you need the editor role.")).toBeVisible();
  await expect(page.locator("#main").getByRole("button")).toHaveCount(0);
  server.now({ session: withReopen(EDITOR), subPage: reopenPage({ ...asReader, linked: false, total: 0, items: [] }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "We don't know yet who you are in the CRM" })).toBeVisible();
  server.now({ session: withReopen(OWNER), subPage: reopenPage({ ...REOPENS, total: 0, items: [], all: { lost: 0, noReason: 0, notLive: 0, optedOut: 0 } }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "No lost deal is worth another look now" })).toBeVisible();
  server.now({ subPage: NEVER });
  await page.reload();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
});
