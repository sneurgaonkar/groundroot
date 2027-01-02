// Opens every page in a real browser and waits for what the person came for:
// the page's own content, with no loading shape left anywhere on it.
import { chromium, type Page } from "@playwright/test";
import { HUB, type Person } from "./app.ts";
import { DAY, dayOf, idOf } from "./made-up.ts";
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
  { name: "Brain", path: "/m/brain", shows: '[aria-label="Parts of the Brain"] li' },
  { name: "People", path: "/people", shows: ".rows li" },
  { name: "Settings", path: "/settings", shows: "#backups .section-body > *" },
  { name: "Your data", path: "/your-data", shows: "#export .section-body > *" },
  { name: "Activity log", path: "/activity", shows: ".log li" },
  { name: "Health", path: "/health", shows: ".overall dd" },
  { name: "Runs", path: "/runs", shows: ".section-body > *" },
];
/** What came after the first release. They aren't measured on the first day, because they don't wait for the finished weeks. */
export const LATER: typeof PAGES = [
  { name: "Reports, all of them", path: "/m/reports", shows: "#main li a" },
  ...(["website", "paid", "search", "content", "assistants", "pipeline", "funnel", "win-loss", "revenue", "signups", "events"] as const).map((id) => ({ name: `Report, saved copy: ${id}`, path: `/m/reports/${id}`, shows: "#main table tbody tr" })),
  { name: "Report: page groups", path: "/m/reports/groups", shows: "#main table tbody tr, #main li a" },
  { name: "Report: one page group", path: `/m/reports/groups?group=${idOf("group", 2)}`, shows: ".report-numbers .card" },
  { name: "Report: pipeline and the deals in a stage", path: `/m/reports/pipeline?show=stage_open&part=${idOf("stage1-", 4)}&from=${dayOf(Date.now() - 28 * DAY)}&to=${dayOf(Date.now() - DAY)}`, shows: '[aria-label="Rows"] tbody tr' },
  { name: "Playbook: message guide", path: "/m/brain/message-guide", shows: ".section-body li" },
  { name: "Playbook: product tour", path: "/m/brain/product-tour", shows: "#main table, .fact-list li, .section-body li" },
  { name: "Playbook: buyer questions", path: "/m/brain/buyer-questions", shows: ".fact-list li" },
  { name: "Playbook: competitors", path: "/m/brain/competitors", shows: ".fact-list li" },
  { name: "Playbook: keep current", path: "/m/brain/keep-current", shows: ".section-body > *" },
  { name: "Weekly review", path: "/m/weekly-review", shows: "article.review .findings li" },
  { name: "Leadership summary", path: "/m/leadership-summary", shows: "article.summary" },
  { name: "Campaigns", path: "/m/campaigns", shows: ".section-body > *" },
  { name: "Campaign: its plan", path: `/m/campaigns?campaign=${idOf("campaign", 3)}`, shows: ".section-body > *" },
  { name: "Campaign: its report", path: `/m/campaigns?campaign=${idOf("campaign", 3)}&view=report`, shows: ".report-table tbody tr" },
  { name: "Follow-ups", path: "/m/follow-ups", shows: ".section-body li" },
  { name: "Follow-ups: lost deals", path: "/m/follow-ups/reopen", shows: "details.more" },
  { name: "Follow-ups: activity", path: "/m/follow-ups/activity", shows: "article.card" },
  { name: "Follow-ups: who is who", path: "/m/follow-ups/setup", shows: ".section-body > *" },
  { name: "Clean-up", path: "/m/clean-up", shows: ".section-body > *" },
  { name: "Automations", path: "/m/automations", shows: ".section-body li" },
  { name: "Write", path: "/m/write", shows: ".section-body li" },
  { name: "Write: a draft", path: `/m/write?draft=${idOf("draft", 1)}`, shows: "textarea" },
  { name: "Write: topics", path: "/m/write/topics", shows: ".topic-list li" },
  { name: "Write: library", path: "/m/write/library", shows: ".section-body li" },
  { name: "Write: internal links", path: "/m/write/links", shows: ".link-cards li" },
  { name: "Signals", path: "/m/signals", shows: ".section-body > *" },
  { name: "AI answers", path: "/m/signals/answers", shows: ".report-table tbody tr" },
  { name: "Accounts: one company", path: `/m/accounts?company=${idOf("company", 1)}`, shows: ".rows li" },
  { name: "Ask: a chat with 49 questions", path: `/m/ask?chat=${idOf("chat0-", 0)}`, shows: "blockquote, .answer" },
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
  }, null, { timeout: 30_000, polling: 25 }).catch(async (error: unknown) => {
    throw new Error(`${name} never showed its content. It says: ${(await page.locator("#main").innerText()).slice(0, 400)}`, { cause: error });
  });
  return (await handle.jsonValue()) as number;
}

/** Takes turns between the pages, so that a busy moment on this computer doesn't fall on one of them. */
export async function measurePages(owner: Person, loads: number, when: string, only: readonly string[] | null = null, list = [...PAGES, ...LATER]): Promise<Line[]> {
  const browser = await chromium.launch();
  try {
    const pages = list.filter(({ name }) => !only || only.some((part) => name.includes(part)));
    const open = await Promise.all(pages.map(async ({ shows }) => {
      const context = await browser.newContext();
      await context.addCookies([...owner.cookies].map(([name, value]) => ({ name, value, url: HUB })));
      await context.addInitScript(watch, shows);
      return context.newPage();
    }));
    // The first load of each page fills the browser's cache with the screens. It doesn't count, but it tells whether every page works.
    const broken: string[] = [];
    for (const [i, { name, path }] of pages.entries()) await load(open[i]!, name, path).catch((error: Error) => broken.push(error.message));
    if (broken.length > 0) throw new Error(broken.join("\n\n"));
    const measure = async (which: number[]): Promise<number[][]> => {
      const times: number[][] = pages.map(() => []);
      for (let turn = 0; turn < loads; turn++) for (const i of which) times[i]!.push(await load(open[i]!, pages[i]!.name, pages[i]!.path));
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
