// The Numbers page and the numbers on Home.
import AxeBuilder from "@axe-core/playwright";
import { BOARD, LATE, MIXED, LEAD_ROWS } from "./board.ts";
import { expect, homePage, HOME, NEVER, numbersPage, READER, READER_HOME, REFUSED, test, withNumbers } from "./mock.ts";

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];

test("an approved target stands next to its number, with the way to its fact", async ({ page, api }) => {
  const brain = { ...withNumbers().modules[0]!, name: "brain", title: "Brain" };
  const server = await api({ session: { ...withNumbers(), modules: [...withNumbers().modules, brain] } });
  await page.goto("/m/numbers");
  const card = page.getByRole("article").filter({ has: page.getByRole("link", { name: "Qualified leads", exact: true }) });
  await expect(card.locator(".goal")).toContainText("March 2027: 2 so far, 4% of the goal of 45, with 1% of the month gone.");
  await expect(page.locator(".goal")).toHaveCount(1);
  await expect(card.getByRole("link", { name: "See the target for Qualified leads" })).toHaveAttribute("href", "/m/brain?fact=target.qualified_leads");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/numbers-target.png`, fullPage: true });
  await card.getByRole("link", { name: "Qualified leads", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Target", exact: true })).toBeVisible();
  await expect(page.locator(".goals")).toContainText("2 so far");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/number-target.png`, fullPage: true });
  // Without the Brain in their menu, people see the goal and no link that leads nowhere.
  server.now({ session: withNumbers(READER) });
  await page.goto("/m/numbers");
  await expect(card.locator(".goal")).toContainText("goal of 45");
  await expect(card.getByRole("link", { name: /See the target/ })).toHaveCount(0);
});

test("a card says its value, its change and its trend in words, and opens the rows", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/m/numbers");
  const leads = page.getByRole("article").filter({ has: page.getByRole("link", { name: "Leads", exact: true }) });
  await expect(leads).toContainText("31");
  await expect(leads).toContainText("Below the usual 56.");
  await expect(leads.locator(".against .icon")).toHaveCount(1);
  await expect(page.getByRole("article").filter({ has: page.getByRole("link", { name: "Qualified leads", exact: true }) }).locator(".against")).toHaveText("Close to the usual 12.");
  await expect(leads.getByRole("img")).toHaveAccessibleName("The last 12 weeks, from 52 to 31. Lowest 31, highest 60.");
  // What isn't known is never a zero.
  await expect(page.getByRole("article").filter({ has: page.getByRole("link", { name: "Ad spend" }) })).toContainText("Not known");
  await expect(page.getByRole("article").filter({ hasText: "Search clicks with your name" })).toContainText("Not complete");

  await leads.getByRole("link").click();
  await expect(page).toHaveURL(/metric=leads/);
  await expect(page.getByRole("heading", { level: 2, name: "Leads", exact: true })).toBeFocused();
  await expect(page.getByText("Marlow Clinics")).toBeVisible();
  await expect(page.getByText("Showing 2 of 31 rows.")).toBeVisible();
  await expect(page.getByText("Imported contacts don't count.")).toBeVisible();

  // Next to the usual level, also the channel that brought nothing. The parts add up to the difference.
  await expect(page.getByRole("table").filter({ hasText: "Difference" }).getByRole("row")).toHaveText([/Now\s*Usual\s*Difference/, /LinkedIn\s*9\s*27\s*−18/, /Organic search\s*14\s*19\.5\s*−5\.5/, /Events\s*0\s*4\.5\s*−4\.5/, /No channel given\s*8\s*5\s*\+3/]);

  // More rows join the first ones, and a failure keeps them.
  server.now({ numberRows: REFUSED });
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByText("Marlow Clinics")).toBeVisible();
  server.now({ numberRows: { ...LEAD_ROWS, next: null, rows: [{ id: "l3", kind: "lead", title: "Pinecrest Care", detail: null, on: "2027-02-24", value: 1 }] } });
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByText("Showing 3 of 31 rows.")).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();

  await page.getByRole("button", { name: "LinkedIn" }).click();
  await expect(page.getByText("Only LinkedIn.")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
});

