// The Signals page: its states, every flow in it, and how it looks and reads.
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { ChangesBody as Body } from "../../src/modules/signals/output.ts";
import { looksRight } from "./looks.ts";
import { type Answers, expect, HOME, homePage, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";

const about: Returns<"module">["module"] = { name: "signals", title: "Signals", description: "What changed on the web pages you watch, and which companies suddenly got active.", menu: { group: "work", note: null }, release: 4, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [], actions: [], pages: [] };
const owner = { ...OWNER, modules: [OWNER.modules[0]!, about] }, reader = { ...READER, modules: [READER.modules[0]!, about] };
const PRICES: Body["changes"][number] = {
  id: "c1", pageId: "p1", url: "https://brindlecrew.example/pricing", title: "Brindlecrew pricing", kind: "competitor", at: "2027-03-01T11:45:00.000Z", status: "draft", sharedBy: null, sample: false,
  added: ["One plan at $14 per person per month, on a three-year contract."], removed: ["One plan at $12 per person per month, on a three-year contract.", "Free setup for new clinics."], more: 3, summary: "The price went from $12 to $14 per person per month, and free setup is no longer listed.",
};
const watched = (id: string, url: string, title: string | null, more: Partial<Body["pages"][number]> = {}): Body["pages"][number] => ({ id, url, title, kind: "competitor", state: "ok", misses: 0, flagged: false, lastSeenAt: "2027-03-01T11:45:00.000Z", sample: false, ...more });
const NEWS: Body["news"]["items"][number] = { id: "n1", kind: "funding", title: "New funding", sentence: "Larkhollow Clinic has raised $4 million to open two more sites.", url: "https://larkhollow.example/news/funding", day: "2027-02-24", dayFrom: "page", dismissed: false, sample: false, company: { id: "a1", name: "Larkhollow Clinic" } };
const FULL: Body = {
  canEdit: true, ai: "on",
  changes: [
    PRICES,
    { ...PRICES, id: "c2", pageId: "p2", url: "https://clinicpartners.example/tools", title: "Tools our members use", kind: "partner", at: "2027-02-25T11:45:00.000Z", status: "approved", sharedBy: "Dev Kowalczyk", added: ["Quillmere Shifts: staff schedules in minutes"], removed: [], more: 0, summary: null },
    { ...PRICES, id: "c3", at: "2027-02-20T11:45:00.000Z", status: "dismissed", added: ["Join us at the spring fair"], removed: [], more: 0, summary: null },
  ],
  accounts: {
    period: { from: "2027-02-22", to: "2027-02-28" }, notes: ["Meetings are left out until there are nine weeks of them."],
    active: [{ id: "a1", name: "Larkhollow Clinic", count: 14, why: "5 leads, 1 call, and 8 deal updates in 7 days. Usually less than one a week.", rows: [{ kind: "deal", on: "2027-02-27", title: "Larkhollow: all sites" }, { kind: "call", on: "2027-02-26", title: "Call" }, { kind: "lead", on: "2027-02-25", title: "Lead from LinkedIn" }] }],
    hidden: [{ id: "a2", name: "Fernbank Pediatrics", until: "2027-03-20T15:00:00.000Z" }],
  },
  news: { watching: false, items: [] },
  pages: [
    watched("p1", "https://brindlecrew.example/pricing", "Brindlecrew pricing"), watched("p2", "https://clinicpartners.example/tools", "Tools our members use", { kind: "partner" }),
    watched("p3", "https://www.ovelshift.example/plans/", null, { state: "refused" }), watched("p4", "https://shiftwell.example/news", "Shiftwell news", { state: "failed", misses: 4, flagged: true }), watched("p5", "https://quillmere.example/pricing", "Quillmere pricing", { kind: "own", state: "failed", misses: 1 }),
  ],
};
const WITH_NEWS: Body = { ...FULL, news: { watching: true, items: [NEWS, { ...NEWS, id: "n2", kind: "hiring", title: "New job in a team you serve: office manager", sentence: "Office Manager, full time", url: "https://tidewell.example/careers", dayFrom: "seen", company: { id: "a4", name: "Tidewell Pediatrics" } }, { ...NEWS, id: "n3", dismissed: true }] } };
const EMPTY: Body = { canEdit: true, ai: "on", changes: [], accounts: { period: null, notes: ["Nothing here belongs to a company yet. Connect your CRM, calls or calendar under Connections."], active: [], hidden: [] }, news: { watching: false, items: [] }, pages: [] };
const AS_READER: Body = { ...FULL, canEdit: false, ai: null, changes: [FULL.changes[1]!], accounts: { ...FULL.accounts, hidden: [] } };
const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, body, ...more });
const answers = (body: Body = FULL, more: Answers = {}): Answers => ({ session: owner, module: pageOf(body), addPage: { id: "p9" }, checkPage: { state: "ok", changed: false }, removePage: { ok: true }, settleSignal: { ok: true }, draftFromSignal: { added: true }, hideAccount: { ok: true }, dismissNews: { ok: true }, ...more });
const bodies = (server: { sent: { key: string; body: unknown }[] }, key: string) => server.sent.filter((one) => one.key === key).map((one) => one.body);
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("loading, empty, error and late", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { module: NEVER }));
  await page.goto("/m/signals");
  await expect(page.getByRole("heading", { level: 1, name: "Signals" })).toBeVisible();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now(answers(EMPTY));
  await button(page, "Try again").click();
  await expect(page.getByRole("heading", { name: "No signals yet" })).toBeVisible();
  await expect(button(page, "Watch a page")).toHaveCount(1);
  server.now({ module: pageOf(FULL, { state: "late" }) });
  await page.reload();
  await expect(page.getByRole("note")).toContainText("Late");
  await expect(page.locator("main h2")).toHaveText(["What changed on the pages", "Companies that got active", "Pages you watch"]);
});

