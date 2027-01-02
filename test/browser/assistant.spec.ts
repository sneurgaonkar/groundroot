// Your AI assistant: the owner's yes, making and ending keys, and what each role sees.
import type { Page } from "@playwright/test";
import { ASSISTANT, ASSISTANT_OFF, MADE, NO_KEYS } from "./assistant-answers.ts";
import { expect, READER, REFUSED, Refusal, test } from "./mock.ts";

const PASSWORD = "tangerine bicycle parade";
const fill = async (page: Page) => { await page.getByLabel("What is it for?").fill("Claude on my laptop"); await page.getByRole("textbox", { name: "Your password" }).fill(PASSWORD); await page.getByRole("button", { name: "Make the key" }).click(); };

test("an owner turns it on, makes a key and sees it once", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const server = await api({ assistant: ASSISTANT_OFF, switchAssistant: () => { server.now({ assistant: NO_KEYS }); return { ok: true }; }, makeKey: () => { server.now({ assistant: { ...ASSISTANT, others: [] } }); return MADE; } });
  await page.goto("/settings");
  await page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your AI assistant" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your AI assistant" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Make a key" })).toBeHidden();
  await page.getByRole("button", { name: "Turn on AI assistants" }).click();
  await expect(page.getByRole("dialog")).toContainText("goes to the company behind that assistant");
  expect(server.sent.some(({ key }) => key === "switchAssistant")).toBe(false);
  await page.getByRole("button", { name: "Turn them on" }).click();
  await expect(page.getByText("AI assistants are on. Now make a key for yours.")).toBeVisible();
  expect(server.last("switchAssistant").body).toEqual({ on: true });

  await page.getByRole("button", { name: "Make a key" }).click();
  await expect(page.getByLabel("Works for")).toHaveValue("90");
  await fill(page);
  expect(server.last("makeKey").body).toEqual({ label: "Claude on my laptop", days: 90, password: PASSWORD });
  await expect(page.getByLabel("Your key", { exact: true })).toHaveValue(MADE.key);
  await expect(page.getByRole("textbox", { name: "The address it goes with" })).toHaveValue(`${new URL(page.url()).origin}/mcp`);
  await page.getByRole("button", { name: "Copy: Your key" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(MADE.key);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Last used Mar 1, 2027, 9:10 AM EST")).toBeVisible();
  expect(await page.content()).not.toContain(MADE.key);
  expect(page.url()).not.toContain("grk_");
});

test("mistakes are marked at their field, and a key isn't lost to a wrong password", async ({ page, api }) => {
  const server = await api({ assistant: NO_KEYS, makeKey: new Refusal(400, "password_wrong", "Your current password isn't right, so nothing was changed.", "Type the password you signed in with.", { password: "That isn't your current password." }) });
  await page.goto("/assistant");
  await page.getByRole("button", { name: "Make a key" }).click();
  await fill(page);
  await expect(page.getByRole("textbox", { name: "Your password" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Your password" })).toHaveAccessibleDescription(/That isn't your current password\./);
  await expect(page.getByLabel("What is it for?")).toHaveValue("Claude on my laptop");
  server.now({ makeKey: MADE });
  await page.getByRole("button", { name: "Make the key" }).click();
  await expect(page.getByLabel("Your key", { exact: true })).toBeVisible();
});

test("ending a key asks first, says whose it is, and works by keyboard", async ({ page, api }) => {
  const server = await api({ endKey: { ok: true } });
  await page.goto("/assistant");
  await expect(page.getByText("It ran out on Feb 27, 2027, so it no longer works")).toBeVisible();
  const others = page.getByRole("region", { name: "Everyone else's keys" });
  await expect(others).toContainText("Dev Kowalczyk. Ends in mm41.");
  await others.getByRole("button", { name: "End the key Desktop of Dev Kowalczyk" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Dev Kowalczyk can make a new key at any time.");
  await page.keyboard.press("Escape");
  expect(server.sent.some(({ key }) => key === "endKey")).toBe(false);
  await page.keyboard.press("Enter");
  server.now({ assistant: { ...ASSISTANT, others: [] } });
  await page.getByRole("button", { name: "End it" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("The key has ended.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(server.last("endKey").params).toEqual({ id: "k3" });
  await expect(others).toContainText("Nobody else has a key.");
});

test("connected assistants show whose they are, and disconnecting asks first", async ({ page, api }) => {
  const server = await api({ endConnected: { ok: true } });
  await page.goto("/assistant");
  await expect(page.getByRole("region", { name: "Your connected assistants" })).toContainText("claude.ai");
  const others = page.getByRole("region", { name: "Everyone else's connected assistants" });
  await expect(others).toContainText("Dev Kowalczyk. Calls itself “ChatGPT”.");
  await others.getByRole("button", { name: "Disconnect chatgpt.com of Dev Kowalczyk" }).click();
  await expect(page.getByRole("dialog")).toContainText("Dev Kowalczyk can connect it again at any time.");
  expect(server.sent.some(({ key }) => key === "endConnected")).toBe(false);
  server.now({ assistant: { ...ASSISTANT, othersConnected: [] } });
  await page.getByRole("button", { name: "Disconnect it" }).click();
  await expect(page.getByText("The assistant is disconnected.")).toBeVisible();
  expect(server.last("endConnected").params).toEqual({ id: "a2" });
  await expect(others).toBeHidden();
});

test("a reader gets their own keys, and no switch", async ({ page, api }) => {
  const server = await api({ session: READER, assistant: ASSISTANT_OFF });
  await page.goto("/settings");
  await page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your AI assistant" }).click();
  await expect(page.getByText("An owner of this workspace can turn them on.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  server.now({ assistant: { ...ASSISTANT, others: [] } });
  await page.reload();
  await expect(page.getByRole("button", { name: "Make a key" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Everyone else's keys" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Turn off AI assistants" })).toBeHidden();
});

test("the steps hold this Groundroot's own address, and what doesn't work is said", async ({ page, api }) => {
  await api();
  await page.goto("/assistant");
  const at = `${new URL(page.url()).origin}/mcp`;
  await expect(page.getByLabel("Address", { exact: true })).toHaveValue(at);
  await page.locator("summary", { hasText: "Claude Code" }).click();
  await expect(page.getByText(`claude mcp add --scope user --transport http groundroot ${at} --header "Authorization: Bearer YOUR_KEY"`)).toBeVisible();
  await page.locator("summary", { hasText: "Cursor" }).click();
  expect(JSON.parse(await page.locator(".snippet", { hasText: "mcpServers" }).innerText())).toEqual({ mcpServers: { groundroot: { url: at, headers: { Authorization: "Bearer YOUR_KEY" } } } });
  await page.locator("summary", { hasText: "Claude, on the web" }).click();
  await expect(page.getByText("don't use a personal key")).toBeVisible();
  await expect(page.getByText("ChatGPT can't connect yet.")).toBeVisible();
});

test("a refresh that fails keeps the page, with a note", async ({ page, api }) => {
  const server = await api({ endKey: () => { server.now({ assistant: REFUSED }); return { ok: true }; } });
  await page.goto("/assistant");
  await page.getByRole("button", { name: "End the key Cursor" }).click();
  await page.getByRole("button", { name: "End it" }).click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(page.getByText("Claude on my laptop")).toBeVisible();
});
