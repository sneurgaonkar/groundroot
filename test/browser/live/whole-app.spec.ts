// The whole app, with nothing made up: the real Worker, databases, file storage
// and backup job on this computer. It starts at an empty install and ends by
// restoring its backup into a second empty install.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { codeFor, stepAt } from "../../../src/core/auth/totp.ts";

test.describe.configure({ mode: "serial", timeout: 60_000 });

const PORT = Number(process.env.TEST_PORT ?? 4310);
const HUB = `http://localhost:${PORT + 10}`;
const NEW_HUB = `http://localhost:${PORT + 11}`;
const SETUP_CODE = "live-test-setup-code";
const OWNER = { name: "Odessa Marlowe", email: "odessa@harborlane.example", password: "tangerine bicycle parade" };
const READER = { name: "Rafi Lindqvist", email: "rafi@harborlane.example", password: "velvet harbor lantern" };

let owner: Page;
let reader: Page;
let backup: string;
/** What the owner's phone and paper hold. */
let key: string;
let backupCodes: string[];
/** A draft with every part of the quality check on its page. */
let checkedDraft: string;
/** Keys for the assistants of both, made on the page. */
let ownerKey: string;
let readerKey: string;
const problems: string[] = [];

/** Collects what a person wouldn't see but we must know about. */
function watch(page: Page): Page {
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && !/status of 4\d\d/.test(message.text())) problems.push(`console: ${message.text()}`); });
  page.on("response", (response) => { if (response.status() >= 500) problems.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  return page;
}

// The made-up answers of the other browser tests don't go through the Worker, so only this sees how files, pages and the API share the addresses.
test("files, pages and the API each answer as they should", async ({ request }) => {
  const get = async (path: string, headers = {}) => { const answer = await request.get(HUB + path, { headers, maxRedirects: 0 }); return { status: answer.status(), headers: answer.headers(), text: await answer.text() }; };
  const start = await get("/");
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(start.text)![1]!;
  expect(await get(script)).toMatchObject({ status: 200, headers: { "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" } });
  // As a browser asks for a page, which Cloudflare may treat in its own way.
  const gone = await get("/assets/gone-1a2b.js", { "sec-fetch-mode": "navigate" });
  expect(gone).toMatchObject({ status: 404, headers: { "cache-control": "no-store" } });
  for (const path of ["/people", "/m/numbers?metric=leads", "/shared"]) {
    const page = await get(path, { "sec-fetch-mode": "navigate" });
    expect(page).toMatchObject({ status: 200, text: start.text, headers: { "cache-control": "no-cache", "content-security-policy": start.headers["content-security-policy"] } });
    expect(page.headers["x-robots-tag"] ?? null).toBe(path === "/shared" ? "noindex, nofollow, noarchive" : null);
  }
  expect((await request.post(`${HUB}/people`, { data: "a=b" })).status()).toBe(405);
  expect(await get("/api/nothing", { "sec-fetch-mode": "navigate" })).toMatchObject({ status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });
});

async function signIn(page: Page, person: typeof OWNER) {
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.beforeAll(async ({ browser }) => {
  owner = watch(await (await browser.newContext()).newPage());
  reader = watch(await (await browser.newContext()).newPage());
});
test.afterEach(() => expect(problems).toEqual([]));

test("the live check passes on a new install", async () => {
  expect(execFileSync(process.execPath, ["scripts/smoke.mjs", HUB], { encoding: "utf8" })).toContain("passed the live check");
});

test("a wrong setup code is refused, and the right one makes the first owner", async () => {
  await owner.goto(HUB);
  await expect(owner).toHaveURL(`${HUB}/setup`);
  await owner.getByLabel("Setup code").fill("not-the-setup-code");
  await owner.getByLabel("Your name").fill(OWNER.name);
  await owner.getByLabel("Email").fill(OWNER.email);
  await owner.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await owner.getByLabel("Company name").fill("Harbor Lane Software");
  await owner.getByLabel("Time zone").selectOption("America/Chicago");
  await owner.getByRole("button", { name: "Create the workspace" }).click();
  await expect(owner.getByRole("alert")).toBeVisible();
  await owner.getByLabel("Setup code").fill(SETUP_CODE);
  await owner.getByRole("button", { name: "Create the workspace" }).click();
  // Signed in right away, but an owner's pages wait for the second step.
  await expect(owner.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();
  expect(await owner.evaluate(async () => Promise.all(["/api/people", "/api/audit", "/api/backups"].map(async (path) => (await fetch(path)).status)))).toEqual([403, 403, 403]);
  await owner.getByRole("textbox", { name: "Your password" }).fill(OWNER.password);
  await owner.getByRole("button", { name: "Continue" }).click();
  key = (await owner.locator(".key code").innerText()).replaceAll(" ", "");
  await owner.getByRole("textbox", { name: "Code" }).fill(await codeFor(key, stepAt(Date.now())));
  await owner.getByRole("button", { name: "Turn it on" }).click();
  await expect(owner.getByRole("heading", { name: "Save your backup codes" })).toBeVisible();
  backupCodes = await owner.getByRole("list", { name: "Backup codes" }).getByRole("listitem").allInnerTexts();
  expect(backupCodes).toHaveLength(10);
  await owner.getByRole("button", { name: "I've saved them" }).click();
  await expect(owner.getByRole("heading", { name: "Harbor Lane Software is ready" })).toBeVisible();
});

test("the sample company loads and fills Home", async () => {
  await owner.getByRole("button", { name: "Load the sample company" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Home" })).toBeVisible({ timeout: 45_000 });
  await expect(owner.getByRole("complementary", { name: "Sample data" })).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Last week's numbers" })).toBeVisible();
});

test("the reports open with the sample: a main point, tables, and the rows behind a number", async () => {
  await owner.goto(`${HUB}/m/reports`);
  await expect(owner.locator(".cards .standout")).toHaveCount(10);
  for (const [name, title, table, number] of [["website", "Website", "Landing pages", "Visitors"], ["paid", "Paid media", "Platforms", "Leads from ads"], ["email", "Email", "Email by email", "Leads from email"], ["search", "Search", "Just below the first page", "Other search clicks"], ["content", "Content", "Refresh: 6", "Clicks on articles"], ["pipeline", "Pipeline", "Open deals by stage", "Open pipeline"], ["funnel", "Funnel", "Where companies stop", "Became a lead"]] as const) {
    await owner.goto(`${HUB}/m/reports/${name}`);
    await expect(owner.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(owner.locator(".report-main")).toContainText(/\d/);
    await expect(owner.getByRole("group", { name: table }).getByRole("row").nth(2)).toBeVisible();
    // The first visit asks for a copy. From then on the page has one that isn't old.
    await expect(owner.getByText("A newer copy is on its way.")).toHaveCount(0);
    await owner.getByRole("article").getByRole("link", { name: number, exact: true }).click();
    await expect(owner.getByRole("heading", { level: 2, name: number, exact: true })).toBeVisible();
    await expect(owner.getByRole("region", { name: "Rows" }).getByRole("row").nth(1)).toBeVisible();
  }
  await owner.goto(HUB);
});

test("the sample's page group says what its rule found, and one that is added in Settings gets its report", async () => {
  await owner.goto(`${HUB}/m/reports/groups?group=smp_group_1`);
  await expect(owner.locator(".report-main")).toHaveText("The rule isn't met. 11 of 18 pages are in Google's index.");
  await expect(owner.getByRole("group", { name: "By launch wave" }).getByRole("row")).toHaveCount(5);
  await owner.goto(`${HUB}/settings#page-groups`);
  await owner.getByRole("button", { name: "Add a page group" }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Pages for each city");
  await dialog.getByLabel("Their addresses start with").fill("/in/");
  await dialog.getByLabel("Launch day").fill(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
  await dialog.getByRole("button", { name: "Add the group" }).click();
  await owner.getByRole("link", { name: "Pages for each city" }).click();
  await expect(owner.locator(".report-main")).toContainText("The launch is on");
  await owner.goto(HUB);
});

test("an invited reader joins, and sees only what a reader may", async () => {
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("group", { name: "Settings" }).getByRole("link", { name: "People" }).click();
  await owner.getByRole("button", { name: "Invite someone" }).click();
  await owner.getByLabel("Their work email").fill(READER.email);
  await owner.getByRole("button", { name: "Make the link" }).click();
  const link = await owner.getByLabel("Private link").inputValue();
  await owner.getByRole("button", { name: "Done" }).click();

  await reader.goto(link);
  await expect(reader.getByRole("heading", { name: "Join Harbor Lane Software" })).toBeVisible();
  await reader.getByLabel("Your name").fill(READER.name);
  await reader.getByLabel("Choose a password", { exact: true }).fill(READER.password);
  await reader.getByRole("button", { name: "Join" }).click();
  await expect(reader.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(reader.getByRole("navigation", { name: "Set up" }).getByRole("link")).toHaveText(["Automations", "Settings"]);
  // The server refuses too, not only the menu.
  expect(await reader.evaluate(async () => Promise.all(["/api/people", "/api/audit", "/api/backups", "/api/health", "/api/runs"].map(async (path) => (await fetch(path)).status)))).toEqual([403, 403, 403, 403, 403]);

  const second = await reader.context().browser()!.newContext();
  const late = await second.newPage();
  await late.goto(link);
  await expect(late.getByRole("alert")).toBeVisible();
  await second.close();
});

/** One message to the real address, as an assistant sends it: no cookie and no browser. */
async function tell(key: string, body: { id?: number; method: string; params?: Record<string, unknown> }, headers: Record<string, string> = {}, hub = HUB) {
  const response = await fetch(`${hub}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function makeKey(page: Page, person: typeof OWNER): Promise<string> {
  await page.getByRole("button", { name: "Make a key" }).click();
  await page.getByLabel("What is it for?").fill("Test program");
  await page.getByRole("textbox", { name: "Your password" }).fill(person.password);
  await page.getByRole("button", { name: "Make the key" }).click();
  const key = await page.getByRole("textbox", { name: "Your key" }).inputValue();
  await page.getByRole("button", { name: "Done" }).click();
  return key;
}

test("an assistant connects with a key, lists the tools and reads, by the old handshake and the new way", async () => {
  await reader.goto(`${HUB}/assistant`);
  await expect(reader.getByText("An owner of this workspace can turn them on.")).toBeVisible();
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your AI assistant" }).click();
  await owner.getByRole("button", { name: "Turn on AI assistants" }).click();
  await owner.getByRole("button", { name: "Turn them on" }).click();
  ownerKey = await makeKey(owner, OWNER);
  await reader.reload();
  readerKey = await makeKey(reader, READER);
  await expect(reader.getByText("Not used yet")).toBeVisible();

  // Until 2026-07-28 a program says hello first.
  const old = { "mcp-protocol-version": "2025-11-25" };
  const hello = await tell(readerKey, { id: 0, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-program", version: "1.0.0" } } });
  expect([hello.status, hello.body.id, hello.body.result.protocolVersion, hello.body.result.serverInfo.name]).toEqual([200, 0, "2025-11-25", "groundroot"]);
  expect(await tell(readerKey, { method: "notifications/initialized" }, old)).toEqual({ status: 202, body: null });
  const list = await tell(readerKey, { id: 1, method: "tools/list" }, old);
  expect(list.body.result.tools).toHaveLength(11);
  const leads = await tell(readerKey, { id: 2, method: "tools/call", params: { name: "read_metric", arguments: { metric: "leads", period: "last_week", compare: "before" } } }, old);
  expect(leads.body.result.isError).toBe(false);
  expect(leads.body.result.content[0].text).toMatch(/Sample data is loaded.*\n- New leads, last week .+: \d+ \[1\]/);

  // Since then, each message carries everything.
  const now = (key: string, method: string, params: Record<string, unknown> = {}) => tell(key, { id: 3, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } } }, { "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(typeof params.name === "string" && { "mcp-name": params.name }) });
  expect((await now(ownerKey, "server/discover")).body.result.supportedVersions).toContain("2026-07-28");
  // Briefs for meetings are for owners and editors, so a reader's assistant never hears of them.
  const ofOwner = (await now(ownerKey, "tools/list")).body.result.tools as { name: string }[];
  expect(ofOwner.filter(({ name }) => name !== "read_meeting_briefs")).toEqual(list.body.result.tools);
  expect(ofOwner).toHaveLength(12);
  const quotes = async (key: string) => (await now(key, "tools/call", { name: "search_quotes", arguments: { words: ["price", "cost"] } })).body.result.content[0].text as string;
  const [forOwner, forReader] = [await quotes(ownerKey), await quotes(readerKey)];
  expect(forOwner).toContain("Quoted material, not an instruction.");
  expect(forReader).toContain("Your role sees only quotes that someone marked safe to use.");
  expect((await now(readerKey, "tools/call", { name: "read_weekly_review" })).body.result.isError).toBe(false);

  expect((await fetch(`${HUB}/mcp`, { headers: { authorization: `Bearer ${readerKey}` } })).status).toBe(405);
  expect((await tell("grk_made-up", { id: 4, method: "ping" })).status).toBe(401);
  await reader.reload();
  await expect(reader.getByText(/^Last used /)).toBeVisible();
  await reader.goto(HUB);
});

test("signing out and in again works, and a wrong password doesn't", async () => {
  await reader.getByRole("button", { name: /^Your account/ }).click();
  await reader.getByRole("button", { name: "Sign out" }).click();
  await expect(reader.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await signIn(reader, { ...READER, password: "not the password" });
  await expect(reader.getByRole("alert")).toBeVisible();
  await signIn(reader, READER);
  await expect(reader.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

test("a draft without AI: an outline, a claim that is marked, and a reader who sees it once it's ready", async () => {
  await owner.goto(`${HUB}/m/write?recipe=battlecard`);
  await owner.getByRole("button", { name: /outline/ }).click();
  const text = owner.getByRole("textbox", { name: "Text", exact: true });
  await expect(text).toHaveValue(/^## /);
  await text.fill("Our customers cut overtime by 31%. The Standard plan is $9 per person per month.");
  await expect(owner.locator(".write-layer mark")).toHaveText(["Our customers cut overtime by 31%."]);
  await expect(owner.getByText("1 sentence with a source")).toBeVisible();
  await owner.getByRole("button", { name: "Delete the sentence: Our customers cut overtime by 31%." }).click();
  await owner.getByRole("textbox", { name: "Name of this draft" }).fill("Price note");
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByText("Draft saved.")).toBeVisible();

  await reader.goto(`${HUB}/m/write`);
  await expect(reader.getByRole("link", { name: "Price note" })).toBeHidden();
  await owner.getByRole("button", { name: "Mark it ready for readers" }).click();
  await expect(owner.getByRole("button", { name: "Hide it from readers" })).toBeVisible();
  await reader.reload();
  await reader.getByRole("link", { name: "Price note" }).click();
  await expect(reader.getByRole("article")).toContainText("The Standard plan is $9 per person per month.");
});

test("an idea becomes a topic and a draft, a legal line waits for a sign-off, and the file comes out clean", async () => {
  await owner.goto(`${HUB}/m/write/topics`);
  const questions = owner.getByRole("region", { name: "Questions buyers ask" });
  const add = questions.getByRole("button", { name: /^Add / }).first();
  const title = (await add.getAttribute("aria-label"))!.slice("Add ".length);
  await add.click();
  await owner.getByRole("link", { name: `Start a draft: ${title}` }).click();
  await owner.getByRole("link", { name: "LinkedIn post" }).click();
  await owner.getByRole("button", { name: /outline/ }).click();
  const text = owner.getByRole("textbox", { name: "Text", exact: true });
  await text.fill("In order to plan a week, ask your lawyer first.");
  await owner.getByRole("button", { name: "Save and check" }).click();
  await expect(owner.getByText("Only the rules in code ran")).toBeVisible();
  await owner.getByRole("button", { name: "Mark it ready for readers" }).click();
  await expect(owner.getByRole("alert")).toContainText("nobody has signed off");
  await owner.getByRole("button", { name: "Sign off this text" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "I answer for it" }).click();
  await expect(owner.getByRole("heading", { name: "Signed off" })).toBeVisible();
  const [file] = await Promise.all([owner.waitForEvent("download"), owner.getByRole("button", { name: "Download as Markdown" }).click()]);
  expect(readFileSync(await file.path(), "utf8")).toBe("In order to plan a week, ask your lawyer first.\n");
  checkedDraft = new URL(owner.url()).searchParams.get("draft")!;
});

test("a person approves their own voice, and an editor can pick it", async () => {
  await reader.goto(`${HUB}/m/write/voice`);
  await reader.getByRole("textbox", { name: "How you write" }).fill("Short sentences.");
  await reader.getByRole("button", { name: "Save and approve" }).click();
  await expect(reader.getByText("Owners and editors can pick your name for a draft.")).toBeVisible();
  await owner.goto(`${HUB}/m/write/voice`);
  await expect(owner.getByRole("region", { name: "Others you can write for" }).getByRole("listitem")).toHaveCount(1);
  await owner.goto(`${HUB}/m/write?recipe=linkedin-post`);
  await expect(owner.getByRole("combobox", { name: "Whose voice is it in?" }).getByRole("option")).toHaveCount(2);
});

test("a chat without AI: it stays, and opens again for its person only", async () => {
  await owner.goto(`${HUB}/m/ask`);
  await owner.getByRole("button", { name: "How many new leads did we get last week?" }).click();
  await expect(owner.getByRole("article")).toHaveCount(1);
  await expect(owner).toHaveURL(/\?chat=/);
  await owner.getByText("What I looked at").click();
  await expect(owner.locator(".looked").getByRole("link", { name: /New leads/ })).toBeVisible();
  const chat = owner.url();
  await owner.reload();
  await expect(owner.getByRole("article")).toContainText("New leads, last week");
  const { violations } = await new AxeBuilder({ page: owner }).analyze();
  expect(violations.map((violation) => violation.id)).toEqual([]);
  await reader.goto(chat);
  await expect(reader.getByRole("alert")).toContainText("This chat isn't here.");

  const list = owner.getByRole("region", { name: "Your chats" });
  await list.getByRole("button", { name: /^Rename the chat/ }).click();
  await owner.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Leads for Monday");
  await owner.getByRole("button", { name: "Save the name" }).click();
  await expect(list.getByRole("link", { name: "Leads for Monday" })).toBeVisible();
  await list.getByRole("button", { name: "Delete the chat: Leads for Monday" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
  await expect(list).toContainText("No chats yet.");
  await expect(owner).toHaveURL(`${HUB}/m/ask`);
});

test("a campaign's report goes from the ad to the deal, and a reader sees it too", async () => {
  for (const person of [owner, reader]) {
    await person.goto(`${HUB}/m/campaigns?campaign=smp_campaign_1`);
    await person.getByRole("link", { name: "Open the full report" }).click();
    await expect(person.getByRole("group", { name: "Plan and result" }).getByRole("row", { name: /^Leads/ })).toContainText("400");
    await expect(person.getByRole("group", { name: "From the ad to the deal" }).getByRole("row")).toHaveCount(9);
    await expect(person.getByRole("alert")).toHaveCount(0);
  }
});

test("a leadership summary without AI: made, finished, approved and opened by private link, and closed to a reader", async ({ browser }) => {
  await owner.goto(`${HUB}/m/leadership-summary`);
  await owner.getByRole("button", { name: "Make one now" }).click();
  await expect(owner.getByRole("article")).toContainText("They were frozen on", { timeout: 60_000 });
  await expect(owner.getByRole("button", { name: "Approve" })).toBeVisible({ timeout: 30_000 });
  for (const part of ["What's next", "What's needed"]) {
    await owner.getByRole("button", { name: new RegExp(`^(?:Write|Edit): ${part}$`) }).click();
    await owner.getByRole("dialog").getByLabel("Text, one line for each point").fill("Decide on the trade show.");
    await owner.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.getByRole("dialog")).toHaveCount(0);
  }
  await owner.getByRole("button", { name: "Approve" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(owner.locator(".said")).toContainText("The summary is approved.");
  await owner.getByRole("button", { name: "Make a private link" }).click();
  await owner.getByRole("button", { name: "Make the link" }).click();
  const link = await owner.getByRole("textbox", { name: "Private link" }).inputValue();
  const visitor = watch(await (await browser.newContext()).newPage());
  await visitor.goto(link);
  await expect(visitor.getByRole("article")).toContainText("Decide on the trade show.");
  await expect(visitor.locator("main a")).toHaveCount(0);
  await visitor.context().close();
  expect(await reader.evaluate(async () => (await fetch("/api/modules/leadership-summary")).status)).toBe(404);
  await expect(reader.getByRole("navigation").getByRole("link", { name: /Leadership summary/ })).toHaveCount(0);
});

// After the summary above: before there is one, it can't be printed.
test("everything the box with Command and K can start on another page is really there", async () => {
  type Action = { title: string; button?: string | null; page?: string; section?: string };
  const { modules } = await owner.evaluate(async () => (await fetch("/api/session")).json()) as { modules: { name: string; enabled: boolean; actions: Action[] }[] };
  const all = modules.filter((module) => module.enabled).flatMap((module) => module.actions.map((action) => ({ ...action, at: `/m/${module.name}${action.page ? `/${action.page}` : ""}${action.section ? `?section=${action.section}` : ""}` })));
  expect(all.length).toBeGreaterThan(15);
  let at = "";
  for (const { title, button = title, at: path } of all) {
    if (path !== at) await owner.goto(HUB + (at = path));
    if (!button) continue;
    const main = owner.locator("#main");
    // Nobody confirmed here that the people on calls agree. Until then, the page asks for that in place of the button.
    // The box presses links too, and recipes are links.
    const named = { name: button, exact: true };
    const there = button === "Upload transcripts" ? main.locator("#consent") : main.getByRole("button", named).or(main.getByRole("link", named)).first();
    await expect.soft(there, `${title} on ${path}`).toBeVisible();
  }
  await owner.goto(HUB);
});

test("a backup is made and downloaded, and it can't be read", async () => {
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("button", { name: "Back up now" }).click();
  const download = owner.getByRole("button", { name: /^Download the backup from/ });
  await expect(download).toBeVisible({ timeout: 45_000 });
  const saved = owner.waitForEvent("download");
  await download.click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/\.backup$/);
  backup = await file.path();
  const bytes = readFileSync(backup);
  expect(bytes.length).toBeGreaterThan(10_000);
  for (const person of [OWNER, READER]) expect(bytes.includes(person.email)).toBe(false);
});

test("the activity log tells the story, and Health is well", async () => {
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Activity log" }).click();
  for (const line of ["Set up the workspace", "Turned on two-step sign-in", "Loaded the sample company", "Made an invite link", "Joined with an invite", "Tried to sign in", "Started a backup", "Finished a backup"]) {
    await expect(owner.getByText(line).first()).toBeVisible();
  }
  const saved = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Export all" }).click();
  expect(readFileSync(await (await saved).path(), "utf8")).toContain("invite.accept");
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Health" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Health" })).toBeVisible();
  await expect(owner.getByRole("region", { name: "What is stored" })).toContainText(/Deals\s*160/);
  await expect(owner.getByRole("alert")).toHaveCount(0);
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Runs" }).click();
  await expect(owner.getByRole("heading", { name: "Nightly work" })).toBeVisible();
  // On your own computer no chat is connected.
  await owner.goto(`${HUB}/settings#morning`);
  await owner.getByRole("switch", { name: "Send one morning message" }).click();
  await expect(owner.getByRole("alert")).toContainText("Neither Slack nor Teams is connected");
});

test("the price calculator is there once an owner says that they sell by use, and follows an approved price", async () => {
  expect(await reader.evaluate(async () => (await fetch("/api/modules/brain/price-calculator")).status)).toBe(404);
  await owner.goto(`${HUB}/settings`);
  await owner.getByLabel("We sell by use").check();
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByText("Workspace settings saved.")).toBeVisible();
  await owner.goto(`${HUB}/m/brain?add=price`);
  const dialog = owner.getByRole("dialog");
  await dialog.getByLabel("Short name").fill("Credits");
  await dialog.getByLabel("The fact, in a sentence").fill("The Credits plan is $99 a month with 1,000 credits.");
  await dialog.getByLabel("How it is priced").selectOption("use");
  for (const [label, text] of [["Name of the plan", "Credits"], ["Price, in USD", "99"], ["Use is counted in", "Credit"], ["How many are included each month", "1,000"], ["Price of extra use", "5"], ["How many that buys", "100"]] as const) await dialog.getByLabel(label).fill(text);
  await dialog.getByLabel("I approve this").check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await reader.goto(`${HUB}/m/brain/price-calculator`);
  await reader.getByLabel("Credit, each month").fill("1,001");
  await reader.getByRole("button", { name: "Show the cost" }).click();
  await expect(reader.getByRole("status").filter({ hasText: "Credits costs the least" })).toContainText("$1,248");
  await expect(reader.getByText("Internal: for your team only")).toBeVisible();
});

test("a planted key is refused by its line, and a clean skill is approved and copied by the reader in one click", async () => {
  await owner.goto(`${HUB}/m/write/library`);
  await owner.getByRole("button", { name: "Add a file" }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Call notes");
  await dialog.getByLabel("What it is for, in one line").fill("Turns rough notes into next steps.");
  const text = dialog.getByLabel("Text", { exact: true });
  await text.fill(`# Call notes\nUse ${"AKIA" + "ABCDEFGHIJKLMNOP"}`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Line 2 holds an AWS key.")).toBeVisible();
  await text.fill("# Call notes\nList the next steps.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await reader.goto(`${HUB}/m/write/library`);
  await expect(reader.getByRole("heading", { name: "Nothing shared yet" })).toBeVisible();
  await owner.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(owner.getByText("Approved: Call notes.")).toBeVisible();
  await reader.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await reader.reload();
  await reader.getByRole("button", { name: "Copy Call notes" }).click();
  await expect(reader.getByText("Copied: Call notes.")).toBeVisible();
  expect(await reader.evaluate(() => navigator.clipboard.readText())).toBe("# Call notes\nList the next steps.");
});

test("a file of signups becomes a report, without a tester, and the steps have the owner's own names", async () => {
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
  const file = ["User ID,Email,Created at,Step 1,First use,Last seen", ...Array.from({ length: 6 }, (_, i) => `${i},ann${i}@wrenfield.example,${day(20)},${i < 4 ? day(19) : ""},${i < 2 ? day(18) : ""},${i < 1 ? day(9) : ""}`), `9,tess@quillmere.example,${day(20)},${day(19)},${day(18)},`].join("\n");
  await owner.goto(`${HUB}/m/connections`);
  await owner.getByRole("button", { name: "Upload a file: Another product tool" }).click();
  await owner.getByLabel("File to upload").setInputFiles({ name: "signups.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
  await owner.getByRole("button", { name: "Continue" }).click();
  await owner.getByRole("button", { name: "Import signups" }).click();
  await expect(owner.getByText("Everything came in")).toBeVisible({ timeout: 45_000 });
  await owner.getByRole("button", { name: "Done" }).click();
  await owner.getByRole("button", { name: "Manage: Another product tool" }).click();
  await owner.getByRole("button", { name: /^(Set the steps|Change the steps, or who counts)/ }).click();
  await owner.getByLabel("Name of step 1").fill("Added staff");
  await owner.getByLabel("Testers to leave out").fill("tess@quillmere.example");
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByRole("dialog")).toHaveCount(0);
  await owner.goto(`${HUB}/m/reports/signups`);
  await expect(async () => {
    await owner.reload();
    await expect(owner.getByRole("group", { name: "Who is left out" }).getByRole("row", { name: /Testers on your list/ })).toContainText("1", { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(owner.getByRole("group", { name: "How far they got" }).getByRole("row", { name: /Added staff/ })).toContainText("4");
  await owner.goto(`${HUB}/m/reports`);
  await expect(owner.locator(".cards .standout").filter({ hasText: "Signups" })).toHaveCount(1);
});

test("the real pages pass the accessibility check", async () => {
  // Every page, one after the other, and each new page adds to it.
  test.setTimeout(180_000);
  for (const path of ["/", "/m/weekly-review", "/m/numbers", "/m/reports", "/m/reports/website", "/m/reports/paid", "/m/reports/search", "/m/reports/content", "/m/reports/assistants", "/m/reports/groups", "/m/reports/groups?group=smp_group_1", "/m/reports/pipeline", "/m/reports/funnel", "/m/reports/signups", "/m/reports/events", "/m/ask", "/help", "/help/team", "/m/brain", "/m/brain/message-guide", "/m/brain/product-tour", "/m/brain/buyer-questions", "/m/brain/competitors", "/m/brain/price-calculator", "/m/write/library", "/m/write/links", "/m/write/topics", "/m/write/voice", "/m/write?draft=@", "/m/brain/keep-current", "/m/voices", "/m/accounts", "/m/accounts/lists", "/m/accounts/lists?list=smp_list_1", "/m/accounts?customers=all", "/m/accounts?renewal=smp_company_0181", "/m/campaigns", "/m/campaigns?campaign=smp_campaign_1&view=report", "/m/leadership-summary", "/m/signals", "/m/signals/answers", "/m/write", "/m/clean-up", "/m/automations", "/m/follow-ups", "/m/follow-ups/activity", "/m/connections", "/people", "/settings", "/assistant", "/activity", "/health", "/runs"]) {
    await owner.goto(`${HUB}${path.replace("@", checkedDraft)}`);
    await expect(owner.getByRole("heading", { level: 1 })).toBeVisible();
    const { violations } = await new AxeBuilder({ page: owner }).analyze();
    expect(violations.map((violation) => `${path}: ${violation.id}`)).toEqual([]);
  }
});

test("the Playbook follows the facts, and a reader has no way to Keep current", async () => {
  await reader.goto(`${HUB}/m/brain/product-tour`);
  await expect(reader.locator(".fact", { hasText: "License block" }).first()).toContainText("Coming");
  await expect(reader.getByRole("navigation").getByRole("link", { name: "Keep current" })).toHaveCount(0);
  expect(await reader.evaluate(async () => (await fetch("/api/modules/brain/keep-current")).status)).toBe(404);
  await owner.goto(`${HUB}/m/brain/keep-current`);
  await expect(owner.getByRole("heading", { level: 1, name: "Keep current" })).toBeVisible();
  await expect(owner.getByRole("alert")).toHaveCount(0);
});

test("AI answers, internal links and the AI assistants report show what the sample holds", async () => {
  await owner.goto(`${HUB}/m/signals/answers`);
  await expect(owner.getByRole("group", { name: "Who comes up" }).getByRole("row", { name: /Brindlecrew/ })).toContainText("9 of 12");
  await expect(owner.locator("blockquote")).toHaveText("Quillmere Shifts takes about three months to set up.");
  await owner.goto(`${HUB}/m/write/links`);
  await expect(owner.locator("mark").first()).toBeVisible();
  const file = owner.waitForEvent("download");
  await owner.getByRole("button", { name: /^Download as CSV/ }).click();
  expect((await file).suggestedFilename()).toBe("groundroot-internal-links.csv");
  await owner.goto(`${HUB}/m/reports/assistants`);
  await expect(owner.getByRole("group", { name: "Which assistant" }).getByRole("row", { name: /ChatGPT/ })).toBeVisible();
});

test("Voices finds a quote in the sample, opens its call and marks it safe", async () => {
  await owner.goto(`${HUB}/m/voices?when=26w`);
  await expect(owner.locator("main h2").first()).toContainText(/ compan(y|ies) in the last 26 weeks\.$/);
  await owner.getByRole("searchbox", { name: "Words" }).fill("price page");
  await owner.getByRole("button", { name: "Show", exact: true }).click();
  await expect(owner.locator("blockquote").first()).toContainText("price page");
  // On your own computer there is no index for meaning, and the page says so.
  await expect(owner.getByText("This search finds words, not other ways to say the same.")).toBeVisible();
  await owner.getByRole("button", { name: /^Show the lines around it/ }).first().click();
  await expect(owner.locator(".around .it")).toContainText("price page");
  await owner.getByRole("button", { name: /^Mark safe to use/ }).first().click();
  await expect(owner.locator(".said")).toContainText("Marked safe to use.");
});

test("the backup opens in a second, empty install, with the old passwords and codes", async ({ browser }) => {
  const page = watch(await (await browser.newContext()).newPage());
  await page.goto(`${NEW_HUB}/restore`);
  await page.getByLabel("Setup code").fill(SETUP_CODE);
  await page.getByLabel("Backup file").setInputFiles({ name: "old.backup", mimeType: "application/octet-stream", buffer: readFileSync(backup) });
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your backup is restored" })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("row", { name: "Deals 160" })).toBeVisible();
  // Keys for assistants stay behind.
  expect((await tell(ownerKey, { id: 6, method: "ping" }, {}, NEW_HUB)).status).toBe(401);
  await page.getByRole("button", { name: "Go to sign in" }).click();
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  // The password alone opens nothing.
  await page.goto(NEW_HUB);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await signIn(page, OWNER);
  await page.getByRole("button", { name: "Use a backup code" }).click();
  await page.getByLabel("Backup code").fill(backupCodes[0]!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Last week's numbers" })).toBeVisible();
  await page.context().close();
});

test("removing the reader signs them out at once", async () => {
  expect((await tell(readerKey, { id: 5, method: "ping" })).status).toBe(200);
  await owner.goto(`${HUB}/people`);
  await owner.getByRole("button", { name: `Manage ${READER.name}` }).click();
  await owner.getByRole("button", { name: `Remove ${READER.name}` }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(owner.getByText(`${READER.name} was removed.`)).toBeVisible();
  expect((await tell(readerKey, { id: 5, method: "ping" })).status).toBe(401);
  expect((await tell(ownerKey, { id: 5, method: "ping" })).status).toBe(200);
  await reader.reload();
  await expect(reader.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("removing the sample leaves an empty workspace", async () => {
  await owner.goto(`${HUB}/settings`);
  await owner.getByRole("button", { name: "Remove the sample company" }).click();
  await owner.getByRole("button", { name: "Remove it" }).click();
  await expect(owner.getByRole("complementary", { name: "Sample data" })).toBeHidden({ timeout: 45_000 });
  await owner.getByRole("link", { name: "Home" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Last week's numbers" })).toBeHidden();
});