test("a change shows the lines, what the AI wrote and where it's from, and pages say in words how they are", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/signals");
  const change = page.getByRole("article").filter({ hasText: "The price went from" });
  await expect(change.getByRole("link", { name: "Brindlecrew pricing" })).toHaveAttribute("href", "https://brindlecrew.example/pricing");
  await expect(change).toContainText("Written by AI from the lines below.");
  await expect(change.locator("ins")).toHaveText(["One plan at $14 per person per month, on a three-year contract."]);
  await expect(change.locator("del")).toHaveCount(2);
  await expect(change).toContainText("3 more lines changed.");
  const pages = page.getByRole("region", { name: "Pages you watch" }).getByRole("listitem");
  await expect(pages.nth(2)).toContainText("This page asks programs not to visit, so we leave it alone.");
  await expect(pages.nth(2)).toContainText("ovelshift.example/plans");
  await expect(pages.nth(3)).toContainText("We couldn't read it 4 times in a row.");
  await expect(pages.nth(4)).toContainText("We try again tomorrow.");
});

for (const [ai, words] of [["off", "The AI is switched off, so changes show without a one-line summary."], ["limit", "The AI limit is used up"]] as const) {
  test(`with the AI ${ai}, the page works and says so`, async ({ page, api }) => {
    await api(answers({ ...FULL, ai, changes: [{ ...PRICES, summary: null }] }));
    await page.goto("/m/signals");
    await expect(page.getByText(words)).toBeVisible();
    await expect(page.locator("ins")).toBeVisible();
  });
}

test("adding a page keeps what was typed when it is refused, and says why", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { addPage: new Refusal(409, "watch_refused", "This page asks programs not to visit, so we leave it alone.", "Pick another page.") }));
  await page.goto("/m/signals");
  await button(page, "Watch a page").click();
  await expect(dialog(page).getByLabel("Address of the page")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByText("Enter the page's address.")).toBeVisible();
  await dialog(page).getByLabel("Address of the page").fill("https://ovelshift.example/plans");
  await dialog(page).getByLabel("Whose page is it?").selectOption("Partner");
  await dialog(page).getByRole("button", { name: "Watch it" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("asks programs not to visit");
  await expect(dialog(page).getByLabel("Address of the page")).toHaveValue("https://ovelshift.example/plans");
  server.now({ addPage: { id: "p9" }, module: pageOf(FULL) });
  await dialog(page).getByRole("button", { name: "Watch it" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "From tomorrow on" })).toBeVisible();
  expect(bodies(server, "addPage").at(-1)).toEqual({ address: "https://ovelshift.example/plans", kind: "partner" });
  await expect(page.getByRole("heading", { name: "Pages you watch" })).toBeVisible();
});

