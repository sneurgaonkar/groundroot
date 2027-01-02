// The Connections page: its states, each way to connect, updates, and leaving.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import { type Answers, connection, connectionsPage, EDITOR, expect, NEVER, REFUSED, Refusal, syncRun, test, WITH_CONNECTIONS } from "./mock.ts";
import { missingHelp } from "../../src/modules/connections/ways.ts";
import { dark, looksRight } from "./looks.ts";

const session = WITH_CONNECTIONS;
const PATH = "/m/connections";
const tool = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const running = (done: string[] = []) => syncRun({ id: "run-2", status: "running", finished: null, rowsIn: 300, progress: (["companies", "contacts", "deals"] as const).map((object) => ({ object, label: object, done: done.includes(object) })) });
/** What few people need waits behind Manage, at each tool in use. */
const manage = (page: Page, name: string) => page.getByRole("button", { name: `Manage: ${name}`, exact: true }).click();
const EMAIL = "groundroot@made-up-project.iam.gserviceaccount.com";
const SITES = { choices: [{ id: "p1", label: "harborlane.example" }, { id: "p2", label: "docs.harborlane.example" }], email: EMAIL };
const NO_SITES = { choices: [], email: EMAIL };
const keyFile = (text = "{\"type\":\"service_account\"}") => ({ name: "key.json", mimeType: "application/json", buffer: Buffer.from(text) });
/** The page as it looks after something changed on the server. */
const serve = (server: { now: (answers: Answers) => void }, tools: Parameters<typeof connectionsPage>[0]) => server.now({ module: connectionsPage(tools) });
test("loading, error, nothing connected, and late", async ({ page, api }) => {
  const server = await api({ session, module: NEVER });
  await page.goto(PATH);
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  serve(server, {});
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(tool(page, "HubSpot").getByRole("button", { name: /^Connect/ })).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Your CRM: companies, contacts and deals.")).toBeVisible();
  await tool(page, "HubSpot").getByRole("button", { name: /^Connect/ }).click();
  await dialog(page).getByText("What it brings, and who sees it").click();
  await expect(dialog(page).getByText("Leads, qualified leads, pipeline")).toBeVisible();
  serve(server, { hubspot: connection("hubspot", { late: true, lastOkAt: "2027-02-26T08:10:00.000Z" }) });
  await page.reload();
  await expect(tool(page, "HubSpot").getByText("Late", { exact: true })).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Last updated Feb 26, 2027, 3:10 AM EST")).toBeVisible();
});

test("with only the sample, no tool counts as connected and the page says where the numbers come from", async ({ page, api }) => {
  await api({ session: { ...session, sampleLoaded: true }, module: connectionsPage({}, { sample: true }) });
  await page.goto(PATH);
  await expect(page.getByText("The numbers on other pages come from the sample company")).toBeVisible();
  await expect(page.getByRole("region", { name: "Connected", exact: true })).toHaveCount(0);
  await expect(page.locator(".offer")).toHaveCount(31);
});

test("tools in use come first, and the others after a line that says so", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ slack: connection("slack") }) });
  await page.goto(PATH);
  await expect(page.locator("main h2")).toHaveText(["Connected", "More tools you can connect", "Copy to your BigQuery", "Who sees your data"]);
  await expect(page.getByRole("region", { name: "Connected", exact: true }).getByRole("region")).toHaveCount(1);
  await expect(tool(page, "Slack").getByRole("heading", { level: 3 })).toBeVisible();
  await expect(page.getByRole("region", { name: "More tools you can connect" }).getByRole("region").first()).toHaveAccessibleName("HubSpot");
});

test("every tool of a company shows its logo, in light and dark, and a screen reader doesn't hear it twice", async ({ page, api }) => {
  await api({ session: WITH_CONNECTIONS, module: connectionsPage({ hubspot: connection("hubspot") }) });
  await page.goto("/m/connections");
  await expect(page.getByRole("heading", { name: "HubSpot" })).toBeVisible();
  const withLogo = ["hubspot", "salesforce", "attio", "pipedrive", "bigquery", "google_analytics", "search_console", "google_ads", "google_calendar", "fireflies", "fathom", "zoom", "granola", "slack", "slack_channels", "posthog", "openai", "anthropic", "perplexity"];
  for (const kind of withLogo) {
    const logo = page.locator(`#${kind} .logo`);
    await logo.scrollIntoViewIfNeeded();
    // A picture that couldn't load has no width of its own.
    await expect.poll(() => logo.evaluate((one) => (one as HTMLImageElement).naturalWidth), kind).toBeGreaterThan(0);
    await expect(logo).toHaveAttribute("alt", "");
  }
  for (const kind of ["other_crm", "ad_spend", "email_files", "seo_files", "other_product", "ticket_files", "intercom", "zendesk", "stripe", "billing_files"]) await expect(page.locator(`#${kind} .tile svg`)).toBeVisible();
  await dark(page);
  await expect(page.locator("#openai .logo")).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("a tool that needs someone comes before the ones that work, and says so on top", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ hubspot: connection("hubspot"), fathom: connection("fathom", { late: true }), slack: connection("slack", { state: "needs_attention" }) }) });
  await page.goto(PATH);
  await expect(page.getByRole("region", { name: "Connected", exact: true }).getByRole("heading", { level: 3 })).toHaveText(["Slack", "Fathom", "HubSpot"]);
  await expect(page.getByText("3 tools. 2 need a look.")).toBeVisible();
});

test("a tool is found by its name or by what it brings, and nothing found says what to do", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ slack: connection("slack") }) });
  await page.goto(PATH);
  const search = page.getByRole("searchbox", { name: "Find a tool" }), found = page.getByRole("region", { name: "More tools you can connect" }).getByRole("region");
  await search.fill("transcripts");
  await expect(found).toHaveCount(4);
  await expect(page.getByRole("status").filter({ hasText: "4 tools" })).toBeAttached();
  // What is in use stays.
  await expect(tool(page, "Slack")).toBeVisible();
  await search.fill("zzz");
  await expect(page.getByText("No tool here matches “zzz”.")).toBeVisible();
  await search.fill("");
  await expect(found).toHaveCount(30);
});

test("a link to one tool leads to its name", async ({ page, api }) => {
  await api({ session, module: connectionsPage() });
  await page.goto(`${PATH}#fathom`);
  await expect(page.getByRole("heading", { name: "Fathom" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Fathom" })).toBeInViewport();
});

test("Google: a key file, an address to let in, look again, and pick the website", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(400, "google_key_form", "That isn't the key of a Google service account.", "Choose the file that Google downloaded."), connectionChoices: NO_SITES, choose: { next: "syncing", id: "src-google_analytics" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Google Analytics" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Make a key for a Google service account" })).toBeFocused();
  await expect(dialog(page).getByRole("link", { name: "Open service accounts" })).toHaveAttribute("rel", "noopener noreferrer");
  await dialog(page).getByText("Google says “Service account key creation is disabled”").click();
  await expect(dialog(page).getByRole("link", { name: "Open organization policies" })).toBeVisible();

  await button(page, "Connect").click();
  await expect(dialog(page).getByText("Choose the file, or paste its text below.")).toBeVisible();
  await dialog(page).getByLabel("Key file from Google").setInputFiles(keyFile("x".repeat(10_001)));
  await button(page, "Connect").click();
  await expect(dialog(page).getByText("That file is too large to be a key.")).toBeVisible();
  // Nothing was sent so far.
  expect(server.sent.map((item) => item.key)).not.toContain("connect");
  await dialog(page).getByLabel("Key file from Google").setInputFiles(keyFile());
  await button(page, "Connect").click();
  await expect(dialog(page).getByRole("alert")).toContainText("That isn't the key of a Google service account.");
  expect(server.last("connect").body).toEqual({ kind: "google_analytics", route: "direct", key: "{\"type\":\"service_account\"}" });

  server.now({ connect: { next: "choose", id: "src-google_analytics" }, module: connectionsPage({ google_analytics: connection("google_analytics", { state: "needs_choice", lastOkAt: null, email: EMAIL }) }) });
  await button(page, "Connect").click();
  await expect(dialog(page).getByRole("heading", { name: "Let Groundroot into Google Analytics" })).toBeFocused();
  await expect(dialog(page).getByLabel("Address of the service account")).toHaveValue(EMAIL);
  await expect(dialog(page).getByText("keep the role Viewer")).toBeVisible();
  await expect(dialog(page).getByText("Google Analytics doesn't accept the address")).toBeVisible();
  await dialog(page).getByText("I don't want to wait: add it through Google's own page").click();
  await expect(dialog(page).getByText("predefinedRoles/viewer")).toBeVisible();
  await expect(dialog(page).getByRole("link", { name: "Open Google's page for adding an address" })).toHaveAttribute("rel", "noopener noreferrer");
  const looked = () => server.sent.filter((item) => item.key === "connectionChoices").length;
  const before = looked();
  await button(page, "Look again").click();
  await expect.poll(looked).toBe(before + 1);
  server.now({ connectionChoices: SITES });
  await button(page, "Look again").click();
  await expect(dialog(page).getByRole("radio")).toHaveCount(2);
  await dialog(page).getByRole("radio", { name: "harborlane.example", exact: true }).check();
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p1" });
});

test("the text of a key file can be pasted instead", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: { next: "choose", id: "src-search_console" }, connectionChoices: SITES });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Google Search Console" }).click();
  await dialog(page).getByLabel("Text of the key file", { exact: true }).fill(" {} ");
  await button(page, "Connect").click();
  await expect(dialog(page).getByRole("radio")).toHaveCount(2);
  expect(server.last("connect").body).toEqual({ kind: "search_console", route: "direct", key: "{}" });
  // The right website may still be missing from a list that isn't empty.
  await dialog(page).getByText("The right website isn't here").click();
  await expect(dialog(page).getByLabel("Address of the service account")).toHaveValue(EMAIL);
});

