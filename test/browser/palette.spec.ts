// The bar on top, the box that opens with Command or Control and K, and Ask
// beside a page.
import type { Page } from "@playwright/test";
import { CHATS, given, ANSWER, turn } from "./answers.ts";
import { looksRight } from "./looks.ts";
import { reportPage, WEBSITE } from "./report-answers.ts";
import { askPage, expect, homePage, numbersModule, numbersPage, OWNER, PEOPLE, READER, REFUSED, test, withAsk, withNumbers, type Answers } from "./mock.ts";

const box = (page: Page) => page.getByRole("combobox", { name: "Search pages and actions, or ask a question" });
const options = (page: Page) => page.getByRole("option");
const chosen = (page: Page) => page.getByRole("option", { selected: true });
const open = async (page: Page) => { await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await page.keyboard.press("ControlOrMeta+k"); await expect(box(page)).toBeFocused(); };
const panel = (page: Page) => page.getByRole("complementary", { name: "Ask AI" });
const campaigns = { ...numbersModule, name: "campaigns", title: "Campaigns", description: "What is running and what's next.", actions: [{ title: "Add a campaign", words: "launch" }, { title: "Note a change" }] };
const byName: Answers["module"] = ({ params }) => (params.name === "ask" ? askPage() : params.name === "numbers" ? numbersPage() : homePage());

test("Command or Control and K finds a page by name, section and purpose, and Enter opens it", async ({ page, api }) => {
  const server = await api({ session: { ...withNumbers(), modules: [...withNumbers().modules, { ...numbersModule, name: "reports", title: "Reports", description: "Longer views.", pages: [{ name: "wins", title: "Wins and losses", section: "Sales", description: "Which deals were won or lost.", needs: [], reads: [], dataReady: true }] }] }, subPage: reportPage(WEBSITE, { state: "needs_data" }) });
  await page.goto("/");
  await open(page);
  await box(page).fill("spend");
  await expect(chosen(page)).toHaveText("Numbers");
  await box(page).fill("sales");
  await expect(chosen(page)).toHaveText("Wins and losses");
  await expect(page.getByText(/found\. Press Enter for Wins and losses\.$/)).toBeAttached();
  await box(page).press("Enter");
  await expect(page).toHaveURL("/m/reports/wins");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await open(page);
  await box(page).fill("zebra");
  await expect(page.getByText("Nothing for that. Try another word, or fewer.")).toBeVisible();
  await box(page).press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // What someone types stays in the browser.
  expect(JSON.stringify(server.sent)).not.toContain("zebra");
});

test("the arrow keys walk around the list, a click beside the box closes it, and the menu has a button for it", async ({ page, api }) => {
  await api({ session: withNumbers() });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Search or do" });
  await button.click();
  await expect(box(page)).toBeFocused();
  const first = await chosen(page).textContent();
  await box(page).press("ArrowDown");
  await expect(chosen(page)).not.toHaveText(first!);
  await box(page).press("ArrowUp");
  await box(page).press("ArrowUp");
  await expect(options(page).last()).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(5, 5);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("every button of the page can be pressed from the box, and the page's own dialog opens", async ({ page, api }) => {
  await api({ session: OWNER, people: PEOPLE });
  await page.goto("/people");
  await expect(page.getByRole("button", { name: "Manage Dev Kowalczyk" })).toBeVisible();
  await open(page);
  await box(page).fill("manage dev");
  await expect(page.getByRole("group", { name: "On this page" }).getByRole("option")).toHaveText(["Manage Dev Kowalczyk"]);
  await box(page).press("Enter");
  await expect(page.getByRole("button", { name: "Manage Dev Kowalczyk" })).toHaveAttribute("aria-expanded", "true");
  await open(page);
  await box(page).fill("reset password of dev");
  await box(page).press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  // While a form is open, the box stays away, so that nothing typed is lost.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(box(page)).toHaveCount(0);
});

test("what another page does starts from anywhere, and says so when it isn't possible now", async ({ page, api }) => {
  const server = await api({ session: { ...withNumbers(), modules: [...withNumbers().modules, campaigns] }, people: PEOPLE });
  await page.goto("/");
  await open(page);
  // Before anything is typed: a few things to do, and never a copy of the menu.
  await expect(page.getByRole("group", { name: "Do something" }).getByRole("option")).toHaveCount(4);
  await expect(page.getByRole("group", { name: "Go to" })).toHaveCount(0);
  await box(page).fill("add teammate");
  await expect(chosen(page)).toHaveText("Invite someonePeople");
  await box(page).press("Enter");
  await expect(page).toHaveURL("/people");
  await expect(page.getByRole("dialog", { name: "Invite someone" })).toBeVisible();
  await page.keyboard.press("Escape");
  await open(page);
  await box(page).fill("change password");
  await box(page).press("Enter");
  await expect(page).toHaveURL("/settings#password");
  await expect(page.getByRole("heading", { name: "Your password" })).toBeFocused();
  server.now({ module: numbersPage(undefined, { state: "needs_data" }) });
  await open(page);
  await box(page).fill("add a campaign");
  await box(page).press("Enter");
  await expect(page).toHaveURL("/m/campaigns");
  await expect(page.getByRole("status").filter({ hasText: "“Add a campaign” isn't here right now." })).toBeVisible({ timeout: 12_000 });
});

test("a reader finds none of the owner's pages and actions", async ({ page, api }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await api({ session: READER });
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Search or do" }).click();
  for (const words of ["people", "invite", "forget", "runs"]) {
    await box(page).fill(words);
    // Help is for everyone, also where it explains what an owner does.
    await expect(page.getByRole("combobox")).toHaveValue(words);
    for (const group of ["On this page", "Do something", "Go to"]) await expect(page.getByRole("group", { name: group })).toHaveCount(0);
  }
  await box(page).fill("password");
  await options(page).filter({ hasText: "Settings" }).last().click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole("button", { name: "Search or do" })).toBeHidden();
});

test("light is the standard, and dark is one switch away behind your initials and in the box", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.emulateMedia({ colorScheme: "dark" }); // What the computer prefers doesn't matter.
  await page.goto("/");
  const back = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const account = page.getByRole("button", { name: "Your account, Maya Ortiz" }), turned = page.getByRole("switch", { name: "Dark mode" });
  const light = await back();
  await account.press("Enter");
  await expect(page.getByText("maya@harborlane.example")).toBeVisible();
  await expect(turned).not.toBeChecked();
  await turned.press("Space");
  await expect(turned).toBeChecked();
  expect(await back()).not.toBe(light);
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await expect(turned).toBeHidden();
  // It is there before anything is drawn, also on a page without a menu.
  server.now({ session: { ...OWNER, person: null, workspace: null, modules: [] } });
  await page.goto("/sign-in");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  server.now({ session: withNumbers() });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await open(page);
  await box(page).fill("light mode");
  await box(page).press("Enter");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await page.reload();
  await account.click();
  await expect(turned).not.toBeChecked();
  expect(await back()).toBe(light);
  // A click elsewhere closes it.
  await page.getByRole("heading", { level: 1 }).click();
  await expect(turned).toBeHidden();
});

