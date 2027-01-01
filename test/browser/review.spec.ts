// The Weekly review: its states, every flow in it, the private page, and how both look and read.
import { LEADS_GOAL, REVENUE_GOAL, VISITS_GOAL } from "./target-answers.ts";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/weekly-review/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, READER, Refusal, REFUSED, reviewModule, test, TOKEN, VISITOR } from "./mock.ts";
import { dark } from "./looks.ts";

type Review = NonNullable<Body["review"]>;
type Finding = Review["findings"][number];
const about = { ...reviewModule, enabled: true, dataReady: true };
const [home] = OWNER.modules;
const owner = { ...OWNER, modules: [home!, about] }, reader = { ...READER, modules: [home!, about] };
const t = (text: string) => ({ kind: "text" as const, text });
const n = (text: string) => ({ kind: "number" as const, text });
const row = (label: string, value: string, usual: string | null, difference: string | null) => ({ label, value, usual, difference });

const LEADS: Finding = {
  id: "f-leads", kind: "move", title: "New leads", direction: "down", number: "21", usual: "35.5", before: "35", change: "14.5 (41%) below",
  text: [t("New leads came in at "), n("21"), t(", "), n("14.5"), t(" below the usual "), n("35.5"), t(".")],
  next: [t("Decide whether this should stay as it is: "), { kind: "change", text: "\"LinkedIn: clinic managers\" was paused because the card on file expired (Monday, January 25)" }, t(".")],
  where: null, splits: [{ by: "channel", rows: [row("LinkedIn", "1", "15.2", "-14.2"), row("Organic search", "20", "20.3", "-0.3")], total: row("All", "21", "35.5", "-14.5") }],
  reasons: [
    { id: "r-shown", grade: "shown", text: "Most of the drop came from LinkedIn.", verdict: null, quotes: [], hidden: 0 },
    { id: "r-time", grade: "same_time", text: "\"LinkedIn: clinic managers\" was paused because the card on file expired (Monday, January 25). That may be related.", verdict: null, quotes: [], hidden: 0 },
  ], unknown: null,
};
const PUSHED: Finding = {
  id: "f-pushed", kind: "move", title: "Value of pushed deals", direction: "up", number: "$160,000", usual: "$19,400", before: "$17,100", change: "$140,600 (725%) above",
  text: [t("Value of pushed deals came in at "), n("$160,000"), t(".")], next: [t("Decide when to go back to these customers.")], where: null,
  splits: [{ by: "deal", rows: [row("Ashkowick Family Clinic: all sites", "$72,000", null, null), row("Ruskvingrove Pediatrics: all sites", "$88,000", null, null)], total: row("All", "$160,000", null, null) }],
  reasons: [{ id: "r-said", grade: "said", text: "2 of the 3 companies behind this mentioned timing.", verdict: null, hidden: 1, quotes: [{ company: "Ruskvingrove Pediatrics", text: "Budgets open in April, so that's the earliest we can start.", on: "2027-02-04" }] }], unknown: null,
};
const KEY: Finding = { ...LEADS, id: "f-key", title: "Key actions", direction: "up", number: "50", splits: [], reasons: [], where: "The rise is spread over several channels. No channel makes up most of it.", unknown: "We don't know why yet.", next: [t("Try the main forms on the website.")] };
const TOKENS = [{ token: "{21}", id: "f1", label: "New leads this week" }, { token: "{21, 2}", id: "f9", label: "Key actions this week" }, { token: "{14.5}", id: "f2", label: "New leads: how far below the usual level" }];
const words = (text: string) => ({ text, tokens: TOKENS });
const WORK: NonNullable<Review["work"]> = {
  rev: 3, written: "ai", writtenNote: null, approvedBy: null, summary: words("New leads came in at {21}, {14.5} below usual."),
  findings: Object.fromEntries([LEADS, PUSHED, KEY].map(({ id }) => [id, { text: words("New leads came in at {21}, {14.5} below usual."), next: words("Decide what to do.") }])),
  slack: null, links: [], other: null,
};
const DRAFT: Review = {
  id: "r1", status: "draft", version: 1, week: { from: "2027-02-22", to: "2027-02-28", label: "Feb 22 to Feb 28, 2027" }, sample: true, madeAt: "2027-03-01T11:02:00.000Z", approvedAt: null,
  notes: ["Not final: HubSpot sent its data late."], targets: [LEADS_GOAL, REVENUE_GOAL, VISITS_GOAL], summary: [t("New leads came in at "), n("21"), t(", "), n("14.5"), t(" below usual.")], findings: [LEADS, PUSHED, KEY], work: WORK,
};
const APPROVED: Review = { ...DRAFT, status: "approved", approvedAt: "2027-03-01T14:00:00.000Z", work: { ...WORK, approvedBy: "Maya Ortiz", slack: { state: "failed", what: "Slack didn't take it. The review is approved all the same.", canSend: true }, links: [{ id: "k1", createdAt: "2027-03-01T14:10:00.000Z", expiresAt: "2027-03-15T14:10:00.000Z", showNames: false }] } };
const FULL: Body = {
  canEdit: true, isOwner: true, review: DRAFT, newest: true, others: [{ id: "r0", label: "Feb 15 to Feb 21, 2027", status: "approved", version: 2 }],
  work: {
    making: { running: false, error: null }, ai: "on", weeks: [{ from: "2027-02-22", label: "Feb 22 to Feb 28, 2027", has: "draft" }, { from: "2027-02-15", label: "Feb 15 to Feb 21, 2027", has: "approved" }, { from: "2027-02-08", label: "Feb 8 to Feb 14, 2027", has: null }],
    questions: [{ id: "q1", question: "Should the price page show prices per clinic or per person?" }], moreQuestions: true, slack: { on: true, connected: true },
  },
};
const MINE = FULL.work!;
const NONE: Body = { ...FULL, review: null, others: [], work: { ...MINE, questions: [], weeks: MINE.weeks.map((week) => ({ ...week, has: null })) } };
const FOR_READER: Body = { canEdit: false, isOwner: false, review: { ...APPROVED, work: null }, newest: true, others: [], work: null };
const SHARED: Returns<"sharedReview"> = {
  workspaceName: "Harbor Lane Software", week: DRAFT.week.label, approvedOn: "2027-03-01", expiresAt: "2027-03-15T14:10:00.000Z", namesHidden: true, notes: DRAFT.notes, summary: DRAFT.summary, targets: DRAFT.targets,
  findings: [LEADS, { ...PUSHED, splits: [{ ...PUSHED.splits[0]!, rows: [row("Deal 1", "$72,000", null, null), row("Deal 2", "$88,000", null, null)] }], reasons: [{ ...PUSHED.reasons[0]!, quotes: [{ company: "Customer 1", text: "Budgets open in April.", on: "2027-02-04" }] }] }].map(({ id: _, ...finding }) => finding),
};
const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, body, ...more });
const ok = { ok: true } as const;
const answers = (body: Body = FULL, more: Answers = {}): Answers => ({
  session: owner, module: pageOf(body), makeReview: ok, editReview: ok, removeFinding: ok, judgeReason: ok, approveReview: { ok: true, slack: "sent" }, correctReview: { id: "r2" }, sendReview: { ok: true, slack: "sent" },
  reviewToSlack: ok, endReviewLink: ok, shareReview: { url: `/shared#${TOKEN}`, expiresAt: "2027-03-15T14:10:00.000Z" }, sharedReview: SHARED, ...more,
});
const press = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true }).click();
const dialog = (page: Page) => page.getByRole("dialog");
const said = (page: Page) => page.locator(".said");
const open = async (page: Page, query = "") => { await page.goto(`/m/weekly-review${query}`); await expect(page.locator(".skeleton")).toHaveCount(0); };

