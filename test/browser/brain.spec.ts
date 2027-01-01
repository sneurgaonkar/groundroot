// The Brain page: its states, every flow in it, and how it looks and reads.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/brain/output.ts";
import { type Answers, expect, file, homePage, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";
import { dark } from "./looks.ts";

const at = (day: string) => `${day}T14:05:00.000Z`;
const about: Returns<"module">["module"] = { name: "brain", title: "Brain", description: "Your approved company facts: what you sell, what counts as a lead, what you charge.", menu: { group: "main", note: "Your approved facts" }, release: 1, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [], actions: [], pages: [] };
const [home, review] = OWNER.modules;
const owner = { ...OWNER, modules: [home!, about, review!] }, reader = { ...READER, modules: [home!, about] };
type Fact = Body["facts"][number];
const fact = (key: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id: `f-${key}`, key, type: key.split(".")[0] as Fact["type"], statement, value: null, status: "approved", owner: { id: "u1", name: "Maya Ortiz" }, reviewBy: "2027-07-01",
  approvedAt: at("2027-01-05"), approvedByName: "Maya Ortiz", createdAt: at("2027-01-04"), questioned: false, audience: "public", sayLine: null, confirmedAt: at("2027-01-05"), newest: `f-${key}`,
  sources: [{ kind: "person", label: "Maya Ortiz", link: null, quote: null, seenAt: at("2027-01-04") }], ...more,
});
const LONG = "Quillmere Shifts fills open shifts at outpatient clinics, tells the right people first, and keeps every change where the front desk, the nurses and the payroll team can see it without calling each other.";
const FACTS = [
  fact("company.what_we_do", LONG),
  fact("price.standard", "The Standard plan is $9 per person per month, billed yearly.", { value: { cents_per_person: 900, billing: "yearly", minimum_people: 10 }, questioned: true, reviewBy: "2027-02-01" }),
  fact("definition.lead", "A lead is a new contact in the CRM that nobody imported.", { value: { crm_field: "createdate", leave_out: "imports" } }),
  fact("definition.brand_search_terms", "These words mean that someone searched for us.", { value: { contains: ["quillmere", "quilmere"] } }),
  fact("target.leads", "We aim for 45 new leads each month.", { value: { per_month: 45 } }),
];
const DRAFT = fact("price.standard", "The Standard plan is $11 per person per month, billed yearly.", {
  id: "d1", newest: "d1", status: "draft", approvedAt: null, approvedByName: null, owner: null, reviewBy: null, value: { cents_per_person: 1100 },
  sources: [{ kind: "website", label: "https://quillmere.example/pricing", link: "https://quillmere.example/pricing", quote: "Standard is now $11 per person per month, billed yearly.", seenAt: at("2027-02-26") }],
});
const QUESTION: Body["questions"][number] = {
  id: "q1", kind: "contradiction", question: "Two approved facts give different prices for the same plan. Which one is right?", askedAt: at("2027-02-27"), facts: ["price.standard", "price.group"],
  a: { label: "The Standard plan is $9 per person per month.", detail: "Approved by Maya Ortiz on Jan 5, 2027", then: "The other fact is retired." }, b: { label: "The Standard plan is $12 per person per month.", detail: null, then: "The other fact is retired." },
  evidence: [{ label: "Per person", text: "$9.00 in one, $12.00 in the other" }],
};
const FULL: Body = {
  today: "2027-03-01", canEdit: true, facts: FACTS, more: false, drafts: [DRAFT, fact("tone.short", "We write short emails.", { id: "d2", newest: "d2", status: "draft", approvedAt: null, approvedByName: null })], questions: [QUESTION],
  documents: [{ slug: "messaging-guide", title: "Messaging guide", version: 3, savedAt: at("2027-02-20"), savedByName: "Dev Kowalczyk" }],
  people: [{ id: "u2", name: "Dev Kowalczyk" }, { id: "u1", name: "Maya Ortiz" }],
};
const EMPTY: Body = { ...FULL, facts: [], drafts: [], questions: [], documents: [] };
const DOC: Returns<"document"> = {
  slug: "messaging-guide", title: "Messaging guide", version: 3,
  markdown: "# Who we talk to\n\nClinic managers who **fill shifts by phone**.\n\n## Words we use\n\n- shift, not slot\n- `front desk`, not reception\n\n> We used to call eleven people.\n\n[Our site](https://quillmere.example/) and [a trap](javascript:alert(1)).\n\n<img src=x onerror=alert(1)><script>alert(1)</script>",
  versions: [{ slug: "messaging-guide", title: "Messaging guide", version: 3, savedAt: at("2027-02-20"), savedByName: "Dev Kowalczyk" }, { slug: "messaging-guide", title: "Messaging guide", version: 2, savedAt: at("2027-02-02"), savedByName: "Maya Ortiz" }],
};
const PREVIEW: Returns<"previewImport"> = {
  facts: [
    { path: "facts/price.standard.md", state: "changed", note: "It names an owner who isn't here: Sam Whitlock.", asksApproval: true, now: FACTS[1]!.statement, seen: "d1", file: { key: "price.standard", type: "price", statement: "The Standard plan is $10.", value: { cents: 1000 }, ownerId: null, reviewBy: null } },
    { path: "facts/tone.warm.md", state: "new", note: null, asksApproval: true, now: null, seen: null, file: { key: "tone.warm", type: "tone", statement: "We are warm.", value: null, ownerId: "u2", reviewBy: null } },
    { path: "facts/target.leads.md", state: "same", note: null, asksApproval: true, now: null, seen: null, file: null },
    { path: "facts/broken.md", state: "refused", note: "The file has to start with a line of three dashes, then the details.", asksApproval: false, now: null, seen: null, file: null },
  ],
  documents: [{ path: "documents/faq.md", state: "new", note: null, file: { slug: "faq", title: "FAQ", markdown: "Hello" }, seen: null }],
};
const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, sample: false, asOf: null, body, ...more });
const answers = (body: Body = FULL, more: Answers = {}): Answers => ({
  session: owner, module: pageOf(body), saveFact: { id: "new" }, approveFact: { ok: true }, retireFact: { ok: true }, answerDecision: { ok: true }, document: DOC, saveDocument: { version: 4 }, previewImport: PREVIEW,
  importBrain: { facts: 2, approved: 1, documents: 1 }, factHistory: { versions: [FACTS[1]!, { ...FACTS[1]!, id: "old", status: "retired", statement: "The Standard plan is $7 per person per month.", value: { cents_per_person: 700 }, approvedAt: at("2026-02-01") }] },
  learn: { ai: "on", website: null, run: null }, startLearning: { ok: true }, approveFacts: { approved: 2 },
  exportBrain: file("groundroot-brain.zip", "PK"), ...more,
});
const press = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true }).click();
/** Goes to another part of the Brain by keyboard. */
const part = (page: Page, name: string) => page.getByRole("navigation", { name: "Parts of the Brain" }).getByRole("link", { name: new RegExp(`^${name}`) }).press("Enter");
type Run = NonNullable<Returns<"learn">["run"]>;
const RUNNING: Run = {
  id: "r1", state: "running", startedAt: at("2027-03-01"), finishedAt: null, dropped: 0, problem: null, found: [{ section: "product", drafts: 1 }],
  parts: [
    { part: "website", about: "https://quillmere.example/", state: "reading", read: 12, total: 38, notes: [] }, { part: "docs", about: "https://help.quillmere.example/", state: "waiting", read: 0, total: 0, notes: [] },
    { part: "web", about: "What others say about you and your competitors", state: "waiting", read: 0, total: 0, notes: [] },
  ],
};
const READ: Run = {
  ...RUNNING, state: "done", finishedAt: at("2027-03-01"), dropped: 3, found: [{ section: "product", drafts: 1 }, { section: "gtm", drafts: 1 }],
  parts: [
    { part: "website", about: "https://quillmere.example/", state: "done", read: 38, total: 38, notes: ["12 more pages were left out. Groundroot reads the ones that say most about your product."] },
    { part: "docs", about: "https://help.quillmere.example/", state: "done", read: 9, total: 9, notes: [] },
    { part: "web", about: "What others say about you and your competitors", state: "skipped", read: 0, total: 1, notes: ["Cloudflare didn't search the web, because your account has no AI Gateway credits. To add them, open AI Gateway in Cloudflare and load credits."] },
  ],
};
const dialog = (page: Page) => page.getByRole("dialog");
const said = (page: Page) => page.locator(".said");