test("the second Google tool takes the first one's key with a click, or another one", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ google_analytics: connection("google_analytics", { choice: "harborlane.example", email: EMAIL }) }, { shared: "Google Analytics" }), connect: new Refusal(409, "google_api_off_search", "The Google Search Console API is turned off.", "Turn it on, then try again."), connectionChoices: NO_SITES });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Google Search Console" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Use the key from Google Analytics" })).toBeFocused();
  await button(page, "Use this key").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Turn it on, then try again.");
  expect(server.last("connect").body).toEqual({ kind: "search_console", route: "direct", sharedKey: true });
  server.now({ connect: { next: "choose", id: "src-search_console" } });
  await button(page, "Use this key").click();
  await expect(dialog(page).getByRole("heading", { name: "Let Groundroot into Google Search Console" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Connect: Google Search Console" }).click();
  await button(page, "Use another key").click();
  await expect(dialog(page).getByLabel("Key file from Google")).toBeVisible();
});

test("a tool from an early version says that it has to be connected again, and keeps its data", async ({ page, api }) => {
  const problem = { what: "Groundroot no longer uses the sign-in that this tool was connected with.", next: "Connect it again." };
  await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { state: "needs_attention", problem }) }) });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot")).toContainText(problem.what);
  await page.getByRole("button", { name: "Connect again: HubSpot" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Make a key, then paste it" })).toBeFocused();
});

test("a key that works can be replaced, and says so in the tool's own words", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot"), slack: connection("slack") }), connect: { next: "done", id: "src-slack" } });
  await page.goto(PATH);
  await manage(page, "HubSpot");
  await expect(page.getByRole("button", { name: "Replace the key: HubSpot" })).toBeVisible();
  await manage(page, "Slack");
  await page.getByRole("button", { name: "Replace the address: Slack" }).click();
  await dialog(page).getByLabel("Slack webhook address", { exact: true }).fill("made-up-address");
  await button(page, "Connect and send a first note").click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByText("Slack is connected. Look in the channel: a first note is there, or arrives in a moment.")).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "slack", route: "direct", key: "made-up-address" });
});

test("the only outside companies named on the page are the tools and Cloudflare", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ slack: connection("slack") }) });
  await page.goto(PATH);
  await expect(page.getByText("with no other company in between")).toBeVisible();
});

test("picking one of many websites, with the words that mean you", async ({ page, api }) => {
  const choices = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, label: `site-${i}.harborlane.example` }));
  const server = await api({ session, module: connectionsPage({ search_console: connection("search_console", { state: "needs_choice", lastOkAt: null }) }), connectionChoices: { choices, email: null }, suggestNames: { names: [], note: "We couldn't read any page of that website." }, choose: { next: "syncing", id: "src-search_console" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Pick the website" }).click();
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("No website is picked yet.");
  await dialog(page).getByLabel("Find a website").fill("site-17");
  await expect(dialog(page).getByRole("radio")).toHaveCount(1);
  await dialog(page).getByRole("radio").check();
  await expect(dialog(page).getByText("We couldn't read any page of that website. Type your names yourself.")).toBeVisible();
  await button(page, "Save").click();
  await expect(dialog(page).getByText("Enter at least one, such as your company's name.")).toBeVisible();
  await dialog(page).getByLabel("Your own names").fill("harbor lane, harborlane,");
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p17", brandWords: ["harbor lane", "harborlane"] });
});

test("the names are filled in from the website, and never over what someone typed", async ({ page, api }) => {
  const open = { search_console: connection("search_console", { state: "needs_choice", lastOkAt: null }) };
  const one = { choices: [SITES.choices[0]!], email: null };
  const server = await api({ session, module: connectionsPage(open), connectionChoices: one, suggestNames: { names: ["harborlane", "harbor lane"], note: null }, choose: { next: "syncing", id: "src-search_console" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Pick the website" }).click();
  const names = dialog(page).getByLabel("Your own names");
  await expect(names).toHaveValue("harborlane, harbor lane");
  await expect(dialog(page).getByText("Suggested from your website. Check them")).toBeVisible();
  expect(server.last("suggestNames").body).toEqual({ choiceId: "p1" });
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p1", brandWords: ["harborlane", "harbor lane"] });

  // Still looking: typing wins, and picking another website doesn't take it away.
  server.now({ suggestNames: NEVER, connectionChoices: SITES });
  await page.getByRole("button", { name: "Pick the website" }).click();
  await dialog(page).getByRole("radio").first().check();
  await expect(dialog(page).getByText("Looking for your names on the website.")).toBeVisible();
  await names.fill("mine");
  await expect(dialog(page).getByText("Looking for your names")).toBeHidden();
  server.now({ suggestNames: { names: ["theirs"], note: null } });
  await dialog(page).getByRole("radio").last().check();
  await page.waitForTimeout(800);
  await expect(names).toHaveValue("mine");
});

test("names that are saved already are not looked up again", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ search_console: connection("search_console", { choice: "harborlane.example", email: EMAIL, brandWords: ["harbor lane"] }) }), connectionChoices: SITES });
  await page.goto(PATH);
  await manage(page, "Google Search Console");
  await page.getByRole("button", { name: "Change website or names: Google Search Console" }).click();
  await expect(dialog(page).getByLabel("Your own names")).toHaveValue("harbor lane");
  await page.waitForTimeout(800);
  expect(server.sent.map((item) => item.key)).not.toContain("suggestNames");
});

test("another website warns that the old numbers go", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ google_analytics: connection("google_analytics", { choice: "harborlane.example", email: EMAIL }) }), connectionChoices: SITES, choose: { next: "syncing", id: "src-google_analytics" } });
  await page.goto(PATH);
  await manage(page, "Google Analytics");
  await page.getByRole("button", { name: "Change website: Google Analytics" }).click();
  await expect(dialog(page).getByRole("radio", { name: "harborlane.example", exact: true })).toBeChecked();
  await expect(dialog(page).getByText("This replaces the numbers")).toBeHidden();
  await dialog(page).getByRole("radio", { name: "docs.harborlane.example" }).check();
  await expect(dialog(page).getByText("This replaces the numbers of harborlane.example.")).toBeVisible();
  await button(page, "Switch and replace the numbers").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p2" });
});

const KINDS = [["email", "Emails"], ["call", "Calls"], ["meeting", "Meetings"], ["note", "Notes"], ["task", "Tasks"]] as const;
const picked = (...chosen: string[]) => KINDS.map(([kind, label]) => ({ kind, label, chosen: chosen.includes(kind), text: kind === "task" ? null : chosen.includes(`${kind}_text`) }));

const SALESFORCE_KINDS = KINDS.filter(([kind]) => kind !== "note").map(([kind, label]) => ({ kind, label, chosen: false, text: null }));

const NO_EMAIL_KINDS = KINDS.filter(([kind]) => kind === "call" || kind === "meeting" || kind === "task").map(([kind, label]) => ({ kind, label, chosen: false, text: null }));

test("an owner picks the activity to copy, by keyboard, and an editor only sees it", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked() }) }), saveActivityKinds: REFUSED });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot").getByText("None", { exact: true })).toBeVisible();
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Choose activity: HubSpot" }).press("Enter");
  await expect(dialog(page)).toContainText("never what was written or said");
  await dialog(page).getByLabel("Emails").press("Space");
  await dialog(page).getByLabel("Calls").press("Space");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(dialog(page).getByLabel("Emails")).toBeChecked();
  const after = connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("email", "call") }) });
  server.now({ saveActivityKinds: { ok: true }, module: after });
  await button(page, "Save").press("Enter");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("saveActivityKinds").body).toEqual({ kinds: ["email", "call"], texts: [] });
  await expect(tool(page, "HubSpot").getByText("Emails, Calls")).toBeVisible();
  server.now({ session: EDITOR });
  await page.reload();
  await expect(tool(page, "HubSpot").getByText("Emails, Calls")).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose activity: HubSpot" })).toHaveCount(0);
});

const FIELDS: Returns<"crmFields"> = {
  companies: [{ name: "area", label: "Sales area", type: "choice", warning: null }, { name: "boss_email", label: "Boss email", type: "text", warning: "personal" }, { name: "ends_on", label: "Contract ends", type: "date", warning: null }, { name: "seats", label: "Seats", type: "number", warning: null }],
  deals: [{ name: "portal_password", label: "Portal password", type: "text", warning: "secret" }, { name: "why_lost", label: "Why we lost", type: "choice", warning: null }],
  uses: [
    { use: "region", of: "companies", fitsTypes: ["text", "choice"], auto: "The country of the company", picked: "" }, { use: "contractStart", of: "companies", fitsTypes: ["date"], auto: null, picked: "-" }, { use: "renewal", of: "companies", fitsTypes: ["date"], auto: null, picked: "-" },
    { use: "lostReason", of: "deals", fitsTypes: ["text", "choice"], auto: "HubSpot's own closed lost reason", picked: "" }, { use: "wonReason", of: "deals", fitsTypes: ["text", "choice"], auto: "HubSpot's own closed won reason", picked: "" },
  ],
  picked: { companies: ["seats"], deals: [] },
};
test("an owner picks fields of their own, by keyboard, and is warned about one that looks private", async ({ page, api }) => {
  const own = (names: string[], gone = false) => connectionsPage({ hubspot: connection("hubspot", { route: "direct", fields: { names, gone } }) });
  const server = await api({ session, module: own(["Seats"]), crmFields: FIELDS, saveCrmFields: REFUSED });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot").getByText("Seats", { exact: true })).toBeVisible();
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Choose fields: HubSpot" }).press("Enter");
  await dialog(page).getByLabel("Renewal date").selectOption({ label: "Contract ends (ends_on)" });
  // Only a date fits there.
  await expect(dialog(page).getByLabel("Renewal date").locator("option")).toHaveText(["No field", "Contract ends (ends_on)"]);
  await dialog(page).getByLabel("Find a field").fill("boss");
  await dialog(page).getByLabel(/Boss email/).press("Space");
  await expect(dialog(page)).toContainText("2 of 20 picked");
  await expect(dialog(page)).toContainText("something about a person");
  await expect(dialog(page)).toContainText("No field matches “boss”.");
  await looksRight(page, "connections-fields", false);
  await dialog(page).getByLabel(/Boss email/).scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connections-fields-below.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  await dialog(page).getByLabel("Copy it all the same").press("Space");
  server.now({ saveCrmFields: { ok: true }, module: own(["Contract ends", "Seats", "Boss email"]) });
  await button(page, "Save").press("Enter");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("saveCrmFields").body).toEqual({ uses: { region: "", contractStart: "-", renewal: "ends_on", lostReason: "", wonReason: "" }, companies: ["seats", "boss_email"], deals: [], sure: true });
  await expect(tool(page, "HubSpot").getByText("Contract ends, Seats, Boss email")).toBeVisible();
  server.now({ session: EDITOR, module: own(["Seats"], true) });
  await page.reload();
  await expect(tool(page, "HubSpot")).toContainText("A field you picked can't be read any more.");
  await expect(page.getByRole("button", { name: "Choose fields: HubSpot" })).toHaveCount(0);
});

