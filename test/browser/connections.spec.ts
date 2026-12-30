// The Connections page: its states, each way to connect, updates, and leaving.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { type Answers, connection, connectionsPage, EDITOR, expect, NEVER, REFUSED, Refusal, syncRun, test, WITH_CONNECTIONS } from "./mock.ts";

const session = WITH_CONNECTIONS;
const PATH = "/m/connections";
const tool = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const running = (done: string[] = []) => syncRun({ id: "run-2", status: "running", finished: null, rowsIn: 300, progress: (["companies", "contacts", "deals"] as const).map((object) => ({ object, label: object, done: done.includes(object) })) });
const waiting = new Refusal(409, "sign_in_waiting", "We don't see a finished sign-in yet.", "Finish it in the other tab, then press Continue here.");
const SITES = { choices: [{ id: "p1", label: "harborlane.example" }, { id: "p2", label: "docs.harborlane.example" }] };
const SIGN_IN = { next: "sign_in" as const, id: "src-hubspot", url: "https://sign-in.example/abc" };
/** The page as it looks after something changed on the server. */
const serve = (server: { now: (answers: Answers) => void }, tools: Parameters<typeof connectionsPage>[0]) => server.now({ module: connectionsPage(tools) });
/** Another website's page, so that nothing leaves this computer. */
const signInPage = (page: Page) => page.context().route("https://sign-in.example/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Linkwell</h1>" }));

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
  await expect(tool(page, "HubSpot").getByText("Not connected")).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Leads, qualified leads, pipeline")).toBeVisible();
  serve(server, { hubspot: connection("hubspot", { late: true, lastOkAt: "2027-02-26T08:10:00.000Z" }) });
  await page.reload();
  await expect(tool(page, "HubSpot").getByText("Late", { exact: true })).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Last updated Feb 26, 2027, 3:10 AM EST")).toBeVisible();
});

test("with only the sample, tools show as not connected and the page says where the numbers come from", async ({ page, api }) => {
  await api({ session: { ...session, sampleLoaded: true }, module: connectionsPage({}, { sample: true }) });
  await page.goto(PATH);
  await expect(page.getByText("The numbers on other pages come from the sample company")).toBeVisible();
  await expect(page.getByText("Not connected")).toHaveCount(6);
});

test("the first sign-in: a key once, what to expect, sign in, and it loads", async ({ page, api }) => {
  await signInPage(page);
  const server = await api({
    session, module: connectionsPage({}, { platform: { saved: false } }), connect: SIGN_IN, finishSignIn: waiting,
    savePlatformKey: new Refusal(400, "bad_input", "Some of what you entered can't be used.", "Check the marked fields and try again.", { key: "That key doesn't work." }),
  });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: HubSpot" }).click();
  await expect(dialog(page).getByRole("listitem")).toHaveCount(3);
  await expect(dialog(page).getByRole("link", { name: "Open Linkwell" })).toHaveAttribute("rel", "noopener noreferrer");
  await button(page, "Save and continue").click();
  await expect(dialog(page).getByText("Paste the key.")).toBeVisible();
  await dialog(page).getByLabel("Linkwell key", { exact: true }).fill("wrong");
  await button(page, "Save and continue").click();
  await expect(dialog(page).getByText("That key doesn't work.")).toBeVisible();
  server.now({ savePlatformKey: { ok: true }, module: connectionsPage() });
  await dialog(page).getByLabel("Linkwell key", { exact: true }).fill(" right ");
  await button(page, "Save and continue").click();

  await expect(dialog(page).getByRole("heading", { name: "Before you sign in" })).toBeFocused();
  expect(server.last("savePlatformKey").body).toEqual({ key: "right" });
  await expect(dialog(page)).toContainText("It will say Linkwell, not Groundroot.");
  await expect(dialog(page)).toContainText("The permission page also asks for the right to change records.");
  await expect(dialog(page)).toContainText("Groundroot only reads.");
  await expect(dialog(page)).toContainText("Linkwell: Your sign-in, and the data on its way here.");
  expect(server.sent.map((item) => item.key)).not.toContain("connect");
  await button(page, "Continue").click();

  await expect(dialog(page).getByRole("link", { name: /Open the HubSpot sign-in page/ })).toBeVisible();
  expect(server.last("connect").body).toEqual({ kind: "hubspot", route: "platform" });

  const opening = page.context().waitForEvent("page");
  await dialog(page).getByRole("link", { name: /Open the HubSpot sign-in page/ }).click();
  await (await opening).close();
  // Asking too early says so. Asking after signing in goes on.
  await button(page, "I've signed in, continue").click();
  await expect(dialog(page).getByRole("alert")).toContainText("We don't see a finished sign-in yet.");
  server.now({ finishSignIn: { next: "syncing", id: "src-hubspot" }, module: connectionsPage({ hubspot: connection("hubspot", { lastOkAt: null, sync: running() }) }) });
  await button(page, "I've signed in, continue").click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByText("HubSpot is connected and loading. You can use Groundroot meanwhile.")).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Loading for the first time")).toBeVisible();
});