test("share, dismiss and bring back", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/signals");
  await expect(page.getByRole("article").first()).toBeVisible();
  server.now({ module: pageOf({ ...FULL, changes: [{ ...PRICES, status: "approved", sharedBy: "Maya Ortiz" }, ...FULL.changes.slice(1)] }) });
  await button(page, /^Share with the team: Brindlecrew/).click();
  await expect(page.getByText("Shared by Maya Ortiz")).toBeVisible();
  await button(page, /^Dismiss: Brindlecrew/).click();
  await page.getByText("Show 1 dismissed").click();
  await button(page, /^Bring back/).click();
  await expect.poll(() => bodies(server, "settleSignal")).toEqual([{ to: "approved" }, { to: "dismissed" }, { to: "draft" }]);
});

test("a refusal shows beside the button that was pressed", async ({ page, api }) => {
  await api(answers(FULL, { settleSignal: REFUSED }));
  await page.goto("/m/signals");
  const change = page.getByRole("article").filter({ hasText: "The price went from" });
  await change.getByRole("button", { name: /^Dismiss/ }).click();
  await expect(change.getByRole("alert")).toContainText("Something went wrong on our side.");
});

test("a competitor's change becomes a draft in Brain, with words a person can change", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/signals");
  await expect(button(page, /^Add to Brain/)).toHaveCount(1); // not for the partner's page
  await button(page, /^Add to Brain: Brindlecrew/).click();
  await expect(dialog(page).getByLabel("The fact")).toHaveValue(`Brindlecrew pricing: ${PRICES.summary}`);
  await dialog(page).getByLabel("The fact").fill("Brindlecrew asks $14 per person per month.");
  await dialog(page).getByRole("button", { name: "Add the draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The draft is in Brain." })).toBeVisible();
  expect(bodies(server, "draftFromSignal")).toEqual([{ statement: "Brindlecrew asks $14 per person per month." }]);
});

test("a company shows what is behind it, can be hidden and shown again", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/signals");
  const company = page.getByRole("article").filter({ hasText: "Larkhollow Clinic" });
  await expect(company).toContainText("8 deal updates in 7 days. Usually less than one a week.");
  await company.getByText("Show what's behind it").click();
  await expect(company.getByRole("listitem")).toHaveText([/Larkhollow: all sites.*Feb 27/, /Call.*Feb 26/, /Lead from LinkedIn.*Feb 25/]);
  await expect(company).toContainText("And 11 more.");
  await button(page, "Hide for 30 days: Larkhollow Clinic").click();
  await expect(page.getByRole("status").filter({ hasText: "hidden for 30 days" })).toBeVisible();
  await page.getByText("Show 1 hidden").click();
  await button(page, "Show again: Fernbank Pediatrics").click();
  await expect.poll(() => bodies(server, "hideAccount")).toEqual([{ hidden: true }, { hidden: false }]);
});

test("checking now says what came of it, and stopping asks first", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/signals");
  await button(page, "Check now: Brindlecrew pricing").click();
  await expect(page.getByRole("status").filter({ hasText: "Nothing changed since the last look." })).toBeVisible();
  server.now({ checkPage: { state: "refused", changed: false } });
  await button(page, "Ask again: ovelshift.example/plans").click();
  await expect(page.getByRole("status").filter({ hasText: "so we left it alone" })).toBeVisible();
  await button(page, "Stop watching: Shiftwell news").click();
  await expect(dialog(page)).toContainText("every change we noted on it are deleted");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  expect(bodies(server, "removePage")).toEqual([]);
  await button(page, "Stop watching: Shiftwell news").click();
  await dialog(page).getByRole("button", { name: "Stop watching" }).click();
  await expect(page.getByRole("status").filter({ hasText: "We don't watch it any more." })).toBeVisible();
});

