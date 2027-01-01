// Going back to a page: it's there at once and is asked for again quietly.
// Nothing of it may outlive the person, the role or a change.
import { expect, NEVER, OWNER, READER, REFUSED, Refusal, test, VISITOR, type Answers } from "./mock.ts";

const DEV = "dev@harborlane.example";
const menu = (page: import("@playwright/test").Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true });
/** Opens People, then goes to Settings, so that People was loaded before. */
async function opened(page: import("@playwright/test").Page) {
  await page.goto("/people");
  await expect(page.getByText(DEV)).toBeVisible();
  await menu(page, "Settings").click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
}

test("a page opened before is there within 0.1 seconds, also when the server takes long", async ({ page, api }) => {
  const server = await api();
  await opened(page);
  server.now({ people: NEVER });
  const took = await menu(page, "People").evaluate((link, text) => new Promise<number>((done) => {
    const from = performance.now();
    const look = () => { if (document.querySelector("#main")?.textContent?.includes(text)) done(performance.now() - from); else requestAnimationFrame(look); };
    (link as HTMLElement).click();
    look();
  }), DEV);
  expect(took).toBeLessThan(100);
  await expect(page.locator("#main .skeleton")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeFocused();
});

test("what changed meanwhile comes in by itself, and a failed try says that this may be old", async ({ page, api }) => {
  const server = await api();
  await opened(page);
  const before = server.sent.length;
  server.now({ people: REFUSED });
  await menu(page, "People").click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(page.getByText(DEV)).toBeVisible();
  expect(server.sent.slice(before).some(({ key }) => key === "people")).toBe(true);
  server.now({ people: { people: [{ ...OWNER.person!, lastSeenAt: null }], invites: [] } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(DEV)).toBeHidden();
  await expect(page.getByText("This may be out of date.")).toBeHidden();
});

test("after something is saved, the next page is loaded fresh", async ({ page, api }) => {
  const server = await api({ startBackup: { ok: true } });
  await opened(page);
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect.poll(() => server.sent.some(({ key }) => key === "startBackup")).toBe(true);
  server.now({ people: NEVER });
  await menu(page, "People").click();
  await expect(page.locator("#main .skeleton")).toBeVisible();
  await expect(page.getByText(DEV)).toBeHidden();
});

test("a page that was taken away isn't shown any more", async ({ page, api }) => {
  const server = await api();
  await opened(page);
  server.now({ people: new Refusal(403, "no_access", "You can't open this.", "Ask an owner.") });
  await menu(page, "People").click();
  await expect(page.getByText("You can't open this.")).toBeVisible();
  await expect(page.getByText(DEV)).toBeHidden();
});

const PRIYA: Answers = { session: { ...READER, modules: OWNER.modules }, module: NEVER };
test("after signing out nothing is left for the next person, also not with Back", async ({ page, api }) => {
  const server = await api({ signOut: { ok: true }, signIn: { ok: true, codeNeeded: false } });
  await page.goto("/");
  await expect(page.locator("#main")).toContainText("Price page rewritten");
  await opened(page);
  await page.getByRole("button", { name: /Maya Ortiz/ }).click();
  server.now({ session: VISITOR });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("harborlane.example");
  server.now(PRIYA);
  await page.getByLabel("Email").fill("priya@harborlane.example");
  await page.getByLabel("Password", { exact: true }).fill("velvet harbor lantern");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: /Priya Nair/ })).toBeVisible();
  await menu(page, "Home").click();
  await expect(page.locator("#main .skeleton")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Price page rewritten");
});

test("someone else who signs in from another tab sees nothing of the last person here", async ({ page, api }) => {
  const server = await api();
  await page.goto("/");
  await expect(page.locator("#main")).toContainText("Price page rewritten");
  server.now(PRIYA);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("button", { name: /Priya Nair/ })).toBeVisible();
  await expect(page.locator("#main .skeleton")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Price page rewritten");
});

test("a page that the browser brings back stays empty until we know whose it is", async ({ page, api }) => {
  const server = await api();
  await page.goto("/people");
  await expect(page.getByText(DEV)).toBeVisible();
  const turn = (type: "pagehide" | "pageshow") => page.evaluate((name) => window.dispatchEvent(new PageTransitionEvent(name, { persisted: true })), type);
  await turn("pagehide");
  await expect(page.getByText(DEV)).toBeHidden();
  await turn("pageshow");
  await expect(page.getByText(DEV)).toBeVisible();
  await turn("pagehide");
  server.now({ session: VISITOR });
  await turn("pageshow");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("harborlane.example");
});