const SYNCING = {
  hours: null, last: "2027-03-01T08:10:00.000Z", next: "2027-03-02T08:00:00.000Z",
  options: [{ hours: null, reason: null }, { hours: 4, reason: null }, { hours: 1, reason: "You have 640,000 records there. Reading them this often could use more than a quarter of the 15,000 requests that Salesforce's smallest plan allows in a day, and your other tools need some too. Every few hours works." }, { hours: 0, reason: null }],
  counting: { leads: true, deals: true, leaveOut: [], from: null }, pipelines: [{ id: "direct", name: "Direct", deals: 1204 }, { id: "partners", name: "Partners", deals: 412 }],
} as const;
const syncing = (more: Parameters<typeof connection>[1] = {}) => connectionsPage({ salesforce: connection("salesforce", { route: "direct", often: { hours: null, next: SYNCING.next }, ...more }) });

test("an owner leaves a pipeline out, by keyboard, and sees what changes before it is saved", async ({ page, api }) => {
  const server = await api({ session, module: syncing(), syncSettings: SYNCING as never, previewCounting: { changes: ["412 deals from the pipeline Partners will no longer count."] }, saveSyncSettings: REFUSED });
  await page.goto(PATH);
  await manage(page, "Salesforce");
  await page.getByRole("button", { name: "Sync settings: Salesforce" }).press("Enter");
  await expect(dialog(page)).toContainText(/The last sync started .*The next one starts about /);
  await expect(dialog(page).getByLabel("Every hour")).toBeDisabled();
  await expect(dialog(page)).toContainText("You have 640,000 records there.");
  await dialog(page).getByLabel("Every 4 hours").check();
  await expect(button(page, "Save")).toBeVisible();
  await dialog(page).getByLabel(/^Partners/).press("Space");
  await button(page, "See what changes").press("Enter");
  await expect(dialog(page).getByRole("status")).toContainText("412 deals from the pipeline Partners will no longer count.");
  await looksRight(page, "connections-syncing", false);
  await dialog(page).getByRole("status").scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connections-syncing-below.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  // Another choice has to be counted again.
  await dialog(page).getByLabel("Leads").press("Space");
  await expect(button(page, "See what changes")).toBeVisible();
  await dialog(page).getByLabel("Leads").press("Space");
  await button(page, "See what changes").click();
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ saveSyncSettings: { ok: true }, module: syncing({ often: { hours: 4, next: SYNCING.next }, leftOut: ["Left out of Salesforce: the pipeline Partners. An owner chose that under Connections."] }) });
  await button(page, "Save").press("Enter");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("saveSyncSettings").body).toEqual({ hours: 4, counting: { leads: true, deals: true, leaveOut: ["partners"], from: null } });
  await expect(tool(page, "Salesforce")).toContainText("Left out of Salesforce: the pipeline Partners.");
  await expect(tool(page, "Salesforce")).toContainText("Every 4 hours, next about");
  server.now({ session: EDITOR });
  await page.reload();
  await expect(tool(page, "Salesforce")).toContainText("Left out of Salesforce");
  await expect(page.getByRole("button", { name: /^Sync settings/ })).toHaveCount(0);
});

test("only how often is saved at once, and settings that can't be loaded can be asked for again", async ({ page, api }) => {
  const server = await api({ session, module: syncing(), syncSettings: REFUSED, saveSyncSettings: { ok: true } });
  await page.goto(PATH);
  await manage(page, "Salesforce");
  await page.getByRole("button", { name: "Sync settings: Salesforce" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ syncSettings: { ...SYNCING, last: null, counting: null, pipelines: [] } as never });
  await button(page, "Try again").click();
  await expect(dialog(page)).toContainText("It hasn't synced yet.");
  await expect(dialog(page).getByText("What counts")).toHaveCount(0);
  await dialog(page).getByLabel("Only by hand").check();
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("saveSyncSettings").body).toEqual({ hours: 0, counting: null });
});

test("fields that can't be loaded say so, and can be asked for again", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", fields: { names: [], gone: false } }) }), crmFields: REFUSED });
  await page.goto(PATH);
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Choose fields: HubSpot" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ crmFields: { ...FIELDS, companies: [], deals: [], picked: { companies: ["old_one"], deals: [] } } });
  await button(page, "Try again").click();
  await expect(dialog(page)).toContainText("HubSpot has no field of yours here that Groundroot can copy.");
  await expect(dialog(page)).toContainText("old_one can't be read in HubSpot any more.");
});

test("an owner turns on what was written, one kind at a time, and reads first what that means", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("email") }) }), saveActivityKinds: { ok: true } });
  await page.goto(PATH);
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Choose activity: HubSpot" }).press("Enter");
  const texts = dialog(page).getByRole("group", { name: "Also copy what was written" });
  await expect(texts).toContainText("stored in your company’s own Cloudflare account");
  await expect(texts).toContainText("The outside security test of Groundroot is still to come");
  await expect(texts).toContainText("Other emails are never copied");
  // All off, and only for a kind that is copied. A task has no text.
  await expect(texts.getByRole("checkbox")).toHaveCount(4);
  await expect(texts.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(texts.getByLabel("Note text")).toBeDisabled();
  await dialog(page).getByLabel("Notes").press("Space");
  await texts.getByLabel("Note text").press("Space");
  await texts.getByLabel("Email text").press("Space");
  await expect(texts.getByRole("checkbox", { checked: true })).toHaveCount(2);
  // Without its kind, a text goes too.
  await dialog(page).getByLabel("Emails").press("Space");
  await expect(texts.getByLabel("Email text")).not.toBeChecked();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  server.now({ module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("note", "note_text") }) }) });
  await button(page, "Save").press("Enter");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("saveActivityKinds").body).toEqual({ kinds: ["note"], texts: ["note"] });
  await expect(tool(page, "HubSpot").getByText("What was written, for Ask")).toBeVisible();
});

test("a key with the old rights says what is missing because of it, and which boxes to tick", async ({ page, api }) => {
  const missing = missingHelp("hubspot", ["owners", "forms", "activity_email"]);
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("email"), missing }) }) });
  await page.goto(PATH);
  // Nothing is wrong, so nothing looks like a warning.
  await expect(tool(page, "HubSpot").getByText("Connected", { exact: true })).toBeVisible();
  await tool(page, "HubSpot").getByText("Your key can't read everything").click();
  await expect(tool(page, "HubSpot").getByText("Owners. Your deals show no owner.")).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("tick crm.objects.owners.read, forms and sales-email-read")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  server.now({ session: EDITOR });
  await page.reload();
  await tool(page, "HubSpot").getByText("Your key can't read everything").click();
  await expect(tool(page, "HubSpot").getByText("An owner can change that.")).toBeVisible();
});

test("a pasted key: steps, a wrong one, one without permission, and one that works", async ({ page, api }) => {
  const refuse = (code: string, key: string) => new Refusal(400, code, "HubSpot refused that key.", "Check the steps above.", { key });
  const server = await api({ session, module: connectionsPage(), connect: refuse("key_wrong", "That key doesn't work. Copy it again.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: HubSpot" }).click();
  await expect(dialog(page)).toContainText("crm.objects.companies.read, crm.objects.contacts.read, crm.objects.deals.read and crm.objects.owners.read");
  await dialog(page).getByLabel("HubSpot service key", { exact: true }).fill("made-up-key");
  await button(page, "Connect").click();
  await expect(dialog(page).getByLabel("HubSpot service key", { exact: true })).toHaveAccessibleDescription(/That key doesn't work/);
  server.now({ connect: refuse("key_permission", "It can't read deals. Add crm.objects.deals.read.") });
  await button(page, "Connect").click();
  await expect(dialog(page).getByText("It can't read deals.")).toBeVisible();
  server.now({ connect: { next: "syncing", id: "src-hubspot" }, module: connectionsPage({ hubspot: connection("hubspot", { route: "direct" }) }) });
  await button(page, "Connect").click();
  await expect(tool(page, "HubSpot").getByText("Connected", { exact: true })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "hubspot", route: "direct", key: "made-up-key" });
  await expect(page.locator("body")).not.toContainText("made-up-key");
});

test("Salesforce: both halves of the key and the address, a permission that is missing, then connected", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "salesforce_needs_lead", "The Salesforce user isn't allowed to read leads.", "In Salesforce, open Setup, then Permission Sets and the one you made for Groundroot.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Salesforce" }).press("Enter");
  await expect(dialog(page).getByRole("link", { name: /with the list of fields/ })).toHaveAttribute("href", "/help/salesforce");
  await dialog(page).getByLabel("Consumer secret", { exact: true }).fill("made-up-secret");
  await dialog(page).getByLabel("Address of your Salesforce").fill("https://harborlane.lightning.force.com/");
  await button(page, "Connect").press("Enter");
  await expect(dialog(page).getByLabel("Consumer key", { exact: true })).toHaveAccessibleDescription(/Paste it here/);
  await dialog(page).getByLabel("Consumer key", { exact: true }).fill("3MVGmadeup");
  await button(page, "Connect").press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("isn't allowed to read leads");
  await expect(dialog(page).getByLabel("Consumer key", { exact: true })).toHaveValue("3MVGmadeup");
  server.now({ connect: { next: "syncing", id: "src-salesforce" }, module: connectionsPage({ salesforce: connection("salesforce", { activity: SALESFORCE_KINDS }) }) });
  await button(page, "Connect").press("Enter");
  await expect(tool(page, "Salesforce").getByText("Connected", { exact: true })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "salesforce", route: "direct", key: "made-up-secret", address: "https://harborlane.lightning.force.com/", clientId: "3MVGmadeup" });
  await expect(page.locator("body")).not.toContainText("made-up-secret");
  // Activity: no notes, and nothing to turn on that copies what was written.
  await manage(page, "Salesforce");
  await page.getByRole("button", { name: "Choose activity: Salesforce" }).press("Enter");
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(4);
  await expect(dialog(page)).not.toContainText("sales-email-read");
});

