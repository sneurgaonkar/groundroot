// Keep current: suggestions with old and new side by side, and what a person can do with them.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { KeepCurrent } from "../../src/modules/brain/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, REFUSED, test } from "./mock.ts";

const about: Returns<"module">["module"] = {
  name: "brain", title: "Brain", description: "Your approved company facts.", menu: { group: "main", note: "Your approved facts" }, release: 1, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [],
  pages: [{ name: "keep-current", title: "Keep current", section: "Playbook", description: "What may have to change in the Brain.", needs: [], reads: [], dataReady: true }],
};
const [home, review] = OWNER.modules;
const owner = { ...OWNER, modules: [home!, about, review!] };
type Suggestion = KeepCurrent["suggestions"][number];
type Fact = NonNullable<Suggestion["now"]>;
const at = (day: string) => `${day}T14:05:00.000Z`;
const fact = (key: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id: `f-${key}`, key, type: key.split(".")[0] as Fact["type"], statement, value: null, status: "approved", owner: { id: "u1", name: "Maya Ortiz" }, reviewBy: "2027-07-01", approvedAt: at("2027-01-05"), approvedByName: "Maya Ortiz",
  createdAt: at("2027-01-04"), questioned: false, audience: "public", sayLine: null, confirmedAt: null, newest: `f-${key}`, sources: [], ...more,
});
const SPANISH = fact("feature.spanish", "Staff can read their texts in Spanish.", { value: { state: "coming", part: "Messages" } });
const PRICE = fact("competitor.pellorota", "Pellorota is $6 per person.", { value: { name: "Pellorota" }, sayLine: "We check licenses. They don't." });
const SUGGESTIONS: Suggestion[] = [
  { id: "c1", kind: "edit", saidBy: "product", now: SPANISH, next: { key: SPANISH.key, type: "feature", statement: SPANISH.statement, value: { state: "live", part: "Messages" } }, details: false, evidence: [{ label: "Your team, on a call with Larkhollow Clinic, Mar 1, 2027", text: "The Spanish texts went live for every clinic this morning.", link: null }] },
  { id: "c2", kind: "edit", saidBy: "customer", now: PRICE, next: { key: PRICE.key, type: "competitor", statement: "Pellorota is $6 per person and can't send texts.", value: PRICE.value }, details: true, evidence: [{ label: "Larkhollow Clinic, Mar 1, 2027", text: "They can't send texts at all.", link: null }] },
  { id: "c3", kind: "new", saidBy: "website", now: null, next: { key: "product.setup_call", type: "product", statement: "Every clinic gets a free setup call.", value: null }, details: false, evidence: [{ label: "https://quillmere.example/new", text: "Every clinic gets a free setup call", link: "https://quillmere.example/new" }] },
  { id: "c4", kind: "retire", saidBy: "product", now: fact("feature.repeating_patterns", "A schedule can repeat.", { value: { state: "planned" } }), next: { key: "feature.repeating_patterns", type: "feature", statement: "A schedule can repeat.", value: { state: "planned" } }, details: false, evidence: [{ label: "Your team, Mar 1, 2027", text: "We dropped the repeating patterns for good.", link: null }] },
];
const FULL: KeepCurrent = {
  page: "keep-current", today: "2027-03-02", lookedAt: at("2027-03-02"), failed: false, suggestions: SUGGESTIONS,
  questions: [{ id: "q1", kind: "current", question: "Your website said something that doesn't fit an approved fact. Which one is right?", askedAt: at("2027-03-02"), facts: ["price.standard"], a: { label: "It stays as it is: The Standard plan is $9 per person.", detail: null, then: "It stays." }, b: { label: "It changed: The Standard plan is $10 per person.", detail: null, then: "It is retired." }, evidence: [{ label: "https://quillmere.example/pricing", text: "\"Standard plan: $10 per person\"" }] }],
  unread: [{ what: "3 calls", why: "This month's AI limit is used up." }],
  passed: [{ id: "f9", key: "feature.payroll", statement: "Hours go to payroll.", since: "2027-03-01" }],
  old: Array.from({ length: 12 }, (_, n) => ({ id: `o${n}`, key: `tone.rule_${n}`, statement: `Rule number ${n}.`, since: "2026-10-01" })),
  people: [{ id: "u1", name: "Maya Ortiz" }],
};
const QUIET: KeepCurrent = { ...FULL, suggestions: [], questions: [], unread: [], passed: [], old: [] };
const pageOf = (body: KeepCurrent) => homePage({ module: about, page: about.pages[0], sample: false, asOf: null, body });
const answers = (body = FULL, more: Answers = {}): Answers => ({ session: owner, subPage: pageOf(body), acceptChange: { ok: true }, rejectChange: { ok: true }, confirmFact: { ok: true }, answerDecision: { ok: true }, ...more });
const card = (page: Page, name: string) => page.locator("li.question", { has: page.getByRole("heading", { name }) });
const open = (page: Page) => page.goto("/m/brain/keep-current");

