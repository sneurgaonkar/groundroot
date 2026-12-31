// The main jobs with the keyboard alone, and where focus goes.
import type { Page } from "@playwright/test";
import { expect, NEW_INSTALL, OWNER, test, TOKEN, VISITOR } from "./mock.ts";

const DONE = { ok: true } as const;
const IN = { ok: true, codeNeeded: false } as const;
/** Presses Tab until the named control has focus, as a person would. */
async function tabTo(page: Page, name: string | RegExp, role: "button" | "textbox" | "combobox" | "link" | "radio" = "textbox") {
  const target = page.getByRole(role, { name, exact: typeof name === "string" });
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${name}`);
}

test.describe("in Denver", () => {
  test.use({ timezoneId: "America/Denver" });
  test("setup, then the sample company", async ({ page, api }) => {
    const server = await api({
      session: NEW_INSTALL,
      setup: () => { server.now({ session: { ...OWNER, sampleLoaded: false } }); return DONE; },
      loadSample: () => { server.now({ session: OWNER }); return { loaded: true, counts: {} }; },
    });
    await page.goto("/");
    await tabTo(page, "Setup code"); await page.keyboard.type("the-code-we-made-up");
    await tabTo(page, "Your name"); await page.keyboard.type("Maya Ortiz");
    await tabTo(page, "Email"); await page.keyboard.type("maya@harborlane.example");
    await page.keyboard.press("Tab"); await page.keyboard.type("tangerine bicycle parade");
    await tabTo(page, "Company name"); await page.keyboard.type("Harbor Lane Software");
    await tabTo(page, "Time zone", "combobox");
    // Taken from the browser, and shown as a time so that it can be checked.
    await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue("America/Denver");
    await expect(page.getByText("It's 8:00 AM MST there now.")).toBeVisible();
    await tabTo(page, /fiscal year/, "combobox"); await page.keyboard.type("Feb");
    await tabTo(page, "Create the workspace", "button"); await page.keyboard.press("Enter");

    await expect(page.getByRole("heading", { name: "Harbor Lane Software is ready" })).toBeFocused();
    expect(server.last("setup").body).toEqual({
      setupCode: "the-code-we-made-up", name: "Maya Ortiz", email: "maya@harborlane.example", password: "tangerine bicycle parade",
      workspaceName: "Harbor Lane Software", timeZone: "America/Denver", fiscalYearStartMonth: 2,
    });
    await tabTo(page, "Load the sample company", "button"); await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeFocused();
    await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
  });
});

test("sign in with Enter", async ({ page, api }) => {
  const server = await api({ session: VISITOR, signIn: () => { server.now({ session: OWNER }); return IN; } });
  await page.goto("/");
  await tabTo(page, "Email"); await page.keyboard.type("maya@harborlane.example");
  await page.keyboard.press("Tab"); await page.keyboard.type("tangerine bicycle parade");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeFocused();
});

test("accept an invite", async ({ page, api }) => {
  const server = await api({ session: VISITOR, acceptLink: () => { server.now({ session: OWNER }); return IN; } });
  await page.goto(`/invite#${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Join Harbor Lane Software" })).toBeVisible();
  await expect(page).toHaveURL("/invite");
  await tabTo(page, "Your name"); await page.keyboard.type("Sam Whitlock");
  await page.keyboard.press("Tab"); await page.keyboard.type("tangerine bicycle parade");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your account is ready.")).toBeVisible();
  expect(server.last("acceptLink").body).toEqual({ token: TOKEN, name: "Sam Whitlock", password: "tangerine bicycle parade" });
});

test("invite someone: focus goes into the dialog, stays, and comes back", async ({ page, api }) => {
  await api({ invite: { url: `https://hub.example/invite#${TOKEN}`, expiresAt: "2027-03-08T15:00:00.000Z" } });
  await page.goto("/people");
  await tabTo(page, "Invite someone", "button"); await page.keyboard.press("Enter");
  const email = page.getByLabel("Their work email");
  await expect(email).toBeFocused();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    // Between rounds the browser's own toolbar has focus, never the page behind.
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest("dialog"))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Invite someone" })).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.type("sam@harborlane.example");
  await page.keyboard.press("Tab"); await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Editor" })).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Send this link yourself" })).toBeVisible();
  await expect(page.getByLabel("Private link")).toBeFocused();
  await tabTo(page, "Done", "button"); await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Invite someone" })).toBeFocused();
});

test("before removing something, focus is on the safe choice", async ({ page, api }) => {
  await api();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Remove the sample company" }).press("Enter");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel" })).toBeFocused();
});

test("skip link, menu and page changes", async ({ page, api }) => {
  await api();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the page" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Skip to the page" })).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();

  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await tabTo(page, "Health", "link");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Health" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Health", exact: true })).toHaveAttribute("aria-current", "page");
});

test("on a phone the menu opens, closes on Escape and after choosing", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await api();
  await page.goto("/settings");
  const menu = page.getByRole("button", { name: "Menu" });
  await expect(page.getByRole("link", { name: "People" })).toBeHidden();
  await menu.press("Enter");
  await expect(page.getByRole("link", { name: "People" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "People" })).toBeHidden();
  await menu.press("Enter");
  await page.getByRole("link", { name: "People" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Settings" })).toBeHidden();
});

test("leaving before the first page has loaded still moves focus to the new title", async ({ page, api }) => {
  await api();
  // The first page's own code never arrives, as on a very slow connection.
  await page.route("**/assets/module-*.js", () => undefined);
  await page.goto("/", { waitUntil: "commit" });
  await tabTo(page, "Settings", "link");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeFocused();
});