test("Attio: a token that could write is turned away, then connected, and what it has no place for is explained", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "attio_key_writes", "This token could also change things in Attio, so Groundroot didn't take it.", "In Attio, open Workspace settings, then Developers.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Attio" }).press("Enter");
  await expect(dialog(page).getByRole("link", { name: /the attributes that Groundroot looks for/ })).toHaveAttribute("href", "/help/attio");
  await dialog(page).getByLabel("Attio access token", { exact: true }).fill("made-up-token");
  await button(page, "Connect").press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("could also change things");
  await expect(dialog(page).getByLabel("Attio access token", { exact: true })).toHaveValue("made-up-token");
  server.now({ connect: { next: "syncing", id: "src-attio" }, module: connectionsPage({ attio: connection("attio", { activity: NO_EMAIL_KINDS, missing: missingHelp("attio", ["deals", "people_qualified"]) }) }) });
  await button(page, "Connect").press("Enter");
  await expect(tool(page, "Attio").getByText("Connected", { exact: true })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "attio", route: "direct", key: "made-up-token" });
  await expect(page.locator("body")).not.toContainText("made-up-token");
  const gaps = tool(page, "Attio").getByText("Some numbers need more from Attio");
  await gaps.click();
  await expect(tool(page, "Attio")).toContainText("switches Deals on");
  await expect(tool(page, "Attio")).toContainText("Qualified on (type Date)");
  await manage(page, "Attio");
  await page.getByRole("button", { name: "Choose activity: Attio" }).press("Enter");
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(3);
  await expect(dialog(page)).toContainText("Emails and notes aren’t offered");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("Pipedrive: the address and the token, a wrong address, and what it has no field for is explained", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "pipedrive_other_address", "The token doesn't belong to the Pipedrive at this address, or there is none.", "Copy the address from the browser.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Pipedrive" }).press("Enter");
  await expect(dialog(page).getByRole("link", { name: /the rights the user needs/ })).toHaveAttribute("href", "/help/pipedrive");
  await expect(dialog(page)).toContainText("a new one stops every tool that has the old one");
  await dialog(page).getByLabel("Address of your Pipedrive").fill("https://harborlane.pipedrive.com/pipeline/1");
  await dialog(page).getByLabel("Pipedrive API token", { exact: true }).fill("made-up-token");
  await button(page, "Connect").press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("doesn't belong to the Pipedrive at this address");
  await expect(dialog(page).getByLabel("Pipedrive API token", { exact: true })).toHaveValue("made-up-token");
  server.now({ connect: { next: "syncing", id: "src-pipedrive" }, module: connectionsPage({ pipedrive: connection("pipedrive", { activity: NO_EMAIL_KINDS, missing: missingHelp("pipedrive", ["owners", "people_qualified"]) }) }) });
  await button(page, "Connect").press("Enter");
  await expect(tool(page, "Pipedrive").getByText("Connected", { exact: true })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "pipedrive", route: "direct", key: "made-up-token", address: "https://harborlane.pipedrive.com/pipeline/1" });
  await expect(page.locator("body")).not.toContainText("made-up-token");
  await tool(page, "Pipedrive").getByText("Some numbers need more from Pipedrive").click();
  await expect(tool(page, "Pipedrive")).toContainText("ticks See other users' data");
  await expect(tool(page, "Pipedrive")).toContainText("Qualified on (type Date)");
  await manage(page, "Pipedrive");
  await page.getByRole("button", { name: "Choose activity: Pipedrive" }).press("Enter");
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(3);
  await expect(dialog(page)).toContainText("Lunch counts as a meeting");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a recorder waits for the consent, then loads calls", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "calls_no_consent", "No transcript can come in yet, because nobody has confirmed that everyone on your calls is told and agrees.", "An owner can confirm it in Settings, under Calls. Then try again.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Fireflies" }).click();
  await expect(dialog(page)).toContainText("It never records or joins a call.");
  await dialog(page).getByLabel("Fireflies API key", { exact: true }).fill("made-up-key");
  await button(page, "Connect").click();
  await expect(dialog(page).getByRole("alert")).toContainText("An owner can confirm it in Settings, under Calls.");
  server.now({ connect: { next: "syncing", id: "src-fireflies" }, module: connectionsPage({ fireflies: connection("fireflies", { route: "direct" }) }) });
  await button(page, "Connect").click();
  await expect(tool(page, "Fireflies").getByText("Connected", { exact: true })).toBeVisible();
  await expect(tool(page, "Fireflies").getByRole("button", { name: /Sync now/ })).toBeVisible();
});

test("Zoom takes the three parts of an app, by keyboard", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: { next: "syncing", id: "src-zoom" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Zoom" }).press("Enter");
  await expect(dialog(page)).toContainText("never asks for video or sound");
  await dialog(page).getByLabel("Client ID").fill("made-up-client");
  await dialog(page).getByLabel("Client secret", { exact: true }).fill("made-up-secret");
  await button(page, "Connect").press("Enter");
  await expect(dialog(page).getByText("Paste it here.")).toBeVisible();
  expect(server.sent.map((item) => item.key)).not.toContain("connect");
  // An ID and not the address of a page, so the browser takes it.
  await dialog(page).getByLabel("Account ID").fill("made-up-account");
  server.now({ module: connectionsPage({ zoom: connection("zoom", { route: "direct" }) }) });
  await button(page, "Connect").press("Enter");
  await expect(tool(page, "Zoom").getByText("Connected", { exact: true })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "zoom", route: "direct", key: "made-up-secret", clientId: "made-up-client", address: "made-up-account" });
  await expect(page.locator("body")).not.toContainText("made-up-secret");
});

test("uploaded calls can only be deleted, as a whole", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ call_files: connection("call_files", { route: "csv" }) }), disconnect: { ok: true } });
  await page.goto(PATH);
  await expect(tool(page, "Uploaded calls").getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: "Delete its data: Uploaded calls" }).click();
  await dialog(page).getByRole("textbox").fill("Uploaded calls");
  serve(server, {});
  await button(page, "Delete the data").click();
  await expect(tool(page, "Uploaded calls")).toHaveCount(0);
});

const csv = { name: "ads.csv", mimeType: "text/csv", buffer: Buffer.from("Date,Cost\n2027-02-01,184\n") };
const READ = { fileId: "a".repeat(32), rows: 412, columns: ["Date", "Network", "Campaign name", "Cost", "Notes"], examples: [["2027-02-01", "LinkedIn", "Spring", "184.00", ""], ["2027-02-02", "LinkedIn", "Spring", "90.50", ""]], match: { day: "Date", platform: "Network", spend: "Cost" }, fixed: {} };

test("a file: refused, then read, matched, imported, with the rows that were left out", async ({ page, api }) => {
  const server = await api({
    session, module: connectionsPage(), connect: { next: "upload", id: "src-ad_spend" },
    uploadFile: new Refusal(400, "upload_not_table", "That file isn't a CSV file, even if its name says so.", "Save it as CSV, then upload that file."),
    importFile: new Refusal(400, "upload_match", "The columns aren't matched yet.", "Pick a column for each marked line.", { campaign: "Pick the column that holds this." }),
    rejectedRows: { rows: [{ ref: "Row 14", why: "The day is missing." }, { ref: "Row 90", why: "The spend isn't a number." }], more: 3 },
  });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Upload a file: Ad spend" }).click();
  await button(page, "Continue").click();
  await expect(dialog(page).getByRole("alert")).toContainText("No file is chosen yet.");
  // Nothing starts before a file is there.
  expect(server.sent.map((item) => item.key)).not.toContain("connect");
  await dialog(page).getByLabel("File to upload").setInputFiles(csv);
  await button(page, "Continue").click();
  await expect(dialog(page).getByRole("alert")).toContainText("That file isn't a CSV file");
  server.now({ uploadFile: READ });
  await button(page, "Continue").click();

  await expect(dialog(page).getByRole("heading", { name: "Check the columns" })).toBeFocused();
  await expect(dialog(page).getByLabel("Spend (needed)")).toHaveValue("Cost");
  await expect(dialog(page).getByText("In your file: 184.00, 90.50")).toBeVisible();
  await button(page, "Import daily ad spend").click();
  await expect(dialog(page).getByLabel("Campaign (needed)")).toBeFocused();
  await dialog(page).getByLabel("Campaign (needed)").selectOption("Campaign name");
  await expect(dialog(page).getByText("In your file: Spring")).toBeVisible();

  const fed = (sync: ReturnType<typeof syncRun>) => connectionsPage({ ad_spend: connection("ad_spend", { sync }) });
  server.now({ importFile: { next: "syncing", id: "src-ad_spend" }, module: fed(syncRun({ status: "running", finished: null })) });
  await button(page, "Import daily ad spend").click();
  await expect(dialog(page).getByRole("heading", { name: "Reading your file" })).toBeFocused();
  expect(server.last("importFile").body).toEqual({ fileId: READ.fileId, object: "days", match: { ...READ.match, campaign: "Campaign name" }, fixed: {} });
  const partial = syncRun({ status: "partial", rowsIn: 407, rowsSkipped: 5, missing: "Some rows couldn't be read." });
  server.now({ module: fed(partial) });
  await expect(dialog(page).getByRole("heading", { name: "Part of it came in" })).toBeFocused({ timeout: 8000 });
  await expect(dialog(page).getByText("Daily ad spend: 407 in")).toBeVisible();
  await expect(dialog(page).getByRole("row", { name: "Row 14 The day is missing." })).toBeVisible();
  await expect(dialog(page).getByText("And 3 more rows.")).toBeVisible();
  await button(page, "Done").click();

  await expect(tool(page, "Ad spend").getByText("5 records were left out.")).toBeVisible();
  await tool(page, "Ad spend").getByRole("button", { name: "See which rows, and why" }).click();
  await expect(dialog(page).getByText("The spend isn't a number.")).toBeVisible();
});