test("loading, an error with another try, and an empty brain each say what to do", async ({ page, api }) => {
  const server = await api(answers(FULL, { module: NEVER }));
  await page.goto("/m/brain");
  await expect(page.getByText("Loading Brain")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: pageOf(EMPTY) });
  await press(page, "Try again");
  await expect(page.getByRole("heading", { name: "Build your knowledge base" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export" })).toHaveCount(0);
  await press(page, "Add a fact");
  await expect(dialog(page).getByLabel("The fact, in a sentence")).toBeVisible();
});

test("a reader finds approved facts and documents, and nothing to change", async ({ page, api }) => {
  await api(answers({ ...FULL, canEdit: false, drafts: [], questions: [], people: [] }, { session: reader }));
  await page.goto("/m/brain");
  // Only what there is, and nothing about a setup.
  await expect(page.getByRole("navigation", { name: "Parts of the Brain" }).getByRole("link")).toHaveText(["Overview 1", "Product 1", "How we count 3", "Documents 1"]);
  await expect(page.locator("main button")).toHaveCount(0);
  await part(page, "Product");
  await expect(page.getByText("Being questioned")).toBeVisible();
  await expect(page.getByText("Review due")).toHaveCount(1);
});

test("search finds words, details and types", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/brain");
  const box = page.getByLabel("Find a fact");
  await box.fill("quilmere words");
  await expect(page.getByText("1 fact found")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Brand search words" })).toBeVisible();
  await box.fill("$9.00");
  await expect(page.getByText("1 fact found")).toBeVisible();
  await box.fill("zebra");
  await expect(page.getByText("0 facts found")).toBeVisible();
  // Without a search, the parts are back, each with its count.
  await box.fill("");
  await expect(page.getByRole("navigation", { name: "Parts of the Brain" }).getByRole("link")).toHaveText(["Overview 1", "Product 1 1 new", "Features", "FAQ", "Sales enablement", "Competitors", "Go-to-market 1 new", "How we count 3", "Documents 1"]);
  await part(page, "How we count");
  await expect(page.getByText("nobody imported")).toBeVisible();
  await expect(page).toHaveURL(/section=counting/);
});

test("a link to a fact goes straight to it, and one to a missing fact offers to add it", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/brain?fact=definition.lead");
  await expect(page.locator(".marked")).toBeFocused();
  await expect(page.locator(".marked")).toContainText("nobody imported");
  await page.goto("/m/brain?fact=definition.won");
  await expect(page.getByRole("note")).toContainText("no approved fact called “Won deal”");
  await press(page, "Add it");
  await expect(dialog(page).getByLabel("What it defines")).toHaveValue("definition.won");
  await expect(dialog(page)).toContainText("Stage: Closed won");
  await page.goto("/m/brain?fact=%3Cb%3Ex");
  await expect(page.getByRole("note")).toContainText("There is no approved fact with that name.");
});

test("a draft is approved by keyboard, next to what it replaces", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  const draft = page.locator(".fact", { hasText: "It would replace" });
  await expect(draft).toContainText("$9 per person");
  await draft.getByText("Where it comes from").click();
  await expect(draft.locator("blockquote")).toContainText("now $11");
  await expect(draft.getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
  server.now({ module: pageOf({ ...FULL, drafts: [] }) });
  await page.getByRole("button", { name: "Approve: Standard" }).focus();
  await page.keyboard.press("Enter");
  await expect(said(page)).toHaveText("Approved: Standard.");
  expect(server.last("approveFact")).toMatchObject({ params: { id: "d1" }, body: { replaces: "f-price.standard" } });
  await expect(page.getByRole("heading", { name: "Drafts to approve" })).toHaveCount(0);
});

test("the drafts of one part are approved together, and those from other websites one by one", async ({ page, api }) => {
  const draft = (n: number, kind: "website" | "web"): Fact => fact(`price.plan_${n}`, `Plan ${n} costs $${n}.`, { id: `d${n}`, newest: `d${n}`, status: "draft", approvedAt: null, approvedByName: null, sources: [{ kind, label: `https://site-${n}.example/`, link: `https://site-${n}.example/`, quote: `Plan ${n} costs $${n}.`, seenAt: at("2027-02-26") }] });
  const server = await api(answers({ ...FULL, drafts: [DRAFT, draft(2, "website"), draft(3, "web")] }));
  await page.goto("/m/brain?section=product");
  await expect(page.getByRole("heading", { name: "3 drafts to approve" })).toBeVisible();
  await expect(page.getByText("One comes from other websites and needs a look of its own.")).toBeVisible();
  await page.getByRole("button", { name: "Approve 2 together" }).press("Enter");
  await expect(dialog(page)).toContainText("One replaces a fact that is in use.");
  await press(dialog(page), "Approve them");
  await expect(said(page)).toHaveText("Approved 2 facts.");
  expect(server.last("approveFacts").body).toEqual({ facts: [{ id: "d1", replaces: "f-price.standard" }, { id: "d2", replaces: null }] });
});

test("an editor doesn't approve features in one go, because only an owner or a feature's keeper says it's live", async ({ page, api }) => {
  const drafts = [1, 2].map((n) => fact(`feature.part_${n}`, `Part ${n} works.`, { id: `d${n}`, newest: `d${n}`, status: "draft", value: { state: "live" } }));
  await api(answers({ ...FULL, drafts }, { session: { ...owner, person: { ...owner.person!, role: "editor" } } }));
  await page.goto("/m/brain");
  await expect(page.getByRole("heading", { name: "2 drafts to approve" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve (all|\d)/ })).toHaveCount(0);
});

test("a question is its own title, and its answer shows once", async ({ page, api }) => {
  const answer = "Yes. Every plan has a free trial of 14 days.";
  await api(answers({ ...FULL, drafts: [], facts: [fact("buyer_question.free_trial", answer, { value: { question: "Can I try it first?" }, sayLine: answer })] }));
  await page.goto("/m/brain?section=faq");
  await expect(page.getByRole("heading", { name: "Can I try it first?" })).toBeVisible();
  await expect(page.getByText(answer)).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Open the buyer questions" })).toHaveAttribute("href", "/m/brain/buyer-questions");
});

test("a refused approval says why, in its place", async ({ page, api }) => {
  await api(answers(FULL, { approveFact: new Refusal(409, "approval_stale", "The approved version changed.", "Reload the page.") }));
  await page.goto("/m/brain");
  await press(page, "Approve: Standard");
  await expect(page.locator(".fact", { hasText: "It would replace" }).getByRole("alert")).toContainText("The approved version changed.");
});

test("adding a price: details in dollars, saved in cents, approved only when ticked", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  await press(page, "Add a fact");
  const form = dialog(page);
  await form.getByLabel("What it is about").selectOption("price");
  await press(form, "Save");
  await expect(form.getByLabel("Short name")).toBeFocused();
  await form.getByLabel("Short name").fill("Group plan");
  await press(form, "Save");
  await expect(form.getByLabel("The fact, in a sentence")).toBeFocused();
  await form.getByLabel("The fact, in a sentence").fill("The Group plan is $49.");
  await form.getByLabel("Amount in dollars").fill("nine");
  await press(form, "Save");
  await expect(form.getByText("Enter a number, such as 1,200.")).toBeVisible();
  await form.getByLabel("Amount in dollars").fill("49");
  await press(form, "Add a detail");
  await form.getByLabel("Name", { exact: true }).fill("Setup fee");
  await form.getByLabel("What it is", { exact: true }).fill("$1,200");
  await press(form, "Save");
  await expect(said(page)).toContainText("Saved as a draft: Group plan.");
  expect(server.last("saveFact").body).toEqual({ key: "price.group_plan", type: "price", statement: "The Group plan is $49.", value: { cents: 4900, cents_setup_fee: 120000 }, ownerId: null, reviewBy: null, audience: "public", sayLine: null, basedOn: null, seen: null, approve: false });
});

