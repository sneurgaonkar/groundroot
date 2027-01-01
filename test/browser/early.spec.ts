// A page starts to load when someone points at its link, and is asked for once.
import type { Page } from "@playwright/test";
import { expect, NEVER, REFUSED, test } from "./mock.ts";

const DEV = "dev@harborlane.example";
const people = (page: Page) => page.getByRole("navigation").getByRole("link", { name: "People", exact: true });
async function inSettings(page: Page) {
  await page.goto("/settings");
  await expect(people(page)).toBeVisible();
}
const count = (server: { sent: { key: string }[] }, key: string) => server.sent.filter((one) => one.key === key).length;

test("pointing at a link fetches the page, and opening it doesn't ask again", async ({ page, api }) => {
  const server = await api();
  await inSettings(page);
  await people(page).hover();
  await expect.poll(() => count(server, "people")).toBe(1);
  await page.waitForTimeout(200);
  await people(page).click();
  await expect(page.getByText(DEV)).toBeVisible();
  await page.waitForTimeout(200);
  expect(count(server, "people")).toBe(1);
});

test("so does moving to it by keyboard, and a click that comes sooner than the answer waits for that one", async ({ page, api }) => {
  const server = await api({ people: NEVER });
  await inSettings(page);
  await people(page).focus();
  await expect.poll(() => count(server, "people")).toBe(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await page.waitForTimeout(200);
  expect(count(server, "people")).toBe(1);
});

test("a pointer on its way to something else starts nothing", async ({ page, api }) => {
  const server = await api();
  await inSettings(page);
  await page.evaluate(() => {
    const links = [...document.querySelectorAll("nav a")];
    for (const link of [...links, document.body]) link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  });
  await page.waitForTimeout(200);
  expect([count(server, "people"), count(server, "module"), count(server, "health")]).toEqual([0, 0, 0]);
});

test("nothing starts early on a data saver, or for typed words, which can cost AI", async ({ page, api }) => {
  const server = await api();
  await inSettings(page);
  await page.evaluate(() => { const link = document.createElement("a"); link.href = "/m/home?words=price"; link.textContent = "Words"; document.querySelector("#main")!.appendChild(link); });
  await page.getByRole("link", { name: "Words" }).hover();
  await page.waitForTimeout(200);
  expect(count(server, "module")).toBe(0);
  await page.evaluate(() => Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true }));
  await people(page).hover();
  await page.waitForTimeout(200);
  expect(count(server, "people")).toBe(0);
});

test("a page that fails while someone only points at it says so once it is open, after one more try", async ({ page, api }) => {
  const server = await api({ people: REFUSED });
  await inSettings(page);
  await people(page).hover();
  await expect.poll(() => count(server, "people")).toBe(1);
  await page.waitForTimeout(200);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await people(page).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
});

test("the first page is asked for together with who is signed in, and only once", async ({ page, api }) => {
  const server = await api({ session: NEVER });
  await page.goto("/");
  await expect.poll(() => count(server, "module")).toBe(1);
  await expect(page.locator("body")).not.toContainText("Price page rewritten");
});
test("and it is used once that is known", async ({ page, api }) => {
  const server = await api();
  await page.goto("/");
  await expect(page.locator("#main")).toContainText("Price page rewritten");
  await page.waitForTimeout(200);
  expect([count(server, "module"), count(server, "session")]).toEqual([1, 1]);
});
