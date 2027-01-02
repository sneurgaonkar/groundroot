// Accounts: the list, one company, the day's briefs, and connecting a calendar.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/accounts/output.ts";
import { connection, connectionsPage, EDITOR, expect, HOME, homePage, NEVER, READER, REFUSED, Refusal, test, WITH_CONNECTIONS, type Answers } from "./mock.ts";
import { PLAN, accountsModule, withAccounts } from "./account-answers.ts";
import { CALM_BRIEF, CUSTOMER, CUSTOMERS, NO_CUSTOMERS, RISKY_BRIEF } from "./customer-answers.ts";
import { dark, looksRight } from "./looks.ts";

const session = withAccounts({ ...WITH_CONNECTIONS, sampleLoaded: false });

const row = (n: number, more: Partial<Returns<"accounts">["accounts"][number]> = {}) => ({ id: `c${n}`, name: `Aspenfield Clinic ${n}`, domain: `aspenfield${n}.example`, nextMeeting: null, deal: null, lastCall: null, ...more });
const LIST: Returns<"accounts"> = { page: 1, more: true, accounts: [
  row(1, { name: "Harborlane Family Medicine", nextMeeting: "2027-03-02T15:00:00.000Z", deal: { stage: "Proposal", value: "$38,000", others: 1 }, lastCall: "2027-02-20T15:00:00.000Z" }),
  row(2, { deal: { stage: "Discovery", value: null, others: 0 } }), row(3, { domain: null }),
] };
const BODY: Body = { briefs: { today: { day: "2027-03-01", meetings: 1 }, tomorrow: { day: "2027-03-02", meetings: 2 }, next: null }, calendar: "ok", list: LIST, lists: null };
const page_ = (body: Partial<Body> = {}, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: accountsModule, state: "ready", asOf: "2027-03-01T08:10:00.000Z", sample: false, body: { ...BODY, ...body }, ...more });

