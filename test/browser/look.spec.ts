// Automatic accessibility checks and layout, on every page and dialog, in
// light and dark, on a desktop and on a phone. Then size and security headers.
import { gzipSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { CALM_BRIEF, CUSTOMERS, RISKY_BRIEF } from "./customer-answers.ts";
import { ACCOUNTS_PAGE, PLAN, withAccounts } from "./account-answers.ts";
import { LIST, LISTS, listsAnswer, SIMILAR, withTargets } from "./account-lists-answers.ts";
import { ANSWER, CHATS, PLAIN, turn } from "./answers.ts";
import { ASSISTANT_OFF, MADE, NO_KEYS, STRANGER } from "./assistant-answers.ts";
import { AS_OWNER as AUTOMATIONS_OWNER, automationsPage, SOME } from "./automations-answers.ts";
import { LATE, MIXED, NO_NUMBERS } from "./board.ts";
import { atRiskAnswer, LEADS, leadsAnswer, TEAM_RISKS, withLists } from "./follow-ups-answers.ts";
import { ALERT, EXPORT_READY, type Answers, askPage, CODES, EMPTY_HOME, expect, HEALTH, homePage, NEW_INSTALL, NEW_OWNER, numbersPage, OWNER, READER, REFUSED, STARTED, test, TOKEN, VISITOR, withAsk, withNumbers, WITH_CONNECTIONS } from "./mock.ts";
import { dark } from "./looks.ts";
import { REOPENS, reopenPage, withReopen } from "./reopen-answers.ts";
import { abPage, EMAIL, reportPage, REVENUE, WIN_LOSS, withReports } from "./report-answers.ts";

const alerts = { alerts: [ALERT] };
const link = { url: `https://hub.example/reset#${TOKEN}`, expiresAt: "2027-03-08T15:00:00.000Z" };
const click = (...names: string[]) => async (page: Page) => { for (const name of names) await page.getByRole("button", { name, exact: true }).last().click(); };
const lookUp = async (page: Page) => { await page.getByLabel("Their email address").fill("odalys@vantrell.example"); await page.getByRole("button", { name: "Look them up" }).click(); await page.getByRole("heading", { name: "What we found" }).waitFor(); };
const password = async (page: Page) => page.getByRole("textbox", { name: "Your password" }).fill("tangerine bicycle parade");
const scan = async (page: Page) => { await password(page); await click("Continue")(page); await page.getByRole("img", { name: /QR code/ }).waitFor(); };
const codes = async (page: Page) => { await scan(page); await page.getByRole("textbox", { name: "Code" }).fill("123456"); await click("Turn it on")(page); await page.getByRole("list", { name: "Backup codes" }).waitFor(); };
const toCode = async (page: Page) => { await page.getByLabel("Email").fill("maya@harborlane.example"); await page.getByLabel("Password", { exact: true }).fill("tangerine bicycle parade"); await click("Sign in")(page); await page.getByRole("heading", { name: "Enter your code" }).waitFor(); };
const NEW_TEAM = { ...OWNER, sampleLoaded: false, modules: [...OWNER.modules, { ...OWNER.modules[0]!, name: "brain", title: "Brain", description: "What your company agreed on." }] };
const setUp = { session: NEW_OWNER, startTwoStep: STARTED, confirmTwoStep: CODES };
const withTwoSteps = { session: { ...READER, person: { ...READER.person!, twoStep: true } }, newBackupCodes: CODES };
const pages: [name: string, path: string, answers?: Answers, open?: (page: Page) => Promise<void>][] = [
  ["sign in", "/sign-in", { session: VISITOR }],
  ["the code at sign-in", "/sign-in", { session: VISITOR, signIn: { ok: true, codeNeeded: true } }, toCode],
  ["a backup code at sign-in", "/sign-in", { session: VISITOR, signIn: { ok: true, codeNeeded: true } }, async (page) => { await toCode(page); await click("Use a backup code", "Sign in")(page); }],
  ["two-step sign-in, for a new owner", "/two-step", { session: NEW_OWNER }, click("Continue")],
  ["the QR code", "/two-step", setUp, scan],
  ["backup codes", "/two-step", setUp, codes],
  ["a new phone", "/two-step", withTwoSteps],
  ["settings without two-step sign-in", "/settings", { session: READER }],
  ["new backup codes dialog", "/settings", withTwoSteps, async (page) => { await click("Make new backup codes")(page); await password(page); await page.getByRole("textbox", { name: "Code" }).fill("123456"); await click("Make new codes")(page); await page.getByRole("list", { name: "Backup codes" }).waitFor(); }],
  ["turn off dialog", "/settings", withTwoSteps, click("Turn it off")],
  ["reset two-step dialog", "/people", {}, click("Manage Dev Kowalczyk", "Reset two-step sign-in of Dev Kowalczyk")],
  ["setup with mistakes", "/setup", { session: NEW_INSTALL }, click("Create the workspace")],
  ["restore", "/restore", { session: NEW_INSTALL }],
  ["welcome", "/welcome", { session: NEW_TEAM }],
  ["welcome without AI", "/welcome", { session: NEW_TEAM, learn: { ai: "off", website: null, run: null } }],
  ["invite", `/invite#${TOKEN}`, { session: VISITOR }],
  ["reset", `/reset#${TOKEN}`, { session: VISITOR, lookUpLink: { purpose: "reset", email: "dev@harborlane.example", role: "editor", workspaceName: "Harbor Lane Software" } }],
  ["home", "/", { alerts }],
  ["empty home", "/", { module: homePage({ body: EMPTY_HOME }) }],
  ["late home", "/", { module: homePage({ state: "late" }) }],
  ["automations", "/m/automations", { session: AUTOMATIONS_OWNER, module: automationsPage(SOME) }],
  ["numbers", "/m/numbers", { session: withNumbers() }],
  ["numbers for other days", "/m/numbers?custom=yes", { session: withNumbers() }],
  ["no numbers", "/m/numbers", { session: withNumbers(), module: numbersPage(NO_NUMBERS) }],
  ["own numbers next to the sample", "/m/numbers", { session: { ...withNumbers(), sampleMixed: true }, module: numbersPage(MIXED) }],
  ["late numbers", "/m/numbers?period=this_week", { session: withNumbers(), numbers: LATE }],
  ["one number", "/m/numbers?metric=leads", { session: withNumbers() }],
  ["a part of the bridge", "/m/numbers?bridge=lost", { session: withNumbers() }],
  ["the email report", "/m/reports/email", { session: withReports(), subPage: reportPage(EMAIL) }],
  ["the win and loss report", "/m/reports/win-loss", { session: withReports(), subPage: reportPage(WIN_LOSS) }],
  ["the revenue report", "/m/reports/revenue", { session: withReports(), subPage: reportPage(REVENUE) }],
  ["a plan against a competitor", "/m/accounts?company=c1&plan=d1", { session: withAccounts(OWNER), module: ACCOUNTS_PAGE, plan: PLAN }, async (page) => { await page.getByRole("heading", { name: "Where you win" }).waitFor(); }],
  ["lists of companies to win", "/m/accounts/lists", { session: withTargets(OWNER), subPage: listsAnswer(LISTS), accountLists: LISTS }],
  ["a new list dialog", "/m/accounts/lists", { session: withTargets(OWNER), subPage: listsAnswer(LISTS), accountLists: LISTS }, async (page) => { await click("New list")(page); await page.getByLabel("Start with").selectOption("filter"); }],
  ["one list of companies to win", "/m/accounts/lists?list=l1", { session: withTargets(OWNER), subPage: listsAnswer(null), accountList: LIST, similarCompanies: SIMILAR }, async (page) => { await page.getByText("Larchmere Health Group").waitFor(); }],
  ["the customers", "/m/accounts?customers=all", { session: withAccounts(OWNER), module: ACCOUNTS_PAGE, customers: CUSTOMERS }],
  ["a brief before a renewal", "/m/accounts?renewal=c1", { session: withAccounts(OWNER), module: ACCOUNTS_PAGE, renewalBrief: RISKY_BRIEF }],
  ["a brief for someone ready for more", "/m/accounts?renewal=c2", { session: withAccounts(OWNER), module: ACCOUNTS_PAGE, renewalBrief: CALM_BRIEF }],
  ["lost deals worth another look", "/m/follow-ups/reopen", { session: withReopen(OWNER), subPage: reopenPage(), reopens: REOPENS }],
  ["an A/B test", "/m/reports/ab", { session: withReports(), subPage: abPage() }, async (page) => { for (const [name, value] of [["Delivered, A", "40"], ["Clicks, A", "3"], ["Delivered, B", "40"], ["Clicks, B", "5"]] as const) await page.getByRole("textbox", { name, exact: true }).fill(value); await click("Compare")(page); await page.getByRole("heading", { name: "Verdict" }).waitFor(); }],
  ["an A/B test with mistakes", "/m/reports/ab", { session: withReports(), subPage: abPage([]) }, click("Compare")],
  ["ask", "/m/ask", { session: withAsk() }],
  ["ask without AI", "/m/ask", { session: withAsk(), module: askPage({ ai: "off" }) }],
  ["ask without data", "/m/ask", { session: withAsk(), module: askPage({ examples: [], ready: [] }) }],
  ["an answer", "/m/ask", { session: withAsk() }, async (page) => { await page.getByRole("button", { name: "How did new leads change last week" }).click(); await page.getByRole("button", { name: "Copy" }).waitFor(); }],
  ["a chat", "/m/ask?chat=chat-1", { session: withAsk(), chats: CHATS, chat: { id: "chat-1", title: "How many leads last week?", turns: [turn(ANSWER), turn(PLAIN, { id: "turn-2", reading: "How many new leads did we get in January?" })] } }, async (page) => { await page.getByRole("article").first().waitFor(); for (const item of await page.locator(".looked summary").all()) await item.click(); }],
  ["saved answers", "/m/ask", { session: withAsk(), answers: { answers: [{ id: "o1", answer: ANSWER }, { id: "o2", answer: PLAIN }] } }, async (page) => { for (const item of await page.locator("summary").all()) await item.click(); }],
  ["deals at risk", "/m/follow-ups/at-risk", { session: withLists(WITH_CONNECTIONS), subPage: atRiskAnswer(TEAM_RISKS), dealsAtRisk: TEAM_RISKS }],
  ["new leads", "/m/follow-ups/leads", { session: withLists(WITH_CONNECTIONS), subPage: leadsAnswer(LEADS), newLeads: LEADS }],
  ["a rule for new leads", "/m/follow-ups/leads", { session: withLists(WITH_CONNECTIONS), subPage: leadsAnswer(LEADS), newLeads: LEADS }, click("Change The West")],
  ["module without data", "/m/weekly-review", { session: { ...OWNER, sampleLoaded: false } }],
  ["error", "/people", { people: REFUSED }],
  ["people", "/people"],
  ["invite dialog", "/people", {}, click("Invite someone")],
  ["link dialog", "/people", { resetLink: link }, click("Manage Dev Kowalczyk", "Reset password of Dev Kowalczyk", "Make the link")],
  ["remove dialog", "/people", {}, click("Manage Dev Kowalczyk", "Remove Dev Kowalczyk")],
  ["settings", "/settings"],
  ["your AI assistant", "/assistant", {}, async (page) => { for (const item of await page.locator("summary").all()) await item.click(); }],
  ["your AI assistant, switched off", "/assistant", { assistant: ASSISTANT_OFF }],
  ["your AI assistant, for a reader without keys", "/assistant", { session: READER, assistant: NO_KEYS }],
  ["turn on assistants dialog", "/assistant", { assistant: ASSISTANT_OFF }, click("Turn on AI assistants")],
  ["disconnect dialog", "/assistant", {}, click("Disconnect claude.ai")],
  ["the address for assistants in a browser", "/assistant/connect", {}],
  ["an assistant asks", "/assistant/allow?client_id=x", {}],
  ["an assistant we don't know asks", "/assistant/allow?client_id=x", { lookAtProgram: STRANGER }],
  ["make a key dialog", "/assistant", {}, click("Make a key")],
  ["a key that was made", "/assistant", { makeKey: MADE }, async (page) => { await click("Make a key")(page); await page.getByLabel("What is it for?").fill("Claude"); await password(page); await click("Make the key")(page); await page.getByLabel("Your key", { exact: true }).waitFor(); }],
  ["end a key dialog", "/assistant", {}, click("End the key Claude on my laptop")],
  ["your data", "/your-data"],
  ["your data after a restore, with an export", "/your-data", { yourData: { ...EXPORT_READY, restored: { madeAt: "2027-02-21T09:00:00.000Z" } } }],
  ["your data when the export failed", "/your-data", { yourData: { ...EXPORT_READY, export: { state: "failed", readyAt: null, expiresAt: null, bytes: null, problem: { what: "The last export stopped partway.", next: "Start a new one." } } } }],
  ["a person who was found", "/your-data", {}, async (page) => { await lookUp(page); await page.getByRole("button", { name: "Forget this person" }).click(); }],
  ["a person who was forgotten", "/your-data", {}, async (page) => { await lookUp(page); await page.getByLabel("Type the word forget").fill("forget"); await page.getByRole("button", { name: "Forget this person" }).click(); await page.getByRole("heading", { name: "They're forgotten here" }).waitFor(); }],
  ["everything deleted", "/your-data", { deleteEverything: { left: ["HubSpot", "Slack"], copy: null } }, async (page) => { await page.getByLabel("Type Harbor Lane Software to confirm").fill("Harbor Lane Software"); await page.getByRole("textbox", { name: "Your password" }).fill("tangerine bicycle parade"); await page.getByRole("textbox", { name: "Code" }).fill("123456"); await page.getByRole("button", { name: "Delete everything" }).click(); await page.getByRole("heading", { name: "Your data is being deleted" }).waitFor(); }],
  ["activity log", "/activity"],
  ["health", "/health", { alerts }],
  ["health, far from the database", "/health", { health: { ...HEALTH, place: { region: "oc", answerMs: 140, isFarFromYou: true } } }],
  ["runs", "/runs"],
  ["help", "/help"],
  ["a help page with tables", "/help/what-it-is"],
  ["a help page with steps", "/help/team"],
  ["the Salesforce help page", "/help/salesforce"],
  ["the Attio help page", "/help/attio"],
  ["the Pipedrive help page", "/help/pipedrive"],
];

// The checker names the same browser page through its own copy of the types.
type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const settled = (page: Page) => page.waitForFunction(() => document.querySelector("h1") && !document.querySelector(".skeleton"));
async function check(page: Page, how: string) {
  const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
}
/** Nothing may stick out sideways, except inside a part made to scroll. */
const sticksOut = (page: Page) => page.evaluate(() => {
  // Each computer brings its own letters. These are about the widest.
  const sheet = document.styleSheets[0]!;
  sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
  const width = document.documentElement.clientWidth;
  const out = [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg"));
  return document.documentElement.scrollWidth > width ? ["the whole page"] : out.map((element) => `${element.tagName}.${element.className}`);
});

for (const [name, path, answers, open] of pages) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers);
    await page.goto(path);
    await settled(page);
    await open?.(page);
    await check(page, "light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check(page, "dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check(page, "phone");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await sticksOut(page)).toEqual([]);
  });
}

