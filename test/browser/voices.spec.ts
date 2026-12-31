// The Voices page: its states, every flow in it, and how it looks and reads.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/voices/output.ts";
import { CALLS } from "./calls-answers.ts";
import { type Answers, CALLS_STATE, expect, homePage, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";
import { dark } from "./looks.ts";

const about: Returns<"module">["module"] = { name: "voices", title: "Voices", description: "What customers say on calls, in their own words. We count companies, so one talkative customer is one voice.", menu: { group: "main", note: "What customers say" }, release: 1, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [], actions: [], pages: [] };
const [home] = OWNER.modules;
const owner = { ...OWNER, modules: [home!, about] }, reader = { ...READER, modules: [home!, about] };
type Quote = Body["quotes"][number];
const quote = (n: number, text: string, more: Partial<Quote> = {}): Quote => ({ id: `q${n}`, lineId: `l${n}`, topic: "price", text, summary: null, companyId: `c${n}`, company: "Larkhollow Family Clinic", callTitle: "First demo", day: "2027-02-24", second: 754, safe: false, about: { theme: null, role: null, companyType: null, call: null, strong: false, nameTaken: false }, ...more });
const QUOTES = [
  quote(1, "I couldn't tell from your page whether that is per clinic or per person, so I had to ask my colleague, and she had to ask you.", { summary: "They didn't understand the price page." }),
  quote(2, "[name] loses two days a week to the rota.", { topic: "reason to buy", company: "Tallowell Eye Care", callTitle: "Planning call with the operations team", second: 3_725, safe: true, about: { theme: "cost of the problem", role: "operations", companyType: "Clinic group", call: "sales", strong: true, nameTaken: true } }),
  quote(3, "We'd have to wait until spring.", { topic: "timing", company: "A customer we couldn't match", companyId: null, callTitle: null, second: null, lineId: null }),
];
const topic = (name: Body["topics"][number]["topic"], companies: number, say: string, move: "more" | "fewer" | "unclear" = "unclear") => ({ topic: name, companies, move, say });
const FULL: Body = {
  canEdit: true, canOpen: true, when: "4w", period: { from: "2027-02-02", to: "2027-03-01" },
  main: { topic: "price", say: "More companies talk about price: 9 companies in the last 4 weeks.", detail: "2 in the time before. A clear rise. 21 companies had calls in these weeks." },
  topics: [topic("price", 9, "2 in the time before. A clear rise.", "more"), topic("reason to buy", 6, "7 in the time before. No clear change."), topic("timing", 1, "2 in the time before. Too few to call it a change."), topic("objection", 1, "1 in the time before. Too few to call it a change."), topic("competitor", 0, "0 in the time before."), topic("missing feature", 0, ""), topic("praise", 0, "")],
  unmatched: 2, companies: [{ id: "c1", name: "Larkhollow Family Clinic" }, { id: "c2", name: "Tallowell Eye Care" }],
  quotes: QUOTES, more: true, hidden: false, leftOut: 0, finished: true, meaning: "none",
  reading: { ai: "on", waiting: 5, failed: 2, calls: [{ id: "k1", title: "Security questions", company: "Tallowell Eye Care", day: "2027-02-26", again: true }, { id: "k2", title: "Second demo", company: null, day: "2027-02-20", again: false }], leftOut: { count: 2, calls: [{ id: "k3", title: "Quick question", company: "Tallowell Eye Care", day: "2027-02-25", why: "too_short" }, { id: "k4", title: "Uploaded call", company: null, day: "2027-02-22", why: "one_speaker" }] } },
};
const LINES: Returns<"aroundQuote"> = { lines: [
  { id: "l0", who: "us", text: "Did the price page help?", second: 740, isIt: false }, { id: "l1", who: "customer", text: QUOTES[0]!.text, second: 754, isIt: true }, { id: "l9", who: "us", text: "It is per person.", second: 770, isIt: false },
] };
const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, sample: false, asOf: null, body, ...more });
const answers = (body: Partial<Body> = {}, more: Answers = {}): Answers => ({ ...CALLS, session: owner, module: pageOf({ ...FULL, ...body }), voices: { ...FULL, ...body }, aroundQuote: LINES, markQuote: { ok: true }, readCalls: { read: 3, failed: 0, left: 0, stopped: null, readAt: "2027-03-01T15:00:00.000Z" }, ...more });
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
const said = (page: Page) => page.locator(".said");
const NONE: Partial<Body> = { main: null, quotes: [], more: false, unmatched: 0, topics: FULL.topics.map((one) => ({ ...one, companies: 0 })) };
const QUIET = { ai: "on" as const, waiting: 0, failed: 0, calls: [], leftOut: { count: 0, calls: [] } };