test("facts that numbers count by have their own forms", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  const last = () => server.last("saveFact").body as { value: unknown; approve: boolean };
  await part(page, "How we count");
  await press(page, "Edit: New lead");
  await dialog(page).getByLabel("Contacts that someone imported").selectOption("nothing");
  await dialog(page).getByLabel("I approve this").check();
  await press(dialog(page), "Save");
  await expect(said(page)).toContainText("Approved: New lead.");
  expect(last()).toMatchObject({ value: { crm_field: "createdate", leave_out: "nothing" }, approve: true, basedOn: "f-definition.lead", seen: "f-definition.lead" });
  await press(page, "Edit: Brand search words");
  await dialog(page).getByLabel("Words that mean").fill("quillmere\n\nquill mere");
  await press(dialog(page), "Save");
  await expect(dialog(page)).toHaveCount(0);
  expect(last().value).toEqual({ contains: ["quillmere", "quill mere"] });
  await press(page, "Edit: Leads");
  await dialog(page).getByLabel("Target for each month").fill("0");
  await press(dialog(page), "Save");
  await expect(dialog(page).getByText("Enter a number above zero.")).toBeVisible();
  await dialog(page).getByLabel("Target for each month").fill("1,200");
  await press(dialog(page), "Save");
  await expect(dialog(page)).toHaveCount(0);
  expect(last().value).toEqual({ per_month: 1200 });
});