test("a sign-out that fails says so in the open menu", async ({ page, api }) => {
  await api({ session: withNumbers(), signOut: REFUSED });
  await page.goto("/");
  await open(page);
  await box(page).fill("log out");
  await box(page).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
});

test("Ask comes in beside the page, answers there, and stays while someone moves on", async ({ page, api }) => {
  const server = await api({ session: withAsk(), module: byName, ask: given(ANSWER), chats: CHATS });
  await page.goto("/m/numbers");
  const button = page.getByRole("button", { name: "Ask AI", exact: true });
  await button.click();
  const field = panel(page).getByRole("textbox", { name: "Your question" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("heading", { level: 1, name: "Numbers" })).toBeVisible();
  await field.fill("how many leads last week?");
  await field.press("Enter");
  await expect(panel(page).getByRole("article", { name: ANSWER.question })).toContainText("You got 311 new leads last week.");
  await expect(page).toHaveURL("/m/numbers");
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(panel(page).getByRole("article", { name: ANSWER.question })).toBeVisible();
  // Closed and opened again, the chat is still there.
  await panel(page).getByRole("button", { name: "Close Ask AI" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await expect(panel(page).getByRole("textbox", { name: "Ask a follow-up" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await button.click();
  server.now({ chat: { id: "chat-2", title: "Prices for the board meeting", turns: [turn(ANSWER)] } });
  await panel(page).getByRole("button", { name: "Your chats" }).click();
  await panel(page).getByRole("button", { name: "Prices for the board meeting", exact: true }).click();
  await expect(panel(page).getByRole("article")).toHaveCount(1);
  await panel(page).getByRole("button", { name: "Open as a page" }).click();
  await expect(page).toHaveURL("/m/ask?chat=chat-2");
  await expect(panel(page)).toBeHidden();
  await expect(button).toHaveCount(0); // The page is Ask already.
});

test("a question typed in the box goes to Ask, beside the page or as a page on a phone", async ({ page, api }) => {
  const server = await api({ session: withAsk(), module: byName, ask: given(ANSWER), chats: CHATS });
  await page.goto("/");
  await open(page);
  await box(page).fill("how many leads last week?");
  await expect(chosen(page)).toHaveText("Ask: “how many leads last week?”");
  await box(page).press("Enter");
  await expect(panel(page).getByRole("article", { name: ANSWER.question })).toBeVisible();
  expect(server.sent.filter((one) => one.key === "ask").map((one) => (one.body as { question: string }).question)).toEqual(["how many leads last week?"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await open(page);
  await box(page).fill("how many leads this week?");
  await box(page).press("Enter");
  await expect(page).toHaveURL("/m/ask?chat=chat-1");
  await expect.poll(() => server.lastBody("ask")).toMatchObject({ question: "how many leads this week?" });
  const times = server.sent.filter((one) => one.key === "ask").length;
  // Loading the page again shows the chat, and asks nothing again.
  server.now({ chat: { id: "chat-1", title: ANSWER.question, turns: [turn(ANSWER)] } });
  await page.reload();
  await expect(page.getByRole("article", { name: ANSWER.question })).toBeVisible();
  expect(server.sent.filter((one) => one.key === "ask")).toHaveLength(times);
});

test("a question for an Ask without AI waits in the field and isn't lost", async ({ page, api }) => {
  await api({ session: withAsk(), module: ({ params }) => (params.name === "ask" ? askPage({ ai: "off" }) : homePage()), chats: CHATS });
  await page.goto("/");
  await open(page);
  await box(page).fill("how many leads last week?");
  await box(page).press("Enter");
  await expect(panel(page)).toContainText("Typed questions are off.");
});

for (const [name, start] of [
  ["palette", async (page: Page) => { await open(page); }],
  ["palette-typed", async (page: Page) => { await open(page); await box(page).fill("leads"); }],
  ["account", async (page: Page) => { await page.getByRole("button", { name: /^Your account/ }).click(); }],
  ["ask-beside", async (page: Page) => { await page.getByRole("button", { name: "Ask AI", exact: true }).click(); await expect(panel(page).getByText("What do you want to know?")).toBeVisible(); }],
] as const) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api({ session: withAsk(), module: byName, chats: CHATS });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("region", { name: "What stands out" })).toBeVisible();
    await start(page);
    await looksRight(page, name, false);
  });
}
