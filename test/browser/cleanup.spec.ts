// The Clean-up page: suggestions, changing dates after a review, undo, the
// permission behind it, and automations.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { AS_EDITOR, AS_OWNER, AUTOMATION, cleanUpPage, EMPTY, FINISHED, FULL, PLACES, READ_ONLY, RUNNING, UNDONE, WRITES } from "./cleanup-answers.ts";
import { type Answers, expect, NEVER, REFUSED, Refusal, test } from "./mock.ts";
import { dark } from "./looks.ts";

const PATH = "/m/clean-up";
const session = AS_OWNER;
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const part = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const said = (page: Page) => page.locator(".said");

test("loading, error, nothing to do, and late", async ({ page, api }) => {
  const server = await api({ session, module: NEVER });
  await page.goto(PATH);
  await expect(page.getByText("Loading Clean-up")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: cleanUpPage(EMPTY) });
  await button(page, "Try again").click();
  await expect(page.getByRole("heading", { name: "Nothing to clean up right now" })).toBeVisible();
  await expect(page.getByText("Nothing changes until you say so.")).toBeVisible();
  server.now({ module: cleanUpPage(READ_ONLY, { state: "late" }) });
  await page.reload();
  await expect(page.getByRole("note")).toBeVisible();
  await expect(part(page, "Quiet deals")).toBeVisible();
});

test("while changes are off, nothing on the page offers one, and each record links to HubSpot", async ({ page, api }) => {
  await api({ session: AS_EDITOR, module: cleanUpPage(READ_ONLY) });
  await page.goto(PATH);
  const deals = part(page, "Quiet deals");
  await expect(deals.getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Set new dates/ })).toHaveCount(0);
  await expect(deals.getByRole("link", { name: "Quillfold Clinics, opens in HubSpot" })).toHaveAttribute("href", "https://app-na2.hubspot.com/contacts/1234567/record/0-3/901");
  await button(page, "Show all 7").click();
  await expect(deals.getByRole("listitem")).toHaveCount(7);
  await expect(part(page, "Contacts that may be the same person").getByRole("link")).toHaveCount(2);
  await expect(part(page, "Permission to change deals")).toContainText("An owner can let it change close dates");
  await expect(button(page, "Let Groundroot change close dates")).toHaveCount(0);
});

test("marks as fixed or fine, puts back, and looks again", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(FULL), sortProposals: { ok: true }, lookAgain: { added: 1 } });
  await page.goto(PATH);
  await button(page, "I fixed it: Quillfold Clinics").click();
  await expect(said(page)).toHaveText("Marked as fixed.");
  expect(server.last("sortProposals").body).toEqual({ ids: ["p1"], as: "done" });
  await button(page, "It's fine: Quillfold Clinics").click();
  await expect(said(page)).toContainText("Left out.");
  await page.getByText("Show the last 2").click();
  await part(page, "Dealt with by you").getByRole("button").first().click();
  await expect(said(page)).toHaveText("Back on the list.");
  expect(server.last("sortProposals").body).toEqual({ ids: ["p40"], as: "open" });
  await button(page, "Look again now").click();
  await expect(said(page)).toHaveText("1 new suggestion found.");
  server.now({ lookAgain: REFUSED });
  await button(page, "Look again now").click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("changes dates only after old and new were shown, with the keyboard alone", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(WRITES), approveChanges: { batch: "b2" } });
  await page.goto(PATH);
  await page.getByRole("checkbox", { name: "Pick Quillfold Clinics" }).focus();
  await page.keyboard.press("Space");
  await page.getByRole("checkbox", { name: "Pick Harrow & Finch" }).focus();
  await page.keyboard.press("Space");
  await button(page, "Set new dates for 2").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("heading", { level: 2 })).toHaveText("New close dates for 2 deals");
  await expect(dialog(page).getByText("Now: Feb 1, 2027")).toHaveCount(2);
  // Without a date nothing is sent, and focus goes to the first one that is missing.
  await button(page, "Change 2 deals in HubSpot").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByLabel("New date for Quillfold Clinics")).toBeFocused();
  expect(server.sent.some(({ key }) => key === "approveChanges")).toBe(false);
  await dialog(page).getByLabel("One date for all of them").fill("2027-05-14");
  await dialog(page).getByLabel("New date for Harrow & Finch").fill("2027-06-30");
  server.now({ module: cleanUpPage({ ...WRITES, batches: [RUNNING] }) });
  await button(page, "Change 2 deals in HubSpot").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("approveChanges").body).toEqual({ changes: [{ id: "p1", was: "2027-02-01", to: "2027-05-14" }, { id: "p2", was: "2027-02-01", to: "2027-06-30" }] });
  await expect(part(page, "Changing now")).toContainText("Waiting: 2");
  // It follows the work by itself, and says how it ended.
  server.now({ module: cleanUpPage({ ...WRITES, batches: [FINISHED] }) });
  await expect(part(page, "Changes made")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("The changes are finished. 2 records need a look.")).toBeAttached();
});

