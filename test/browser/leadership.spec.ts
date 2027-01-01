// The Leadership summary: its states, every flow in it, the private page, paper, and how all of it looks and reads.
import { LEADS_GOAL, REVENUE_GOAL, VISITS_GOAL } from "./target-answers.ts";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/leadership-summary/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, Refusal, REFUSED, reviewModule, test, TOKEN, VISITOR } from "./mock.ts";
import { dark } from "./looks.ts";

type Summary = NonNullable<Body["summary"]>;
const about = { ...reviewModule, name: "leadership-summary", title: "Leadership summary", description: "One page a month for leaders and the board.", roles: ["owner" as const], enabled: true, dataReady: true };
const session = { ...OWNER, modules: [OWNER.modules[0]!, about] };
const t = (text: string) => ({ kind: "text" as const, text, to: null }), n = (text: string, to: string | null) => ({ kind: "number" as const, text, to });
const FUNNEL = "/m/reports/funnel", PIPELINE = "/m/reports/pipeline", PAID = "/m/reports/paid";
const SECTIONS: Summary["sections"] = [
  { id: "stands", title: "Where things stand", lines: [[t("Companies that became a lead: "), n("48", FUNNEL), t(", against "), n("41", FUNNEL), t(" before.")], [t("Open pipeline: "), n("$1,204,000", PIPELINE), t(".")]] },
  { id: "moved", title: "What moved", lines: [[t("Value of pushed deals: "), n("$160,000", PIPELINE), t(", above the usual level.")], [t("New leads, "), n("Feb 1 to Feb 7, 2027", "/m/weekly-review?review=r1"), t(": "), n("21", "/m/weekly-review?review=r1"), t(".")]] },
  { id: "working", title: "What's working", lines: [[t("The campaign with the most leads from ads: "), n("LinkedIn: clinic managers", PAID), t(", with "), n("31", PAID), t(".")]] },
  { id: "next", title: "What's next", lines: [[t("Decide when to go back to these customers.")]] },
  { id: "needed", title: "What's needed", lines: [] },
];
const DRAFT: Summary = {
  id: "s1", status: "draft", version: 1, rev: 2, sample: false, targets: [LEADS_GOAL, REVENUE_GOAL, VISITS_GOAL], month: "March 2027", period: { from: "2027-02-01", to: "2027-02-28" }, notes: ["Paid media: part of the data was late when the numbers were taken."], sections: SECTIONS,
  numbers: [
    { report: "Funnel", title: "Became a lead", value: "48", before: "41", say: "Close to the usual 46.", to: FUNNEL },
    { report: "Pipeline", title: "Open pipeline", value: "$1,204,000", before: null, say: "Too early to tell. There is no usual level yet.", to: PIPELINE },
    { report: "Paid media", title: "Cost per lead", value: "$212", before: "$240", say: "About 12% below the usual $241.", to: PAID },
  ],
  frozenAt: "2027-03-01T11:30:00.000Z", approvedAt: null, approvedBy: null, writtenNote: null,
  edit: { texts: { stands: "Companies that became a lead: {48}, against {41} before.\nOpen pipeline: {$1,204,000}.", moved: "Value of pushed deals: {$160,000}.", working: "", next: "Decide when to go back to these customers.", needed: "" }, tokens: [{ token: "{48}", id: "f1", label: "Companies that became a lead" }, { token: "{41}", id: "f2", label: "Companies that became a lead, before" }, { token: "{$1,204,000}", id: "f3", label: "Open pipeline" }] },
  links: [], other: null,
};
const NEEDED = SECTIONS.map((one) => (one.id === "needed" ? { ...one, lines: [[t("A yes or no on the trade show.")]] } : one));
const APPROVED: Summary = { ...DRAFT, status: "approved", sections: NEEDED, approvedAt: "2027-03-01T14:10:00.000Z", approvedBy: "Maya Ortiz", links: [{ id: "k1", createdAt: "2027-03-01T14:10:00.000Z", expiresAt: "2027-03-15T14:10:00.000Z", showNames: false }] };
const FULL: Body = { summary: DRAFT, newest: true, making: { running: false, error: null }, ai: "on", month: { label: "March 2027", has: "draft" }, others: [{ id: "s0", label: "February 2027", status: "approved", version: 2 }] };
const NONE: Body = { ...FULL, summary: null, month: { label: "March 2027", has: null }, others: [] };
const DONE: Body = { ...FULL, summary: APPROVED, month: { label: "March 2027", has: "approved" } };
const plain = (sections: Summary["sections"]) => sections.map((one) => ({ ...one, lines: one.lines.map((line) => line.map((piece) => ({ ...piece, to: null }))) }));
const SHARED: Returns<"sharedSummary"> = { workspaceName: "Harbor Lane Software", month: "March 2027", period: DRAFT.period, targets: DRAFT.targets, notes: [], sections: plain(NEEDED), numbers: DRAFT.numbers.map((one) => ({ ...one, to: null })), frozenOn: "2027-03-01", approvedOn: "2027-03-01", expiresAt: "2027-03-15T14:10:00.000Z", namesHidden: true, sample: false };