test("the open phone menu passes too, and controls are big enough to tap", async ({ page, api }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await api();
  await page.goto("/people");
  await settled(page);
  await page.getByRole("button", { name: "Menu" }).click();
  await check(page, "menu");
  expect(await sticksOut(page)).toEqual([]);
  const small = await page.locator("button:visible, .menu a:visible, .button:visible").evaluateAll((all) => all.filter((element) => { const { width, height } = element.getBoundingClientRect(); return width < 24 || height < 24; }).map((element) => element.textContent));
  expect(small).toEqual([]);
});

test("the left side stays still while the page scrolls, and only a menu that doesn't fit scrolls by itself", async ({ page, api }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await api();
  await page.goto("/people");
  await settled(page);
  await page.locator("main").evaluate((main) => { (main as HTMLElement).style.paddingBottom = "3000px"; });
  const logo = page.getByRole("link", { name: "Groundroot, first page" }), nav = page.locator(".nav");
  const before = [await logo.boundingBox(), await nav.boundingBox()];
  await page.evaluate(() => window.scrollTo(0, 800));
  expect(await page.evaluate(() => window.scrollY)).toBe(800);
  expect([await logo.boundingBox(), await nav.boundingBox()]).toEqual(before);
  expect(await nav.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0);

  await page.setViewportSize({ width: 1440, height: 300 });
  expect(await nav.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
  await nav.evaluate((box) => box.scrollTo(0, box.scrollHeight));
  await expect(nav.getByRole("link").last()).toBeInViewport({ ratio: 1 });
  await expect(logo).toBeInViewport();
});

test("signing in loads under 130 KB of JavaScript, and nothing from another website", async ({ page, api, baseURL }) => {
  await api({ session: VISITOR });
  const sizes: Promise<number>[] = [];
  const elsewhere: string[] = [];
  page.on("response", (response) => {
    if (!response.url().startsWith(baseURL!)) elsewhere.push(response.url());
    if (new URL(response.url()).pathname.endsWith(".js")) sizes.push(response.body().then((body) => gzipSync(body).length));
  });
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const total = (await Promise.all(sizes)).reduce((sum, size) => sum + size, 0);
  expect(total).toBeGreaterThan(1000);
  expect(total, `${Math.round(total / 1000)} KB, zipped`).toBeLessThan(130_000);
  expect(elsewhere).toEqual([]);
});

test("static files carry strict headers, and only named files are kept for long", async ({ request }) => {
  const page = await request.get("/people");
  const headers = page.headers();
  expect(headers["content-security-policy"]).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  expect(headers).toMatchObject({ "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-cache" });
  expect(headers["strict-transport-security"]).toContain("max-age=31536000");
  expect(headers["permissions-policy"]).toContain("camera=()");
  const script = (await page.text()).match(/src="(\/assets\/[^"]+\.js)"/)![1]!;
  expect((await request.get(script)).headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
});

test("the content rules really block a script written into the page", async ({ page, api }) => {
  await api({ session: VISITOR });
  await page.goto("/sign-in");
  const { ran, blocked } = await page.evaluate(async () => {
    // Taken here first, so that the check on every page doesn't count it.
    const told = new Promise<string>((done) => window.addEventListener("securitypolicyviolation", (event) => { event.stopImmediatePropagation(); done(event.violatedDirective); }, true));
    const script = document.createElement("script");
    script.textContent = "window.ran = true";
    document.body.appendChild(script);
    return { blocked: await told, ran: "ran" in window };
  });
  expect(ran).toBe(false);
  expect(blocked).toContain("script-src");
});

test("a browser that keeps nothing still opens in light, and can change to dark", async ({ page, api }) => {
  await api({ session: withNumbers() });
  await page.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { throw new DOMException("No", "SecurityError"); } }); });
  await page.goto("/");
  await page.getByRole("button", { name: /^Your account/ }).click();
  const turn = page.getByRole("switch", { name: "Dark mode" });
  await expect(turn).not.toBeChecked();
  await turn.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