test("Escape closes the review without a change, and a refusal keeps what was typed", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(WRITES), approveChanges: new Refusal(409, "cleanup_list_changed", "Something on this list changed while you were looking at it, so nothing was approved.", "Look at the list as it is now, and approve again.") });
  await page.goto(PATH);
  await button(page, "Set new dates for all 7").click();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  expect(server.sent.some(({ key }) => key === "approveChanges")).toBe(false);
  await button(page, "Set new dates for 7").click();
  await dialog(page).getByLabel("One date for all of them").fill("2027-05-14");
  await button(page, "Change 7 deals in HubSpot").click();
  await expect(dialog(page).getByRole("alert")).toContainText("nothing was approved");
  await expect(dialog(page).getByLabel("New date for Harrow & Finch")).toHaveValue("2027-05-14");
});

test("stops, undoes one or all after a question, and puts back what wasn't changed", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage({ ...WRITES, batches: [RUNNING] }), stopChanges: () => { server.now({ module: cleanUpPage({ ...WRITES, batches: [FINISHED] }) }); return { ok: true }; }, undoChanges: { ok: true }, sortProposals: { ok: true } });
  await page.goto(PATH);
  await button(page, "Stop what hasn't changed yet").click();
  await expect(said(page)).toContainText("Stopped.");
  const made = part(page, "Changes made");
  await expect(made).toContainText("Changed: 2");
  await expect(made).toContainText("Not sure: 1");
  await expect(made).toContainText("Someone changed this deal in HubSpot after Groundroot last read it");
  await made.getByRole("button", { name: "Undo: Quillfold Clinics" }).click();
  expect(server.sent.some(({ key }) => key === "undoChanges")).toBe(false);
  await button(page, "Put the old dates back").click();
  await expect(said(page)).toContainText("putting the old dates back");
  expect(server.last("undoChanges").body).toEqual({ ids: ["p1"] });
  await made.getByRole("button", { name: /^Put 1 back on the list/ }).click();
  await expect.poll(() => server.lastBody("sortProposals")).toEqual({ ids: ["p3"], as: "open" });
  await made.getByRole("button", { name: /^Undo all 3/ }).click();
  server.now({ module: cleanUpPage({ ...WRITES, batches: [UNDONE] }) });
  await button(page, "Put the old dates back").click();
  await expect(made).toContainText("Undone: 2");
  expect(server.last("undoChanges").body).toEqual({ ids: ["p4", "p1", "p2"] });
  await expect(made.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
});

test("an owner turns changes on with a second key and the password, and off again", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(READ_ONLY), allowChanges: new Refusal(409, "cleanup_key_scope", "The key for changes isn't allowed to change deals.", "Add the scopes, then try again."), endChanges: { ok: true } });
  await page.goto(PATH);
  await page.getByRole("link", { name: "let Groundroot change close dates for you" }).click();
  await button(page, "Let Groundroot change close dates").click();
  await button(page, "Turn on").click();
  await expect(dialog(page).getByText("Paste the key.")).toBeVisible();
  await expect(dialog(page).getByText("Enter your password.")).toBeVisible();
  const key = dialog(page).getByLabel("Second service key", { exact: true });
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("made-up-key");
  await dialog(page).getByLabel("Your Groundroot password", { exact: true }).fill("tangerine bicycle parade");
  await button(page, "Turn on").click();
  await expect(dialog(page).getByRole("alert")).toContainText("isn't allowed to change deals");
  server.now({ allowChanges: { ok: true }, module: cleanUpPage(WRITES) });
  await button(page, "Turn on").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("allowChanges")).toMatchObject({ params: { id: "s1" }, body: { key: "made-up-key", password: "tangerine bicycle parade" } });
  await expect(page.getByRole("checkbox")).toHaveCount(5);
  await button(page, "Turn it off").click();
  server.now({ module: cleanUpPage(READ_ONLY) });
  await dialog(page).getByRole("button", { name: "Turn it off" }).click();
  await expect(said(page)).toContainText("forgotten the key");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("without HubSpot, an owner is sent to Connections", async ({ page, api }) => {
  await api({ session, module: cleanUpPage({ ...READ_ONLY, tool: null }) });
  await page.goto(PATH);
  await expect(part(page, "Permission to change deals").getByRole("link", { name: "Connect HubSpot" })).toHaveAttribute("href", "/m/connections#hubspot");
});

