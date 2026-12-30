// Opens every page in a real browser and waits for what the person came for:
// the page's own content, with no loading shape left anywhere on it.
import { chromium, type Page } from "@playwright/test";
import { HUB, type Person } from "./app.ts";
import { timed, within, type Line } from "./report.ts";

const TARGET_MS = 1_500;

/** An address, and something that is only there once its content is. */
export const PAGES: { name: string; path: string; shows: string }[] = [
  { name: "Home", path: "/", shows: ".cards .card-value, .cards li" },
  { name: "Ask, with 200 saved answers", path: "/m/ask", shows: "#saved .section-body li, #saved .section-body details" },
  { name: "Numbers, last week", path: "/m/numbers", shows: "#bridge table" },
  { name: "Numbers, this week", path: "/m/numbers?period=this_week", shows: "#bridge table" },
  { name: "Numbers, last 4 weeks", path: "/m/numbers?period=last_4_weeks", shows: "#bridge table" },
  { name: "Numbers, quarter to date", path: "/m/numbers?period=quarter_to_date", shows: "#bridge table" },
  { name: "Numbers, leads and their rows", path: "/m/numbers?metric=leads", shows: '[aria-label="Rows"] tbody tr' },
  { name: "Numbers, open pipeline and its rows", path: "/m/numbers?metric=open_pipeline", shows: '[aria-label="Rows"] tbody tr' },
  { name: "Numbers, win rate and its rows", path: "/m/numbers?metric=win_rate", shows: '[aria-label="Rows"] tbody tr' },
  { name: "Numbers, deals behind the bridge", path: "/m/numbers?bridge=new", shows: '[aria-label="Rows"] tbody tr' },
  { name: "Accounts", path: "/m/accounts", shows: '#main a[href*="company="]' },
  { name: "Voices", path: "/m/voices", shows: ".voice-list blockquote" },
  { name: "Voices, half a year", path: "/m/voices?when=26w", shows: ".voice-list blockquote" },
  { name: "Connections", path: "/m/connections", shows: "#hubspot" },
  { name: "Brain", path: "/m/brain", shows: ".section-body li" },
  { name: "People", path: "/people", shows: ".rows li" },
  { name: "Settings", path: "/settings", shows: "#backups .section-body > *" },
  { name: "Your data", path: "/your-data", shows: "#export .section-body > *" },
  { name: "Activity log", path: "/activity", shows: ".events li" },
  { name: "Health", path: "/health", shows: ".facts dd" },
  { name: "Runs", path: "/runs", shows: ".section-body > *" },
];

/** Notes the moment at which the content is on the screen: the next frame after it is in the page. */
const watch = (shows: string) => {
  const state = { ready: null as number | null };
  (globalThis as unknown as { loadTest: typeof state }).loadTest = state;
  let done = false;
  const look = () => {
    const main = document.querySelector("#main");
    const now = !!main && !!main.querySelector(shows) && !main.querySelector('.skeleton, [aria-busy="true"]') && ![...main.querySelectorAll('[role="status"]')].some((one) => /^Loading/.test(one.textContent ?? ""));
    if (now === done) return;
    done = now;
    state.ready = null;
    if (now) requestAnimationFrame((at) => { if (done) state.ready = at; });
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
};

async function load(page: Page, name: string, path: string): Promise<number> {
  await page.goto(`${HUB}${path}`, { waitUntil: "commit" });
  const handle = await page.waitForFunction(() => {
    const { ready } = (globalThis as unknown as { loadTest: { ready: number | null } }).loadTest;
    // Still so a moment later: some content comes in a second step.
    return ready !== null && performance.now() - ready > 100 ? ready : false;
  }, null, { timeout: 60_000, polling: 25 }).catch(async (error: unknown) => {
    throw new Error(`${name} never showed its content. It says: ${(await page.locator("body").innerText()).slice(0, 600)}`, { cause: error });
  });
  return (await handle.jsonValue()) as number;
}

/** Takes turns between the pages, so that a busy moment on this computer doesn't fall on one of them. */
export async function measurePages(owner: Person, loads: number, when: string, only: readonly string[] | null = null): Promise<Line[]> {
  const browser = await chromium.launch();
  try {
    const pages = PAGES.filter(({ name }) => !only || only.some((part) => name.includes(part)));
    const open = await Promise.all(pages.map(async ({ shows }) => {
      const context = await browser.newContext();
      await context.addCookies([...owner.cookies].map(([name, value]) => ({ name, value, url: HUB })));
      await context.addInitScript(watch, shows);
      return context.newPage();
    }));
    const measure = async (which: number[]): Promise<number[][]> => {
      const times: number[][] = pages.map(() => []);
      // The first load of each page fills the browser's cache with the screens. It doesn't count.
      for (let turn = -1; turn < loads; turn++) for (const i of which) { const ms = await load(open[i]!, pages[i]!.name, pages[i]!.path); if (turn >= 0) times[i]!.push(ms); }
      return times;
    };
    const first = await measure(pages.map((_, i) => i));
    const slow = pages.flatMap((_, i) => (within(first[i]!) < TARGET_MS ? [] : [i]));
    const second = slow.length > 0 ? await measure(slow) : [];
    return pages.map(({ name }, i) => timed(`${name}${when}`, slow.includes(i) ? [first[i]!, second[i]!] : [first[i]!], TARGET_MS));
  } finally {
    await browser.close();
  }
}