const quote = (n: number, text: string, more = {}) => ({ id: `q${n}`, text, topic: "objection", saidOn: "2027-02-20", callTitle: "Demo with Harborlane Family Medicine", ...more });
const INVOLVED: Returns<"account">["involved"] = {
  deals: [{ id: "d1", name: "Harborlane: all sites", isOpen: true, count: 3,
    roles: [{ role: "pays", count: 1 }, { role: "uses", count: 1 }, { role: null, count: 1 }],
    people: [
      { id: "p1", name: "Dana Reyes", title: "Office manager", role: "uses", from: "guess", crmRole: null, talked: true },
      { id: "p2", name: "Lee Moss", title: "Finance manager", role: "pays", from: "crm", crmRole: "Budget holder", talked: false },
      { id: "p3", name: null, title: null, role: null, from: null, crmRole: null, talked: true },
    ],
    missing: [{ role: "decides", why: "nobody", persona: { key: "persona.operations_lead", statement: "The operations lead signs the contract." } }, { role: "pays", why: "silent", persona: { key: "persona.finance", statement: "Finance pays for it." } }] }],
  contacts: [{ id: "p1", name: "Dana Reyes", title: "Office manager" }, { id: "p2", name: "Lee Moss", title: "Finance manager" }, { id: "p4", name: "Ola Brandt", title: "Head nurse" }],
  personas: true,
};
const INVOLVED_FOR_READERS: Returns<"account">["involved"] = { ...INVOLVED, deals: INVOLVED.deals.map((deal) => ({ ...deal, people: null })), contacts: null };
const ACCOUNT: Returns<"account"> = {
  id: "c1", name: "Harborlane Family Medicine", domain: "harborlane.example", employees: "120", segment: "Clinic group",
  people: { count: 2, names: ["Dana Reyes", "Lee Moss"] },
  fit: [
    { key: "ideal_customer.size", statement: "Our best customers are clinics with 30 to 250 staff.", answer: "yes", why: "Your CRM says 120 people work there." },
    { key: "ideal_customer.sites", statement: "Our best customers run two or more sites.", answer: "unknown", why: "Nothing in your connected tools says this, so it's yours to judge." },
    { key: "ideal_customer.segment", statement: "We sell to regional networks.", answer: "no", why: "Your CRM puts it in the segment \"Clinic group\"." },
  ],
  deals: [{ id: "d1", name: "Harborlane: all sites", stage: "Proposal", value: "$38,000", isOpen: true, day: "2027-04-15" }, { id: "d2", name: "Harborlane: one site", stage: "Closed lost", value: null, isOpen: false, day: "2026-10-02" }],
  meetings: [{ id: "m1", startsAt: "2027-03-02T15:00:00.000Z", title: "Proposal review" }],
  tickets: {
    state: "ok", asOf: "2027-03-01T08:10:00.000Z", open: 3, urgent: 1, waiting: 1, oldest: { day: "2027-02-10", days: 19 }, topics: [{ topic: "Billing", count: 2 }, { topic: null, count: 1 }],
    listed: [{ id: "t1", day: "2027-02-26", days: 3, topic: "Billing", isUrgent: true, isWaiting: false }, { id: "t2", day: "2027-02-10", days: 19, topic: null, isUrgent: false, isWaiting: true }, { id: "t3", day: "2027-02-28", days: 1, topic: "Billing", isUrgent: false, isWaiting: false }],
  },
  quotes: [quote(1, "We lose a full day every month to the schedule."), quote(2, "I'd have to ask the rest of the team."), quote(3, "The price page confused two of us."), quote(4, "Our budget opens in spring.", { topic: "timing" })],
  promises: [{ ...quote(5, "I'll send the license list by Friday.", { topic: "promise" }), done: false, callId: "k1" }], quotesHidden: false,
  timeline: [
    { id: "k1", kind: "call", day: "2027-02-20", title: "Demo with Harborlane Family Medicine", detail: "20 min" }, { id: "e1", kind: "deal", day: "2027-02-20", title: "Stage: Demo to Proposal", detail: "Harborlane: all sites" },
    ...Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, kind: "lead" as const, day: `2027-01-${19 - i}`, title: "New lead from LinkedIn", detail: null })),
  ],
  older: false, involved: INVOLVED, customer: null,
  plans: [{ dealId: "d1", deal: "Harborlane: all sites", key: "competitor.brindlecrew", name: "Brindlecrew", on: "2027-02-20" }],
  news: { watched: true, last: { on: "2027-02-27", state: "ok", left: ["careers"] }, items: [{ id: "n1", kind: "place", title: "New office or region", sentence: "Harborlane opens a third location in Port Wexley.", url: "https://www.harborlane.example/news/third", day: "2027-02-24", dayFrom: "page", dismissed: false, sample: false }] },
};
const SOURCES = [{ id: "s1", label: "People at Harborlane Family Medicine", link: "/m/accounts?company=c1#people" }, { id: "s2", label: "Deal: Harborlane: all sites", link: "/m/accounts?company=c1#deal-d1" }, { id: "s3", label: "Demo with Harborlane Family Medicine, Feb 20, 2027", link: "/m/accounts?company=c1#quote-q4" }];
type Brief = Returns<"briefs">["briefs"][number];
const BRIEF: Brief = {
  meeting: { id: "m1", startsAt: "2027-03-02T15:00:00.000Z", title: "Proposal review", companyId: "c1", company: "Harborlane Family Medicine" },
  state: "ready", writtenAt: "2027-03-01T23:00:00.000Z",
  summary: [[{ kind: "text", text: "The deal is at ", source: null }, { kind: "value", text: "Proposal", source: "s2" }, { kind: "text", text: ".", source: null }]],
  who: [[{ kind: "value", text: "Dana Reyes", source: "s1" }]],
  standing: [[{ kind: "text", text: "Open deal, value: ", source: null }, { kind: "value", text: "$38,000", source: "s2" }]],
  said: [[{ kind: "quote", text: "Our budget opens in spring.", source: "s3" }]],
  questions: ["What has to happen before your budget opens?", "Who else needs to see the proposal?", "What would make the start easy for your team?"].map((text, i) => [{ kind: "text" as const, text, source: i ? "s2" : "s3" }]),
  notes: ["One guest isn't in your CRM, so we can't say who."], sources: SOURCES,
};
const NOT_YET: Brief = { ...BRIEF, meeting: { ...BRIEF.meeting, id: "m2", startsAt: "2027-03-02T19:30:00.000Z", company: "Aspenfield Clinic 2" }, state: "none", writtenAt: null, summary: [], questions: [] };
const CHANGED: Brief = { ...BRIEF, state: "changed", summary: [], questions: [], notes: ["Something changed since this brief was written."] };
const DAY: Returns<"briefs"> = { day: "2027-03-02", briefs: [BRIEF, NOT_YET], unmatched: 1, more: false };
const answers: Answers = { session, module: page_(), accounts: LIST, account: ACCOUNT, plan: PLAN, briefs: DAY };

test("a company's news: the sentence, its day and its source, and nothing for a company nobody looks at", async ({ page, api }) => {
  const server = await api({ ...answers, dismissNews: { ok: true } });
  await page.goto("/m/accounts?company=c1#news-n1");
  const news = page.getByRole("region", { name: "In the news" });
  await expect(news.getByRole("article")).toContainText("New office or regionFeb 24, 2027, harborlane.example");
  await expect(news).toContainText("Harborlane opens a third location in Port Wexley.");
  await expect(news.getByRole("link", { name: /^harborlane\.example/ })).toHaveAttribute("href", "https://www.harborlane.example/news/third");
  await expect(news).toContainText("Last looked Feb 27, 2027. It asks programs not to visit its careers page, so we left that alone.");
  await expect(page.locator("#news-n1")).toBeFocused();
  server.now({ account: { ...ACCOUNT, news: { watched: true, last: { on: "2027-02-27", state: "refused", left: [] }, items: [] } } });
  await news.getByRole("button", { name: "Dismiss: New office or region" }).click();
  await expect.poll(() => server.last("dismissNews")).toMatchObject({ params: { id: "n1" }, body: { dismissed: true } });
  await expect(news).toContainText("Its website asks programs not to visit, so we leave it alone.");
  server.now({ account: { ...ACCOUNT, news: { watched: false, last: null, items: [] } } });
  await page.goto("/m/accounts?company=c1");
  await expect(page.getByRole("region", { name: "Deals", exact: true })).toBeVisible();
  await expect(news).toHaveCount(0);
});