test("loading, an error with another try, and no quotes each say what to do", async ({ page, api }) => {
  const server = await api(answers({}, { module: NEVER }));
  await page.goto("/m/voices");
  await expect(page.getByText("Loading Voices")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: pageOf({ ...FULL, ...NONE, reading: QUIET }), voices: { ...FULL, when: "26w" } });
  await press(page, "Try again");
  await expect(page.getByRole("heading", { name: "No quotes from this time" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What they talk about" })).toHaveCount(0);
  await page.getByRole("link", { name: "Look at the last 26 weeks" }).click();
  await expect(page.locator("blockquote")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Last 26 weeks" })).toHaveAttribute("aria-current", "true");
});

test("before the first call it says how to start, and offers nothing to filter", async ({ page, api }) => {
  await api(answers({ ...NONE, companies: [], reading: QUIET }, { callsState: { ...CALLS_STATE, consent: null, stored: 0, questions: 0 } }));
  await page.goto("/m/voices");
  await expect(page.getByRole("heading", { name: "Before the first transcript" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No calls yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Last 13 weeks" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("searchbox")).toHaveCount(0);
});

test("a page that is late says so and still shows what is there", async ({ page, api }) => {
  await api(answers({}, { module: pageOf(FULL, { state: "late", asOf: "2027-02-26T14:05:00.000Z" }) }));
  await page.goto("/m/voices");
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  await expect(page.locator("blockquote")).toHaveCount(3);
});

test("leads with one thing, counts companies, and never lets the AI's words pass for a customer's", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/voices");
  await expect(page.locator("main h2").first()).toHaveText("More companies talk about price: 9 companies in the last 4 weeks.");
  await expect(page.locator(".heard > li").first()).toContainText("9 companies");
  await expect(page.locator(".heard > li").first()).toContainText("More than before");
  await expect(page.getByText("Nobody talked about: competitor, missing feature, or praise.")).toBeVisible();
  await expect(page.getByText("2 calls aren't counted")).toBeVisible();
  await expect(page.locator("blockquote").first()).toHaveText(QUOTES[0]!.text);
  await expect(page.locator(".by-ai")).toHaveText("Written by AI: They didn't understand the price page.");
  await expect(page.getByText("Tallowell Eye Care, Planning call with the operations team, Feb 24, 2027, 1:02:05 into the call")).toBeVisible();
});

test("filters by topic, company, time and words, by keyboard, and keeps them in the address", async ({ page, api }) => {
  const asked: Record<string, string>[] = [];
  await api(answers({}, { voices: ({ query }) => { asked.push(query); return { ...FULL, when: (query.when ?? "4w") as Body["when"], meaning: query.words ? "used" : "none", quotes: query.words === "zebra" ? [] : [QUOTES[0]!], more: false }; } }));
  await page.goto("/m/voices");
  await page.getByRole("link", { name: "Read what they said" }).press("Enter");
  await expect(page).toHaveURL("/m/voices?topic=price");
  await expect(page.locator("blockquote")).toHaveCount(1);
  await expect(page.getByText("1 quote", { exact: true })).toBeVisible();
  await page.getByLabel("Company").selectOption("c1");
  await page.getByRole("searchbox", { name: "Words" }).fill("per clinic");
  await page.getByRole("searchbox", { name: "Words" }).press("Enter");
  await expect(page).toHaveURL("/m/voices?topic=price&company=c1&words=per+clinic");
  await page.getByRole("link", { name: "Last 13 weeks" }).click();
  await expect(page).toHaveURL("/m/voices?when=13w&topic=price&company=c1&words=per+clinic");
  await expect.poll(() => asked.at(-1)).toEqual({ when: "13w", topic: "price", company: "c1", words: "per clinic" });
  await expect(page.getByRole("searchbox", { name: "Words" })).toHaveValue("per clinic");
  await page.getByRole("searchbox", { name: "Words" }).fill("zebra");
  await press(page, "Show");
  await expect(page.getByRole("heading", { name: "Nobody said that" })).toBeVisible();
  await page.getByRole("link", { name: "Show everything" }).click();
  await expect(page).toHaveURL("/m/voices?when=13w");
});

test("says quietly when only words are searched, and what was left out", async ({ page, api }) => {
  const server = await api(answers({ meaning: "off", leftOut: 1, finished: false }));
  await page.goto("/m/voices?words=price");
  await expect(page.getByText("The index isn't set up here yet.")).toBeVisible();
  await expect(page.getByText("1 line is left out")).toBeVisible();
  await expect(page.getByText("There are more lines with these words than we looked through.")).toBeVisible();
  server.now({ module: pageOf({ ...FULL, meaning: "failed" }) });
  await page.reload();
  await expect(page.getByText("Only exact words were searched.")).toBeVisible();
});

test("promises stand apart and are never a customer's voice", async ({ page, api }) => {
  await api(answers({ topics: FULL.topics }, { voices: { ...FULL, more: false, quotes: [quote(9, "I'll send the security papers on Friday.", { topic: "promise" })] } }));
  await page.goto("/m/voices");
  await page.getByLabel("Topic").selectOption("promise");
  await expect(page.getByRole("searchbox", { name: "Words" })).toHaveCount(0);
  await press(page, "Show");
  await expect(page.getByRole("heading", { name: "What your team promised" })).toBeVisible();
  await expect(page.getByText("Your team, to Larkhollow Family Clinic")).toBeVisible();
  await expect(page.getByRole("button", { name: /safe to use/i })).toHaveCount(0);
});

test("filters by theme, job, kind of customer and strength, and keeps them in the address", async ({ page, api }) => {
  const asked: Record<string, string>[] = [];
  await api(answers({}, { voices: ({ query }) => { asked.push(query); return { ...FULL, quotes: query.role === "finance" ? [] : [QUOTES[1]!], more: false }; } }));
  await page.goto("/m/voices");
  await page.getByText("More filters").click();
  await page.getByLabel("Theme").selectOption("cost of the problem");
  await page.getByLabel("Job of the speaker").selectOption("operations");
  await page.getByLabel("Said by").selectOption("sales");
  await page.getByLabel("Only strong quotes").press("Space");
  await press(page, "Show");
  await expect(page).toHaveURL("/m/voices?theme=cost+of+the+problem&role=operations&call=sales&strong=yes");
  await expect.poll(() => asked.at(-1)).toEqual({ theme: "cost of the problem", role: "operations", call: "sales", strong: "yes" });
  await expect(page.locator(".voice-list .tag")).toHaveText(["Reason to buy", "Theme: cost of the problem", "Strong quote", "A name was taken out", "Safe to use"]);
  await expect(page.getByLabel("Only strong quotes")).toBeChecked();
  await page.getByLabel("Job of the speaker").selectOption("finance");
  await press(page, "Show");
  await expect(page.getByRole("heading", { name: "Nobody said that" })).toBeVisible();
  await expect(page.getByText("Older ones have none.")).toBeVisible();
  await page.getByRole("link", { name: "Show everything" }).click();
  await expect(page).toHaveURL("/m/voices");
  // The address changes a moment before the page does, and the old filters go with the old page.
  await expect(page.getByLabel("Theme")).toHaveValue("");
  // Promises are your own side's words, so none of this fits them.
  await page.getByLabel("Topic").selectOption("promise");
  await expect(page.getByLabel("Theme")).toHaveCount(0);
  await expect(page.getByText("More filters")).toHaveCount(0);
});

test("lists the calls that were left out, and why", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/voices");
  await page.getByText("2 calls left out").press("Enter");
  await expect(page.locator("details", { hasText: "left out" }).locator(".rows > li")).toHaveText([/Quick question.*Fewer than 20 words were said/, /Uploaded call.*Company not known.*doesn't tell the speakers apart/]);
});

test("copies a quote with its source, and says so when the browser refuses", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await api(answers());
  await page.goto("/m/voices");
  await press(page, /^Copy the quote from Tallowell/);
  await expect(said(page)).toHaveText("Copied, with where it comes from.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('"[name] loses two days a week to the rota."\nTallowell Eye Care, Planning call with the operations team, Feb 24, 2027, 1:02:05 into the call. Job: operations, Clinic group, someone who hadn\'t bought yet\n[name] stands for a person\'s name. The rest is word for word.');
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
  await press(page, /^Copy the quote from Tallowell/);
  await expect(page.getByRole("alert")).toContainText("Your browser didn't let us copy.");
});

test("marks a quote safe and takes it back, and shows why it can't", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/voices");
  const first = page.locator(".voice-list > li").first();
  await press(page, /^Mark safe to use: the quote from Larkhollow/);
  await expect(first.locator(".tag.good")).toHaveText("Safe to use");
  expect(server.last("markQuote")).toMatchObject({ params: { id: "q1" }, body: { safe: true } });
  await press(page, /^Not safe to use: the quote from Larkhollow/);
  await expect(first.locator(".tag.good")).toHaveCount(0);
  server.now({ markQuote: new Refusal(409, "quote_not_usable", "This quote holds a contact detail or something that isn't meant for people, so it can't be marked safe.", "Choose another quote.") });
  await press(page, /^Mark safe to use: the quote from Larkhollow/);
  await expect(page.getByRole("alert")).toContainText("Choose another quote.");
});

test("opens the lines around a quote", async ({ page, api }) => {
  const server = await api(answers({}, { aroundQuote: new Refusal(404, "lines_gone", "The transcript of this call isn't here any more.", "The quote itself stays.") }));
  await page.goto("/m/voices");
  const open = page.getByRole("button", { name: /^(Show|Hide) the lines around it: the quote from Larkhollow/ });
  await open.press("Enter");
  await expect(page.getByRole("alert")).toContainText("The quote itself stays.");
  await open.press("Enter");
  server.now({ aroundQuote: LINES });
  await open.press("Enter");
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".around li")).toHaveText([/^Your team, 12:20Did/, /^Customer, 12:34, this quote/, /^Your team, 12:50/]);
  // A quote whose transcript is gone has nothing to open.
  await expect(page.getByRole("button", { name: /^Show the lines around/ })).toHaveCount(1);
});

test("a reader sees safe quotes, and nothing to change or open", async ({ page, api }) => {
  const mine: Partial<Body> = { canEdit: false, canOpen: false, reading: null, hidden: true, more: false, quotes: [{ ...QUOTES[1]!, callTitle: null, about: null }] };
  const server = await api(answers(mine, { session: reader }));
  await page.goto("/m/voices");
  await expect(page.locator("blockquote")).toHaveCount(1);
  await expect(page.getByText("There are more quotes that nobody has marked safe to use yet.")).toBeVisible();
  await expect(page.locator("main section").filter({ hasText: "In their own words" }).getByRole("button")).toHaveText(["Show", "Copy"]);
  // What copywriters get isn't theirs: no filters for it, and no reasons why calls are left out.
  for (const label of ["Theme", "Job of the speaker", "Said by", "Only strong quotes"]) await expect(page.getByLabel(label)).toHaveCount(0);
  await expect(page.getByText(/Strong quote|Theme:|left out/)).toHaveCount(0);
  server.now({ module: pageOf({ ...FULL, ...mine, quotes: [] }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing here is marked safe to use yet" })).toBeVisible();
});

test("shows more quotes, each once", async ({ page, api }) => {
  const asked: (string | undefined)[] = [];
  await api(answers({}, { voices: ({ query }) => { asked.push(query.after); return { ...FULL, quotes: [QUOTES[2]!, quote(7, "It is too much for us.")], more: false }; } }));
  await page.goto("/m/voices");
  await press(page, "Show more");
  await expect(page.locator("blockquote")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  expect(asked).toEqual(["3"]);
});

test("reads new calls in rounds, says how far it is, and shows what came of it", async ({ page, api }) => {
  let round = 0;
  let go = () => {};
  const waits = new Promise<void>((done) => { go = done; });
  const server = await api(answers({}, { voices: { ...FULL, reading: QUIET, quotes: [quote(8, "Brand new words.")], more: false }, readCalls: { read: 3, failed: 0, left: 2, stopped: null, readAt: "2027-03-01T15:00:00.000Z" } }));
  await page.route("**/api/voices/read", async (route) => { if (++round === 2) { await waits; server.now({ readCalls: { read: 1, failed: 1, left: 0, stopped: null, readAt: "2027-03-01T15:00:00.000Z" } }); } await route.fallback(); });
  await page.goto("/m/voices");
  await expect(page.getByText("5 new calls to read.")).toBeVisible();
  await press(page, "Read new calls now");
  await expect(page.getByText("3 read, 2 to go.")).toBeVisible();
  go();
  await expect(said(page)).toHaveText("4 calls read. 1 call couldn't be read.");
  await expect(page.locator("blockquote")).toHaveText(["Brand new words."]);
  await expect(page.getByRole("button", { name: "Read new calls now" })).toHaveCount(0);
});

test("stops at the AI limit and says when it goes on; calls that failed can be tried again", async ({ page, api }) => {
  const server = await api(answers({}, { readCalls: { read: 0, failed: 0, left: 7, stopped: "ai_limit", readAt: "2027-03-01T15:00:00.000Z" } }));
  await page.goto("/m/voices");
  await page.getByText("2 calls couldn't be read").press("Enter");
  await expect(page.locator(".reading .rows > li")).toHaveText([/Security questions.*We try again tonight/, /Second demo.*Company not known.*We stopped trying/]);
  await press(page, "Try these again now");
  await expect(page.getByText("This month's AI limit is used up.")).toBeVisible();
  expect(server.last("readCalls").body).toEqual({ again: true });
  server.now({ readCalls: new Refusal(409, "reading_already", "The calls are being read right now.", "Wait a few minutes.") });
  await press(page, "Read new calls now");
  await expect(page.getByRole("alert")).toContainText("being read right now");
  // With the AI off the page still shows all it has.
  server.now({ module: pageOf({ ...FULL, reading: { ...FULL.reading!, ai: "off" } }) });
  await page.reload();
  await expect(page.getByText("The AI is switched off.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read new calls now" })).toHaveCount(0);
  await expect(page.locator("blockquote")).toHaveCount(3);
});

// --- How it looks and reads ---

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, body: Partial<Body>, open: (page: Page) => Promise<unknown>][] = [
  ["page", {}, async () => undefined],
  ["opened", { meaning: "failed", leftOut: 3, finished: false, hidden: true }, async (page) => { await page.getByText("2 calls couldn't be read").click(); await page.getByText("2 calls left out").click(); await press(page, /^Show the lines around it: the quote from Larkhollow/); await page.locator(".around").waitFor(); }],
  ["empty", { ...NONE, reading: { ...QUIET, ai: "off", waiting: 3 } }, async () => undefined],
];
for (const [name, body, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers(body));
    await page.goto("/m/voices");
    await page.locator(".narrow").waitFor();
    await open(page);
    const shoot = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: true });
    };
    await page.emulateMedia({ reducedMotion: "reduce" });
    await shoot("light");
    await dark(page);
    await shoot("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await shoot("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    const out = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg"));
      return document.documentElement.scrollWidth > width ? ["the whole page"] : wide.map((element) => `${element.tagName}.${element.className}`);
    });
    expect(out).toEqual([]);
    const small = await page.locator("button:visible, .button:visible, summary:visible").evaluateAll((all) => all.filter((element) => { const { width, height } = element.getBoundingClientRect(); return width < 24 || height < 24; }).map((element) => element.textContent));
    expect(small).toEqual([]);
  });
}
