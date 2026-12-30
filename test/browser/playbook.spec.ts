// The four pages of the Playbook: what they show, what they keep apart, and how they look.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Playbook } from "../../src/modules/brain/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, READER, REFUSED, test } from "./mock.ts";

const PAGES = [["message-guide", "Message guide"], ["product-tour", "Product tour"], ["buyer-questions", "Buyer questions"], ["competitors", "Competitor cards"]] as const;
const about: Returns<"module">["module"] = {
  name: "brain", title: "Brain", description: "Your approved company facts.", menu: { group: "main", note: "Your approved facts" }, release: 1, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [],
  pages: PAGES.map(([name, title]) => ({ name, title, section: "Playbook", description: `What the ${title.toLowerCase()} is for.`, needs: [], reads: [], dataReady: true })),
};
const [home, review] = OWNER.modules;
const owner = { ...OWNER, modules: [home!, about, review!] }, reader = { ...READER, modules: [home!, about] };
type Told = Playbook["facts"][number];
const told = (key: string, statement: string, value: Told["value"] = null, more: Partial<Told> = {}): Told => ({
  id: key, key, type: key.split(".")[0] as Told["type"], statement, value, audience: "public", sayLine: null, confirmedAt: "2027-02-01T14:05:00.000Z", questioned: false, owner: "Maya Ortiz", state: null, disagrees: false, ...more,
});
const BODIES: Record<Playbook["page"], Told[]> = {
  "message-guide": [
    told("company.summary", "Quillmere Shifts sells staff scheduling software to clinics."), told("message_rule.two", "Your own people would often take the shift.", { kind: "story", order: 2 }), told("message_rule.one", "A gap in the schedule closes a room.", { kind: "story", order: 1 }),
    told("message_rule.gap", "Say \"open shift\" for a shift that nobody has.", { kind: "use" }), told("message_rule.resources", "Never call staff \"resources\".", { kind: "avoid", instead: "your people" }),
    told("proof.names", "Two clinics said no to being named.", null, { audience: "internal" }), told("message_rule.hospitals", "Whether we also sell to small hospitals.", { kind: "undecided" }),
  ],
  "product-tour": [
    told("feature.week_view", "Every open shift on one screen.", { state: "live", part: "Schedule", demo: "Open a week with two gaps." }, { state: "live" }),
    told("feature.payroll", "Hours go to payroll without a file.", { state: "coming", part: "Hours and pay", expected: "2027-05-01" }, { state: "coming" }),
    told("feature.block", "A shift can't go to someone whose license ran out.", { state: "live", part: "hours and pay", name: "License block" }, { state: "coming", disagrees: true }),
    told("feature.block_pilot", "It runs at two pilot clinics only.", { state: "coming", part: "Hours and pay", name: "License block" }, { state: "coming", disagrees: true, audience: "internal" }),
  ],
  "buyer-questions": [
    told("buyer_question.no_app", "The app exists for managers.", { question: "Does my team have to install an app?", topic: "Getting started" }, { sayLine: "No. Your staff get their shifts by text message." }),
    told("buyer_question.part_time", "Many buyers dislike this.", { question: "Do we pay the full price for part-time staff?", topic: "Price", open: "Nobody has decided on a lower price." }, { sayLine: "Yes, the price is per person." }),
    told("buyer_question.move", "We did it by hand for a few clinics.", { question: "Can you move our old schedules over?" }),
  ],
  competitors: [
    told("competitor.brindlecrew", "Brindlecrew asks for a three-year contract.", { name: "Brindlecrew", good_at: ["A large calendar view."], our_edge: ["We sign for one year at a time."], not_an_edge: ["Their calendar is as good as ours."] }),
    told("competitor.pellorota", "Pellorota is cheaper.", { name: "Pellorota" }),
  ],
};
const answers = (page: Playbook["page"], facts = BODIES[page], more: Answers = {}): Answers => ({
  session: owner, subPage: homePage({ module: about, page: about.pages.find((one) => one.name === page), sample: false, asOf: null, body: { page, canEdit: true, facts, more: false } satisfies Playbook }), ...more,
});