test("a target is for a number from the list, and for a month, a quarter or some days", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain?fact=target.won_revenue");
  const last = () => server.last("saveFact").body as { key: string; value: unknown };
  const form = dialog(page), open = () => press(page, "Add it");
  await open();
  await expect(form.getByLabel("Which number it is for")).toHaveValue("won_revenue");
  await form.getByLabel("The fact, in a sentence").fill("We aim for $150,000 each quarter.");
  await form.getByLabel("How long it is for").selectOption("quarter");
  await form.getByLabel("Target for each quarter, in USD").fill("$150,000.50");
  await press(form, "Save");
  await expect(said(page)).toContainText("Saved as a draft: Won revenue, each quarter.");
  expect(last()).toMatchObject({ key: "target.won_revenue_quarter", value: { cents_per_quarter: 15_000_050 } });

  await open();
  await form.getByLabel("Which number it is for").selectOption("sessions");
  await form.getByLabel("The fact, in a sentence").fill("We aim for 9,000 visits this spring.");
  await form.getByLabel("How long it is for").selectOption("days");
  await form.getByLabel("Target for all of these days").fill("9,000");
  await press(form, "Save");
  await expect(form.getByText("Pick a first day.")).toBeVisible();
  await form.getByLabel("First day").fill("2027-05-31");
  await form.getByLabel("Last day").fill("2027-03-01");
  await press(form, "Save");
  await expect(form.getByText("Pick a last day that isn't before the first one.")).toBeVisible();
  await form.getByLabel("First day").fill("2027-03-01");
  await form.getByLabel("Last day").fill("2027-05-31");
  await press(form, "Save");
  await expect(form).toHaveCount(0);
  expect(last()).toMatchObject({ key: "target.sessions_2027_03_01_to_2027_05_31", value: { in_all: 9000, from: "2027-03-01", to: "2027-05-31" } });

  // Something we don't count is saved too, and the form says what that means.
  await open();
  await form.getByLabel("Which number it is for").selectOption("other");
  await expect(form.getByText("Groundroot has no number for it, so this target shows only here in the Brain.")).toBeVisible();
  await form.getByLabel("Short name").fill("Demo mood");
  await form.getByLabel("The fact, in a sentence").fill("We aim for 7.");
  await form.getByLabel("Target for each month").fill("7");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/target-form.png`, fullPage: true });
  await press(form, "Save");
  await expect(form).toHaveCount(0);
  expect(last()).toMatchObject({ key: "target.demo_mood", value: { per_month: 7 } });
});

test("the Brain says which target counts, and which has no number", async ({ page, api }) => {
  const quarter = "target.leads_2027_01_01_to_2027_03_31";
  const facts = [...FACTS, fact(quarter, "We aim for 140 leads this quarter.", { value: { in_all: 140, from: "2027-01-01", to: "2027-03-31" } }), fact("target.demo_mood", "We aim for 7.", { value: { per_month: 7 } })];
  await api(answers({ ...FULL, facts }));
  await page.goto("/m/brain?section=counting");
  const card = (title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(card("Demo mood")).toContainText("Not counted");
  await expect(card("Demo mood")).toContainText("To see it next to a number, add a target and pick the number from the list.");
  await expect(card("Leads")).toContainText("the one for the longest time counts.");
  await expect(card("Leads")).not.toContainText("Not counted");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/targets-in-brain.png`, fullPage: true });
  await card("Leads").getByRole("link", { name: "See the one that counts" }).click();
  await expect(page).toHaveURL(new RegExp(`fact=${quarter}`));
  await expect(card("Leads, Jan 1, 2027 to Mar 31, 2027")).not.toContainText("no page shows");
  // The days are in its name, so they stay.
  await press(page, "Edit: Leads, Jan 1, 2027 to Mar 31, 2027");
  await expect(dialog(page).getByText("For other days, add a new one and retire this one.")).toBeVisible();
  await expect(dialog(page).getByLabel("First day")).toHaveCount(0);
});