const TABS: Returns<"sheetTabs"> = { name: "Ad costs", tabs: ["Spend", "Notes"], picked: "Spend" };
const CELLS: Returns<"sheetColumns"> = { columns: READ.columns, examples: READ.examples, match: READ.match, fixed: {} };
test("a Google Sheet: a key, the address, the tab, the columns, and what goes wrong on the way", async ({ page, api }) => {
  const server = await api({
    session, module: connectionsPage(), connect: { next: "choose", id: "src-ad_spend" }, sheet: { email: EMAIL, sheet: null }, sheetColumns: CELLS,
    sheetTabs: new Refusal(409, "sheet_not_shared", "This Google Sheet isn't shared with the service account.", "In the sheet, press Share, add the service account's email address as a Viewer, and try again."),
    saveSheet: new Refusal(409, "sheet_unclear", "Some dates or numbers in the Google Sheet can be read in two ways.", "Look at the marked column.", { spend: "Row 3 uses a comma for decimals." }),
  });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Read a Google Sheet: Ad spend" }).click();
  await dialog(page).getByLabel("Key file from Google").setInputFiles(keyFile());
  await button(page, "Connect").click();
  await expect(dialog(page).getByRole("heading", { name: "Share the sheet, then paste its address" })).toBeFocused();
  await expect(dialog(page).getByLabel("Address of the service account")).toHaveValue(EMAIL);
  await button(page, "Look at the sheet").click();
  await expect(dialog(page).getByText("Paste the address of the sheet.")).toBeVisible();
  const address = "https://docs.google.com/spreadsheets/d/1MadeUpSheetForTests0001/edit#gid=7";
  await dialog(page).getByLabel("Address of the Google Sheet").fill(address);
  await button(page, "Look at the sheet").click();
  await expect(dialog(page).getByRole("alert")).toContainText("isn't shared with the service account");
  server.now({ sheetTabs: TABS });
  await button(page, "Look at the sheet").click();
  await expect(dialog(page).getByRole("heading", { name: "Pick the tab" })).toBeFocused();
  await expect(dialog(page).getByLabel("Tab", { exact: true })).toHaveValue("Spend");
  await button(page, "Show its columns").click();
  await expect(dialog(page).getByRole("heading", { name: "Check the columns" })).toBeFocused();
  expect(server.last("sheetColumns").body).toEqual({ address, tab: "Spend", object: "days" });
  await expect(dialog(page).getByText("In your sheet: 184.00, 90.50")).toBeVisible();
  await dialog(page).getByLabel("Campaign (needed)").selectOption("Campaign name");
  await button(page, "Save and load").click();
  await expect(dialog(page).getByLabel("Spend (needed)")).toBeFocused();
  await expect(dialog(page).getByText("Row 3 uses a comma for decimals.")).toBeVisible();
  const used = (more: Parameters<typeof connection>[1] = {}) => ({ ad_spend: connection("ad_spend", { route: "direct", email: EMAIL, reloadDays: null, sheet: { name: "Ad costs", tab: "Spend" }, ...more }) });
  server.now({ saveSheet: { next: "syncing", id: "src-ad_spend" }, module: connectionsPage(used()), syncNow: { next: "syncing", id: "src-ad_spend" }, rejectedRows: { rows: [{ ref: "Row 14", why: "Day: missing." }], more: 0 } });
  await button(page, "Save and load").click();
  expect(server.last("saveSheet").body).toEqual({ address, tab: "Spend", object: "days", match: { ...READ.match, campaign: "Campaign name" }, fixed: {} });
  const mine = tool(page, "Ad spend");
  await expect(mine.getByText("Ad costs, tab Spend")).toBeVisible();

  // What is wrong in the sheet is put right there, so the button is Sync now and not a new key.
  serve(server, used({ state: "needs_attention", problem: { what: "The tab we read isn't in the Google Sheet any more.", next: "Give it its old name back." } }));
  await page.reload();
  await mine.getByRole("button", { name: "Sync now: Ad spend" }).click();
  expect(server.sent.map((one) => one.key)).toContain("syncNow");
  await manage(page, "Ad spend");
  await expect(mine.getByRole("button", { name: "Replace the key: Ad spend" })).toBeVisible();
  server.now({ sheet: { email: EMAIL, sheet: { address, name: "Ad costs", tab: "Spend", object: "days" } } });
  await mine.getByRole("button", { name: "Change the sheet: Ad spend" }).click();
  await expect(dialog(page).getByLabel("Address of the Google Sheet")).toHaveValue(address);
  await expect(dialog(page).getByLabel("Address of the service account")).toBeHidden();
  await button(page, "Cancel").click();

  serve(server, used({ sync: syncRun({ status: "partial", rowsIn: 3, rowsSkipped: 1, missing: "Some rows couldn't be read." }) }));
  await page.reload();
  await mine.getByRole("button", { name: "See which rows, and why" }).click();
  await expect(dialog(page).getByText("Fix them in the Google Sheet, then press Sync now.")).toBeVisible();
  await button(page, "Close").click();
  await manage(page, "Ad spend");
  await mine.getByRole("button", { name: "Use a file instead: Ad spend" }).click();
  await expect(dialog(page).getByText("This ends reading your Google Sheet.")).toBeVisible();
});

test("one platform for a whole file: a known one, another one, and last time's answer", async ({ page, api }) => {
  const match = { day: "Date", campaign: "Campaign name", spend: "Cost" };
  const server = await api({ session, module: connectionsPage(), connect: { next: "upload", id: "src-ad_spend" }, uploadFile: { ...READ, match }, importFile: { next: "syncing", id: "src-ad_spend" } });
  const start = async () => {
    await page.goto(PATH);
    await page.getByRole("button", { name: "Upload a file: Ad spend" }).click();
    await dialog(page).getByLabel("File to upload").setInputFiles(csv);
    await button(page, "Continue").click();
  };
  const send = () => button(page, "Import daily ad spend").click();
  const which = dialog(page).getByLabel("The whole file is from", { exact: true });
  await start();
  // Only the platform can be the same in every row.
  await expect(dialog(page).getByRole("option", { name: "The whole file is from…" })).toHaveCount(1);
  await dialog(page).getByLabel("Platform (needed)").selectOption({ label: "The whole file is from…" });
  await send();
  await expect(which).toHaveAccessibleDescription(/Pick one\./);
  await which.selectOption("Other");
  await send();
  await expect(dialog(page).getByText("Type the name.")).toBeVisible();
  await dialog(page).getByLabel("Its name").fill(" Podcast network ");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/whole-file.png` });
  const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await send();
  await expect(dialog(page).getByRole("heading", { name: "Reading your file" })).toBeVisible();
  expect(server.last("importFile").body).toMatchObject({ match, fixed: { platform: "Podcast network" } });

  server.now({ uploadFile: { ...READ, match, fixed: { platform: "LinkedIn Ads" } } });
  await start();
  await expect(which).toHaveValue("LinkedIn Ads");
  await expect(dialog(page).getByText("This is what you said last time.")).toBeVisible();
  await send();
  await expect(dialog(page).getByRole("heading", { name: "Reading your file" })).toBeVisible();
  expect(server.last("importFile").body).toMatchObject({ match, fixed: { platform: "LinkedIn Ads" } });

  // Choosing a column after all drops the answer.
  await start();
  await dialog(page).getByLabel("Platform (needed)").selectOption("Network");
  await expect(which).toBeHidden();
  await send();
  await expect(dialog(page).getByRole("heading", { name: "Reading your file" })).toBeVisible();
  expect(server.last("importFile").body).toMatchObject({ match: { ...match, platform: "Network" }, fixed: {} });
});

test("a file can be dropped, and a kind of record picked", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: { next: "upload", id: "src-hubspot" }, uploadFile: { ...READ, columns: ["Name"], examples: [["Harbor Lane"]], match: {} } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Use a file instead: HubSpot" }).click();
  await dialog(page).getByRole("radio", { name: "Deals" }).check();
  const files = await page.evaluateHandle(() => { const data = new DataTransfer(); data.items.add(new File(["Name\nHarbor Lane"], "deals.csv")); return data; });
  await dialog(page).locator(".drop").dispatchEvent("drop", { dataTransfer: files });
  await expect(dialog(page).getByText("Ready: deals.csv")).toBeVisible();
  const asked = page.waitForRequest((request) => request.url().includes("/files"));
  await button(page, "Continue").click();
  expect((await asked).url()).toContain("object=deals");
  expect(server.last("connect").body).toEqual({ kind: "hubspot", route: "csv" });
  await expect(dialog(page).getByText("more columns you can add")).toBeVisible();
});

test("a tool that brings no new days says so, and an owner has more days read again by keyboard", async ({ page, api }) => {
  const web = (more = {}) => ({ google_analytics: connection("google_analytics", more) });
  const server = await api({ session, module: connectionsPage(web({ late: true, newestDay: { day: "2027-02-22", stopped: true } })), reloadDays: () => { serve(server, web({ reloadDays: 30 })); return { ok: true }; } });
  await page.goto(PATH);
  const area = tool(page, "Google Analytics");
  await expect(area.getByText("Updates work, but no new days come in.")).toBeVisible();
  await expect(area.getByText("Newest day", { exact: true })).toBeVisible();
  await expect(area.getByText("Feb 22, 2027", { exact: true })).toBeVisible();

  await manage(page, "Google Analytics");
  await area.getByText("Data that arrives late: the last 5 days are read again").focus();
  await page.keyboard.press("Enter");
  const days = area.getByLabel("Days of Google Analytics to read again");
  await days.selectOption("30 days");
  const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/late.png`, fullPage: true });

  server.now({ reloadDays: REFUSED });
  await area.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(area.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ reloadDays: () => { serve(server, web({ reloadDays: 30 })); return { ok: true }; } });
  await area.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(area.getByText("Data that arrives late: the last 30 days are read again")).toBeVisible();
  await expect(area.getByText("Updates work, but no new days come in.")).toBeHidden();
  expect(server.last("reloadDays")).toMatchObject({ params: { id: "src-google_analytics" }, body: { days: 30 } });
});