test("loading, an error with another try, late data and no review yet each say what to do", async ({ page, api }) => {
  const server = await api(answers(FULL, { module: NEVER }));
  await page.goto("/m/weekly-review");
  await expect(page.getByText("Loading Weekly review")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: pageOf(NONE, { state: "late" }) });
  await press(page, "Try again");
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "No review yet" })).toBeVisible();
  server.now({ module: pageOf({ ...NONE, work: { ...NONE.work!, making: { running: true, error: null } } }) });
  await press(page, "Make last week's review now");
  await expect(page.getByRole("status").filter({ hasText: "A review is being made" })).toBeVisible();
  expect(server.last("makeReview").body).toEqual({ week: "2027-02-22", replace: false });
  // It shows up by itself.
  server.now({ module: pageOf(FULL) });
  await expect(page.getByRole("heading", { name: "Feb 22 to Feb 28, 2027" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("A review is being made")).toHaveCount(0);
});

test("a try that failed says so, and the AI being off is said without blocking anything", async ({ page, api }) => {
  await api(answers({ ...FULL, work: { ...MINE, ai: "off", making: { running: false, error: { what: "The last review couldn't be finished.", next: "Make it again." } } } }));
  await open(page);
  await expect(page.getByText("The last review couldn't be finished.")).toBeVisible();
  await expect(page.getByText("The AI is off. Reviews are complete without it, only plainer.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
});

test("a finding shows its number, where it sits, how sure each reason is, quotes and what to decide", async ({ page, api }) => {
  await api(answers());
  await open(page);
  const [leads, pushed, key] = [0, 1, 2].map((i) => page.locator(".finding").nth(i)) as [Locator, Locator, Locator];
  await expect(leads).toContainText("14.5 (41%) below usual · usually 35.5 · 35 the week before");
  await expect(leads).toContainText("Shown in the numbers");
  await expect(leads).toContainText("Happened at the same time");
  await expect(leads.locator(".decide")).toContainText("was paused because the card on file expired");
  await leads.locator("summary").press("Enter");
  await expect(leads.getByRole("row", { name: "All 21 35.5 -14.5" })).toBeVisible();
  await expect(pushed).toContainText("Customers said it");
  await expect(pushed.locator("blockquote")).toHaveText("Budgets open in April, so that's the earliest we can start.");
  await expect(pushed).toContainText("Ruskvingrove Pediatrics, Feb 4, 2027");
  await expect(pushed).toContainText("1 quote not shown here");
  await expect(key).toContainText("We don't know why yet.");
  await expect(page.getByText("Not final: HubSpot sent its data late.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Answer these and more in Brain" })).toHaveAttribute("href", "/m/brain");
});

test("after saving, the window stays until the new version is here, so that approving at once names that one", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  await press(page, "Edit the wording of New leads");
  server.now({ module: NEVER });
  await press(dialog(page), "Save");
  await expect(said(page)).toHaveText("Your wording is saved.");
  await expect(dialog(page)).toBeVisible();
  expect(server.last("editReview").body).toMatchObject({ rev: 3 });
});