test("the list: tomorrow's briefs first, then companies, search and pages", async ({ page, api }) => {
  const server = await api({ ...answers, accounts: ({ query }) => (query.search === "zzz" ? { accounts: [], page: 1, more: false } : { accounts: [row(7)], page: Number(query.page), more: false }) });
  await page.goto("/m/accounts");
  await expect(page.getByRole("link", { name: "Open tomorrow's briefs" })).toHaveAttribute("href", "/m/accounts?day=2027-03-02");
  await expect(page.getByRole("link", { name: "Today's briefs" })).toBeVisible();
  const first = page.getByRole("listitem").filter({ hasText: "Harborlane Family Medicine" });
  await expect(first).toContainText("Meeting Mar 2, 2027, 10:00 AM EST");
  await expect(first).toContainText("Open deal: Proposal, $38,000 and 1 more");
  await expect(first).toContainText("Last call: Feb 20, 2027");
  // The first page came with the page itself.
  expect(server.sent.map((item) => item.key)).not.toContain("accounts");
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("Page 2")).toBeVisible();
  await expect(page.getByRole("link", { name: "Aspenfield Clinic 7" })).toBeVisible();
  await page.goBack();
  await expect(first).toBeVisible();
  await page.getByLabel("Find a company").fill("zzz");
  await page.keyboard.press("Enter");
  await expect(page.getByText("No company matches “zzz”.")).toBeVisible();
  await page.getByRole("link", { name: "Show all" }).click();
  await expect(first).toBeVisible();
  await expect(page.getByLabel("Find a company")).toHaveValue("");
});

test("the list while it loads, when it fails, and without a calendar", async ({ page, api }) => {
  const server = await api({ ...answers, module: NEVER });
  await page.goto("/m/accounts");
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: page_({ calendar: "none", briefs: { today: { day: "2027-03-01", meetings: 0 }, tomorrow: { day: "2027-03-02", meetings: 0 }, next: null } }) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No calendar is connected.")).toBeVisible();
  await expect(page.locator("#main").getByRole("link", { name: /brief/ })).toHaveCount(0);
  server.now({ module: page_({ calendar: "late" }, { state: "late" }) });
  await page.reload();
  await expect(page.getByText("The calendar hasn't been read for over a day.")).toBeVisible();
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  server.now({ module: page_({ calendar: "old_file", briefs: { today: { day: "2027-03-01", meetings: 0 }, tomorrow: { day: "2027-03-02", meetings: 0 }, next: "2027-03-08" } }) });
  await page.reload();
  await expect(page.getByText("The uploaded calendar file is over a week old.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the briefs for Monday, Mar 8, 2027" })).toBeVisible();
});