test("the chart has a table behind it, with units, and a missing week is no zero", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The third week isn't known, and the last one can still change.
  const cards = BOARD.cards.map((one) => (one.definition.id === "open_pipeline" ? { ...one, trend: one.trend.map((point, i) => ({ ...point, value: i === 2 ? null : point.value, complete: i !== 2 && i !== 11 })) } : one));
  await api({ session: withNumbers(), module: numbersPage({ ...BOARD, cards }) });
  await page.goto("/m/numbers?metric=open_pipeline");
  const card = cards.find((one) => one.definition.id === "open_pipeline")!;
  const table = page.getByRole("table", { name: "Open pipeline, week by week" });
  const looksFine = async () => {
    const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((one) => one.id)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  };
  // Closed at first. The button says so, opens it by keyboard and keeps the focus.
  const button = page.getByRole("button", { name: "Show as table" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(table).toHaveCount(0);
  await looksFine();
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(button).toBeFocused();
  await expect(table.getByRole("columnheader")).toHaveCount(card.trend.length + 1);
  await expect(table.getByRole("rowheader")).toHaveText("Open pipeline");
  const cells = await table.getByRole("cell").allTextContents();
  // The same numbers that the chart gets.
  expect(cells.map((cell) => (cell === "No data" ? null : Number(cell.replace(/[$,]|\*.*$/g, ""))))).toEqual(card.trend.map((point) => (point.value === null ? null : point.value / 100)));
  expect(cells.filter((cell) => cell !== "No data").every((cell) => cell.startsWith("$"))).toBe(true);
  expect(cells.at(-1)).toContain("not complete");
  await expect(page.getByRole("img", { name: /^Open pipeline, week by week\. The last 11 weeks/ })).toBeVisible();

  // Out of reach on a phone, the last week scrolls into view by keyboard, and the page itself stays put.
  const region = page.getByRole("region", { name: "Every week in a table" });
  await region.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => region.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0);
  await looksFine();
  await button.focus();
  await page.keyboard.press("Space");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(table).toHaveCount(0);
});

test("the bridge is a table that adds up, and each part opens its deals", async ({ page, api }) => {
  await api({ session: withNumbers() });
  await page.goto("/m/numbers");
  const bridge = page.getByRole("table", { name: /open pipeline went/ });
  await expect(bridge.getByRole("row")).toHaveText([/What happened/, /Open at the start\$1,310,000/, /New\+\$80,000/, /Raised\+\$25,000/, /Lowered−\$31,000/, /Won−\$48,000/, /Lost−\$156,000/, /Open at the end\$1,180,000/]);
  await expect(page.getByText(/5 open deals worth \$60,000 moved to a later month/)).toBeVisible();
  await bridge.getByRole("link", { name: "Lost" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Lost" })).toBeFocused();
  await expect(page.getByText("Bellwether Dental, 40 seats")).toBeVisible();
});

test("picking days works by keyboard, keeps the address, and refuses what can't be", async ({ page, api }) => {
  const server = await api({ session: withNumbers(READER) });
  await page.goto("/m/numbers");
  await page.getByRole("link", { name: "This week" }).focus();
  server.now({ numbers: LATE });
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/period=this_week/);
  await expect(page.getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Late", { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Other days" }).click();
  await page.getByLabel("First day").fill("2027-02-20");
  await page.getByLabel("Last day").fill("2027-02-10");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page.getByText("The first day is after the last one.")).toBeVisible();
  server.now({ numbers: { ...BOARD, period: { from: "2027-02-01", to: "2027-02-10" } } });
  await page.getByLabel("First day").fill("2027-02-01");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page).toHaveURL(/from=2027-02-01&to=2027-02-10/);
  await expect(page.getByRole("heading", { name: "Feb 1, 2027 to Feb 10, 2027" })).toBeVisible();
});

test("another period loads, fails and tries again without losing the page", async ({ page, api }) => {
  const server = await api({ session: withNumbers(), numbers: NEVER });
  await page.goto("/m/numbers?period=last_4_weeks");
  await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeAttached();
  server.now({ numbers: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ numbers: BOARD });
  await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
});

test("a shared link to a period is answered by the page itself, without asking twice", async ({ page, api }) => {
  const opened = numbersPage(BOARD);
  const server = await api({ session: withNumbers(), module: { ...opened, body: { ...BOARD, preset: "last_4_weeks" } }, numbers: NEVER });
  const asked = page.waitForRequest(/\/api\/modules\/numbers/);
  await page.goto("/m/numbers?period=last_4_weeks");
  expect(new URL((await asked).url()).search).toBe("?period=last_4_weeks");
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
  expect(server.sent.some((item) => item.key === "numbers")).toBe(false);
});

test("Home shows what waits and links only to pages that are there", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "1 problem to look at" })).toBeVisible();
  // Brain and Connections aren't in this workspace's menu.
  await expect(page.getByText("2 draft facts to check")).toBeVisible();
  await expect(page.getByRole("link", { name: "2 draft facts to check" })).toBeHidden();
  for (const place of [page.getByRole("region", { name: "What stands out" }), page.getByRole("article")]) await expect(place.getByRole("link", { name: "Leads", exact: true })).toHaveAttribute("href", "/m/numbers?metric=leads");

  const add = (name: string, title: string) => ({ ...withNumbers().modules[1]!, name, title });
  server.now({ session: { ...withNumbers(), modules: [...withNumbers().modules, add("brain", "Brain"), add("connections", "Connections")] } });
  await page.reload();
  await expect(page.getByRole("link", { name: "2 draft facts to check" })).toHaveAttribute("href", "/m/brain");
  await expect(page.getByText("1 of 3 done.")).toBeVisible();
  await page.getByRole("article").getByRole("link", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Leads", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "See the fact in Brain" })).toHaveAttribute("href", "/m/brain?fact=definition.lead");
});

