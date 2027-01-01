// One look at a page or dialog: accessibility in light and dark, on a phone, and nothing sticking out.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect } from "./mock.ts";
import { squeezed } from "./squeezed.ts";

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
/** The switch behind your initials does the same. */
export const dark = (page: Page, on = true): Promise<void> => page.evaluate((yes) => { if (yes) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme; }, on);

/** What stands out over the right edge. A table may scroll inside its own area. */
export const sticksOut = (page: Page): Promise<string[]> => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  const wide = [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg"));
  return document.documentElement.scrollWidth > width ? ["the whole page"] : wide.map((element) => `${element.tagName}.${element.className}`);
});

/** With SHOTS=<folder> it also leaves pictures there, to look at. */
export async function looksRight(page: Page, name: string, fullPage: boolean): Promise<void> {
  const shoot = async (how: string) => {
    // From the top. A button that is half under the bar there counts as too small, but one scroll brings it out.
    await page.evaluate(() => window.scrollTo(0, 0));
    const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
    expect(await squeezed(page), how).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage });
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await shoot("light");
  await dark(page);
  await shoot("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot("phone");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await sticksOut(page)).toEqual([]);
  expect(await squeezed(page), "320 pixels").toEqual([]);
}