test("with only Teams connected, every sentence about notes says Teams", async ({ page, api }) => {
  await api({ session: { ...session, workspace: { ...session.workspace!, chat: ["teams"] } }, automationPlaces: { chats: ["teams"], app: false, channels: [], people: [], problem: null }, module: cleanUpPage({ ...EMPTY, automations: [{ ...AUTOMATION, runs: [] }] }) });
  await page.goto(PATH);
  await expect(page.getByText("When a deal of $25,000 or more has had no change for 60 days, post a note to Teams.")).toBeVisible();
  await page.getByRole("button", { name: "Add an automation" }).click();
  await expect(dialog(page).getByLabel("Where")).toContainText("Teams, where Groundroot's other notes go");
  await expect(page.getByText(/to Slack/)).toHaveCount(0);
});

test("builds an automation as a sentence, tests it, and turns it on", async ({ page, api }) => {
  const server = await api({ session: { ...session, workspace: { ...session.workspace!, chat: [] } }, module: cleanUpPage({ ...EMPTY, slack: false }), addAutomation: { id: "a1" }, switchAutomation: { ok: true }, removeAutomation: { ok: true }, tryAutomation: { total: 1, examples: [{ at: "2027-02-20T15:00:00.000Z", text: "An open deal of $30,000 has had no change for 60 days." }] } });
  await page.goto(PATH);
  await button(page, "Add an automation").click();
  await expect(dialog(page)).toContainText("Neither Slack nor Teams is connected yet.");
  await expect(dialog(page).getByLabel("Name the deal in the note")).not.toBeChecked();
  await dialog(page).getByLabel(/Only for deals/).fill("lots");
  await button(page, "Add it, switched off").click();
  await expect(dialog(page).getByText("Enter a whole amount")).toBeVisible();
  await dialog(page).getByLabel(/Only for deals/).fill("$25,000");
  server.now({ module: cleanUpPage({ ...EMPTY, automations: [{ ...AUTOMATION, on: false, runs: [], total: 0 }] }) });
  await button(page, "Add it, switched off").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("addAutomation").body).toEqual({ when: "deal_stale", then: "slack_note", amount: 25_000, names: false, to: { to: "chat" } });

  await button(page, /^Test it: /).click();
  await button(page, "Test it").click();
  await expect(dialog(page).getByRole("status")).toContainText("It would have acted 1 time in the last 30 days. Nothing was sent.");
  await expect(dialog(page).getByText("An open deal of $30,000")).toBeVisible();
  await button(page, "Close").click();
  const toggle = page.getByRole("switch", { name: /^When a deal of \$25,000/ });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  server.now({ module: cleanUpPage({ ...EMPTY, automations: [AUTOMATION] }) });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(server.last("switchAutomation").body).toEqual({ on: true });
  await expect(part(page, "Automations")).toContainText("Didn't work");
  await page.getByText("What it did (2)").click();
  await expect(page.getByText("Not done")).toBeVisible();
  await button(page, /^Remove: /).click();
  server.now({ module: cleanUpPage(EMPTY) });
  await dialog(page).getByRole("button", { name: "Remove" }).click();
  await expect(part(page, "Automations")).toContainText("None yet.");
});

test("each trigger offers only the actions that fit it", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(EMPTY), addAutomation: { id: "a1" } });
  await page.goto(PATH);
  await button(page, "Add an automation").click();
  await dialog(page).getByLabel("When").selectOption("decision_opened");
  await expect(dialog(page).getByLabel("Then").getByRole("option")).toHaveCount(1);
  await expect(dialog(page).getByLabel(/Only for deals/)).toHaveCount(0);
  await dialog(page).getByLabel("When").selectOption("page_changed");
  await dialog(page).getByLabel("Then").selectOption("add_change");
  await button(page, "Add it, switched off").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("addAutomation").body).toEqual({ when: "page_changed", then: "add_change", amount: null, names: false, to: { to: "chat" } });
});