test("Home opens with what stands out, and says so when nothing does or the data is late", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/");
  const standouts = page.getByRole("region", { name: "What stands out" });
  await expect(page.locator("main h2").first()).toHaveText("What stands out");
  await expect(standouts.getByRole("listitem")).toHaveCount(3);
  await expect(standouts.getByRole("listitem").first()).toContainText("Leads: 31, which is 45% below the usual 56.");
  await expect(standouts.getByRole("img")).toHaveAccessibleName(/^Leads/);
  await expect(standouts).toContainText("Most of the difference is in LinkedIn: 18 fewer than usual. The rest together: 7 fewer.");
  await expect(standouts).toContainText("Not judged, because the data is late or not complete yet: Search clicks with your name and Search clicks without your name.");
  // Numbers is for looking one up. It doesn't say the same again.
  await page.goto("/m/numbers?period=last_4_weeks");
  await page.getByRole("article").getByRole("link", { name: "Leads", exact: true }).click();
  await expect(page).toHaveURL("/m/numbers?period=last_4_weeks&metric=leads"); // The period stays.
  await expect(standouts).toHaveCount(0);

  const none = { state: "none" as const, say: "Nothing is out of the ordinary. All 13 numbers we could compare are close to the usual level.", found: [], held: [] };
  server.now({ module: homePage({ body: { ...HOME, standouts: none } }) });
  await page.goto("/");
  await expect(standouts).toContainText(none.say);
  await expect(standouts.getByRole("listitem")).toHaveCount(0);
  server.now({ module: homePage({ body: { ...HOME, standouts: LATE.standouts } }) });
  await page.reload();
  await expect(standouts).toContainText("We can't say yet what stands out");
  await expect(standouts.getByRole("link")).toHaveCount(0);
});

test("Home shows five changes and more on request, and leaves out what is empty", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/");
  const changes = page.getByRole("region", { name: "What changed" });
  await expect(changes.getByRole("listitem")).toHaveCount(5);
  await changes.getByRole("button", { name: "Show 2 more" }).press("Enter");
  await expect(changes.getByRole("listitem")).toHaveCount(7);
  const fewer = changes.getByRole("button", { name: "Show fewer" });
  await expect(fewer).toBeFocused();
  await expect(fewer).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("region", { name: "What's running" })).toContainText("Two calls couldn't be read.");
  await expect(page.getByText("7 questions to answer")).toBeVisible();

  server.now({ module: homePage({ body: { ...HOME, changes: [], runs: [], firstSteps: { crm: true, definitions: true, people: true }, waiting: { draftFacts: 0, suggestions: 0, review: null, meetings: null, signals: 0, campaigns: 0, connections: [], problems: 0, questions: { total: 0, newest: null } } } }) });
  await page.reload();
  await expect(page.locator("main h2")).toHaveText(["What stands out", "Last week's numbers"]);

  // Nothing waits for a reader, who can't act on it.
  server.now({ session: withNumbers(READER), module: homePage({ body: READER_HOME }) });
  await page.reload();
  await expect(page.locator("main h2")).toHaveText(["What stands out", "Last week's numbers", "What changed", "What's running"]);
});

test("a first tool next to the sample is told apart, calmly", async ({ page, api }) => {
  const own = withNumbers();
  const server = await api({ session: { ...own, sampleMixed: true }, module: numbersPage(MIXED) });
  await page.goto("/m/numbers");
  const banner = page.getByRole("complementary", { name: "Sample data" });
  await expect(banner).toContainText("Some numbers are your own now. The ones marked “Sample” are from Quillmere Shifts, a made-up company.");
  const card = (name: string) => page.getByRole("article").filter({ has: page.getByRole("link", { name, exact: true }) });
  await expect(card("Leads").getByText("Sample", { exact: true })).toHaveCount(0);
  await expect(card("Leads")).toContainText("Not enough to compare yet.");
  await expect(card("Open pipeline").getByText("Sample", { exact: true })).toBeVisible();
  await card("Open pipeline").getByRole("link").click();
  await expect(page.locator(".detail").getByText("Sample", { exact: true })).toBeVisible();
  await banner.getByRole("link", { name: "Remove the sample" }).click();
  await expect(page).toHaveURL("/settings#sample");
  await expect(page.getByText("Numbers never add the two together")).toBeVisible();
  server.now({ module: homePage({ body: { ...HOME, standouts: MIXED.standouts } }) });
  await page.goto("/");
  const standouts = page.getByRole("region", { name: "What stands out" });
  await expect(standouts).toContainText("HubSpot has 2 contacts so far.");
  await expect(standouts.getByRole("listitem")).toHaveCount(0);

  // A reader can't remove it, so the link isn't offered.
  server.now({ session: { ...withNumbers(READER), sampleMixed: true }, module: numbersPage(MIXED) });
  await page.goto("/m/numbers");
  await expect(banner).toContainText("Some numbers are your own now.");
  await expect(banner.getByRole("link")).toHaveCount(0);
});