test("loading, an error with another try, a quiet day and a look that failed", async ({ page, api }) => {
  const server = await api(answers(FULL, { subPage: NEVER }));
  await open(page);
  await expect(page.getByText("Loading Keep current")).toBeAttached();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: pageOf(QUIET) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Nothing is waiting for you.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Suggested changes" })).toHaveCount(0);
  server.now({ subPage: pageOf({ ...QUIET, failed: true, lookedAt: null }) });
  await page.reload();
  await expect(page.getByRole("note")).toContainText("The last look didn't finish.");
});

test("old and new stand side by side, and Approve sends exactly what was shown", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  const one = card(page, "Spanish");
  await expect(one.locator(".choose")).toHaveText([/Now.*Coming/, /Suggested.*Live/]);
  await expect(one.locator("blockquote")).toHaveText("“The Spanish texts went live for every clinic this morning.”");
  await expect(page.getByRole("note")).toContainText("3 calls: This month's AI limit is used up.");
  server.now({ subPage: pageOf({ ...FULL, suggestions: SUGGESTIONS.slice(1) }) });
  await page.getByRole("button", { name: "Approve: Spanish" }).press("Enter");
  await expect(page.locator(".said")).toHaveText("Approved: Spanish.");
  expect(server.last("acceptChange")).toMatchObject({ params: { id: "c1" }, body: { fact: { key: "feature.spanish", value: { state: "live", part: "Messages" }, ownerId: "u1", basedOn: "f-feature.spanish", seen: "f-feature.spanish", approve: true } } });
  await expect(one).toHaveCount(0);
  await page.getByRole("button", { name: "Approve: Repeating patterns" }).click();
  await expect(page.locator(".said")).toHaveText("Retired: Repeating patterns.");
  expect(server.last("acceptChange")).toMatchObject({ params: { id: "c4" }, body: { fact: null } });
});

test("where other words may be out of date, it opens the form first", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  await expect(page.getByRole("button", { name: "Approve: Pellorota" })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit: Pellorota" }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("The fact, in a sentence")).toHaveValue("Pellorota is $6 per person and can't send texts.");
  await expect(form.getByLabel("The line to say (optional)")).toHaveValue("We check licenses. They don't.");
  await form.getByLabel("The line to say (optional)").fill("We check licenses, and we text.");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".said")).toContainText("Saved as a draft: Pellorota.");
  expect(server.last("acceptChange")).toMatchObject({ params: { id: "c2" }, body: { fact: { statement: "Pellorota is $6 per person and can't send texts.", sayLine: "We check licenses, and we text.", approve: false, basedOn: "f-competitor.pellorota" } } });
});

test("a new fact can be edited too, a refusal says why, and Reject says what stays", async ({ page, api }) => {
  const server = await api(answers(FULL, { acceptChange: REFUSED }));
  await open(page);
  await page.getByRole("button", { name: "Edit: Setup call" }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByRole("heading", { name: "Edit Setup call" })).toBeVisible();
  await expect(form.getByLabel("What it is about")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Approve: Setup call" }).click();
  await expect(card(page, "Setup call").getByRole("alert")).toContainText("Something went wrong on our side.");
  await page.getByRole("button", { name: "Reject: Setup call" }).click();
  await expect(page.locator(".said")).toHaveText("Rejected: Setup call. It isn't suggested again.");
  expect(server.last("rejectChange")).toMatchObject({ params: { id: "c3" } });
});

test("a fact nobody confirmed for a while is still right with one press", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  await expect(page.getByRole("button", { name: /^Still right/ })).toHaveCount(10);
  await page.getByRole("button", { name: "Show 2 more" }).click();
  await page.getByRole("button", { name: "Still right: Rule 11" }).press("Enter");
  await expect(page.locator(".said")).toHaveText("Confirmed today: Rule 11.");
  expect(server.last("confirmFact")).toMatchObject({ params: { id: "o11" } });
  await expect(page.getByText("It was expected on")).toBeVisible();
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
test("looks and reads right", async ({ page, api }) => {
  await api(answers());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await card(page, "Spanish").waitFor();
  const check = async (how: string, shot: () => Promise<unknown>) => {
    await shot();
    const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), how).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/keep-current-${how}.png`, fullPage: true });
  };
  await check("light", () => page.emulateMedia({ colorScheme: "light" }));
  await check("dark", () => page.emulateMedia({ colorScheme: "dark" }));
  await check("phone", () => page.setViewportSize({ width: 390, height: 844 }));
  await check("narrow", () => page.setViewportSize({ width: 320, height: 640 }));
});