test("coming back to the tab checks by itself, and says nothing if it isn't done", async ({ page, api }) => {
  await signInPage(page);
  const server = await api({ session, module: connectionsPage(), connect: SIGN_IN, finishSignIn: waiting });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: HubSpot" }).click();
  await button(page, "Continue").click();
  const opening = page.context().waitForEvent("page");
  await dialog(page).getByRole("link", { name: /sign-in page/ }).click();
  await opening;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => server.sent.filter((item) => item.key === "finishSignIn").length).toBe(1);
  await expect(button(page, "I've signed in, continue")).toBeVisible();
  await expect(dialog(page).getByRole("alert")).toBeHidden();
  server.now({ finishSignIn: { next: "syncing", id: "src-hubspot" } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog(page)).toBeHidden();
});

test("an expired sign-in offers a new link, and a refused permission says what to do", async ({ page, api }) => {
  const server = await api({
    session, connect: { ...SIGN_IN, url: "https://sign-in.example/new" },
    module: connectionsPage({ hubspot: connection("hubspot", { state: "needs_sign_in", lastOkAt: null }) }),
    finishSignIn: new Refusal(409, "sign_in_expired", "The sign-in link has expired.", "Get a new link and sign in again."),
  });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Finish signing in: HubSpot" }).click();
  await button(page, "I've signed in, continue").click();
  await expect(dialog(page).getByRole("alert")).toContainText("The sign-in link has expired.");
  await button(page, "Get a new link").click();
  await expect(dialog(page).getByRole("link", { name: /sign-in page/ })).toHaveAttribute("href", "https://sign-in.example/new");
  await expect(dialog(page).getByRole("alert")).toBeHidden();
  server.now({ finishSignIn: new Refusal(403, "tool_permission", "HubSpot didn't give permission to read deals.", "Sign in again as someone who can see deals.") });
  await button(page, "I've signed in, continue").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Sign in again as someone who can see deals.");
});

test("a link that was left open too long is replaced, without pressing anything first", async ({ page, api }) => {
  await page.clock.install();
  const server = await api({ session, module: connectionsPage(), connect: SIGN_IN });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Connect: HubSpot" }).click();
  await button(page, "Continue").click();
  await expect(dialog(page).getByText("The link works for about 10 minutes.")).toBeVisible();
  await page.clock.fastForward("10:01");
  await expect(dialog(page).getByText("That link has expired")).toBeVisible();
  await expect(dialog(page).getByRole("link")).toHaveCount(0);
  await expect(button(page, "I've signed in, continue")).toBeVisible();
  server.now({ connect: { ...SIGN_IN, url: "https://sign-in.example/new" } });
  await button(page, "Get a new link").click();
  await expect(dialog(page).getByRole("link", { name: /sign-in page/ })).toHaveAttribute("href", "https://sign-in.example/new");
});