test("when someone else was faster, you see theirs, keep your text, and can save on top", async ({ page, api }) => {
  const server = await api(answers({ ...FULL, drafts: [] }, { saveFact: new Refusal(409, "fact_changed", "Someone else changed this fact while you had it open.", "Your text is still here.") }));
  await page.goto("/m/brain");
  await part(page, "Overview");
  await press(page, "Edit: What we do");
  await dialog(page).getByLabel("The fact, in a sentence").fill("My words.");
  server.now({ module: pageOf({ ...FULL, drafts: [], facts: [fact("company.what_we_do", "Their words.", { id: "theirs", newest: "theirs" })] }) });
  await press(dialog(page), "Save");
  await expect(dialog(page)).toContainText("“Their words.”");
  await expect(dialog(page).getByLabel("The fact, in a sentence")).toHaveValue("My words.");
  server.now({ saveFact: { id: "mine" } });
  await press(dialog(page), "Save");
  await expect(dialog(page)).toHaveCount(0);
  expect(server.last("saveFact").body).toMatchObject({ statement: "My words.", basedOn: "theirs", seen: "theirs" });
});

test("a saved change still counts as saved when the page can't refresh", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  await part(page, "How we count");
  await press(page, "Retire: Leads");
  server.now({ module: REFUSED });
  await press(dialog(page), "Retire it");
  await expect(page.getByRole("note")).toContainText("Your change is saved");
  await expect(dialog(page)).toHaveCount(0);
  server.now({ module: pageOf({ ...FULL, facts: FACTS.slice(0, 4) }) });
  await press(page, "Try again");
  await expect(page.getByRole("heading", { name: "Targets" })).toHaveCount(0);
  await expect(page.getByRole("note")).toHaveCount(0);
});

