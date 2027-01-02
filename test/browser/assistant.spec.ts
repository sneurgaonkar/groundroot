// Your AI assistant: the owner's yes, making and ending keys, and what each role sees.
import type { Page } from "@playwright/test";
import { ASSISTANT, ASSISTANT_OFF, MADE, NO_KEYS } from "./assistant-answers.ts";
import { expect, READER, REFUSED, Refusal, VISITOR, test } from "./mock.ts";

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
  await expect(page.getByText("AI assistants are on. Now connect yours.")).toBeVisible();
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

test("the steps hold this Groundroot's own address, and say what nobody has tried", async ({ page, api }) => {
  await api();
  await page.goto("/assistant");
  const at = `${new URL(page.url()).origin}/mcp`;
  await expect(page.getByLabel("Address", { exact: true })).toHaveValue(at);
  await page.locator("summary", { hasText: "Claude Code" }).click();
  await expect(page.getByText(`claude mcp add --scope user --transport http groundroot ${at} --header "Authorization: Bearer YOUR_KEY"`)).toBeVisible();
  await page.locator("summary", { hasText: "Cursor" }).click();
  expect(JSON.parse(await page.locator(".snippet", { hasText: "mcpServers" }).innerText())).toEqual({ mcpServers: { groundroot: { url: at, headers: { Authorization: "Bearer YOUR_KEY" } } } });
  for (const [name, host] of [["Claude", "claude.ai"], ["ChatGPT", "chatgpt.com"]] as const) {
    await page.locator("summary", { hasText: new RegExp(`^${name}$`) }).click();
    const steps = page.locator("details", { has: page.locator("summary", { hasText: new RegExp(`^${name}$`) }) });
    await expect(steps).toContainText(`Check that it says ${host}, then press Allow.`);
    await expect(steps).not.toContainText("YOUR_KEY");
  }
  await expect(page.getByText("Nobody should choose API key there")).toBeVisible();
  await expect(page.getByText("Nobody has tried these with a real account yet")).toBeVisible();
});

/** The server's two answers to an assistant without a key. */
async function door(page: Page, { resource, challenge, stopped = false }: { resource?: string; challenge?: string; stopped?: boolean } = {}) {
  const sent: { method: string; key: string | undefined }[] = [];
  await page.route(/\/(mcp|\.well-known\/oauth-protected-resource\/mcp)$/, async (route) => {
    const request = route.request(), { origin, pathname } = new URL(request.url());
    sent.push({ method: request.method(), key: request.headers().authorization ?? request.headers().cookie });
    if (stopped) return route.fulfill({ status: 403, contentType: "text/html", body: "<h1>Just a moment...</h1>" });
    if (pathname !== "/mcp") return route.fulfill({ json: { resource: resource ?? `${origin}/mcp` } });
    return route.fulfill({ status: 401, headers: { "www-authenticate": challenge ?? `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` }, json: { error: {} } });
  });
  return sent;
}

test("testing the connection asks as an assistant would, without a key, and shows who got through", async ({ page, api }) => {
  const server = await api({ assistant: NO_KEYS });
  const sent = await door(page);
  await page.goto("/assistant");
  await expect(page.getByText("None yet. Once you press Allow for one, it shows here.")).toBeVisible();
  server.now({ assistant: ASSISTANT });
  await page.getByRole("button", { name: "Test the connection" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("The address works, and it tells assistants where to sign in.")).toBeVisible();
  expect(sent).toEqual([{ method: "GET", key: undefined }, { method: "POST", key: undefined }]);
  await expect(page.getByRole("region", { name: "Your connected assistants" })).toContainText("claude.ai");
});

test("a test that fails says which of the causes it was, and never that it works", async ({ page, api }) => {
  await api();
  const button = page.getByRole("button", { name: "Test the connection" });
  for (const [answers, words] of [
    [{ stopped: true }, "Something in front of Groundroot stopped the question"], [{ resource: "https://other.example/mcp" }, "Groundroot names another address for itself"], [{ challenge: "Bearer" }, "not in a way that an assistant understands"],
  ] as const) {
    await page.unrouteAll();
    await api();
    await door(page, answers);
    await page.goto("/assistant");
    await button.click();
    await expect(page.getByText(words)).toBeVisible();
    await expect(page.getByRole("link", { name: "The guide" })).toBeVisible();
    await expect(page.getByText("The address works")).toBeHidden();
  }
});

test("whoever opens the address in a browser learns how to connect, and nothing about the company", async ({ page, api }) => {
  const server = await api({ session: VISITOR });
  await page.goto("/assistant/connect");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This address is for AI assistants");
  await expect(page.getByLabel("Address", { exact: true })).toHaveValue(`${new URL(page.url()).origin}/mcp`);
  await expect(page.getByText("Harbor Lane")).toHaveCount(0);
  expect(server.sent.map(({ key }) => key).filter((key) => key !== "session")).toEqual([]);
  await page.getByRole("link", { name: "Sign in to see the steps for each assistant" }).click();
  await expect(page).toHaveURL(/\/sign-in\?back=%2Fassistant$/);
});

test("a refresh that fails keeps the page, with a note", async ({ page, api }) => {
  const server = await api({ endKey: () => { server.now({ assistant: REFUSED }); return { ok: true }; } });
  await page.goto("/assistant");
  await page.getByRole("button", { name: "End the key Cursor" }).click();
  await page.getByRole("button", { name: "End it" }).click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(page.getByText("Claude on my laptop")).toBeVisible();
});