test("a note can go to a channel or a person, and the screen says who will see it", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(EMPTY), addAutomation: { id: "a1" }, automationPlaces: PLACES });
  await page.goto(PATH);
  await button(page, "Add an automation").click();
  const where = dialog(page).getByLabel("Where");
  await where.selectOption({ label: "#sales" });
  await expect(dialog(page)).toContainText("Everyone in #sales sees it, guests of that channel too.");
  await where.selectOption({ label: "Its owner in the CRM" });
  await expect(dialog(page)).toContainText("Only the owner sees it, in a direct message.");
  // Without a deal there is no owner, so the choice goes back to the chat.
  await dialog(page).getByLabel("When").selectOption("sync_failed");
  await expect(where).toHaveValue("chat");
  await where.selectOption({ label: "Dev Kowalczyk" });
  await button(page, "Add it, switched off").click();
  await expect(dialog(page)).toBeHidden();
  expect(server.last("addAutomation").body).toEqual({ when: "sync_failed", then: "slack_note", amount: null, names: false, to: { to: "person", id: "u2" } });
});

test("a refresh that fails says so and keeps the page", async ({ page, api }) => {
  const server = await api({ session, module: cleanUpPage(FULL), sortProposals: { ok: true } });
  await page.goto(PATH);
  await expect(part(page, "Quiet deals")).toBeVisible();
  server.now({ module: REFUSED });
  await button(page, "I fixed it: Quillfold Clinics").click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(part(page, "Quiet deals")).toBeVisible();
  server.now({ module: cleanUpPage(EMPTY) });
  await button(page, "Try again").click();
  await expect(page.getByText("This may be out of date.")).toBeHidden();
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const open = (...names: (string | RegExp)[]) => async (page: Page) => { for (const name of names) await page.getByRole("button", { name }).first().click(); };
const looks: [string, Answers, ((page: Page) => Promise<void>)?][] = [
  ["everything", { module: cleanUpPage(FULL) }, async (page) => { await page.evaluate(() => document.querySelectorAll("details").forEach((one) => { one.open = true; })); }],
  ["empty", { module: cleanUpPage(EMPTY) }],
  ["changes-off", { module: cleanUpPage(READ_ONLY) }],
  ["running", { module: cleanUpPage({ ...WRITES, batches: [RUNNING] }) }],
  ["review", { module: cleanUpPage(WRITES) }, open(/^Set new dates/)],
  ["review-with-mistakes", { module: cleanUpPage(WRITES) }, open(/^Set new dates/, /^Change 7 deals/)],
  ["permission", { module: cleanUpPage(READ_ONLY) }, open("Let Groundroot change close dates")],
  ["undo", { module: cleanUpPage(FULL) }, open(/^Undo all 3/)],
  ["add-automation", { module: cleanUpPage(EMPTY), automationPlaces: PLACES }, open("Add an automation")],
  ["test-automation", { module: cleanUpPage(FULL), tryAutomation: { total: 1, examples: [{ at: "2027-02-20T15:00:00.000Z", text: 'An open deal of $30,000 has had no change for 60 days. The deal is "Vantrell Dental". Open Clean-up in Groundroot to see it.' }] } }, open(/^Test it:/, /^Test it$/)],
];
for (const [name, answers, then] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api({ session, ...answers });
    await page.goto(PATH);
    await page.getByRole("region", { name: "Automations", exact: true }).waitFor();
    await then?.(page);
    for (const [how, width, colorScheme] of [["wide", 1280, "light"], ["dark", 1280, "dark"], ["phone", 390, "light"]] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await dark(page, colorScheme === "dark");
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: !(await page.getByRole("dialog").count()) });
    }
    await page.setViewportSize({ width: 320, height: 640 });
    const out = await page.evaluate(() => {
      const sheet = document.styleSheets[0]!;
      sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg")).map((element) => `${element.tagName}.${element.className}`);
    });
    expect(out).toEqual([]);
    const small = await page.locator("button:visible, .button:visible").evaluateAll((all) => all.filter((element) => { const { width, height } = element.getBoundingClientRect(); return width < 24 || height < 24; }).map((element) => element.textContent));
    expect(small).toEqual([]);
  });
}