const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, body, ...more });
const ok = { ok: true } as const;
const answers = (body: Body = FULL, more: Answers = {}): Answers => ({ session, module: pageOf(body), makeSummary: ok, editSummary: ok, approveSummary: ok, correctSummary: { id: "s2" }, endSummaryLink: ok, shareSummary: { url: `/shared-summary#${TOKEN}`, expiresAt: "2027-03-15T14:10:00.000Z" }, sharedSummary: SHARED, ...more });
const dialog = (page: Page) => page.getByRole("dialog");
const press = (within: Pick<Page, "getByRole">, name: string) => within.getByRole("button", { name, exact: true }).click();
const said = (page: Page) => page.locator(".said");
const PAGE = "/m/leadership-summary";
const open = async (page: Page) => { await page.goto(PAGE); await expect(page.locator(".skeleton")).toHaveCount(0); };

test("loading, an error with another try, late data and no summary yet each say what to do", async ({ page, api }) => {
  const server = await api(answers(FULL, { module: NEVER }));
  await page.goto(PAGE);
  await expect(page.getByText("Loading Leadership summary")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: pageOf(NONE, { state: "late" }) });
  await press(page, "Try again");
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "No summary yet" })).toBeVisible();
  server.now({ module: pageOf({ ...NONE, making: { running: true, error: null } }) });
  await press(page, "Make one now");
  await expect(page.getByRole("status").filter({ hasText: "A summary is being made" })).toBeVisible();
  expect(server.last("makeSummary").body).toEqual({ replace: false });
  server.now({ module: pageOf(FULL) });
  await expect(page.getByRole("heading", { name: "March 2027" })).toBeVisible({ timeout: 10_000 }); // By itself.
  server.now({ module: pageOf({ ...FULL, ai: "off", making: { running: false, error: { what: "The last summary couldn't be finished.", next: "Make it again." } } }) });
  await page.reload();
  await expect(page.getByText("The last summary couldn't be finished.")).toBeVisible();
  await expect(page.getByText("The AI is off. Summaries are complete without it, only plainer.")).toBeVisible();
});

test("the five parts are there in their order, it says when it was frozen, and every number opens its report", async ({ page, api }) => {
  await api(answers());
  await open(page);
  const summary = page.getByRole("article");
  await expect(summary.locator("section h3")).toHaveText(["Where things stand", "What moved", "What's working", "What's next", "What's needed", "Targets", "The numbers"]);
  await expect(summary).toContainText("They were frozen on Mar 1, 2027 and don't change anymore.");
  await expect(summary.getByText("Nobody has written this yet.")).toBeVisible();
  await expect(summary.getByRole("link", { name: "48", exact: true })).toHaveAttribute("href", FUNNEL);
  await expect(summary.getByRole("link", { name: "Cost per lead: $212" })).toHaveAttribute("href", PAID);
  await expect(summary.getByRole("link", { name: "21", exact: true })).toHaveAttribute("href", "/m/weekly-review?review=r1");
  await expect(page.getByRole("link", { name: "February 2027" })).toHaveAttribute("href", `${PAGE}?summary=s0`);
});

test("an owner writes the missing part by keyboard, and approving with an empty one says what to do", async ({ page, api }) => {
  const server = await api(answers(FULL, { approveSummary: new Refusal(409, "summary_unfinished", "A part of this summary is still empty.", "Write what's next and what's needed.") }));
  await open(page);
  await press(page, "Approve");
  await press(dialog(page), "Approve");
  await expect(dialog(page).getByRole("alert")).toContainText("A part of this summary is still empty.");
  await press(dialog(page), "Cancel");
  await page.getByRole("button", { name: "Write: What's needed" }).press("Enter");
  const box = dialog(page).getByLabel("Text, one line for each point");
  await box.fill("A yes or no on the trade show.");
  await dialog(page).getByRole("button", { name: "Save" }).press("Enter");
  await expect(said(page)).toHaveText("Your wording is saved.");
  expect(server.last("editSummary")).toMatchObject({ params: { id: "s1" }, body: { rev: 2, section: "needed", text: "A yes or no on the trade show." } });

  server.now({ editSummary: new Refusal(400, "summary_text", "That wording can't be saved.", "Look at the marked field and try again.", { text: "Numbers can't be typed." }) });
  await press(page, "Edit: Where things stand");
  await expect(box).toHaveValue(/\{48\}, against \{41\}/);
  await box.fill("We got {48} new companies, up from {41}.");
  await press(dialog(page), "Save");
  await expect(box).toHaveAttribute("aria-invalid", "true");
  expect(server.last("editSummary").body).toEqual({ rev: 2, section: "stands", text: "We got {{f1}} new companies, up from {{f2}}." });
  await press(dialog(page), "Cancel");
  server.now({ approveSummary: ok, module: pageOf(DONE) });
  await press(page, "Approve");
  await press(dialog(page), "Approve");
  await expect(said(page)).toHaveText("The summary is approved. You can share it now.");
  await expect(page.getByRole("button", { name: /^(?:Edit|Write)/ })).toHaveCount(0);
});

