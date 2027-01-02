// The page that an assistant opens: who asks, what it may read, and nothing without pressing Allow.
import type { Page } from "@playwright/test";
import { ASKS, STRANGER } from "./assistant-answers.ts";
import { expect, NEVER, READER, REFUSED, Refusal, SIGNED_OUT, test } from "./mock.ts";

const ASKED = "client_id=https%3A%2F%2Fclaude.ai%2Fx&redirect_uri=https%3A%2F%2Fclaude.ai%2Fback&state=s%2B1";
const AT = `/assistant/allow?${ASKED}`;
/** Where the program would be. Here it is a page of this app, because tests may not leave it. */
const BACK = "/help?code=grc_x&state=s-1";
const LOOK = 1_300;
const press = (page: Page) => page.getByRole("button", { name: "Allow", exact: true }).click();

test("it says who really asks and what it can read, and Allow goes back to it", async ({ page, api }) => {
  const server = await api({ session: READER, answerProgram: { to: BACK } });
  await page.goto(AT);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Let claude.ai read your Groundroot?");
  await expect(page.getByText("which calls itself “Claude”")).toBeVisible();
  await expect(page.getByText("Change, send or delete anything")).toBeVisible();
  await expect(page.getByText("We don't know this assistant.")).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Your password" })).toBeHidden();
  // Exactly as it came, so that the server sees what the program sent.
  expect(server.last("lookAtProgram").body).toEqual({ asked: ASKED });
  expect(server.sent.some(({ key }) => key === "answerProgram")).toBe(false);
  await page.waitForTimeout(LOOK);
  await press(page);
  await expect(page).toHaveURL(BACK);
  expect(server.last("answerProgram").body).toEqual({ asked: ASKED, allow: true });
});

test("a click that comes before anyone could look gives nothing", async ({ page, api }) => {
  const server = await api({ answerProgram: { to: BACK } });
  await page.goto(AT);
  await page.waitForTimeout(LOOK);
  // Another window was in front a moment ago, as in a double click that is meant for something else.
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); [...document.querySelectorAll("button")].find((button) => button.textContent === "Allow")!.click(); });
  await expect(page.getByText("That was quick, so nothing was given yet.")).toBeVisible();
  expect(server.sent.some(({ key }) => key === "answerProgram")).toBe(false);
  await page.waitForTimeout(LOOK);
  await press(page);
  await expect(page).toHaveURL(BACK);
});

test("Cancel says no to the program", async ({ page, api }) => {
  const server = await api({ answerProgram: { to: "/help?error=access_denied" } });
  await page.goto(AT);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/help?error=access_denied");
  expect(server.last("answerProgram").body).toEqual({ asked: ASKED, allow: false });
});

test("a stranger's program is shown by its address, with warnings and the password, by keyboard", async ({ page, api }) => {
  const wrong = new Refusal(400, "password_wrong", "Your current password isn't right, so nothing was changed.", "Type the password you signed in with.", { password: "That isn't your current password." });
  const server = await api({ lookAtProgram: STRANGER, answerProgram: wrong });
  await page.goto(AT);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Let totally-claude.example read your Groundroot?");
  await expect(page.getByText("We don't know this assistant.")).toBeVisible();
  await expect(page.getByText("The answer goes to a program on this computer.")).toBeVisible();
  await page.waitForTimeout(LOOK);
  const password = page.getByRole("textbox", { name: "Your password" });
  await password.fill("tangerine bicycle parade");
  await page.keyboard.press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription(/That isn't your current password\./);
  expect(server.last("answerProgram").body).toEqual({ asked: ASKED, allow: true, password: "tangerine bicycle parade" });
});

test("whoever is signed out signs in first, and comes back to the same question", async ({ page, api }) => {
  await api({ session: { ...READER, person: null, workspace: null }, lookAtProgram: SIGNED_OUT });
  await page.goto(AT);
  await expect(page).toHaveURL(`/sign-in?back=${encodeURIComponent(AT)}`);
});

test("while it waits, when it fails, and when nobody asks", async ({ page, api }) => {
  const server = await api({ lookAtProgram: NEVER });
  await page.goto(AT);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("An AI assistant wants to connect");
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  server.now({ lookAtProgram: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  server.now({ lookAtProgram: ASKS });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Allow" })).toBeVisible();
  await page.goto("/assistant/allow");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No assistant is asking");
});
