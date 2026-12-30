// The search box in the menu.
import { expect, homeModule, OWNER, READER, test, withNumbers } from "./mock.ts";

const reports = { ...homeModule, name: "reports", title: "Reports", description: "Longer views.", pages: [{ name: "wins", title: "Wins and losses", section: "Sales", description: "Which deals were won or lost.", needs: [], reads: ["deals"], dataReady: true }] };
const session = { ...withNumbers(OWNER), modules: [...withNumbers(OWNER).modules, reports] };

test("typing finds pages by name, section and purpose, and Enter opens the first", async ({ page, api }) => {
  await api({ session });
  await page.goto("/");
  const box = page.getByRole("searchbox", { name: "Find a page" });
  await box.fill("spend");
  const found = page.getByRole("list", { name: "Pages found" }).getByRole("link");
  await expect(found).toHaveText(["NumbersPages. Leads, pipeline, visits and spend, each with the rows behind it."]);
  await expect(page.getByRole("navigation", { name: "Set up" })).toBeHidden();
  await box.fill("sales");
  await expect(found).toHaveText([/^Wins and losses/]);
  await expect(page.getByText("1 page found. Press Enter for Wins and losses.")).toBeAttached();
  await box.press("Enter");
  await expect(page).toHaveURL("/m/reports/wins");
  await expect(box).toHaveValue("");
  await expect(page.getByRole("navigation", { name: "Set up" })).toBeVisible();
});

test("the arrow keys walk through what was found, Escape brings the menu back, and nothing found says so", async ({ page, api }) => {
  const server = await api({ session });
  await page.goto("/");
  const box = page.getByRole("searchbox", { name: "Find a page" });
  await box.fill("s");
  const found = page.getByRole("list", { name: "Pages found" }).getByRole("link");
  await box.press("ArrowDown");
  await expect(found.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(found.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(box).toBeFocused();
  await box.press("Escape");
  await expect(box).toHaveValue("");
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible();
  await box.fill("zebra");
  await expect(page.getByText("No page for that. Try another word, or fewer.")).toBeVisible();
  // What someone types stays in the browser.
  expect(JSON.stringify(server.sent)).not.toContain("zebra");
});

test("a reader finds none of the owner's pages, and on a phone the box is in the menu", async ({ page, api }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await api({ session: READER });
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  const box = page.getByRole("searchbox", { name: "Find a page" });
  await box.fill("people");
  await expect(page.getByText("No page for that.")).toBeVisible();
  await box.fill("password");
  await page.getByRole("list", { name: "Pages found" }).getByRole("link", { name: /^Settings/ }).click();
  await expect(page).toHaveURL("/settings");
  await expect(box).toBeHidden();
});