test("the tab you land on after signing in goes on with the choice", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ search_console: connection("search_console", { state: "needs_choice", lastOkAt: null }) }), finishSignIn: { next: "choose", id: "src-search_console" }, connectionChoices: SITES });
  await page.goto(`${PATH}?signed-in=src-search_console`);
  await expect(dialog(page).getByRole("radio")).toHaveCount(2);
  await expect(page).toHaveURL(PATH);
});

test("an address with someone else's id opens nothing", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage() });
  await page.goto(`${PATH}?signed-in=nope`);
  await expect(page).toHaveURL(PATH);
  await expect(dialog(page)).toBeHidden();
  expect(server.sent.map((item) => item.key)).not.toContain("finishSignIn");
});

test("picking one of many websites, with the words that mean you", async ({ page, api }) => {
  const choices = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, label: `site-${i}.harborlane.example` }));
  const server = await api({ session, module: connectionsPage({ search_console: connection("search_console", { state: "needs_choice", lastOkAt: null }) }), connectionChoices: { choices }, choose: { next: "syncing", id: "src-search_console" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Pick the website" }).click();
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("No website is picked yet.");
  await dialog(page).getByLabel("Find a website").fill("site-17");
  await expect(dialog(page).getByRole("radio")).toHaveCount(1);
  await dialog(page).getByRole("radio").check();
  await button(page, "Save").click();
  await expect(dialog(page).getByText("Enter at least one, such as your company's name.")).toBeVisible();
  await dialog(page).getByLabel("Your own names").fill("harbor lane, harborlane,");
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p17", brandWords: ["harbor lane", "harborlane"] });
});

test("another website warns that the old numbers go", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ google_analytics: connection("google_analytics", { choice: "harborlane.example" }) }), connectionChoices: SITES, choose: { next: "syncing", id: "src-google_analytics" } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Change website: Google Analytics" }).click();
  await expect(dialog(page).getByRole("radio", { name: "harborlane.example", exact: true })).toBeChecked();
  await expect(dialog(page).getByText("This replaces the numbers")).toBeHidden();
  await dialog(page).getByRole("radio", { name: "docs.harborlane.example" }).check();
  await expect(dialog(page).getByText("This replaces the numbers of harborlane.example.")).toBeVisible();
  await button(page, "Switch and replace the numbers").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("choose").body).toEqual({ choiceId: "p2" });
});

test("an account without a website says what to do", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ google_analytics: connection("google_analytics", { state: "needs_choice" }) }), connectionChoices: { choices: [] } });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Pick the website" }).click();
  await expect(dialog(page).getByText("This account has no website")).toBeVisible();
});

test("a pasted key: steps, a wrong one, one without permission, and one that works", async ({ page, api }) => {
  const refuse = (code: string, key: string) => new Refusal(400, code, "HubSpot refused that key.", "Check the steps above.", { key });
  const server = await api({ session, module: connectionsPage(), connect: refuse("key_wrong", "That key doesn't work. Copy it again.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Paste a key instead: HubSpot" }).click();
  await expect(dialog(page)).toContainText("crm.objects.companies.read, crm.objects.contacts.read and crm.objects.deals.read");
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
    google_analytics: connection("google_analytics", { state: "needs_attention", problem: { what: "Google says the sign-in has ended.", next: "Press Connect again and sign in." } }),
  }) });
  await page.goto(PATH);
  await expect(tool(page, "HubSpot").getByRole("note")).toContainText("Deals didn't come in. 2 records were left out.");
  await expect(tool(page, "Google Analytics")).toContainText("Google says the sign-in has ended.");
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
  await expect(tool(page, "HubSpot").getByText("Not connected")).toBeVisible({ timeout: 8000 });
});

test("if the other side can't be reached, the dialog says what is left to do", async ({ page, api }) => {
  await api({ session, module: connectionsPage({ hubspot: connection("hubspot") }), disconnect: new Refusal(503, "access_not_ended", "Groundroot has stopped reading from this tool, but we couldn't end the access on the other side.", "Press Disconnect again in a few minutes.") });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Disconnect HubSpot" }).click();
  await button(page, "Disconnect").click();
  await expect(dialog(page).getByRole("alert")).toContainText("we couldn't end the access on the other side");
});