test("wording is edited around numbers that stay placeholders, and a refusal marks the field", async ({ page, api }) => {
  const server = await api(answers(FULL, { editReview: new Refusal(400, "review_text", "That wording can't be saved.", "Look at the marked field and try again.", { text: "Use the number from the list." }) }));
  await open(page);
  await press(page, "Edit the wording of New leads");
  const box = dialog(page).getByLabel("What happened");
  await expect(box).toHaveValue("New leads came in at {21}, {14.5} below usual.");
  await box.fill("Only {21} new leads, next to {21, 2} key actions.");
  await press(dialog(page), "Save");
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await expect(box).toHaveValue("Only {21} new leads, next to {21, 2} key actions.");
  server.now({ editReview: ok });
  await press(dialog(page), "Save");
  await expect(said(page)).toHaveText("Your wording is saved.");
  expect(server.last("editReview")).toMatchObject({ params: { id: "r1" }, body: { rev: 3, finding: "f-leads", text: "Only {{f1}} new leads, next to {{f9}} key actions.", next: "Decide what to do." } });
  await press(page, "Edit the summary");
  await dialog(page).getByLabel("Summary").fill("Leads fell to {21}.");
  await press(dialog(page), "Save");
  await expect(dialog(page)).toHaveCount(0);
  expect(server.last("editReview").body).toEqual({ rev: 3, finding: null, text: "Leads fell to {{f1}}.", next: null });
});

test("reasons are marked, a finding is taken out only after asking, and all of it by keyboard", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  const reason = page.getByRole("group", { name: /That may be related/ });
  await reason.getByRole("button", { name: "That's wrong" }).press("Enter");
  await expect(said(page)).toHaveText("Marked as wrong.");
  expect(server.last("judgeReason")).toMatchObject({ params: { id: "r1", reason: "r-time" }, body: { rev: 3, verdict: "wrong" } });
  const wrong = { ...LEADS, reasons: LEADS.reasons.map((one) => ({ ...one, verdict: "wrong" as const })) };
  server.now({ module: pageOf({ ...FULL, review: { ...DRAFT, findings: [wrong] } }) });
  await page.reload();
  await expect(reason.getByRole("button", { name: "Marked wrong" })).toHaveAttribute("aria-pressed", "true");
  await reason.getByRole("button", { name: "Marked wrong" }).press("Space");
  await expect(said(page)).toHaveText("The mark is gone.");
  expect(server.last("judgeReason").body).toEqual({ rev: 3, verdict: null });
  await page.getByRole("button", { name: "Take it out: New leads" }).press("Enter");
  expect(server.sent.some((item) => item.key === "removeFinding")).toBe(false);
  await dialog(page).getByRole("button", { name: "Take it out" }).press("Enter");
  await expect(said(page)).toHaveText("That finding is out of this review.");
  expect(server.last("removeFinding")).toMatchObject({ params: { id: "r1", finding: "f-leads" }, body: { rev: 3 } });
});