test("after saving, the window stays until the new version is here, so that approving at once names that one", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto(PAGE);
  await press(page, "Write: What's needed");
  await dialog(page).getByLabel("Text, one line for each point").fill("A yes or no on the trade show.");
  server.now({ module: NEVER });
  await press(dialog(page), "Save");
  await expect(said(page)).toHaveText("Your wording is saved.");
  await expect(dialog(page)).toBeVisible();
  expect(server.last("editSummary").body).toMatchObject({ rev: 2 });
});

test("only an approved one can be shared, a link can be ended, and a correction is a new version", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  await expect(page.getByRole("heading", { name: "Private links" })).toHaveCount(0);
  server.now({ module: pageOf(DONE) });
  await page.reload();
  await press(page, "Make a private link");
  await expect(dialog(page).getByLabel("Show customer names")).not.toBeChecked();
  await press(dialog(page), "Make the link");
  await expect(dialog(page).getByLabel("Private link")).toHaveValue(new RegExp(`/shared-summary#${TOKEN}$`));
  expect(server.last("shareSummary")).toMatchObject({ params: { id: "s1" }, body: { showNames: false } });
  await press(dialog(page), "Done");
  await press(page, "End it: the link made on Mar 1, 2027");
  await press(dialog(page), "End it");
  await expect(said(page)).toHaveText("That link no longer opens.");
  expect(server.last("endSummaryLink").params).toEqual({ id: "k1" });
  server.now({ module: pageOf({ ...FULL, summary: { ...DRAFT, id: "s2", version: 2, other: { id: "s1", status: "approved" } } }) });
  await press(page, "Correct it");
  await expect(page).toHaveURL(/summary=s2$/);
  await expect(page.getByText("The approved version still counts.")).toBeVisible();
  await press(page, "Make the one for March 2027 again");
  await expect(dialog(page)).toContainText("The draft of March 2027 is replaced");
  await press(dialog(page), "Make it again");
  expect(server.last("makeSummary").body).toEqual({ replace: true });
});

test("on paper there is the summary and nothing else, in dark ink", async ({ page, api }) => {
  await api(answers());
  await open(page);
  await dark(page);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByText("Harbor Lane Software: leadership summary, March 2027")).toBeVisible();
  await expect(page.getByText("Draft. Nobody has approved this yet.")).toBeVisible();
  await expect(page.getByText("They were frozen on Mar 1, 2027")).toBeVisible();
  for (const gone of [page.locator("button"), page.locator("nav"), page.getByText("Other months")]) for (const one of await gone.all()) await expect(one).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".summary li")!).color)).toBe("rgb(26, 33, 27)");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/summary-print.png`, fullPage: true });
});

test("a private link opens without an account, leaves the address bar, and leads nowhere else", async ({ page, api, request }) => {
  const server = await api(answers(FULL, { session: VISITOR }));
  await page.goto(`/shared-summary#${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Harbor Lane Software: leadership summary", exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  expect(server.last("sharedSummary").body).toEqual({ token: TOKEN });
  expect([...new Set(server.sent.map((item) => item.key))].sort()).toEqual(["session", "sharedSummary"]);
  await expect(page.getByText("Customer names are hidden.")).toBeVisible();
  await expect(page.locator("main a")).toHaveCount(0);
  expect((await request.get("/shared-summary")).headers()["x-robots-tag"]).toContain("noindex");
  server.now({ sharedSummary: new Refusal(404, "summary_link_dead", "This link doesn't work anymore.", "Ask whoever sent it to you for a new one.") });
  await page.goto("/sign-in");
  await page.goto(`/shared-summary#${TOKEN}`);
  await expect(page.getByRole("alert")).toContainText("This link doesn't work anymore.");
});

const looks: [name: string, path: string, answers: Answers, act?: (page: Page) => Promise<void>][] = [
  ["draft", PAGE, answers()], ["approved", PAGE, answers(DONE)], ["none", PAGE, answers(NONE)],
  ["editing", PAGE, answers(), async (page) => { await press(page, "Edit: Where things stand"); await dialog(page).locator("summary").click(); }],
  ["private", `/shared-summary#${TOKEN}`, answers(FULL, { session: VISITOR })],
];
for (const [name, path, given, act] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(given);
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".skeleton")).toHaveCount(0);
    await act?.(page);
    const check = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as ConstructorParameters<typeof AxeBuilder>[0]["page"] }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/summary-${name}-${how}.png`, fullPage: true });
    };
    await check("light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    // The names in the table stay words, not a column of letters.
    for (const cell of await page.locator(".summary tbody th").all()) expect((await cell.boundingBox())!.width).toBeGreaterThan(90);
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("the targets stand in the summary as they were, and behind a private link they lead nowhere", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/leadership-summary");
  const goals = page.getByRole("region", { name: "Targets" });
  await expect(goals).toContainText("As they stood on Feb 28, 2027.");
  await expect(goals).toContainText("372 so far, 62% of the goal of 600, with 70% of the quarter gone.");
  await page.goto(`/shared-summary#${TOKEN}`);
  await expect(goals).toContainText("$198,000 so far, 132% of the goal of $150,000");
  await expect(goals.getByRole("link")).toHaveCount(0);
});