test("Slack: a channel, and a test note", async ({ page, api }) => {
  const server = await api({ session, module: connectionsPage({ slack: connection("slack", { choice: "#growth", lastOkAt: null }) }), sendTestNote: { ok: true } });
  await page.goto(PATH);
  await tool(page, "Slack").getByRole("button", { name: "Send a test note" }).click();
  await expect(page.getByText("Sent. Look in #growth.")).toBeVisible();
  expect(server.last("sendTestNote").params).toEqual({ id: "src-slack" });
});

test("an editor sees everything and can change nothing", async ({ page, api }) => {
  await api({ session: EDITOR, module: connectionsPage({ hubspot: connection("hubspot"), slack: connection("slack", { state: "needs_choice" }) }) });
  await page.goto(PATH);
  await expect(page.getByText("Only an owner can connect, change or disconnect a tool.")).toBeVisible();
  await expect(tool(page, "HubSpot").getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await tool(page, "HubSpot").getByText("What is shared, and who sees it").click();
  await expect(tool(page, "HubSpot").getByText("Your sign-in, and the data on its way here.")).toBeVisible();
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
  await tabTo("button", "Paste a key instead: HubSpot");
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("heading", { name: "Make a key, then paste it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Paste a key instead: HubSpot" })).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo("textbox", "HubSpot service key");
  await page.keyboard.type("made-up-key");
  serve(server, { hubspot: connection("hubspot", { route: "direct" }) });
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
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
  google_analytics: connection("google_analytics", { state: "needs_attention", late: true, choice: "harborlane.example", problem: { what: "Google says the sign-in has ended.", next: "Press Connect again and sign in." } }),
  search_console: connection("search_console", { choice: "harborlane.example", brandWords: ["harbor lane", "harborlane"], sync: syncRun({ status: "partial", rowsSkipped: 2, missing: "Two days didn't come in." }) }),
  ad_spend: connection("ad_spend", { state: "disconnected" }),
  slack: connection("slack", { choice: "#growth", lastOkAt: null }),
});
const click = (name: string) => (page: Page) => page.getByRole("button", { name }).click();
const looks: [name: string, answers: Answers, open?: (page: Page) => Promise<void>][] = [
  ["nothing connected", {}],
  ["many states", { module: busy }, async (page) => { await tool(page, "HubSpot").getByText("What is shared, and who sees it").click(); }],
  ["platform key", { module: connectionsPage({}, { platform: { saved: false } }) }, click("Connect: HubSpot")],
  ["before signing in", {}, click("Connect: HubSpot")],
  ["signing in", { connect: SIGN_IN }, async (page) => { await click("Connect: HubSpot")(page); await button(page, "Continue").click(); await expect(dialog(page).getByRole("link", { name: /sign-in page/ })).toBeVisible(); }],
  ["choosing", { module: connectionsPage({ search_console: connection("search_console", { state: "needs_choice", choice: "old.harborlane.example" }) }), connectionChoices: SITES }, async (page) => { await click("Pick the website")(page); await dialog(page).getByRole("radio").first().check(); }],
  ["pasting", {}, click("Paste a key instead: HubSpot")],
  ["uploading", {}, click("Use a file instead: HubSpot")],
  ["matching", { connect: { next: "upload", id: "src-ad_spend" }, uploadFile: READ }, async (page) => { await click("Upload a file: Ad spend")(page); await dialog(page).getByLabel("File to upload").setInputFiles(csv); await button(page, "Continue").click(); await dialog(page).getByText("more columns you can add").click(); }],
  ["disconnecting", { module: connectionsPage({ hubspot: connection("hubspot", { route: "direct" }) }) }, async (page) => { await click("Disconnect HubSpot")(page); await dialog(page).getByRole("radio", { name: "Delete it" }).check(); }],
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
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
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