test("history shows each version, and Escape gives focus back", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/brain");
  await part(page, "Product");
  const open = page.getByRole("button", { name: "History: Standard" });
  await open.press("Enter");
  await expect(dialog(page).getByText("The Standard plan is $7 per person per month.")).toBeVisible();
  await expect(dialog(page)).toContainText("Replaced or retired");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});

test("a question is answered by choosing a side, or closed with a reason", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  await press(page, `Neither: ${QUESTION.question}`);
  await press(dialog(page), "Close it");
  await expect(dialog(page).getByText("Say why, so that others understand it later.")).toBeVisible();
  await dialog(page).getByLabel("Why neither is right").fill("They are two plans.");
  await press(dialog(page), "Close it");
  await expect(said(page)).toContainText("The question is closed.");
  expect(server.last("answerDecision").body).toEqual({ answer: "neither", reason: "They are two plans." });
  server.now({ module: pageOf({ ...FULL, questions: [] }) });
  await press(page, `Choose this: ${QUESTION.b.label}`);
  await expect(page.getByRole("heading", { name: "Needs your answer" })).toHaveCount(0);
  expect(server.last("answerDecision")).toMatchObject({ params: { id: "q1" }, body: { answer: "b", reason: null } });
});

test("a document is drawn safely: no HTML from it, and no link that runs something", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  await part(page, "Documents");
  await press(page, "Read Messaging guide");
  const paper = page.locator(".paper");
  await expect(paper.getByRole("heading", { name: "Who we talk to" })).toBeVisible();
  await expect(paper).toContainText("<img src=x onerror=alert(1)><script>alert(1)</script>");
  expect(await paper.locator("img, script").count()).toBe(0);
  await expect(paper.getByRole("link")).toHaveCount(1);
  server.now({ document: { ...DOC, version: 2, markdown: "Older words." } });
  await dialog(page).getByLabel("Version").selectOption("2");
  await expect(paper).toHaveText("Older words.");
  await press(dialog(page), "Go back to this version");
  await press(dialog(page), "Save");
  await expect(said(page)).toHaveText("Saved: Messaging guide.");
  expect(server.last("saveDocument").body).toEqual({ slug: "messaging-guide", title: "Messaging guide", markdown: "Older words.", seen: 3 });
});

test("a new document gets its address from its title", async ({ page, api }) => {
  const server = await api(answers(FULL, { saveDocument: new Refusal(409, "document_exists", "There is already a document at this address.", "Choose another title.") }));
  await page.goto("/m/brain");
  await part(page, "Documents");
  await press(page, "Add a document");
  await dialog(page).getByLabel("Title").fill("FAQ for clinics & nurses");
  await press(dialog(page), "Save");
  await expect(dialog(page).getByRole("alert")).toBeFocused();
  expect(server.last("saveDocument").body).toMatchObject({ slug: "faq-for-clinics-nurses", seen: null });
});

