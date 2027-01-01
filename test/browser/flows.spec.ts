// What people do, step by step, and what reaches the server.
import { readFile } from "node:fs/promises";
import { EVENTS, expect, file, homePage, NEW_INSTALL, numbersPage, OWNER, PEOPLE, READER, Refusal, REFUSED, SIGNED_OUT, test, TOKEN, VISITOR, reviewModule } from "./mock.ts";

const DONE = { ok: true } as const;
const IN = { ok: true, codeNeeded: false } as const;
const wrongPassword = new Refusal(401, "wrong_sign_in", "That email and password don't match.", "Check both and try again.");

test("signing in brings you back to the page you wanted", async ({ page, api }) => {
  const server = await api({ session: VISITOR, signIn: wrongPassword });
  await page.goto("/people?from=mail");
  await expect(page).toHaveURL("/sign-in?back=%2Fpeople%3Ffrom%3Dmail");
  await page.getByLabel("Email").fill("Maya@HarborLane.example");
  await page.getByLabel("Password", { exact: true }).fill("wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("That email and password don't match.");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveValue("Maya@HarborLane.example");

  server.now({ signIn: () => { server.now({ session: OWNER }); return IN; } });
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/people?from=mail");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeFocused();
  expect(server.last("signIn").body).toEqual({ email: "maya@harborlane.example", password: "wrong" });
});

test("a crafted sign-in link can't send you to another website", async ({ page, api }) => {
  await api();
  for (const back of ["https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/sign-in?back=/people", "http://["]) {
    await page.goto(`/sign-in?back=${encodeURIComponent(back)}`);
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    await expect(page).toHaveURL("/");
  }
});

test("being signed out in the middle of something leads to sign-in and back", async ({ page, api }) => {
  const server = await api();
  await page.goto("/people");
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByLabel("Their work email").fill("sam@harborlane.example");
  server.now({ invite: SIGNED_OUT, session: VISITOR });
  await page.getByRole("button", { name: "Make the link" }).click();
  await expect(page).toHaveURL("/sign-in?back=%2Fpeople");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("each setup mistake is marked at its field, and nothing is sent", async ({ page, api }) => {
  const server = await api({ session: NEW_INSTALL });
  await page.goto("/");
  await expect(page).toHaveURL("/setup");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByRole("button", { name: "Create the workspace" }).click();
  await expect(page.getByLabel("Setup code")).toBeFocused();
  await expect(page.getByLabel("Setup code")).toHaveAccessibleDescription(/It works once\. .*Enter the setup code\./);
  await expect(page.getByLabel("Password", { exact: true })).toHaveAccessibleDescription(/Use at least 12 characters\./);
  await expect(page.getByLabel("Company name")).toHaveAttribute("aria-invalid", "true");
  expect(server.sent.map((item) => item.key)).not.toContain("setup");
});

test("restoring a backup sends the file and the code, then shows the counts", async ({ page, api }) => {
  const server = await api({ session: NEW_INSTALL, restore: { ok: true, counts: { user: 3, deals: 160, quotes: 0 } } });
  let sent = "";
  await page.route("**/api/restore", async (route) => { sent = route.request().postData() ?? ""; await route.fallback(); });
  await page.goto("/setup");
  await page.getByRole("link", { name: "Restore from a backup" }).click();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Choose a backup file.")).toBeVisible();
  await page.getByLabel("Setup code").fill("código");
  await page.getByLabel("Backup file").setInputFiles({ name: "old.grb", mimeType: "application/octet-stream", buffer: Buffer.from("made-up backup") });
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("It can only have plain letters, digits and signs.")).toBeVisible();
  await page.getByLabel("Setup code").fill("the-code-we-made-up");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your backup is restored" })).toBeFocused();
  await expect(page.getByRole("row", { name: "Deals 160" })).toBeVisible();
  await expect(page.getByText("Quotes")).toBeHidden();
  expect(sent).toBe("made-up backup");
  expect(server.last("restore").headers["x-setup-code"]).toBe("the-code-we-made-up");
  server.now({ session: VISITOR });
  await page.getByRole("button", { name: "Go to sign in" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a reset link sets a new password, and its token leaves the address bar", async ({ page, api }) => {
  const server = await api({ session: VISITOR, acceptLink: IN, lookUpLink: { purpose: "reset", email: "dev@harborlane.example", role: "editor", workspaceName: "Harbor Lane Software" } });
  await page.goto(`/reset#${TOKEN}`);
  await expect(page.getByText("This is for the account dev@harborlane.example.")).toBeVisible();
  await expect(page).toHaveURL("/reset");
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
  await expect(page.getByLabel("Your name")).toBeHidden();
  await page.getByLabel("New password", { exact: true }).fill("tangerine bicycle parade");
  await page.getByRole("button", { name: "Save the new password" }).click();
  await expect(page.getByText("Your new password is saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(server.last("acceptLink").body).toEqual({ token: TOKEN, password: "tangerine bicycle parade" });
});

test("a reset link for someone is shown once, and copies", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const server = await api({ resetLink: { url: `/reset#${TOKEN}`, expiresAt: "2027-03-02T15:00:00.000Z" } });
  await page.goto("/people");
  await page.getByRole("button", { name: "Manage Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Reset password of Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Make the link" }).click();
  await expect(page.getByLabel("Private link")).toHaveValue(`${new URL(page.url()).origin}/reset#${TOKEN}`);
  await expect(page.getByText("Works until Mar 2, 2027, 10:00 AM EST.")).toBeVisible();
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(page.url()).origin}/reset#${TOKEN}`);
  expect(server.last("resetLink").params).toEqual({ id: "u2" });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("body")).not.toContainText(TOKEN);
});

test("changing a role and removing someone each take a second step", async ({ page, api }) => {
  const server = await api({ changeRole: DONE, removePerson: () => { server.now({ people: { ...PEOPLE, people: PEOPLE.people.slice(0, 2) } }); return DONE; } });
  await page.goto("/people");
  // Nobody can lock themselves out here.
  await expect(page.getByRole("button", { name: /Maya Ortiz/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Manage Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Change role of Dev Kowalczyk" }).click();
  await expect(page.getByRole("radio", { name: "Editor" })).toBeChecked();
  await page.getByRole("radio", { name: "Reader" }).check();
  await page.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByText("Dev Kowalczyk is now a reader.")).toBeVisible();
  expect(server.last("changeRole")).toMatchObject({ params: { id: "u2" }, body: { role: "reader" } });

  await page.getByRole("button", { name: "Manage Priya Nair" }).click();
  await page.getByRole("button", { name: "Remove Priya Nair" }).click();
  expect(server.sent.map((item) => item.key)).not.toContain("removePerson");
  await page.getByRole("dialog", { name: "Remove Priya Nair?" }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Priya Nair was removed.")).toBeVisible();
  await expect(page.getByText("priya@harborlane.example")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeFocused();
});

test("a refusal inside a dialog stays there, with the dialog open", async ({ page, api }) => {
  await api({ changeRole: new Refusal(409, "last_owner", "This is the only owner.", "Make someone else an owner first.") });
  await page.goto("/people");
  await page.getByRole("button", { name: "Manage Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Change role of Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Make someone else an owner first.");
});

test("workspace settings save, and what follows the time zone follows it", async ({ page, api }) => {
  const server = await api({ settings: ({ body }) => { const workspace = { ...OWNER.workspace!, ...(body as object) }; server.now({ session: { ...OWNER, workspace } }); return workspace; } });
  await page.goto("/settings");
  await page.getByLabel("Company name").fill("Harbor Lane");
  await page.getByLabel("Time zone").selectOption("America/Phoenix");
  await expect(page.getByText("It's 8:00 AM MST there now.")).toBeVisible();
  await page.getByLabel("Readers may open full call transcripts").check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Workspace settings saved.")).toBeVisible();
  expect(server.last("settings").body).toEqual({ name: "Harbor Lane", currency: "USD", timeZone: "America/Phoenix", weekStartsOn: 1, fiscalYearStartMonth: 1, readersSeeTranscripts: true, sellsByUsage: false });
  await expect(page.getByText("Feb 28, 2027, 2:00 AM MST")).toBeVisible();
});

test("turning a module on puts it in the menu", async ({ page, api }) => {
  const on = { ...reviewModule, enabled: true };
  const server = await api({ switchModule: () => { server.now({ session: { ...OWNER, modules: [OWNER.modules[0]!, on] } }); return on; } });
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Weekly review" })).toBeHidden();
  await page.getByRole("switch", { name: "Weekly review" }).click();
  await expect(page.getByRole("switch", { name: "Weekly review" })).toBeChecked();
  await expect(page.getByRole("link", { name: "Weekly review" })).toBeVisible();
  expect(server.last("switchModule")).toMatchObject({ params: { name: "weekly-review" }, body: { enabled: true } });
});

test("with every module off, the first page says where to turn one on", async ({ page, api }) => {
  await api({ session: { ...OWNER, modules: [{ ...OWNER.modules[0]!, enabled: false }] } });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Nothing is switched on" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose what to turn on" })).toBeVisible();
});

test("the sample label shows only while the sample is loaded", async ({ page, api }) => {
  const without = { ...OWNER, sampleLoaded: false };
  const server = await api({ removeSample: () => { server.now({ session: without }); return { loaded: false, counts: {} }; }, loadSample: () => { server.now({ session: OWNER }); return { loaded: true, counts: { deals: 160 } }; } });
  await page.goto("/settings#sample");
  const label = page.getByText("Sample data", { exact: true });
  await expect(label).toBeVisible();
  await page.getByRole("button", { name: "Remove the sample company" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(label).toBeVisible();
  await page.getByRole("button", { name: "Remove the sample company" }).click();
  await page.getByRole("button", { name: "Remove it" }).click();
  await expect(label).toBeHidden();
  await page.getByRole("button", { name: "Load the sample company" }).click();
  await expect(label).toBeVisible();
});

test("files download, and a refused download is an error on the page", async ({ page, api }) => {
  const server = await api({ exportAudit: file("activity.csv", "time,action"), downloadBackup: file("backup.grb", "sealed") });
  await page.goto("/activity");
  let saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export all" }).click();
  expect((await saved).suggestedFilename()).toBe("activity.csv");
  expect(await readFile((await (await saved).path())!, "utf8")).toBe("time,action");
  server.now({ exportAudit: new Refusal(429, "too_many_tries", "There were too many tries.", "Wait 15 minutes and try again.") });
  await page.getByRole("button", { name: "Export all" }).click();
  await expect(page.getByRole("alert")).toContainText("Wait 15 minutes");

  await page.goto("/settings");
  saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the backup from Feb 28, 2027, 4:00 AM EST" }).click();
  expect((await saved).suggestedFilename()).toBe("backup.grb");
  expect(server.last("downloadBackup").params).toEqual({ key: "backups/2027-02-28.grb" });
});

test("the activity log reads as sentences, by day, back to the start", async ({ page, api }) => {
  const server = await api();
  await page.goto("/activity");
  await expect(page.getByText("Tried to sign in")).toBeVisible();
  await expect(page.getByText("Turned a module on or off: Weekly review")).toBeVisible();
  await expect(page.getByText("Somebody did something new")).toBeVisible();
  await page.getByRole("button", { name: "Show older" }).click();
  await expect(page.getByText("Set up the workspace")).toBeVisible();
  await expect(page.getByText("That's everything.")).toBeVisible();
  await expect(page.getByText("Made an invite link")).toBeVisible();
  expect(server.sent.filter((item) => item.key === "audit")).toHaveLength(2);
  expect(EVENTS.before).toBe("page-2");
});

test("a new password needs the current one", async ({ page, api }) => {
  const server = await api({ session: READER, changePassword: DONE });
  await page.goto("/settings");
  // A reader gets only what is theirs.
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Your password", "Two-step sign-in", "Signed-in devices"]);
  await page.getByLabel("New password", { exact: true }).fill("tangerine bicycle parade");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByLabel("Current password", { exact: true })).toBeFocused();
  await expect(page.getByText("Enter your current password.")).toBeVisible();
  await page.getByLabel("Current password", { exact: true }).fill("the old one");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password is changed. Your other devices are signed out, and your keys for AI assistants have ended.")).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toHaveValue("");
  expect(server.last("changePassword").body).toEqual({ current: "the old one", next: "tangerine bicycle parade" });
});

test("signing out here and everywhere", async ({ page, api }) => {
  const out = () => { server.now({ session: VISITOR }); return DONE; };
  const server = await api({ signOut: out, signOutEverywhere: out });
  await page.goto("/");
  await page.getByRole("button", { name: /^Your account/ }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  server.now({ session: READER });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  expect(server.sent.map((item) => item.key)).not.toContain("signOutEverywhere");
  await page.getByRole("dialog").getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("one other device is signed out with the password, by keyboard", async ({ page, api }) => {
  const server = await api({ session: READER, endSession: new Refusal(400, "password_wrong", "Your current password isn't right, so nothing was changed.", "Try again.", { password: "That isn't your current password." }) });
  await page.goto("/settings");
  const list = page.getByRole("list", { name: "Signed-in devices" });
  await expect(list.getByRole("listitem")).toHaveText([/Signed in Mar 1, 2027, 8:20 AM EST.*This device$/, /Signed in Feb 27, 2027, 9:10 AM EST.*Last used Feb 28, 2027, 9:45 PM EST/]);
  await page.getByRole("button", { name: "Sign out the device from Feb 27, 2027, 9:10 AM EST" }).press("Enter");
  await page.getByRole("dialog").getByLabel("Your password", { exact: true }).fill("not it");
  await page.keyboard.press("Enter");
  await expect(page.getByText("That isn't your current password.")).toBeVisible();
  server.now({ endSession: () => { server.now({ sessions: { sessions: [{ id: "s1", startedAt: "2027-03-01T13:20:00.000Z", lastUsedAt: "2027-03-01T15:00:00.000Z", here: true }] } }); return DONE; } });
  await page.getByRole("dialog").getByLabel("Your password", { exact: true }).fill("tangerine bicycle parade");
  await page.keyboard.press("Enter");
  await expect(page.getByText("That device is signed out.")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Signed-in devices" })).toBeFocused();
  expect(server.last("endSession")).toMatchObject({ params: { id: "s2" }, body: { password: "tangerine bicycle parade" } });
});

test("if the list of devices fails to load, signing out everywhere still works", async ({ page, api }) => {
  await api({ session: READER, sessions: REFUSED });
  await page.goto("/settings");
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByRole("button", { name: "Sign out everywhere" })).toBeVisible();
});

test("an owner signs someone out everywhere", async ({ page, api }) => {
  const server = await api({ endPersonSessions: DONE });
  await page.goto("/people");
  await page.getByRole("button", { name: "Manage Dev Kowalczyk" }).click();
  await page.getByRole("button", { name: "Sign out Dev Kowalczyk everywhere" }).click();
  await expect(page.getByRole("dialog")).toContainText("Their password stays the same");
  await page.getByRole("button", { name: "Sign them out" }).click();
  await expect(page.getByText("Dev Kowalczyk is signed out everywhere.")).toBeVisible();
  expect(server.last("endPersonSessions").params).toEqual({ id: "u2" });
});

test("a tab that comes back into view stops showing data once the session is over", async ({ page, api }) => {
  const server = await api();
  await page.goto("/people");
  await expect(page.getByText("dev@harborlane.example")).toBeVisible();
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByLabel("Their work email").fill("kim@harborlane.example");
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const asked = () => server.sent.filter(({ key }) => key === "session").length;
  const before = asked();
  await back();
  await expect.poll(asked).toBe(before + 1);
  // Still signed in: nothing moves, and what was typed stays.
  await expect(page.getByLabel("Their work email")).toHaveValue("kim@harborlane.example");
  server.now({ session: VISITOR });
  await back();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("harborlane.example");
});

test("a reader's menu has no owner pages, and an unknown address says so", async ({ page, api }) => {
  await api({ session: READER });
  await page.goto("/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Set up" }).getByRole("link")).toHaveText(["Settings"]);
  await page.getByRole("link", { name: "Go to the first page" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

test("the menu keeps pages to read apart from pages to set up, and says what an unusual name means", async ({ page, api }) => {
  const [home] = OWNER.modules;
  const brain = { ...home!, name: "brain", title: "Brain", menu: { group: "main" as const, note: "Your approved facts" } };
  const tools = { ...home!, name: "connections", title: "Connections", menu: { group: "setup" as const, note: null } };
  await api({ session: { ...OWNER, modules: [home!, brain, tools] } });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link")).toHaveText(["Home", "Brain"]);
  const setUp = page.getByRole("navigation", { name: "Set up" });
  await expect(setUp.getByRole("link")).toHaveText(["Connections", "Settings"]);
  await expect(setUp.getByRole("link", { name: "Connections" })).toHaveAttribute("href", "/m/connections");
  await expect(page.getByRole("link", { name: "Brain", exact: true })).toHaveAccessibleDescription("Your approved facts");
  // What few people open stands under Settings.
  await setUp.getByRole("link", { name: "Settings" }).click();
  await expect(setUp.getByRole("group", { name: "Settings" }).getByRole("link")).toHaveText(["People", "Your AI assistant", "Your data", "Activity log", "Health", "Runs"]);
  await setUp.getByRole("link", { name: "Health" }).click();
  await expect(setUp.getByRole("link", { name: "Health" })).toHaveAttribute("aria-current", "page");
});

test("the menu lists a module's other pages by section while it is open, and they open by keyboard", async ({ page, api }) => {
  const [home] = OWNER.modules;
  const one = (name: string, title: string, section: string) => ({ name, title, section, description: `About ${title.toLowerCase()}.`, needs: [], reads: [], dataReady: name !== "ads" });
  const reports = { ...home!, name: "numbers", title: "Reports", pages: [one("deals", "Deals", "Sales"), one("leads", "Leads", "Sales"), one("ads", "Ads", "Marketing")] };
  await api({
    session: { ...OWNER, modules: [home!, reports] }, module: ({ params }) => (params.name === "numbers" ? numbersPage(undefined, { module: reports }) : homePage()),
    subPage: ({ params }) => ({ ...homePage(), module: reports, page: { ...reports.pages.find((item) => item.name === params.page)!, needs: ["daily_metrics"] }, state: "needs_data", asOf: null, body: null }),
  });
  await page.goto("/");
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link")).toHaveText(["Home", "Reports"]);
  await menu.getByRole("link", { name: "Reports" }).press("Enter");
  await expect(menu.getByRole("group", { name: "Reports: Sales" }).getByRole("link")).toHaveText(["Deals", "Leads"]);
  await menu.getByRole("link", { name: "Ads", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Ads" })).toBeVisible();
  await expect(page.getByText("About ads.")).toBeVisible();
  await expect(page.getByText("This page needs daily web, search, ad and email numbers")).toBeVisible();
  await expect(menu.locator("[aria-current=page]")).toHaveText("Ads");
  await expect(page).toHaveURL("/m/numbers/ads");
});

test("Settings: each link at the top leads to a part that is there, in the same order", async ({ page, api }) => {
  await api();
  await page.goto("/settings");
  const links = page.getByRole("navigation", { name: "On this page" }).getByRole("link");
  await expect(links).toHaveCount(11);
  await expect(page.locator("main h2")).toHaveText(await links.allTextContents());
  await links.filter({ hasText: "Backups" }).press("Enter");
  await expect(page).toHaveURL(/#backups$/);
  await expect(page.getByRole("heading", { name: "Backups" })).toBeInViewport();
});

test("Settings: the list shows which part you are reading", async ({ page, api }) => {
  await api();
  await page.goto("/settings");
  const here = page.getByRole("navigation", { name: "On this page" }).locator("[aria-current=location]");
  await expect(here).toHaveText("Workspace");
  await page.locator("#calls").evaluate((part) => part.scrollIntoView());
  await expect(here).toHaveText("Calls");
  await page.getByRole("link", { name: "Two-step sign-in", exact: true }).click();
  await expect(here).toHaveText("Two-step sign-in");
});

test("the menu marks the open page, and only that one", async ({ page, api }) => {
  await api({ session: { ...OWNER, modules: [...OWNER.modules, { ...OWNER.modules[0]!, name: "write", title: "Write", menu: { group: "work", note: null } }] } });
  await page.goto("/settings");
  await expect(page.locator(".nav a[aria-current]")).toHaveText("Settings");
  // Seen too, and not only said: no other line has a background.
  const marked = await page.locator(".nav a").evaluateAll((all) => all.filter((one) => getComputedStyle(one).backgroundColor !== "rgba(0, 0, 0, 0)").map((one) => one.textContent));
  expect(marked).toEqual(["Settings"]);
});
