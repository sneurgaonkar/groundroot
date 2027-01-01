import type { Page } from "@playwright/test";

/** Text in a column so narrow that it takes a line for every word or letter. Nothing sticks out of the page then, so only this finds it. */
export const squeezed = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].flatMap((element) => {
  const text = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent!).join("").trim();
  if (text.length < 20 || !element.checkVisibility() || element.closest(".hidden, svg, option")) return [];
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && width < 88 && height > 5 * parseFloat(getComputedStyle(element).lineHeight) ? [`${element.tagName}.${element.className} ${Math.round(width)} by ${Math.round(height)}: ${text.slice(0, 30)}`] : [];
}));