test("an import is looked at first, and nothing is approved unless the person says so", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  await press(page, "Import");
  await press(dialog(page), "Look at it first");
  await expect(dialog(page).getByText("Choose a file first.")).toBeVisible();
  await dialog(page).getByLabel("File").setInputFiles({ name: "brain.zip", mimeType: "application/zip", buffer: Buffer.from("PK") });
  await press(dialog(page), "Look at it first");
  await expect(dialog(page)).toContainText("facts/broken.md");
  await expect(dialog(page)).toContainText("1 file is the same");
  const standard = dialog(page).getByLabel("What to do with Standard");
  await expect(standard).toHaveValue("draft");
  await press(dialog(page), "Set them to “approve”");
  await expect(standard).toHaveValue("approved");
  await dialog(page).getByLabel("What to do with Warm").selectOption("leave");
  await press(dialog(page), "Import");
  await expect(said(page)).toHaveText("Imported 2 facts (1 approved) and 1 document.");
  expect(server.last("importBrain").body).toEqual({ facts: [{ ...PREVIEW.facts[0]!.file, seen: "d1", approve: true }], documents: [{ ...PREVIEW.documents[0]!.file, seen: null }] });
});

test("export downloads, and a refusal shows on the page", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/brain");
  const [saved] = await Promise.all([page.waitForEvent("download"), press(page, "Export")]);
  expect(saved.suggestedFilename()).toBe("groundroot-brain.zip");
  server.now({ exportBrain: REFUSED });
  await press(page, "Export");
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
});

test("the first page after setup starts with the website, and goes to the Brain", async ({ page, api }) => {
  const session = { ...OWNER, sampleLoaded: false, modules: [...OWNER.modules, { ...OWNER.modules[0]!, name: "brain", title: "Brain", description: "What your company agreed on." }] };
  const server = await api({ ...answers(EMPTY), session });
  await page.goto("/welcome");
  await page.getByLabel("Your website").fill("quillmere.example");
  await page.getByLabel("Also look at what others say").uncheck();
  server.now({ learn: { ai: "on", website: null, run: RUNNING } });
  await page.getByRole("button", { name: "Build my knowledge base" }).press("Enter");
  await expect(page).toHaveURL(/\/m\/brain$/);
  await expect(page.getByRole("heading", { name: "Building your knowledge base" })).toBeVisible();
  expect(server.last("startLearning").body).toMatchObject({ website: "quillmere.example", web: false, files: [] });
});

test("when the page loses sight of a reading, it says so and can ask again", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { learn: { ai: "on", website: null, run: RUNNING } }));
  await page.goto("/m/brain");
  await expect(page.getByText("12 of 38 pages")).toBeVisible();
  server.now({ learn: REFUSED });
  await expect(page.getByText("We can't see how far it is.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("12 of 38 pages")).toBeVisible();
  server.now({ learn: { ai: "on", website: null, run: RUNNING } });
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.getByText("We can't see how far it is.")).toBeHidden();
});

test("an empty Brain is set up from one address, and fills while it reads", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { learn: { ai: "on", website: "https://quillmere.example", run: null }, uploadToLearn: { id: "file-000001", name: "deck.pdf", texts: 2, cut: false } }));
  await page.goto("/m/brain");
  await expect(page.getByLabel("Your website")).toHaveValue("https://quillmere.example");
  await page.getByLabel("Help docs").fill("help.quillmere.example");
  await page.getByLabel("Files (optional)").setInputFiles({ name: "deck.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.getByLabel("Keep what is in the files inside the team")).toBeChecked();
  server.now({ learn: { ai: "on", website: null, run: { ...RUNNING, found: [] } } });
  await page.getByRole("button", { name: "Build my knowledge base" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Building your knowledge base" })).toBeVisible();
  expect(server.last("startLearning").body).toEqual({ website: "https://quillmere.example", docs: "help.quillmere.example", files: ["file-000001"], teamOnly: true, web: true });
  await expect(page.getByText("12 of 38 pages")).toBeVisible();
  server.now({ learn: { ai: "on", website: null, run: READ }, module: pageOf(FULL) });
  await expect(page.getByText("Groundroot read your sources and added 2 drafts")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "1 draft to approve" })).toBeVisible();
  await expect(page.getByText("no AI Gateway credits")).toBeVisible();
  await expect(page.getByText("3 suggestions were left out")).toBeVisible();
});