test("an update shows its progress by itself, says it once done, and rests while hidden", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot") }), syncNow: () => { serve(server, { hubspot: connection("hubspot", { sync: running() }) }); return { next: "syncing", id: "src-hubspot" }; } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Sync now: HubSpot" }).click();
  const area = tool(page, "HubSpot");
  await expect(area.getByText("Updating now")).toBeVisible();
  const said = page.getByRole("status").filter({ hasText: "HubSpot" });
  await expect(said).toHaveText("HubSpot is loading.");
  serve(server, { hubspot: connection("hubspot", { sync: running(["companies"]) }) });
  await expect(said).toHaveText("HubSpot is loading. Done: companies.", { timeout: 8000 });

  await page.evaluate(() => Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }));
  const asked = () => server.sent.filter((item) => item.key === "module").length;
  const before = asked();
  await page.waitForTimeout(3500);
  expect(asked()).toBe(before);
  serve(server, { hubspot: connection("hubspot", { sync: syncRun({ id: "run-2" }) }) });
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect(said).toHaveText("HubSpot has finished.");
  await expect(page.getByRole("button", { name: "Sync now: HubSpot" })).toBeVisible();
  const after = asked();
  await page.waitForTimeout(3500);
  expect(asked()).toBe(after);
});

test("a partial update lists what is missing, and a stopped tool what to do", async ({ page, api }) => {
  await api({ session, module: connectionsPage({
    hubspot: connection("hubspot", { sync: syncRun({ status: "partial", rowsSkipped: 2, missing: "Deals didn't come in." }) }),
    google_analytics: connection("google_analytics", { state: "needs_attention", problem: { what: "Google no longer accepts this key.", next: "Make a new key and connect again." } }),
  }) });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot").getByRole("note")).toContainText("Deals didn't come in. 2 records were left out.");
  await expect(tool(page, "Google Analytics")).toContainText("Google no longer accepts this key.");
  await expect(page.getByRole("button", { name: "Connect again: Google Analytics" })).toBeVisible();
});

test("a refresh that fails keeps the page and says so", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { sync: running() }) }) });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot").getByText("Updating now")).toBeVisible();
  server.now({ module: REFUSED });
  await expect(page.getByText("This may be out of date.")).toBeVisible({ timeout: 8000 });
  await expect(tool(page, "HubSpot")).toBeVisible();
});

test("disconnecting keeps the data unless you choose and type otherwise", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ hubspot: connection("hubspot") }), disconnect: { ok: true } });
  const queries: string[] = [];
  page.on("request", (request) => { if (request.method() === "DELETE") queries.push(new URL(request.url()).search); });
  await page.goto(PATH);
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Disconnect HubSpot" }).click();
  await expect(dialog(page).getByRole("radio", { name: "Keep it" })).toBeChecked();
  await dialog(page).getByRole("radio", { name: "Delete it" }).check();
  await button(page, "Delete the data").click();
  await expect(dialog(page).getByText("Type HubSpot to delete its data.")).toBeVisible();
  expect(queries).toEqual([]);
  await dialog(page).getByRole("radio", { name: "Keep it" }).check();
  serve(server, { hubspot: connection("hubspot", { state: "disconnected" }) });
  await button(page, "Disconnect").click();
  await expect(page.getByText("HubSpot is disconnected. What it brought is still here.")).toBeVisible();
  expect(queries).toEqual(["?data=keep"]);

  await page.getByRole("button", { name: "Delete its data: HubSpot" }).click();
  await dialog(page).getByLabel("Type HubSpot to confirm").fill("hubspot");
  serve(server, { hubspot: connection("hubspot", { state: "disconnected", sync: syncRun({ id: "delete", status: "running" }) }) });
  await button(page, "Delete the data").click();
  await expect(tool(page, "HubSpot").getByText("Deleting its data")).toBeVisible();
  await expect(tool(page, "HubSpot").getByRole("button")).toHaveCount(0);
  expect(queries).toEqual(["?data=keep", "?data=delete"]);
  serve(server, {});
  await expect(tool(page, "HubSpot").getByRole("button", { name: /^Connect/ })).toBeVisible({ timeout: 8000 });
});

test("if the stored file can't be deleted, the dialog says what is left to do", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ hubspot: connection("hubspot", { route: "csv" }) }), disconnect: new Refusal(503, "file_not_deleted", "Groundroot has stopped using the file, but the copy it keeps couldn't be deleted just now.", "Press Delete its data to try again.") });
  await page.goto(PATH);
  await manage(page, "HubSpot");
  await page.getByRole("button", { name: "Disconnect HubSpot" }).click();
  await button(page, "Disconnect").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Press Delete its data to try again.");
});

test("Slack: a test note", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ slack: connection("slack", { lastOkAt: null }) }), sendTestNote: { ok: true } });
  await page.goto(PATH);
  await tool(page, "Slack").getByRole("button", { name: "Send a test note" }).click();
  await expect(page.getByText("Sent. Look in the channel you picked in Slack.")).toBeVisible();
  expect(server.last("sendTestNote").params).toEqual({ id: "src-slack" });
});

test("Teams: says how to make the workflow, and connects with its link", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "teams_needs_anyone", "The workflow in Teams takes notes only from people who are signed in to Microsoft.", "In Teams, edit the workflow and let anyone trigger it.") });
  await page.goto(PATH);
  await tool(page, "Microsoft Teams").getByRole("button", { name: "Connect: Microsoft Teams" }).click();
  await expect(dialog(page)).toContainText("Send webhook alerts to a channel");
  await dialog(page).getByText("What it brings, and who sees it").click();
  await expect(dialog(page)).toContainText("only to the channel you pick in Teams");
  await dialog(page).getByLabel("Webhook link of the workflow", { exact: true }).fill("made-up-address");
  await button(page, "Connect and send a first note").click();
  await expect(dialog(page).getByRole("alert")).toContainText("let anyone trigger it");
  server.now({ connect: { next: "done", id: "src-teams" }, module: connectionsPage({ teams: connection("teams", { lastOkAt: null }) }), sendTestNote: { ok: true }, disconnect: { ok: true } });
  await button(page, "Connect and send a first note").click();
  await expect(page.getByText("Microsoft Teams is connected. Look in the channel")).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "teams", route: "direct", key: "made-up-address" });
  await tool(page, "Microsoft Teams").getByRole("button", { name: "Send a test note" }).click();
  await expect(page.getByText("Sent. Look in the channel you picked in Teams.")).toBeVisible();
  await manage(page, "Microsoft Teams");
  await expect(page.getByRole("button", { name: "Replace the address: Microsoft Teams" })).toBeVisible();
  await page.getByRole("button", { name: "Disconnect Microsoft Teams" }).click();
  await expect(dialog(page)).toContainText("stops sending notes at once and forgets the address");
});

test("Outlook calendar: says how to publish it, what to do without guests, and replaces the link", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: new Refusal(409, "outlook_no_guests", "The calendar doesn't say who is invited to anything, so no meeting can be matched to a company.", "Then use a calendar file instead.") });
  await page.goto(PATH);
  await tool(page, "Outlook calendar").getByRole("button", { name: "Connect: Outlook calendar" }).click();
  await expect(dialog(page)).toContainText("Can view all details");
  await dialog(page).getByLabel("ICS link of the calendar", { exact: true }).fill("made-up-link another-link");
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("who is invited");
  server.now({ connect: { next: "syncing", id: "src-outlook" }, module: connectionsPage({ outlook_calendar: connection("outlook_calendar") }) });
  await dialog(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Outlook calendar is connected and loading.")).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "outlook_calendar", route: "direct", key: "made-up-link another-link" });
  await manage(page, "Outlook calendar");
  await expect(page.getByRole("button", { name: "Replace the link: Outlook calendar" })).toBeVisible();
  await page.getByRole("button", { name: "Use a file instead: Outlook calendar" }).click();
  await dialog(page).getByLabel("Calendar file").setInputFiles({ name: "work.ics", mimeType: "text/calendar", buffer: Buffer.from("BEGIN:VCALENDAR") });
  await expect(dialog(page)).toContainText("Groundroot forgets the link. Meetings then change only when");
});

test("an editor sees everything and can change nothing", async ({ page, api }) => {
  await api({ session: EDITOR, module: connectionsPage({ hubspot: connection("hubspot"), slack: connection("slack", { state: "needs_choice" }) }) });
  await page.goto(PATH);
  await expect(page.getByText("Only an owner can connect, change or disconnect a tool.")).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await tool(page, "HubSpot").getByText("What is shared, and who sees it").click();
  await expect(tool(page, "HubSpot").getByText("That Groundroot asks for it, and when.")).toBeVisible();
});

test("with the keyboard alone: paste a key, then disconnect", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage(), connect: { next: "syncing", id: "src-hubspot" }, disconnect: { ok: true } });
  const tabTo = async (role: "button" | "textbox" | "radio", name: string) => {
    const target = page.getByRole(role, { name, exact: true });
    for (let i = 0; i < 60; i++) {
      if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await page.goto(PATH);
  await tabTo("button", "Connect: HubSpot");
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("heading", { name: "Make a key, then paste it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Connect: HubSpot" })).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo("textbox", "HubSpot service key");
  await page.keyboard.type("made-up-key");
  serve(server, { hubspot: connection("hubspot", { route: "direct" }) });
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await tabTo("button", "Manage: HubSpot");
  await page.keyboard.press("Enter");
  await tabTo("button", "Disconnect HubSpot");
  await page.keyboard.press("Enter");
  await tabTo("radio", "Keep it");
  await page.keyboard.press("ArrowDown");
  await tabTo("textbox", "Type HubSpot to confirm");
  await page.keyboard.type("HubSpot");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The data from HubSpot is being deleted.")).toBeVisible();
});

