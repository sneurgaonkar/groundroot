import { expect, test } from "./mock.ts";

test("Help opens the page about the screen you are on, and leads to the others", async ({ page, api }) => {
  await api();
  await page.goto("/people");
  await page.getByRole("link", { name: "Help", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Your team, and who may do what" })).toBeFocused();
  await expect(page.getByRole("table").getByRole("columnheader", { name: "Editor" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Help", exact: true })).toBeHidden();
  await page.getByRole("link", { name: "All help pages" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How to use Groundroot" })).toBeVisible();
  await page.getByRole("link", { name: "Build your knowledge base" }).click();
  await expect(page).toHaveURL(/\/help\/brain$/);
  await expect(page.getByRole("heading", { level: 2, name: "Do it" })).toBeVisible();
  await expect(page.getByRole("link", { name: "The Brain in detail" })).toHaveAttribute("href", /^https:\/\/github\.com\/.*\/docs\/brain\.md$/);
});

test("the search box finds a help page", async ({ page, api }) => {
  await api();
  await page.goto("/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("roles");
  await page.getByRole("option", { name: "Your team, and who may do what" }).click();
  await expect(page).toHaveURL(/\/help\/team$/);
});

test("an address without a help page, one that won't load and one that is late all say so", async ({ page, api }) => {
  await api();
  await page.goto("/help/nothing-here");
  await expect(page.getByText("There is no help page at this address.")).toBeVisible();
  const pass: (() => void)[] = [];
  let how: "late" | "broken" = "broken";
  await page.route(/\/assets\/voices-.*\.js/, async (route) => { if (how === "broken") return route.abort(); await new Promise<void>((go) => pass.push(go)); await route.continue(); });
  await page.goto("/help/voices");
  await expect(page.getByText("This help page couldn't be loaded.")).toBeVisible();
  how = "late";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("This takes longer than usual.")).toBeVisible({ timeout: 15_000 });
  for (const go of pass) go();
  await expect(page.getByRole("heading", { level: 1, name: "Hear what customers say" })).toBeVisible();
});
