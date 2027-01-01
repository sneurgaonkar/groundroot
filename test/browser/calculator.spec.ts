// The price calculator in the Playbook, and the form for a plan that is sold by use.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Calculator } from "../../src/modules/brain/output.ts";
import { type Answers, expect, homeModule, homePage, NEVER, OWNER, READER, REFUSED, test } from "./mock.ts";
import { dark } from "./looks.ts";

const about = { ...homeModule, name: "brain", title: "Brain", pages: [{ name: "price-calculator", title: "Price calculator", section: "Playbook", description: "Which plan costs the least.", needs: [], reads: [], dataReady: true }] };
const owner = { ...OWNER, workspace: { ...OWNER.workspace!, sellsByUsage: true }, modules: [homeModule, about] };
const reader = { ...READER, workspace: owner.workspace, modules: [homeModule, about] };
const BODY: Calculator = {
  page: "price-calculator", canEdit: true, shared: false, more: false,
  plans: [
    { id: "a", key: "price.starter", internal: false, questioned: false, plan: { sold_by: "use", plan: "Starter", cents_per_month: 2900, unit: "credits", units_included: 500, cents_extra: 1000, units_per_extra: 100, work: ["Text message", "Call minute"], weights: [1, 10] } },
    { id: "b", key: "price.team", internal: false, questioned: true, plan: { sold_by: "use", plan: "Team", cents_per_year: 99_050, unit: "credits", units_included: 5000, work: ["Text message", "Call minute"], weights: [1, 10] } },
    { id: "c", key: "price.basic", internal: true, questioned: false, plan: { sold_by: "use", plan: "Basic", cents_per_month: 900, unit: "credits", units_included: 100, work: ["Text message"], weights: [1] } },
  ],
  leftOut: [{ id: "d", key: "price.standard", statement: "The Standard plan is $9 per person per month." }],
};
const answers = (body: Partial<Calculator> = {}, more: Answers = {}): Answers => ({ session: owner, subPage: homePage({ module: about, page: about.pages[0], sample: false, asOf: null, body: { ...BODY, ...body } }), ...more });
const PATH = "/m/brain/price-calculator";
const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });

test("loading, an error with another try, and no plans each say what to do", async ({ page, api }) => {
  const server = await api(answers({}, { subPage: NEVER }));
  await page.goto(PATH);
  await expect(page.getByText("Loading Price calculator")).toBeAttached();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now(answers({ plans: [] }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: "Add a price" })).toHaveAttribute("href", "/m/brain?add=price");
  await expect(page.getByRole("region", { name: "Prices that aren't in here" })).toContainText("$9 per person");
});

test("typing the use shows the right plan, the year and what the work costs", async ({ page, api }) => {
  await api(answers());
  await page.goto(PATH);
  await expect(page.getByText("Internal: for your team only")).toBeVisible();
  await page.getByLabel("Text message, each month").fill("300");
  await page.getByLabel("Call minute, each month").fill("20");
  await page.keyboard.press("Enter");
  const best = page.getByRole("status").filter({ hasText: "costs the least" });
  await expect(best).toContainText("Starter costs the least");
  await expect(best).toContainText("$348");
  await expect(best).toContainText("500 of the 500 included");
  await expect(row(page, "Team")).toContainText("$990.50");
  await expect(row(page, "Team")).toContainText("In question");
  await expect(row(page, "Basic")).toContainText('It doesn\'t say how much one "Call minute" takes.');

  await page.getByLabel("Text message, each month").fill("4,000");
  await page.getByRole("button", { name: "Show the cost" }).click();
  await expect(best).toContainText("Team costs the least");
  await expect(row(page, "Starter")).toContainText("3,700 over, 37 blocks");
  await expect(row(page, "Starter")).toContainText("$4,788");
  await page.getByLabel("Text message, each month").fill("9,000");
  await page.getByLabel("Call minute, each month").fill("");
  await page.keyboard.press("Enter");
  await expect(row(page, "Team")).toContainText("It sells no extra use.");
});

test("a number it can't read is refused at its field, and the old cost goes away", async ({ page, api }) => {
  await api(answers());
  await page.goto(PATH);
  const text = page.getByLabel("Text message, each month");
  await page.getByRole("button", { name: "Show the cost" }).click();
  await expect(page.getByText("Enter how much of at least one kind of work.")).toBeVisible();
  await text.fill("100");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("table")).toBeVisible();
  await text.fill("12k");
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter a whole number, such as 1,200.").last()).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("the owner can say that customers may see it, but not a plan that is internal", async ({ page, api }) => {
  const server = await api(answers({}, { shareCalculator: () => { server.now(answers({ shared: true })); return { ok: true as const }; } }));
  await page.goto(PATH);
  await page.getByRole("switch", { name: "It may be shown to customers" }).click();
  await expect(page.getByText("because 1 plan here is marked internal")).toBeVisible();
  await expect(page.getByText("Internal: for your team only")).toBeVisible();
  server.now(answers({ shared: true, plans: BODY.plans.slice(0, 2) }));
  await page.reload();
  await expect(page.getByText("May be shown to customers", { exact: true })).toBeVisible();
  server.now(answers({ canEdit: false }, { session: reader }));
  await page.reload();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Starter" })).toHaveCount(0);
});

test("a plan by use is typed into fields of its own", async ({ page, api }) => {
  const brain = { today: "2027-03-01", canEdit: true, facts: [], more: false, drafts: [], questions: [], documents: [], people: [] };
  const server = await api({ session: owner, module: homePage({ module: about, sample: false, asOf: null, body: brain }), saveFact: { id: "n" } });
  await page.goto("/m/brain?add=price");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Short name").fill("Team");
  await dialog.getByLabel("The fact, in a sentence").fill("The Team plan is $99 a month with 1,000 credits.");
  await dialog.getByLabel("How it is priced").selectOption("use");
  await dialog.getByLabel("Name of the plan").fill("Team");
  await dialog.getByLabel("Price, in USD").fill("99");
  await dialog.getByLabel("Use is counted in").fill("credits");
  await dialog.getByLabel("How many are included each month").fill("a lot");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByLabel("How many are included each month")).toBeFocused();
  await dialog.getByLabel("How many are included each month").fill("1,000");
  await dialog.getByLabel("What one piece of work takes").fill("Call minute = 10");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(server.last("saveFact").body).toMatchObject({ key: "price.team", value: { sold_by: "use", plan: "Team", cents_per_month: 9900, unit: "credits", units_included: 1000, work: ["Call minute"], weights: [10] } });
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
test("looks and reads right", async ({ page, api }) => {
  await api(answers());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(PATH);
  await page.getByLabel("Text message, each month").fill("4,000");
  await page.keyboard.press("Enter");
  await page.getByRole("table").waitFor();
  const check = async (how: string) => {
    const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), how).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/calculator-${how}.png`, fullPage: true });
  };
  await check("light");
  await dark(page);
  await check("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await check("phone");
  await page.setViewportSize({ width: 320, height: 640 });
  await check("narrow");
});