test("Home and Health lead here", async ({ page, api }) => {
  await api({ session });
  await page.goto("/health");
  await page.getByRole("link", { name: "Fix it in Connections" }).click();
  await expect(page).toHaveURL(PATH);
});

// --- How it looks and reads ---

const busy = connectionsPage({
  hubspot: connection("hubspot", { lastOkAt: null, sync: running(["companies"]) }),
  google_analytics: connection("google_analytics", { state: "needs_attention", late: true, choice: "harborlane.example", email: EMAIL, problem: { what: "Google no longer accepts this key.", next: "Make a new key and connect again." } }),
  search_console: connection("search_console", { choice: "harborlane.example", brandWords: ["harbor lane", "harborlane"], sync: syncRun({ status: "partial", rowsSkipped: 2, missing: "Two days didn't come in." }) }),
  ad_spend: connection("ad_spend", { state: "disconnected" }),
  slack: connection("slack", { lastOkAt: null }),
});
const click = (name: string) => (page: Page) => page.getByRole("button", { name }).click();
const DEAL_COLUMNS: Returns<"tableColumns"> = { table: "harborlane-data.sales.deals", columns: ["id", "title", "stage", "created_at", "amount"], match: { externalId: "id", name: "title", createdAt: "created_at", amount: "amount" } };
const STEPS: Returns<"signupRules"> = { rules: { signup: "signed_up", steps: [{ name: "Added staff", event: "staff_added" }], use: null, domains: ["agency.example"], dailyTotals: false }, testers: 2, ownDomains: ["harborlane.example"], events: ["$pageview", "rota_shared", "staff_added", "signed_up"] };
const looks: [name: string, answers: Answers, open?: (page: Page) => Promise<void>][] = [
  ["nothing connected", {}],
  ["many states", { module: busy }, async (page) => { await manage(page, "HubSpot"); await tool(page, "HubSpot").getByText("What is shared, and who sees it").click(); }],
  ["Google key", {}, async (page) => { await click("Connect: Google Analytics")(page); await dialog(page).getByText("key creation is disabled").click(); }],
  ["sharing a key", { module: connectionsPage({}, { shared: "Google Analytics" }) }, click("Connect: Google Search Console")],
  ["letting it in", { module: connectionsPage({ google_analytics: connection("google_analytics", { state: "needs_choice" }) }), connectionChoices: NO_SITES }, async (page) => { await click("Pick the website")(page); await expect(dialog(page).getByLabel("Address of the service account")).toBeVisible(); }],
  ["Slack address", {}, async (page) => { await page.getByRole("button", { name: "Connect: Slack", exact: true }).click(); }],
  ["Outlook link", {}, async (page) => { await click("Connect: Outlook calendar")(page); await dialog(page).getByText("name who is invited").click(); }],
  ["Teams address", {}, async (page) => { await click("Connect: Microsoft Teams")(page); await dialog(page).getByText("no note is in the channel").click(); }],
  ["Slack and Teams connected", { module: connectionsPage({ slack: connection("slack", { lastOkAt: null }), teams: connection("teams", { lastOkAt: null, state: "needs_attention", problem: { what: "Teams no longer accepts notes at this address.", next: "In Teams, open Workflows and see if the workflow is still there." } }) }) }, async (page) => { await manage(page, "Microsoft Teams"); }],
  ["choosing", { module: connectionsPage({ search_console: connection("search_console", { state: "needs_choice", choice: "old.harborlane.example" }) }), connectionChoices: SITES, suggestNames: { names: ["harborlane", "harbor lane"], note: null } }, async (page) => { await click("Pick the website")(page); await dialog(page).getByRole("radio").first().check(); await expect(dialog(page).getByText("Suggested from your website.")).toBeVisible(); }],
  ["pasting", {}, click("Connect: HubSpot")],
  ["Salesforce key", {}, click("Connect: Salesforce")],
  ["what the Salesforce user can't read", { module: connectionsPage({ salesforce: connection("salesforce", { activity: SALESFORCE_KINDS, missing: missingHelp("salesforce", ["owners", "activity_call"]) }) }) }, async (page) => { await tool(page, "Salesforce").getByText("The Salesforce user can't read everything").click(); }],
  ["Salesforce activity", { module: connectionsPage({ salesforce: connection("salesforce", { activity: SALESFORCE_KINDS }) }) }, async (page) => { await manage(page, "Salesforce"); await click("Choose activity: Salesforce")(page); }],
  ["Attio key", {}, click("Connect: Attio")],
  ["what Attio has no place for", { module: connectionsPage({ attio: connection("attio", { activity: NO_EMAIL_KINDS, missing: missingHelp("attio", ["deals", "owners", "people_source", "people_qualified", "deals_closeDate", "stages_lost"]) }) }) }, async (page) => { await tool(page, "Attio").getByText("Some numbers need more from Attio").click(); }],
  ["Pipedrive token", {}, click("Connect: Pipedrive")],
  ["what Pipedrive has no field for", { module: connectionsPage({ pipedrive: connection("pipedrive", { activity: NO_EMAIL_KINDS, missing: missingHelp("pipedrive", ["owners", "deals_archived", "people_source", "people_qualified", "deals_source"]) }) }) }, async (page) => { await tool(page, "Pipedrive").getByText("Some numbers need more from Pipedrive").click(); }],
  ["Pipedrive activity", { module: connectionsPage({ pipedrive: connection("pipedrive", { activity: NO_EMAIL_KINDS }) }) }, async (page) => { await manage(page, "Pipedrive"); await click("Choose activity: Pipedrive")(page); }],
  ["Attio activity", { module: connectionsPage({ attio: connection("attio", { activity: NO_EMAIL_KINDS }) }) }, async (page) => { await manage(page, "Attio"); await click("Choose activity: Attio")(page); }],
  ["Fathom key", {}, click("Connect: Fathom")],
  ["Zoom key", {}, async (page) => { await click("Connect: Zoom")(page); await dialog(page).getByText("Calls with customers are left out").click(); }],
  ["Granola key", {}, click("Connect: Granola")],
  ["Slack channels to connect", {}, click("Connect: Slack channels")],
  ["Slack channels to post in", { module: connectionsPage({ slack_channels: connection("slack_channels", { choice: "2 channels", lastOkAt: null, channels: [{ id: "C0PRODUCT1", label: "#product", notice: "none" }, { id: "G0SALES001", label: "#sales (private)", notice: "unsure" }] }) }) }],
  ["PostHog key", {}, click("Connect: PostHog")],
  ["signup steps", { module: connectionsPage({ posthog: connection("posthog", { state: "needs_choice" }) }), signupRules: STEPS }, async (page) => { await click("Set the steps")(page); await expect(dialog(page).getByLabel("Name of step 1")).toBeVisible(); }],
  ["signup steps without events", { module: connectionsPage({ posthog: connection("posthog", { state: "needs_choice" }) }), signupRules: { ...STEPS, events: [], rules: { signup: null, steps: [], use: null, domains: [], dailyTotals: false } } }, async (page) => { await click("Set the steps")(page); await expect(button(page, "Go on without one")).toBeVisible(); }],
  ["BigQuery key", {}, click("Connect: Google BigQuery")],
  ["warehouse tables", { module: connectionsPage({ bigquery: connection("bigquery", { state: "needs_choice", email: EMAIL }) }), tables: { email: EMAIL, tables: [] }, tableColumns: DEAL_COLUMNS }, async (page) => {
    await click("Name the tables")(page);
    await dialog(page).getByLabel("Table with deals").fill("harborlane-data.sales.deals");
    await button(page, "Show their columns").click();
    await expect(dialog(page).getByLabel("Deal name (needed)")).toHaveValue("title");
  }],
  ["sheet key", {}, click("Read a Google Sheet: Ad spend")],
  ["sharing a sheet", { module: connectionsPage({ other_crm: connection("other_crm", { route: "direct", state: "needs_choice", email: EMAIL }) }), sheet: { email: EMAIL, sheet: null } }, async (page) => { await click("Pick the sheet: Another CRM")(page); await expect(dialog(page).getByLabel("Address of the service account")).toBeVisible(); await dialog(page).getByText("My company doesn't allow sharing").click(); }],
  ["tab of a sheet", { module: connectionsPage({ other_crm: connection("other_crm", { route: "direct", state: "needs_choice", email: EMAIL }) }), sheet: { email: EMAIL, sheet: null }, sheetTabs: TABS }, async (page) => { await click("Pick the sheet: Another CRM")(page); await dialog(page).getByLabel("Address of the Google Sheet").fill("https://docs.google.com/spreadsheets/d/1MadeUpSheetForTests0001/edit"); await button(page, "Look at the sheet").click(); await expect(dialog(page).getByRole("heading", { name: "Pick the tab" })).toBeVisible(); }],
  ["reading a sheet", { module: connectionsPage({ ad_spend: connection("ad_spend", { route: "direct", email: EMAIL, reloadDays: null, sheet: { name: "Ad costs for the whole team, 2026 and 2027", tab: "Spend" }, state: "needs_attention", problem: { what: "A column we read isn't in the Google Sheet any more. It may have a new name.", next: "Give it its old name back, or open Manage here, press Change the sheet, and check the columns." } }) }) }, (page) => manage(page, "Ad spend")],
  ["calls", { module: connectionsPage({ fireflies: connection("fireflies", { route: "direct" }), call_files: connection("call_files", { route: "csv" }) }) }, async (page) => { await tool(page, "Uploaded calls").locator("summary").first().click(); }],
  ["uploading", {}, click("Use a file instead: HubSpot")],
  ["matching", { connect: { next: "upload", id: "src-ad_spend" }, uploadFile: READ }, async (page) => { await click("Upload a file: Ad spend")(page); await dialog(page).getByLabel("File to upload").setInputFiles(csv); await button(page, "Continue").click(); await dialog(page).getByText("more columns you can add").click(); }],
  ["what a key can't read", { module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("email"), missing: missingHelp("hubspot", ["owners", "forms", "activity_email"]) }) }) }, async (page) => { await tool(page, "HubSpot").getByText("Your key can't read everything").click(); }],
  ["what a key can't read of the texts", { module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("note", "note_text"), missing: missingHelp("hubspot", ["text_note", "text_email"]) }) }) }, async (page) => { await tool(page, "HubSpot").getByText("Your key can't read everything").click(); }],
  ["picking activity", { module: connectionsPage({ hubspot: connection("hubspot", { route: "direct", activity: picked("call") }) }) }, async (page) => { await manage(page, "HubSpot"); await click("Choose activity: HubSpot")(page); }],
  ["disconnecting", { module: connectionsPage({ hubspot: connection("hubspot", { route: "direct" }) }) }, async (page) => { await manage(page, "HubSpot"); await click("Disconnect HubSpot")(page); await dialog(page).getByRole("radio", { name: "Delete it" }).check(); }],
];
type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
for (const [name, answers, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api({ session, module: connectionsPage(), ...answers });
    await page.goto(PATH);
    await expect(tool(page, "HubSpot")).toBeVisible();
    await open?.(page);
    const check = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replaceAll(" ", "-")}-${how}.png`, fullPage: true });
    };
    await check("light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    const wide = await page.evaluate(() => {
      // Each computer brings its own letters. These are about the widest.
      const sheet = document.styleSheets[0]!;
      sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
      const box = document.querySelector("dialog[open]") ?? document.documentElement;
      return [document.documentElement, box].some((element) => element.scrollWidth > element.clientWidth + 1);
    });
    expect(wide).toBe(false);
  });
}

test("Slack channels: pick them, post the notice, and say what happened when Slack didn't", async ({ page, api }) => {
  const LIST = { channels: [{ id: "C0PRODUCT1", label: "#product", picked: false }, { id: "G0SALES001", label: "#sales (private)", picked: false }] };
  const with_ = (product: "none" | "unsure" | "posted", sales: "none" | "unsure" | "posted") => ({ slack_channels: connection("slack_channels", { choice: "2 channels", lastOkAt: null, channels: [{ id: "C0PRODUCT1", label: "#product", notice: product }, { id: "G0SALES001", label: "#sales (private)", notice: sales }] }) });
  const server = await api({ session, module: connectionsPage(), connect: { next: "choose", id: "src-slack_channels" }, channels: { channels: [] }, saveChannels: { next: "done", id: "src-slack_channels" }, postNotice: { ok: true } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: Slack channels" }).click();
  await expect(dialog(page).getByRole("link", { name: "Make the app in Slack" })).toHaveAttribute("href", /^https:\/\/api\.slack\.com\/apps\?new_app=1&manifest_json=/);
  await dialog(page).getByText("The app's description, if you'd rather paste it").click();
  await expect(dialog(page).getByText("channels:history")).toBeVisible();
  await dialog(page).getByRole("textbox", { name: "Bot User OAuth Token" }).fill("xoxb-made-up");
  await button(page, "Connect").click();
  await expect(dialog(page).getByText("The app isn't in any channel yet.")).toBeVisible();
  server.now({ channels: LIST });
  await button(page, "Look again").click();
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await dialog(page).getByLabel("#product").check();
  await dialog(page).getByLabel("#sales (private)").check();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  serve(server, with_("none", "none"));
  await button(page, "Save").click();
  await expect.poll(() => server.lastBody("saveChannels")).toEqual({ channels: ["C0PRODUCT1", "G0SALES001"] });
  const card = tool(page, "Slack channels");
  await expect(card.getByText("2 channels aren't read yet.")).toBeVisible();
  serve(server, with_("posted", "unsure"));
  server.now({ postNotice: new Refusal(502, "slack_notice_unsure", "Slack didn't say whether the notice arrived.", "Look in the channel.") });
  await card.getByRole("button", { name: "Post the notices" }).click();
  await expect(card.getByRole("alert")).toContainText("Slack didn't say whether the notice arrived.");
  // It stopped at the first one that went wrong.
  expect(server.sent.filter((one) => one.key === "postNotice")).toHaveLength(1);
  server.now({ postNotice: { ok: true } });
  serve(server, with_("posted", "posted"));
  await card.getByRole("button", { name: "It's there: #sales (private)" }).click();
  await expect(card.getByText("Read", { exact: true })).toHaveCount(2);
  expect(server.last("postNotice").body).toEqual({ channel: "G0SALES001", there: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("PostHog: paste the key and the address, then say what counts, by keyboard names alone", async ({ page, api }) => {
  const waiting = { posthog: connection("posthog", { state: "needs_choice" }) };
  const server = await api({ session, module: connectionsPage(), connect: { next: "choose", id: "src-posthog" }, signupRules: { ...STEPS, events: [], rules: { signup: null, steps: [], use: null, domains: [], dailyTotals: false }, testers: 0 }, saveSignupRules: { next: "done", id: "src-posthog" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: PostHog" }).click();
  await dialog(page).getByRole("textbox", { name: "Personal API key" }).fill("phx_made-up");
  await button(page, "Connect").click();
  await expect(dialog(page).getByText("Paste the address here.")).toBeVisible();
  await dialog(page).getByLabel("Address of your project in PostHog").fill("https://eu.posthog.com/project/12");
  serve(server, waiting);
  await button(page, "Connect").click();
  await expect.poll(() => server.lastBody("connect")).toMatchObject({ kind: "posthog", key: "phx_made-up", address: "https://eu.posthog.com/project/12" });
  await expect(dialog(page).getByText("PostHog has had no events in the last 30 days")).toBeVisible();
  server.now({ signupRules: STEPS });
  await button(page, "Look again").click();
  await expect(dialog(page).getByText("Everyone at harborlane.example is left out already")).toBeVisible();
  await expect(dialog(page).getByText("2 testers are on the list.")).toBeVisible();
  await dialog(page).getByLabel("Testers to leave out").fill("tess@quillmere.example\nnot-an-address");
  await button(page, "Save").click();
  await dialog(page).getByLabel("First real use").selectOption("rota_shared");
  await button(page, "Save").click();
  await expect(dialog(page).getByText("Number 2 in your list isn't a full email address.")).toBeVisible();
  await dialog(page).getByLabel("Testers to leave out").fill("");
  await button(page, "Save").click();
  await expect.poll(() => server.lastBody("saveSignupRules")).toEqual({ signup: "signed_up", steps: [{ name: "Added staff", event: "staff_added" }], use: "rota_shared", domains: ["agency.example"], dailyTotals: false, testers: null });
});

test("PostHog without the events: go on now, and pick them later", async ({ page, api }) => {
  const NONE = { signup: null, steps: [], use: null, domains: [], dailyTotals: false };
  const waiting = { posthog: connection("posthog", { state: "needs_choice" }) };
  const server = await api({ session, module: connectionsPage(waiting), signupRules: { ...STEPS, events: ["$pageview", "book_opened"], rules: NONE, testers: 0 }, saveSignupRules: { next: "done", id: "src-posthog" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Set the steps" }).click();
  await expect(dialog(page).getByLabel("Someone signed up").locator("option:checked")).toHaveText("We don't have one yet");
  await expect(dialog(page).getByLabel("First real use").locator("option:checked")).toHaveText("We don't have one yet");
  await button(page, "Save").click();
  await expect.poll(() => server.lastBody("saveSignupRules")).toEqual({ ...NONE, testers: null });
  // Daily totals need no signup event.
  await page.reload();
  await page.getByRole("button", { name: "Set the steps" }).click();
  await dialog(page).getByLabel("Also keep daily totals of every event").check();
  await button(page, "Save").click();
  await expect.poll(() => server.lastBody("saveSignupRules")).toEqual({ ...NONE, dailyTotals: true, testers: null });
  // The same when PostHog has no events at all.
  server.now({ signupRules: { ...STEPS, events: [], rules: { ...NONE, domains: ["agency.example"] }, testers: 0 } });
  await page.reload();
  await page.getByRole("button", { name: "Set the steps" }).click();
  await button(page, "Go on without one").click();
  await expect.poll(() => server.lastBody("saveSignupRules")).toEqual({ ...NONE, domains: ["agency.example"], testers: null });
});

test("BigQuery: name a table, check its columns, and allow it", async ({ page, api }) => {
  const waiting = connectionsPage({ bigquery: connection("bigquery", { state: "needs_choice", email: EMAIL }) });
  const server = await api({ session, module: waiting, tables: { email: EMAIL, tables: [] }, tableColumns: DEAL_COLUMNS, saveTables: { next: "syncing", id: "src-bigquery" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Name the tables" }).click();
  await expect(dialog(page).getByLabel("Address of the service account")).toHaveValue(EMAIL);
  await button(page, "Show their columns").click();
  await expect(dialog(page).getByText("No table is named yet.")).toBeVisible();
  await dialog(page).getByLabel("Table with deals").fill("deals");
  await button(page, "Show their columns").click();
  await expect(dialog(page).getByText("Write it as project.dataset.table")).toBeVisible();
  server.now({ tableColumns: new Refusal(409, "warehouse_no_access", "The service account isn't allowed to read this table.", "Give it a role.") });
  await dialog(page).getByLabel("Table with deals").fill("harborlane-data.sales.deals");
  await button(page, "Show their columns").click();
  await expect(dialog(page).getByText("The service account isn't allowed to read this table. Give it a role.")).toBeVisible();
  server.now({ tableColumns: DEAL_COLUMNS });
  await button(page, "Show their columns").click();
  await button(page, "Allow and load").click();
  await expect(dialog(page).getByText("Pick the column that holds this.")).toBeVisible();
  await dialog(page).getByLabel("Stage (needed)").selectOption("stage");
  serve(server, { bigquery: connection("bigquery", { choice: "1 table", sync: running() }) });
  await button(page, "Allow and load").click();
  await expect(dialog(page)).toHaveCount(0);
  expect(server.last("saveTables").body).toEqual({ tables: [{ object: "deals", table: "harborlane-data.sales.deals", match: { externalId: "id", name: "title", stage: "stage", amount: "amount", createdAt: "created_at" } }] });
});