test("the plan for a deal with a competitor in it: from the company's page, and when there is nothing to plan", async ({ page, api }) => {
  const server = await api(answers);
  await page.goto("/m/accounts?company=c1");
  await page.getByRole("link", { name: "Open the plan against Brindlecrew for Harborlane: all sites" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Against Brindlecrew", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ask them about Brindlecrew" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "What was said about Brindlecrew" })).toContainText("The newest 3 of 9.");
  await expect(page.getByText("so it isn't shown.")).toBeVisible();
  const record = page.getByRole("region", { name: "Your record against Brindlecrew" });
  await expect(record).toContainText("You won 5 of 13 deals against Brindlecrew");
  await expect(record.getByRole("link", { name: "Aspenfield Clinic 2" })).toHaveAttribute("href", "/m/accounts?company=c2");
  await expect(page.getByText("We sign for one year at a time.")).toBeVisible();
  await expect(page.getByRole("link", { name: "See the whole card in the Brain" })).toHaveAttribute("href", "/m/brain?fact=competitor.brindlecrew");
  await looksRight(page, "plan", true);
  const [rival] = PLAN.rivals;
  server.now({ plan: { ...PLAN, crm: false, rivals: [{ ...rival!, record: { says: "No deal against Brindlecrew has ended yet.", won: 0, lost: 0, past: [] }, card: { ...rival!.card, questioned: true, ask: [] } }] } });
  await page.reload();
  await expect(page.getByText("The card for Brindlecrew doesn't say what to ask.")).toBeVisible();
  await expect(page.getByText("The card is in question.")).toBeVisible();
  await expect(page.getByText("because no owner turned that on")).toBeVisible();
  server.now({ plan: { ...PLAN, rivals: [] } });
  await page.reload();
  await expect(page.getByRole("heading", { name: "No competitor came up on this deal" })).toBeVisible();
  server.now({ plan: { ...PLAN, rivals: [], deal: { ...PLAN.deal, isOpen: false } } });
  await page.reload();
  await expect(page.getByRole("heading", { name: "This deal is over" })).toBeVisible();
  server.now({ plan: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ plan: NEVER });
  await page.reload();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  const asked = () => server.sent.filter((item) => item.key === "plan").length, before = asked();
  server.now({ plan: PLAN, session: withAccounts({ ...READER, sampleLoaded: false }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Plans are for owners and editors" })).toBeVisible();
  expect(asked()).toBe(before);
});

test("one company: what is coming, deals, words, promises, fit and what happened", async ({ page, api }) => {
  await api(answers);
  await page.goto("/m/accounts");
  await page.getByRole("link", { name: "Harborlane Family Medicine" }).click();
  await expect(page.getByRole("heading", { name: "Harborlane Family Medicine" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the brief for tomorrow" })).toHaveAttribute("href", "/m/accounts?day=2027-03-02");
  const fit = page.getByRole("region", { name: "Your ideal customer" });
  for (const answer of ["Yes", "No", "Unknown"]) await expect(fit.getByText(answer, { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Promises from calls" })).toContainText("We can't tell whether one was kept.");
  await expect(page.getByText("Our budget opens in spring.")).toBeHidden();
  await page.getByRole("button", { name: "Show 1 more" }).click();
  await expect(page.getByText("Our budget opens in spring.")).toBeVisible();
  await page.getByRole("button", { name: "Show 2 more days" }).click();
  await expect(page.getByText("Monday, Jan 11, 2027")).toBeVisible();
  const contacts = page.locator("#people");
  await expect(contacts.getByText("Dana Reyes")).toBeHidden();
  await page.getByText("2 contacts in your CRM").click();
  await expect(contacts.getByText("Dana Reyes")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: "Open tomorrow's briefs" })).toBeVisible();
});

test("a promise is ticked off and back again, and leads to its call", async ({ page, api }) => {
  const voices = { ...session.modules.at(-1)!, name: "voices", title: "Voices" };
  const server = await api({ ...answers, session: { ...session, modules: [...session.modules, voices] }, markPromise: { ok: true } });
  await page.goto("/m/accounts?company=c1#quote-q5");
  const promises = page.getByRole("region", { name: "Promises from calls" });
  await expect(promises.getByRole("link", { name: "Demo with Harborlane Family Medicine" })).toHaveAttribute("href", "/m/voices?open=k1");
  await expect(page.getByRole("region", { name: "What happened" }).getByRole("link", { name: "Demo with Harborlane Family Medicine" })).toHaveAttribute("href", "/m/voices?open=k1");
  server.now({ account: { ...ACCOUNT, promises: [{ ...ACCOUNT.promises[0]!, done: true }] } });
  await promises.getByRole("button", { name: /^Mark as done: I'll send the license list/ }).focus();
  await page.keyboard.press("Enter");
  await expect(promises.getByText("Done", { exact: true })).toBeVisible();
  expect(server.last("markPromise")).toMatchObject({ params: { id: "q5" }, body: { done: true } });
  server.now({ markPromise: new Refusal(409, "promise_gone", "This promise isn't here any more.", "Reload the page.") });
  await promises.getByRole("button", { name: /^Undo/ }).click();
  await expect(promises.getByRole("alert")).toContainText("This promise isn't here any more.");
  server.now({ session: withAccounts(READER) });
  await page.reload();
  await expect(promises).toContainText("I'll send the license list by Friday.");
  await expect(promises.getByRole("button")).toHaveCount(0);
});

test("who is involved in a deal: by role, what is a guess, who is missing, and a correction", async ({ page, api }) => {
  const server = await api({ ...answers, setDealRole: { ok: true } });
  await page.goto("/m/accounts?company=c1");
  const involved = page.getByRole("region", { name: "Who is involved" });
  await expect(involved).toContainText("3 contacts are on this deal.");
  await expect(involved.getByRole("listitem").filter({ hasText: "Dana Reyes" })).toContainText("A guess from the title");
  await expect(involved.getByRole("listitem").filter({ hasText: "Lee Moss" })).toContainText("Finance manager · “Budget holder” in your CRM · no talk with them yet that we can see");
  await expect(involved).toContainText("Nobody on this deal decides yet, as far as we know.");
  await expect(involved).toContainText("Nobody has talked yet to whoever pays, as far as we can see.");
  await expect(involved.getByRole("link", { name: "The operations lead signs the contract." })).toHaveAttribute("href", "/m/brain?fact=persona.operations_lead");
  await involved.getByRole("button", { name: "Change what Dana Reyes does" }).focus();
  await page.keyboard.press("Enter");
  await dialog(page).getByLabel("What they do").selectOption("decides");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. Nothing changed in your CRM.")).toBeVisible();
  expect(server.last("setDealRole")).toMatchObject({ params: { id: "d1" }, body: { personId: "p1", role: "decides" } });
  // Only people who aren't on the deal yet can be added.
  server.now({ setDealRole: new Refusal(409, "deal_person_gone", "This contact isn't with this company in your CRM any more.", "Reload the page and pick someone else.") });
  await involved.getByRole("button", { name: "Add a contact to Harborlane: all sites" }).click();
  await expect(dialog(page).getByLabel("Who").locator("option")).toHaveText(["Ola Brandt, Head nurse"]);
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("This contact isn't with this company in your CRM any more.");
});

test("a deal with one contact says so, and without personas the page says what is missing", async ({ page, api }) => {
  await api({ ...answers, account: { ...ACCOUNT, involved: { ...INVOLVED, personas: false, deals: [{ ...INVOLVED.deals[0]!, count: 1, roles: [{ role: "uses", count: 1 }], people: INVOLVED.deals[0]!.people!.slice(0, 1), missing: [] }] } } });
  await page.goto("/m/accounts?company=c1");
  await expect(page.getByText("Only one contact is on this deal. If they leave, you know nobody there.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add the people you sell to in Brain" })).toBeVisible();
});

test("a company without anything says so, and one that is gone leads back", async ({ page, api }) => {
  const server = await api({ ...answers, account: { ...ACCOUNT, domain: null, segment: null, employees: null, people: { count: 0, names: [] }, fit: [], deals: [], meetings: [], quotes: [], promises: [], timeline: [], involved: { deals: [], contacts: [], personas: false } } });
  await page.goto("/m/accounts?company=c1");
  for (const text of ["Your CRM has no more details.", "Your CRM has no deals with this company.", "Quotes come from calls whose recording was agreed to.", "No fact says who your ideal customer is yet.", "Nothing yet.", "0 contacts in your CRM."]) await expect(page.getByText(text).first()).toBeVisible();
  await expect(page.getByText("Promises")).toHaveCount(0);
  server.now({ account: new Refusal(404, "not_found", "There is nothing here.", "It may have been deleted.") });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("There is nothing here.");
  await expect(page.getByRole("link", { name: "All accounts" })).toBeVisible();
});

test("a reader sees the account without names, and no briefs", async ({ page, api }) => {
  const server = await api({ ...answers, session: withAccounts(READER), module: page_({ briefs: null }), account: { ...ACCOUNT, people: { count: 2, names: null }, quotes: [], promises: [], quotesHidden: true, involved: INVOLVED_FOR_READERS, meetings: [{ ...ACCOUNT.meetings[0]!, title: null }] } });
  await page.goto("/m/accounts");
  await expect(page.getByRole("link", { name: "Harborlane Family Medicine" })).toBeVisible();
  await expect(page.locator("#main").getByRole("link", { name: /brief/ })).toHaveCount(0);
  await page.goto("/m/accounts?company=c1");
  await expect(page.getByText("2 contacts in your CRM.")).toBeVisible();
  await expect(page.getByText("your role sees only the ones marked safe to use")).toBeVisible();
  await expect(page.getByRole("region", { name: "Who is involved" })).toContainText("3 contacts are on this deal.");
  await expect(page.getByRole("region", { name: "Who is involved" }).getByRole("button")).toHaveCount(0);
  await expect(page.locator("#main").getByRole("link", { name: /brief/ })).toHaveCount(0);
  await page.goto("/m/accounts?day=2027-03-02");
  await expect(page.getByRole("heading", { name: "Briefs are for owners and editors" })).toBeVisible();
  expect(server.sent.map((item) => item.key)).not.toContain("briefs");
});

test("briefs: every line leads to its source, and lands on it", async ({ page, api }) => {
  await api(answers);
  await page.goto("/m/accounts?day=2027-03-02");
  await expect(page.getByRole("heading", { name: "Tomorrow, Tuesday, Mar 2, 2027" })).toBeVisible();
  const brief = page.getByRole("article", { name: /10:00 AM EST, Harborlane/ });
  await expect(brief.getByRole("heading", { level: 4 })).toHaveText(["Who's coming", "Where things stand", "What they last said", "Ask them"]);
  for (const line of [...await brief.locator("h4 + ul > li").all(), brief.locator(".brief-summary")]) expect(await line.getByRole("link").count()).toBeGreaterThan(0);
  await expect(page.getByText("1 more meeting has guests whose company isn't in your CRM. We don't guess, so there's no brief.")).toBeVisible();
  // The fourth quote is folded away on the company's page, and opens by itself.
  await brief.getByRole("link", { name: "Our budget opens in spring." }).click();
  await expect(page.locator("#quote-q4")).toBeFocused();
  await expect(page.locator("#quote-q4")).toBeInViewport();
});

test("a brief can be made, made again, copied and printed", async ({ page, api, context }) => {
  const server = await api({ ...answers, briefs: { ...DAY, briefs: [NOT_YET, CHANGED] }, makeBrief: new Refusal(429, "too_many_tries", "That's a lot of tries.", "Wait 15 minutes.") });
  await page.goto("/m/accounts?day=2027-03-02");
  await page.getByRole("button", { name: "Make a brief now: Aspenfield Clinic 2" }).click();
  await expect(page.getByRole("alert")).toContainText("Wait 15 minutes.");
  server.now({ makeBrief: { ...NOT_YET, state: "ready", writtenAt: "2027-03-01T15:00:00.000Z", summary: BRIEF.summary, questions: BRIEF.questions } });
  await page.getByRole("button", { name: "Make a brief now: Aspenfield Clinic 2" }).click();
  const made = page.getByRole("article", { name: /Aspenfield Clinic 2/ });
  await expect(made.getByText("What has to happen before your budget opens?")).toBeVisible();
  await expect(made.getByText("Summary and questions by AI, Mar 1, 2027")).toBeVisible();
  await expect(made.getByRole("button", { name: /Make/ })).toHaveCount(0);
  expect(server.last("makeBrief").params).toEqual({ id: "m2" });
  await expect(page.getByRole("button", { name: "Make it again: Harborlane Family Medicine" })).toBeVisible();

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await made.getByRole("button", { name: /Copy/ }).click();
  await expect(page.getByText("Copied, with its sources.")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Aspenfield Clinic 2: Tuesday, Mar 2, 2027, 2:30 PM EST\nProposal review\n\nThe deal is at Proposal.\n\nWho's coming\n- Dana Reyes (People at Harborlane Family Medicine: http");
  expect(copied).toContain('- "Our budget opens in spring." (Demo with');

  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await page.getByRole("button", { name: "Print" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  await expect(made).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.locator(".side")).toBeHidden();
});

test("a day without a brief says why, and other days are a click away", async ({ page, api }) => {
  const server = await api({ ...answers, briefs: ({ query }) => ({ day: query.day!, briefs: [], unmatched: query.day === "2027-03-02" ? 2 : 0, more: false }) });
  await page.goto("/m/accounts?day=2027-03-02");
  await expect(page.getByText("none of the guests belongs to a company in your CRM")).toBeVisible();
  await page.getByRole("link", { name: "Day after" }).click();
  await expect(page.getByRole("heading", { name: "Wednesday, Mar 3, 2027" })).toBeVisible();
  await expect(page.getByText("Nothing is in the calendar for this day.")).toBeVisible();
  server.now({ briefs: new Refusal(400, "bad_input", "Something in the form needs another look.", "Fix the marked field.") });
  await page.goto("/m/accounts?day=soon");
  await expect(page.getByRole("alert")).toBeVisible();
});

test("Home says how many meetings to prepare for", async ({ page, api }) => {
  await api({ ...answers, module: ({ params }) => (params.name === "home" ? homePage({ body: { ...HOME, waiting: { ...HOME.waiting, meetings: { day: "2027-03-02", meetings: 2 } } } }) : page_()) });
  await page.goto("/");
  await page.getByRole("link", { name: "2 meetings to prepare for tomorrow" }).click();
  await expect(page.getByRole("heading", { name: "Tomorrow, Tuesday, Mar 2, 2027" })).toBeVisible();
});

// --- Connecting a calendar ---

const dialog = (page: Page) => page.getByRole("dialog");
const EMAIL = "groundroot@made-up-project.iam.gserviceaccount.com";
const calendarAnswers: Answers = { session: { ...WITH_CONNECTIONS, sampleLoaded: false }, module: connectionsPage() };

test("Google Calendar: the address to share with, a list of calendars, a wrong one, and saved", async ({ page, api }) => {
  const waiting = connection("google_calendar", { state: "needs_choice" });
  const server = await api({ ...calendarAnswers, module: connectionsPage({ google_calendar: waiting }), calendars: { email: EMAIL, calendars: [{ address: "maya@harborlane.example", shared: true }, { address: "dev@harborlane.example", shared: false }] } });
  await page.goto("/m/connections");
  await page.getByRole("region", { name: "Google Calendar", exact: true }).getByRole("button").first().click();
  await expect(dialog(page).getByLabel("Address of the service account")).toHaveValue(EMAIL);
  await expect(dialog(page).getByText("One calendar can't be read right now.")).toBeVisible();
  const list = dialog(page).getByLabel("Calendars to read");
  await expect(list).toHaveValue("maya@harborlane.example\ndev@harborlane.example");
  await list.fill("maya@harborlane.example\nnot an address");
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page).getByText(/Number 2 in your list isn't a full email address/)).toBeVisible();
  await list.fill("Maya@harborlane.example, dev@harborlane.example");
  server.now({ saveCalendars: new Refusal(400, "calendar_not_shared", "The second calendar can't be read.", "Share it, then save again.") });
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("The second calendar can't be read.");
  server.now({ saveCalendars: { next: "syncing", id: waiting.id }, module: connectionsPage({ google_calendar: connection("google_calendar") }) });
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => server.lastBody("saveCalendars")).toEqual({ calendars: ["maya@harborlane.example", "dev@harborlane.example"] });
  await expect(dialog(page).getByLabel("Calendars to read")).toHaveCount(0);
});

test("a calendar file: nothing chosen, refused, then read", async ({ page, api }) => {
  const server = await api({ ...calendarAnswers, connect: { next: "upload", id: "src-google_calendar" }, uploadCalendar: new Refusal(400, "calendar_file", "We can't read this file as a calendar.", "Choose the .ics file.") });
  await page.goto("/m/connections");
  await page.getByRole("region", { name: "Google Calendar", exact: true }).getByRole("button", { name: /file/i }).click();
  await dialog(page).getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("No file is chosen yet.");
  await dialog(page).getByLabel("Calendar file").setInputFiles({ name: "work.ics", mimeType: "text/calendar", buffer: Buffer.from("BEGIN:VCALENDAR\r\nEND:VCALENDAR") });
  await dialog(page).getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("We can't read this file as a calendar.");
  server.now({ uploadCalendar: { meetings: 5, matched: 3 } });
  await dialog(page).getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog(page).getByText(/5 meetings with someone from outside/)).toBeVisible();
  await expect(dialog(page).getByText(/3 of them are with a/)).toBeVisible();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toHaveCount(0);
});

test("with the keyboard alone: from the list to a brief and its source", async ({ page, api }) => {
  await api(answers);
  await page.goto("/m/accounts");
  const press = async (name: string | RegExp) => { const target = page.getByRole("link", { name }).first(); await target.focus(); await expect(target).toBeFocused(); await page.keyboard.press("Enter"); };
  await press("Open tomorrow's briefs");
  await expect(page.getByRole("heading", { name: /^Tomorrow, / })).toBeVisible();
  await press("$38,000");
  await expect(page.locator("#deal-d1")).toBeFocused();
});

// --- Looks ---

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, path: string, answers?: Answers, open?: (page: Page) => Promise<void>][] = [
  ["accounts", "/m/accounts"], ["accounts without a calendar", "/m/accounts", { module: page_({ calendar: "none" }) }],
  ["one account", "/m/accounts?company=c1#deal-d1"], ["briefs", "/m/accounts?day=2027-03-02"], ["briefs that changed", "/m/accounts?day=2027-03-02", { briefs: { ...DAY, briefs: [CHANGED] } }],
  ["an account for a reader", "/m/accounts?company=c1", { session: withAccounts(READER), account: { ...ACCOUNT, people: { count: 2, names: null }, quotes: [], promises: [], quotesHidden: true, involved: INVOLVED_FOR_READERS } }],
  ["who does what dialog", "/m/accounts?company=c1", {}, async (page) => { await page.getByRole("button", { name: "Change what Dana Reyes does" }).click(); await dialog(page).getByLabel("What they do").waitFor(); }],
  ["briefs for an editor on an empty day", "/m/accounts?day=2027-03-02", { session: withAccounts(EDITOR), briefs: { day: "2027-03-02", briefs: [], unmatched: 0, more: false } }],
  ["calendars dialog", "/m/connections", { ...calendarAnswers, module: connectionsPage({ google_calendar: connection("google_calendar", { state: "needs_choice" }) }), calendars: { email: EMAIL, calendars: [{ address: "dev@harborlane.example", shared: false }] } }, async (page) => { await page.getByRole("region", { name: "Google Calendar", exact: true }).getByRole("button").first().click(); await dialog(page).getByLabel("Calendars to read").waitFor(); }],
  ["calendar file dialog", "/m/connections", calendarAnswers, async (page) => { await page.getByRole("region", { name: "Google Calendar", exact: true }).getByRole("button", { name: /file/i }).click(); await dialog(page).getByLabel("Calendar file").waitFor(); }],
];
for (const [name, path, more, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api({ ...answers, ...more });
    await page.goto(path);
    await page.waitForFunction(() => document.querySelector("h1") && !document.querySelector(".skeleton"));
    await open?.(page);
    const check = async (how: string) => {
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replaceAll(" ", "-")}-${how}.png`, fullPage: true });
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
    };
    await check("light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => {
      const sheet = document.styleSheets[0]!;
      sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg")).map((element) => `${element.tagName}.${element.className}`);
    })).toEqual([]);
  });
}

test("support tickets: how many, how old and about what, and what to do when nothing is there", async ({ page, api }) => {
  const show = (tickets: Partial<typeof ACCOUNT.tickets>, more: Partial<typeof ACCOUNT> = {}): Answers => ({ ...answers, account: { ...ACCOUNT, ...more, tickets: { ...ACCOUNT.tickets, ...tickets } } });
  const server = await api(answers), section = page.getByRole("region", { name: "Support tickets" }), nothing = { open: 0, urgent: 0, waiting: 0, oldest: null, topics: [], listed: [] };
  await page.goto("/m/accounts?company=c1#tickets");
  await expect(section).toContainText("3 open tickets, 1 urgent, 1 waiting for the customer. The oldest was opened 19 days ago, on Feb 10, 2027.");
  await expect(section).toContainText("About: Billing (2)");
  await expect(section.getByRole("listitem")).toHaveCount(3);
  await expect(section.getByRole("listitem").first()).toContainText("Urgent");
  await expect(section).toContainText("What was written in them isn't read.");
  const says = async (next: Answers, text: string) => { server.now(next); await page.reload(); await expect(section).toContainText(text); };
  await says(show({ state: "late" }), "Your support tool hasn't been read since.");
  await says(show({ state: "old_file" }), "These are from a file of Mar 1, 2027. Upload a newer one");
  await says(show({ open: 40 }), "The first 3 are shown");
  await says(show({ ...nothing, state: "waiting" }), "haven't come in yet");
  await says(show(nothing), "No open ticket that we know of.");
  await says(show(nothing, { domain: null }), "your CRM has none for this one");
  await says(show({ ...nothing, state: "none" }), "No support tool is connected, so we can't tell.");
  await expect(section.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/m/connections");
});

test("customers: loading, error, empty, and everyone with reasons that open their source", async ({ page, api }) => {
  const connected = { ...answers, session: { ...session, modules: [...session.modules, ...WITH_CONNECTIONS.modules.filter((module) => module.name === "connections")] } };
  const server = await api({ ...connected, customers: NEVER });
  await page.goto("/m/accounts");
  await page.getByRole("link", { name: "Customers", exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/m\/accounts\?customers=all$/);
  await expect(page.getByRole("link", { name: "Customers", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ ...connected, customers: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ ...connected, customers: NO_CUSTOMERS });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No customers yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Connections" })).toBeVisible();

  server.now({ ...connected, customers: CUSTOMERS });
  await page.reload();
  const risk = page.getByRole("region", { name: "Renewal coming, and something is wrong" }).or(page.locator("section").filter({ has: page.getByRole("heading", { name: "Renewal coming, and something is wrong" }) })).first();
  await expect(risk).toContainText("2 customers renew in the next 90 days.");
  await expect(risk.getByRole("link", { name: "No contact since Dec 10, 2026." })).toHaveAttribute("href", "/m/accounts?company=c1#customer");
  // What was said on a call opens the call.
  await expect(risk.getByRole("link", { name: "They named a problem on Dec 8, 2026." })).toHaveAttribute("href", /^\/m\/(voices\?open=k1|accounts\?company=c1#quote-q1)$/);
  await expect(risk.getByRole("link", { name: "Open the brief: Harborlane Family Medicine" })).toHaveAttribute("href", "/m/accounts?renewal=c1");
  await expect(page.getByText("4 renewal dates to check.")).toBeVisible();
  await expect(page.getByText("We don't guess a date.")).toBeVisible();
  const last = page.locator(".listing").getByRole("listitem").filter({ hasText: "Aspenfield Clinic 5" });
  await expect(last).toContainText("Date missing");
  await expect(page.locator(".listing").getByRole("listitem").filter({ hasText: "Aspenfield Clinic 4" })).toContainText("Date has passed");
  expect(await page.locator("main").textContent()).not.toMatch(/health score|\d+ points/i);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("link", { name: "3 without one" }).click();
  await expect(page.getByRole("heading", { name: "Customers without a renewal date" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "May be ready for more" })).toBeHidden();
  expect(server.sent.filter((item) => item.key === "customers").length).toBeGreaterThan(1);
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page).toHaveURL(/\/m\/accounts\?customers=missing&page=2$/);
});

test("customers: it says when nobody can tell who was quiet, and when the last contacts are old", async ({ page, api }) => {
  const server = await api({ ...answers, customers: { ...CUSTOMERS, contact: { state: "off", late: false }, knowsUse: false } });
  await page.goto("/m/accounts?customers=all");
  await expect(page.getByText("so we can't say who was quiet")).toBeVisible();
  server.now({ ...answers, customers: { ...CUSTOMERS, contact: { state: "ok", late: true } } });
  await page.reload();
  await expect(page.getByText("The last contacts may be out of date.")).toBeVisible();
});

test("the brief before a renewal: someone at risk isn't sold more", async ({ page, api }) => {
  const server = await api({ ...answers, renewalBrief: RISKY_BRIEF });
  await page.goto("/m/accounts?renewal=c1");
  await expect(page.getByRole("heading", { name: "Harborlane Family Medicine" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What to do" })).toBeVisible();
  await expect(page.getByText("The front desk wouldn't want to go back.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What they may need more of" })).toBeHidden();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  server.now({ ...answers, renewalBrief: CALM_BRIEF });
  await page.reload();
  await expect(page.getByRole("heading", { name: "What they may need more of" })).toBeVisible();
  await expect(page.getByText("Nothing that your tools show.")).toBeVisible();
  server.now({ ...answers, renewalBrief: new Refusal(404, "no_renewal", "There is no renewal to get ready for here.", "Look at the date on the company's page.") });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("There is no renewal to get ready for here.");
});

test("a reader sees the customers, and no brief", async ({ page, api }) => {
  await api({ ...answers, session: withAccounts(READER), customers: CUSTOMERS });
  await page.goto("/m/accounts?customers=all");
  await expect(page.getByRole("heading", { name: "All customers" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Open the brief/ })).toHaveCount(0);
  await page.goto("/m/accounts?renewal=c1");
  await expect(page.getByText("Briefs are for owners and editors")).toBeVisible();
});

test("a company that is a customer says so on its page", async ({ page, api }) => {
  await api({ ...answers, account: { ...ACCOUNT, customer: CUSTOMER } });
  await page.goto("/m/accounts?company=c1#customer");
  const part = page.locator("#customer");
  await expect(part).toBeVisible();
  await expect(part).toContainText("1 open, the oldest since Feb 25, 2027");
  await expect(part.getByRole("link", { name: "Open the renewal brief" })).toHaveAttribute("href", "/m/accounts?renewal=c1");
});

for (const [name, path] of [["customers", "customers=all"], ["renewal-risk", "renewal=c1"], ["renewal-more", "renewal=c2"], ["as-customer", "company=c1"]] as const) {
  test(`${name} looks right in light, dark and on a phone`, async ({ page, api }) => {
    await api({ ...answers, customers: CUSTOMERS, renewalBrief: name === "renewal-more" ? CALM_BRIEF : RISKY_BRIEF, account: { ...ACCOUNT, customer: CUSTOMER } });
    await page.goto(`/m/accounts?${path}`);
    await page.getByRole("heading", { name: { customers: "All customers", "renewal-risk": "What to do", "renewal-more": "What to do", "as-customer": "As a customer" }[name] }).waitFor();
    await looksRight(page, name, true);
  });
}