test("loading, an error with another try, and an empty page each say what to do", async ({ page, api }) => {
  const server = await api(answers("product-tour", undefined, { subPage: NEVER }));
  await page.goto("/m/brain/product-tour");
  await expect(page.getByText("Loading Product tour")).toBeAttached();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now(answers("product-tour", []));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "No features yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a feature" })).toHaveAttribute("href", "/m/brain?add=feature");
});

test("the menu has the four pages under Playbook, and the story is in order", async ({ page, api }) => {
  await api(answers("message-guide"));
  await page.goto("/m/brain/message-guide");
  for (const [, title] of PAGES) await expect(page.getByRole("navigation").getByRole("link", { name: title })).toHaveCount(1);
  await expect(page.locator("#story li .says, section:has(> h2:text-is('Our story, in order')) li .says")).toHaveText(["A gap in the schedule closes a room.", "Your own people would often take the shift."]);
  await expect(page.getByText("Say this instead: your people")).toBeVisible();
  await expect(page.getByText("Internal: for your team only")).toHaveCount(1);
});

test("each part of the product has a tab, and facts that disagree say so once", async ({ page, api }) => {
  await api(answers("product-tour"));
  await page.goto("/m/brain/product-tour");
  const tabs = page.getByRole("navigation", { name: "Part of the product" });
  await expect(tabs.getByRole("link")).toHaveText(["Everything", /^hours and pay$/i, "Schedule"]);
  await tabs.getByRole("link", { name: "Hours and pay" }).press("Enter");
  await expect(page.locator(".fact-name")).toHaveText(["Payroll", "License block"]);
  const block = page.locator(".fact", { hasText: "License block" });
  await expect(block.locator(".tags .tag")).toHaveText(["Coming"]);
  await expect(block).toContainText("the most cautious state shows");
  // A search looks in every tab.
  await page.getByLabel("Find a feature").fill("one screen");
  await expect(page.locator(".fact-name")).toHaveText(["Week view"]);
  await expect(page.getByRole("status").filter({ hasText: "1 match, from every tab" })).toBeVisible();
  await page.getByLabel("Find a feature").fill("zebra");
  await expect(page.getByText("Nothing here has all of these words.")).toBeVisible();
});

test("only the line to say can be copied, and notes stand apart from it", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await api(answers("buyer-questions"));
  await page.goto("/m/brain/buyer-questions?show=price");
  const card = page.locator(".fact");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".team-notes")).toContainText("Many buyers dislike this.");
  await expect(card.locator(".say-line")).not.toContainText("dislike");
  await card.getByRole("button", { name: /^Copy the line to say/ }).click();
  await expect(card.getByRole("status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Yes, the price is per person.");
  await page.getByRole("link", { name: "Everything else" }).click();
  await expect(card).toContainText("There is no line to say yet. Ask Maya Ortiz before you answer.");
});

test("a reader gets no button to add, and a card says what is missing", async ({ page, api }) => {
  await api({ session: reader, subPage: homePage({ module: about, page: about.pages[3], sample: false, asOf: null, body: { page: "competitors", canEdit: false, facts: BODIES.competitors, more: false } satisfies Playbook }) });
  await page.goto("/m/brain/competitors");
  await expect(page.getByRole("link", { name: "Add a competitor" })).toHaveCount(0);
  await page.getByRole("button", { name: "What is missing: Brindlecrew" }).press("Enter");
  await expect(page.getByText("Nobody has written down: where they stop and questions to ask.")).toBeVisible();
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
for (const [name] of PAGES) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers(name));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/m/brain/${name}`);
    await page.locator("main .fact, main .steps").first().waitFor();
    const check = async (how: string, shot: (page: Page) => Promise<unknown>) => {
      await shot(page);
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), how).toBeLessThanOrEqual(0);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: true });
    };
    await check("light", (one) => one.emulateMedia({ colorScheme: "light" }));
    await check("dark", (one) => one.emulateMedia({ colorScheme: "dark" }));
    await check("phone", (one) => one.setViewportSize({ width: 390, height: 844 }));
    await check("narrow", (one) => one.setViewportSize({ width: 320, height: 640 }));
  });
}