test("saved, but the page couldn't be read again", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/signals");
  await expect(page.getByRole("article").first()).toBeVisible();
  server.now({ module: REFUSED });
  await button(page, /^Dismiss: Brindlecrew/).click();
  await expect(page.getByRole("note")).toContainText("Your change is saved");
});

test("a reader sees what is shared and can change nothing", async ({ page, api }) => {
  await api(answers(AS_READER, { session: reader }));
  await page.goto("/m/signals");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.locator("main").getByRole("button")).toHaveCount(0);
});

test("the sample's page has no link and can't be checked", async ({ page, api }) => {
  await api(answers({ ...FULL, changes: [{ ...PRICES, sample: true }], pages: [watched("smp_page_1", "https://brindlecrew.example/pricing", "Brindlecrew pricing", { sample: true })] }));
  await page.goto("/m/signals");
  await expect(page.getByText("from the sample")).toBeVisible();
  await expect(page.locator("main").getByRole("link")).toHaveCount(0);
  await expect(button(page, /^Check now/)).toHaveCount(0);
});

test("Home points at new changes and at campaigns to get ready", async ({ page, api }) => {
  const campaigns = { ...about, name: "campaigns", title: "Campaigns" };
  await api({ session: { ...owner, modules: [...owner.modules, campaigns] }, module: homePage({ body: { ...HOME, waiting: { ...HOME.waiting, signals: 2, campaigns: 1 } } }) });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /2 changes on pages you watch/ })).toHaveAttribute("href", "/m/signals");
  await expect(page.getByRole("link", { name: /1 planned campaign to get ready/ })).toHaveAttribute("href", "/m/campaigns");
});

for (const [name, body, session, open] of [["signals", FULL, owner, null], ["signals-empty", EMPTY, owner, null], ["signals-reader", AS_READER, reader, null], ["signals-add", FULL, owner, "Watch a page"], ["signals-fact", FULL, owner, /^Add to Brain/], ["signals-stop", FULL, owner, "Stop watching: Shiftwell news"]] as const) {
  test(`looks right: ${name}`, async ({ page, api }) => {
    await api(answers(body, { session }));
    await page.goto("/m/signals");
    await expect(page.locator("main h2").first()).toBeVisible();
    if (open) await button(page, open).first().click();
    else for (const more of await page.locator("main details > summary").all()) await more.click();
    await looksRight(page, name, !open);
  });
}

test("news from companies on your lists: dismiss it, and bring it back", async ({ page, api }) => {
  const server = await api(answers(WITH_NEWS));
  await page.goto("/m/signals");
  const news = page.getByRole("region", { name: "News from companies on your lists" });
  await expect(news.getByRole("article").first()).toContainText("Larkhollow Clinic: New fundingFeb 24, 2027, larkhollow.example");
  await expect(news.getByRole("article").nth(1)).toContainText("First seen Feb 24, 2027");
  await news.getByRole("button", { name: "Dismiss: New funding, Larkhollow Clinic" }).click();
  await expect.poll(() => server.last("dismissNews")).toMatchObject({ params: { id: "n1" }, body: { dismissed: true } });
  await news.getByText("Show 1 dismissed").click();
  await news.getByRole("button", { name: "Bring back: New funding, Larkhollow Clinic" }).click();
  await expect.poll(() => server.last("dismissNews")).toMatchObject({ params: { id: "n3" }, body: { dismissed: false } });
  server.now(answers({ ...WITH_NEWS, canEdit: false, ai: null, news: { watching: true, items: [] } }, { session: reader }));
  await page.goto("/m/signals");
  await expect(news).toContainText("Nothing new. Each company gets a visit about once a week.");
  await expect(news.getByRole("button")).toHaveCount(0);
});

test("how it looks: news in Signals", async ({ page, api }) => {
  await api(answers(WITH_NEWS));
  await page.goto("/m/signals");
  await expect(page.getByText("Office Manager, full time")).toBeVisible();
  await looksRight(page, "signals-news", true);
});
