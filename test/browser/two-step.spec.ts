// Two-step sign-in on the screens: the code, the setup, and looking after it.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { CODES, EDITOR, expect, NEVER, NEW_OWNER, OWNER, PEOPLE, READER, Refusal, REFUSED, STARTED, test, TOKEN, VISITOR } from "./mock.ts";

const HALF = { ok: true, codeNeeded: true } as const;
const WRONG = new Refusal(401, "code_wrong", "That code isn't right, or it was used before.", "Wait for the next code in your app and type that one.", { code: "Check the code." });
const OVER = new Refusal(401, "code_step_over", "This sign-in took too long.", "Sign in again.");
const SECURE: typeof READER = { ...READER, person: { ...READER.person!, twoStep: true } };
const NEW_EDITOR: typeof EDITOR = { ...EDITOR, person: { ...EDITOR.person!, twoStep: false }, modules: [] };
const SECRET = "tangerine bicycle parade";

async function password(page: Page) {
  await page.getByLabel("Email").fill("maya@harborlane.example");
  await page.getByLabel("Password", { exact: true }).fill(SECRET);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
}

test("after the password comes the code, then the page you wanted", async ({ page, api }) => {
  const server = await api({ session: VISITOR, signIn: HALF, signInCode: WRONG });
  await page.goto("/people");
  await password(page);
  await expect(page.getByRole("textbox", { name: "Code" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Code" })).toHaveAttribute("autocomplete", "one-time-code");
  await page.keyboard.type("123 456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Wait for the next code in your app");
  // A reload keeps the step, because the server still remembers it.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  server.now({ signInCode: () => { server.now({ session: OWNER }); return { ok: true, backupCodesLeft: null }; } });
  await page.getByRole("textbox", { name: "Code" }).fill("654321");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeFocused();
});

test("a backup code works too, and says how many are left", async ({ page, api }) => {
  const server = await api({ session: VISITOR, signIn: HALF });
  await page.goto("/sign-in");
  await password(page);
  await page.getByRole("button", { name: "Use a backup code" }).press("Enter");
  await expect(page.getByLabel("Backup code")).toBeFocused();
  server.now({ signInCode: () => { server.now({ session: OWNER }); return { ok: true, backupCodesLeft: 1 }; } });
  await page.keyboard.type("aaaaa-bbbbb");
  await page.keyboard.press("Enter");
  await expect(page.getByText("You used a backup code, and 1 is left. You can make new ones in Settings.")).toBeVisible();
  expect(server.last("signInCode").body).toEqual({ code: "aaaaa-bbbbb" });
});

test("when the time for the code is over, you can start again", async ({ page, api }) => {
  await api({ session: VISITOR, signIn: HALF, signInCode: OVER });
  await page.goto("/sign-in");
  await password(page);
  await page.getByRole("textbox", { name: "Code" }).fill("123456");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("Sign in again.");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
});

test("a reset link leads to the code, not past it", async ({ page, api }) => {
  await api({ session: VISITOR, acceptLink: HALF, lookUpLink: { purpose: "reset", email: "dev@harborlane.example", role: "editor", workspaceName: "Harbor Lane Software" } });
  await page.goto(`/reset#${TOKEN}`);
  await page.getByLabel("New password", { exact: true }).fill(SECRET);
  await page.getByRole("button", { name: "Save the new password" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
});

test("an owner without it sets it up before anything else, by keyboard, and keeps the page they wanted", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const server = await api({ session: NEW_OWNER, startTwoStep: NEVER });
  await page.goto("/people");
  await expect(page).toHaveURL("/two-step?back=%2Fpeople");
  await expect(page.getByRole("link", { name: "Not now" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Your password" }).focus();
  await page.keyboard.type(SECRET);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Checking…" })).toBeVisible();

  server.now({ startTwoStep: STARTED, confirmTwoStep: WRONG });
  await page.reload();
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Add Groundroot to your app" })).toBeFocused();
  // The same key three ways: picture, link and text.
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open it in your app" })).toHaveAttribute("href", STARTED.link);
  await expect(page.getByText("TEST TEST TEST TEST TEST TEST TEST TEST")).toBeVisible();
  await page.getByRole("textbox", { name: "Code" }).fill("000000");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("That code isn't right");

  server.now({ confirmTwoStep: CODES });
  await page.getByRole("textbox", { name: "Code" }).fill("123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Save your backup codes" })).toBeFocused();
  await expect(page.getByRole("list", { name: "Step 3 of 3" }).locator("[aria-current=step]")).toHaveText("Backup codes");
  await expect(page.getByRole("list", { name: "Backup codes" }).getByRole("listitem")).toHaveText(CODES.backupCodes);
  expect(server.last("confirmTwoStep").body).toEqual({ sealed: STARTED.sealed, code: "123456" });
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CODES.backupCodes.join("\n"));
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("groundroot-backup-codes.txt");
  expect(await readFile(await file.path(), "utf8")).toContain(CODES.backupCodes.join("\n"));

  server.now({ session: OWNER });
  await page.getByRole("button", { name: "I've saved them" }).click();
  await expect(page).toHaveURL("/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
});

test("an owner without it can leave, and a refusal is shown", async ({ page, api }) => {
  const server = await api({ session: NEW_OWNER, startTwoStep: REFUSED, signOut: REFUSED });
  await page.goto("/");
  await expect(page).toHaveURL("/two-step");
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("alert")).toHaveCount(2);
  server.now({ signOut: () => { server.now({ session: VISITOR }); return { ok: true }; } });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
});

test("someone who becomes an owner while working is led to the setup", async ({ page, api }) => {
  const server = await api({ session: READER });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  server.now({ session: NEW_OWNER, module: new Refusal(403, "two_step_needed", "Owners need two-step sign-in.", "Set it up to go on.") });
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL("/two-step");
});

test("an editor without it is led there too, and can't turn it off afterwards", async ({ page, api }) => {
  const server = await api({ session: NEW_EDITOR });
  await page.goto("/settings");
  await expect(page).toHaveURL("/two-step?back=%2Fsettings");
  await expect(page.getByText("Owners and editors need it")).toBeVisible();
  await expect(page.getByRole("link", { name: "Not now" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  server.now({ session: EDITOR });
  await page.goto("/settings");
  await expect(page.getByText("so it can't be turned off")).toBeVisible();
  await expect(page.getByRole("button", { name: "Make new backup codes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn it off" })).toHaveCount(0);
});

test("a reader may turn it on in Settings, or not now", async ({ page, api }) => {
  const server = await api({ session: READER, startTwoStep: STARTED, confirmTwoStep: CODES });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Set it up" }).click();
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page).toHaveURL("/settings#two-step");
  await page.getByRole("link", { name: "Set it up" }).click();
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Code" }).fill("123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Save your backup codes" })).toBeVisible();
  server.now({ session: SECURE });
  await page.getByRole("button", { name: "I've saved them" }).click();
  await expect(page).toHaveURL("/settings#two-step");
  await expect(page.getByRole("button", { name: "Turn it off" })).toBeVisible();
});

test("a new phone, new backup codes and turning it off each take the password and a code", async ({ page, api }) => {
  const server = await api({ session: SECURE, startTwoStep: STARTED, newBackupCodes: CODES, turnOffTwoStep: WRONG });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Use a new phone" }).click();
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.getByRole("textbox", { name: "Code" }).fill("aaaaa-bbbbb");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  expect(server.last("startTwoStep").body).toEqual({ password: SECRET, code: "aaaaa-bbbbb" });

  await page.goto("/settings");
  await page.getByRole("button", { name: "Make new backup codes" }).press("Enter");
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.getByRole("textbox", { name: "Code" }).fill("123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Save your new backup codes" }).getByRole("listitem")).toHaveCount(10);
  await page.getByRole("button", { name: "I've saved them" }).press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Turn it off" }).press("Enter");
  await page.getByRole("textbox", { name: "Your password" }).fill(SECRET);
  await page.getByRole("textbox", { name: "Code" }).fill("123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("That code isn't right");
  server.now({ turnOffTwoStep: () => { server.now({ session: READER }); return { ok: true }; } });
  await page.getByRole("dialog").getByRole("button", { name: "Turn it off" }).click();
  await expect(page.getByText("Two-step sign-in is off. Your other devices are signed out, and your keys for AI assistants have ended.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Set it up" })).toBeVisible();
});

test("an owner has no button to turn it off", async ({ page, api }) => {
  await api();
  await page.goto("/settings");
  await expect(page.getByText("Owners and editors need it, so it can't be turned off.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn it off" })).toHaveCount(0);
});

test("People shows who has it, and an owner resets someone else's after a second step", async ({ page, api }) => {
  const server = await api({ resetTwoStep: () => { server.now({ people: { ...PEOPLE, people: PEOPLE.people.map((person) => ({ ...person, twoStep: person.id === "u1" })) } }); return { ok: true }; } });
  await page.goto("/people");
  await expect(page.getByText("Two-step sign-in is on")).toHaveCount(2);
  await expect(page.getByText("Two-step sign-in is off")).toHaveCount(1);
  for (const name of ["Dev Kowalczyk", "Priya Nair"]) await page.getByRole("button", { name: `Manage ${name}` }).click();
  const reset = page.getByRole("button", { name: /^Reset two-step sign-in of/ });
  await expect(reset).toHaveCount(1);
  await reset.press("Enter");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel" })).toBeFocused();
  expect(server.sent.map((item) => item.key)).not.toContain("resetTwoStep");
  await page.getByRole("dialog").getByRole("button", { name: "Reset it" }).click();
  await expect(page.getByText("Two-step sign-in of Dev Kowalczyk is off, and they're signed out everywhere.")).toBeVisible();
  expect(server.last("resetTwoStep").params).toEqual({ id: "u2" });
  await expect(reset).toHaveCount(0);
});