test("a file that can't be read is named, and isn't sent twice when it can", async ({ page, api }) => {
  const server = await api(answers(FULL, { uploadToLearn: new Refusal(400, "learn_file_kind", "We can't read this kind of file.", "Use a PDF.") }));
  await page.goto("/m/brain");
  await press(page, "Read website or files");
  const form = dialog(page), file = (name: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from("x") });
  await form.getByLabel("Files (optional)").setInputFiles(file("old.key"));
  await press(form, "Start reading");
  await expect(form.getByText("old.key: We can't read this kind of file. Use a PDF.")).toBeVisible();
  server.now({ uploadToLearn: { id: "file-000002", name: "faq.txt", texts: 1, cut: false }, startLearning: new Refusal(400, "website_address", "We can't read that address.", "Enter another.", { docs: "Enter the address of a public page." }) });
  await form.getByLabel("Files (optional)").setInputFiles(file("faq.txt"));
  await press(form, "Start reading");
  await expect(form.getByText("Enter the address of a public page.")).toBeVisible();
  const uploads = () => server.sent.filter(({ key }) => key === "uploadToLearn").length, sent = uploads();
  server.now({ startLearning: { ok: true } });
  await press(form, "Start reading");
  await expect(form).toHaveCount(0);
  expect(uploads()).toBe(sent);
});

test("without AI the setup says so, and facts can still be added by hand", async ({ page, api }) => {
  await api(answers(EMPTY, { learn: { ai: "off", website: null, run: null } }));
  await page.goto("/m/brain");
  await expect(page.getByText("can't read your website while the AI is off")).toBeVisible();
  await expect(page.getByLabel("Your website")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a fact" })).toBeVisible();
});

test("a setup that read nothing says why", async ({ page, api }) => {
  await api(answers(FULL, { learn: { ai: "on", website: null, run: { ...READ, state: "failed", found: [], problem: { what: "We couldn't read any page of that website.", next: "Check the address." } } } }));
  await page.goto("/m/brain");
  await expect(page.getByRole("note")).toContainText("We couldn't read any page of that website.");
});

// --- How it looks and reads ---

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, body: Body, open: (page: Page) => Promise<unknown>, more?: Answers][] = [
  ["page", FULL, async (page) => { await part(page, "Product"); await page.getByText("Where it comes from").first().click(); }],
  ["empty", EMPTY, async () => undefined],
  ["edit", FULL, async (page) => { await part(page, "Product"); await press(page, "Edit: Standard"); }],
  ["add", FULL, async (page) => { await press(page, "Add a fact"); await press(dialog(page), "Add a detail"); await press(dialog(page), "Save"); }],
  ["history", FULL, async (page) => { await part(page, "Product"); await press(page, "History: Standard"); }],
  ["document", FULL, async (page) => { await part(page, "Documents"); await press(page, "Read Messaging guide"); }],
  ["import", FULL, async (page) => { await press(page, "Import"); await dialog(page).getByLabel("File").setInputFiles({ name: "brain.zip", mimeType: "application/zip", buffer: Buffer.from("PK") }); await press(dialog(page), "Look at it first"); await dialog(page).getByText("facts/broken.md").waitFor(); }],
  ["reading", { ...FULL, facts: [], questions: [], documents: [], drafts: [DRAFT] }, async (page) => { await page.getByText("12 of 38 pages").waitFor(); }, { learn: { ai: "on", website: null, run: RUNNING } }],
  ["website", FULL, async (page) => { await page.getByText("no AI Gateway credits").waitFor(); await press(page, "Read website or files"); await dialog(page).getByLabel("Your website").waitFor(); }, { learn: { ai: "on", website: null, run: READ } }],
];
for (const [name, body, open, more] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers(body, more));
    await page.goto("/m/brain");
    await page.getByRole("button", { name: "Add a fact" }).waitFor();
    await open(page);
    const shoot = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: ["page", "empty", "reading"].includes(name) });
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

test("a link to one question goes to it, and says when it is closed", async ({ page, api }) => {
  await api(answers(FULL));
  await page.goto(`/m/brain?question=${QUESTION.id}`);
  await expect(page.getByRole("listitem").filter({ hasText: QUESTION.question }).first()).toBeFocused();
  await page.goto("/m/brain?question=gone");
  await expect(page.getByRole("status").filter({ hasText: "isn't open any more" })).toBeVisible();
});