test("approving asks first, tells about Slack, and then offers a correction and no more edits", async ({ page, api }) => {
  const server = await api(answers(FULL, { approveReview: { ok: true, slack: "failed" } }));
  await open(page);
  await press(page, "Approve");
  await expect(dialog(page)).toContainText("A short version without customer names goes to Slack.");
  server.now({ module: pageOf({ ...FULL, review: APPROVED }) });
  await press(dialog(page), "Approve");
  await expect(said(page)).toHaveText("The review is approved. Slack didn't take it. See why below.");
  expect(server.last("approveReview")).toMatchObject({ params: { id: "r1" }, body: { rev: 3 } });
  await expect(page.getByRole("button", { name: /Edit|Take it out|That's/ })).toHaveCount(0);
  await expect(page.getByText("Slack didn't take it. The review is")).toBeVisible();
  const asked = () => server.sent.filter((item) => item.key === "module").length;
  const before = asked();
  const reread = page.waitForResponse((response) => response.url().includes("/api/modules/weekly-review"));
  await press(page, "Send it to Slack");
  await expect(said(page)).toHaveText("The short version was sent to Slack.");
  // The page asks for itself again. Another answer before that one is here would take the button away.
  await expect.poll(asked).toBeGreaterThan(before);
  await reread;
  server.now({ module: pageOf({ ...FULL, review: { ...DRAFT, id: "r2", version: 2, work: { ...WORK, other: { id: "r1", status: "approved" } } } }) });
  await press(page, "Correct it");
  await expect(page).toHaveURL(/review=r2$/);
  await expect(page.getByText("Others still see the approved version.")).toBeVisible();
  await expect(page.getByText("Version 2").first()).toBeVisible();
});

test("a private link hides names unless an owner says otherwise, is shown once, and can be ended", async ({ page, api }) => {
  const server = await api(answers({ ...FULL, review: APPROVED }));
  await open(page);
  await press(page, "Make a private link");
  await expect(dialog(page).getByLabel("Show customer names")).not.toBeChecked();
  await press(dialog(page), "Make the link");
  await expect(dialog(page).getByLabel("Private link")).toHaveValue(new RegExp(`/shared#${TOKEN}$`));
  expect(server.last("shareReview")).toMatchObject({ params: { id: "r1" }, body: { showNames: false } });
  await press(dialog(page), "Done");
  await press(page, "End it: the link made on Mar 1, 2027");
  await press(dialog(page), "End it");
  await expect(said(page)).toHaveText("That link no longer opens.");
  expect(server.last("endReviewLink").params).toEqual({ id: "k1" });
  server.now({ module: pageOf({ ...FULL, isOwner: false, review: APPROVED }) });
  await page.reload();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await press(page, "Make a private link");
  await expect(dialog(page)).toContainText("Only an owner can make a link that shows them.");
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(0);
});

test("another week can be made, a draft is replaced only after asking, and Slack has a switch", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  const week = page.getByLabel("Week", { exact: true });
  await press(page, "Make this review");
  await expect(dialog(page)).toContainText("The draft of Feb 22 to Feb 28, 2027 is replaced");
  expect(server.sent.some((item) => item.key === "makeReview")).toBe(false);
  await press(dialog(page), "Make it again");
  await expect(page).toHaveURL(/week=2027-02-22$/);
  expect(server.last("makeReview").body).toEqual({ week: "2027-02-22", replace: true });
  await week.selectOption({ label: "Feb 8 to Feb 14, 2027" });
  await press(page, "Make this review");
  await expect(page).toHaveURL(/week=2027-02-08$/);
  expect(server.last("makeReview").body).toEqual({ week: "2027-02-08", replace: false });
  await page.getByRole("switch", { name: "Send approved reviews to Slack" }).click();
  await expect(said(page)).toHaveText("Reviews no longer go to Slack.");
  expect(server.last("reviewToSlack").body).toEqual({ on: false });
});

test("a change that is saved while the page can't be read again says that the page is old", async ({ page, api }) => {
  const server = await api(answers());
  await open(page);
  server.now({ module: REFUSED });
  await page.getByRole("button", { name: "That's right" }).first().click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  server.now({ module: pageOf({ ...FULL, review: APPROVED }) });
  await press(page, "Try again");
  await expect(page.getByText("This may be out of date.")).toHaveCount(0);
});

test("a reader reads the approved review and finds nothing to change", async ({ page, api }) => {
  const server = await api(answers(FOR_READER, { session: reader }));
  await open(page);
  await expect(page.getByRole("heading", { name: "New leads" })).toBeVisible();
  await expect(page.locator("main button")).toHaveCount(0);
  server.now({ module: pageOf({ ...FOR_READER, review: null }) });
  await page.reload();
  await expect(page.getByText("as soon as an owner or editor has approved it")).toBeVisible();
  await expect(page.locator("main button")).toHaveCount(0);
});

test("home leads to the review that waits", async ({ page, api }) => {
  await api(answers(FULL, { module: ({ params }) => (params.name === "home" ? homePage() : pageOf(FULL)) }));
  await page.goto("/");
  await page.getByRole("link", { name: "The weekly review of Feb 22, 2027 to Feb 28, 2027 is ready to check" }).click();
  await expect(page).toHaveURL(/\/m\/weekly-review\?review=r1$/);
});

test("a private link opens without an account, leaves the address bar, and asks search engines to stay away", async ({ page, api, request }) => {
  const server = await api(answers(FULL, { session: VISITOR }));
  await page.goto(`/shared#${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Harbor Lane Software: weekly review" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  expect(server.last("sharedReview").body).toEqual({ token: TOKEN });
  expect([...new Set(server.sent.map((item) => item.key))].sort()).toEqual(["session", "sharedReview"]);
  await expect(page.getByText("Customer names are hidden.")).toBeVisible();
  await expect(page.getByText("Customer 1, Feb 4, 2027")).toBeVisible();
  await expect(page.locator("main button, main a")).toHaveCount(0);
  const headers = (await request.get("/shared")).headers();
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect((await request.get("/people")).headers()["x-robots-tag"]).toBeUndefined();

  server.now({ sharedReview: new Refusal(404, "review_link_gone", "This link doesn't work anymore.", "Ask whoever sent it for a new one.") });
  await page.goto("/sign-in");
  await page.goto(`/shared#${TOKEN}`);
  await expect(page.getByRole("alert")).toContainText("This link doesn't work anymore.");
  await page.goto("/sign-in");
  await page.goto("/shared#half");
  await expect(page.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
});

// --- How it looks and reads ---

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, path: string, answers: Answers, act?: (page: Page) => Promise<void>][] = [
  ["a draft", "/m/weekly-review", answers(), async (page) => { for (const item of await page.locator("summary").all()) await item.click(); }],
  ["an approved review", "/m/weekly-review", answers({ ...FULL, review: APPROVED })],
  ["no review yet", "/m/weekly-review", answers(NONE)],
  ["editing", "/m/weekly-review", answers(), async (page) => { await press(page, "Edit the wording of New leads"); await dialog(page).locator("summary").click(); }],
  ["making a link", "/m/weekly-review", answers({ ...FULL, review: APPROVED }), (page) => press(page, "Make a private link")],
  ["the private page", `/shared#${TOKEN}`, answers(FULL, { session: VISITOR })],
];
for (const [name, path, given, act] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(given);
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".skeleton")).toHaveCount(0);
    await act?.(page);
    const shot = async (how: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replaceAll(" ", "-")}-${how}.png`, fullPage: true }); };
    const check = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      await shot(how);
    };
    await check("light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("the targets stand in the review, and behind a private link they lead nowhere", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/weekly-review");
  const goals = page.getByRole("region", { name: "Targets" });
  await expect(goals.getByRole("listitem").filter({ hasText: "New leads" })).toContainText("372 so far, 62% of the goal of 600, with 70% of the quarter gone.");
  await expect(goals.getByRole("listitem").filter({ hasText: "Website visits" })).toContainText("We don't know yet how much of it is there.");
  await page.goto(`/shared#${TOKEN}`);
  await expect(goals).toContainText("62% of the goal of 600");
  await expect(goals.getByRole("link")).toHaveCount(0);
});
