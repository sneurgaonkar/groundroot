// The Write page: picking a recipe, starting a draft, editing it with its open
// claims marked, and every way it can stop.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ANSWER } from "./answers.ts";
import { askPage, expect, NEVER, OWNER, Refusal, REFUSED, test, type Answers } from "./mock.ts";
import { asEditor, asReader, claimsIn, DRAFT, DRAFTS, QUOTE, READY, readerPage, RECIPES, TEXT, withWrite, writePage, writing } from "./write-answers.ts";
import { dark } from "./looks.ts";
import { mailFrom } from "../../src/modules/write/mail.ts";

const OPEN = "/m/write?draft=draft-000001";
const box = (page: Page) => page.getByRole("textbox", { name: "Text", exact: true });
const side = (page: Page) => page.getByRole("complementary", { name: "Help with this draft" });
const marks = (page: Page) => page.locator(".write-layer mark");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const selected = (page: Page) => box(page).evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd));
const said = (page: Page) => page.locator(".said");

test("recipes are grouped, and a search finds them by what they are for", async ({ page, api }) => {
  await api(writing());
  await page.goto("/m/write");
  const recipes = page.getByRole("region", { name: "Start a draft" });
  await expect(recipes.getByRole("heading", { level: 3 })).toHaveText(["Selling", "Email", "Posts and pages", "Launches and events", "Customer proof"]);
  await expect(recipes.getByRole("listitem")).toHaveCount(RECIPES.length);
  await page.getByRole("searchbox", { name: "Find a recipe" }).fill("competitor");
  await expect(recipes.getByRole("listitem")).toHaveCount(RECIPES.filter(({ recipe }) => `${recipe.title} ${recipe.about}`.toLowerCase().includes("competitor")).length);
  await page.getByRole("searchbox", { name: "Find a recipe" }).fill("zebra");
  await expect(page.getByText("No recipe matches. Try another word, such as email.")).toBeVisible();
});

test("by keyboard from a recipe to a draft: a few questions, then the text", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto("/m/write");
  await page.getByRole("link", { name: "Cold email", exact: true }).press("Enter");
  await expect(page).toHaveURL("/m/write?recipe=cold-email");
  await expect(page.getByRole("heading", { level: 2, name: "Cold email" })).toBeFocused();
  const questions = RECIPES.find((item) => item.name === "cold-email")!.recipe.ask;
  await page.getByRole("textbox", { name: questions[0]!.name }).fill("Office manager, three sites");
  for (let i = 0; i < 20 && !(await button(page, "Write a draft").evaluate((element) => element === document.activeElement)); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(OPEN);
  await expect(page.getByRole("heading", { level: 2, name: "Draft" })).toBeFocused();
  expect(server.last("createDraft").body).toMatchObject({ recipe: "cold-email", how: "ai", answers: ["Office manager, three sites", ...questions.slice(1).map(() => "")], campaign: null, answer: null });
  await expect(box(page)).toHaveValue(TEXT);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2, name: "Cold email" })).toBeVisible();
});

test("while it writes it says so, and trying again after a lost connection asks for the same draft", async ({ page, api }) => {
  const server = await api(writing({ createDraft: NEVER }));
  await page.goto("/m/write?recipe=webinar-follow-up");
  await page.getByRole("combobox", { name: "Which campaign is it for?" }).selectOption({ label: "Sick days webinar (ended)" });
  await button(page, "Write a draft").click();
  await expect(page.getByText("Writing it and checking each claim. This can take a minute. Please keep this page open.")).toBeVisible();
  await button(page, "Writing…").click({ force: true }); // It ignores the second click.
  expect(server.sent.filter((item) => item.key === "createDraft")).toHaveLength(1);

  server.now({ createDraft: REFUSED });
  await page.reload();
  await button(page, "Write a draft").click();
  await expect(page.getByRole("alert")).toBeFocused();
  server.now({ createDraft: DRAFT });
  await button(page, "Write a draft").click();
  await expect(page).toHaveURL(OPEN);
  const [, first, second] = server.sent.filter((item) => item.key === "createDraft").map((item) => (item.body as { id: string }).id);
  expect(second).toBe(first);
});

test("without AI, and when its limit is reached meanwhile, there is the outline", async ({ page, api }) => {
  const server = await api(writing({ module: writePage({ ai: "off", drafts: [] }) }));
  await page.goto("/m/write");
  await expect(page.getByText("The AI is switched off here.")).toBeVisible();
  await page.getByRole("link", { name: "Battlecard" }).click();
  await expect(button(page, "Write a draft")).toBeHidden();
  await button(page, "Open the outline").click();
  await expect(page).toHaveURL(OPEN);
  expect(server.last("createDraft").body).toMatchObject({ how: "hand" });

  server.now({ module: writePage(), createDraft: new Refusal(429, "ai_limit", "The AI's spending limit is used up for now.", "Ask an owner to raise it.") });
  await page.goto("/m/write?recipe=battlecard");
  await button(page, "Write a draft").click();
  await expect(page.getByRole("alert")).toContainText("The AI's spending limit is used up for now.");
  await expect(button(page, "Open the outline")).toBeVisible();
});

test("claims without a source are marked in the text and listed beside it: show, delete, undo", async ({ page, api }) => {
  await api(writing());
  await page.goto(OPEN);
  await expect(marks(page)).toHaveText(["Clinics cut overtime by 31% with us.", "It is the easiest tool on the market."]);
  const list = side(page);
  await expect(list.getByRole("heading", { name: "2 claims need a source" })).toBeVisible();
  await expect(list).toContainText("A draft in the Brain says this, but nobody has approved it yet.");
  await button(page, "Show in the text: Clinics cut overtime by 31% with us.").press("Enter");
  await expect(box(page)).toBeFocused();
  await expect.poll(() => selected(page)).toBe("Clinics cut overtime by 31% with us.");

  await button(page, "Delete the sentence: It is the easiest tool on the market.").press("Enter");
  await expect(list.getByRole("heading", { name: "1 claim needs a source" })).toBeFocused();
  await expect(box(page)).toHaveValue(TEXT.replace("- It is the easiest tool on the market.\n", ""));
  await button(page, "Undo").click();
  await expect(box(page)).toHaveValue(TEXT);
  await expect(marks(page)).toHaveCount(2);

  await list.getByText("2 sentences with a source").click();
  await expect(list.getByRole("link", { name: "Approved fact: price standard (opens a new tab)" })).toHaveAttribute("href", "/m/brain?fact=price.standard");
  await list.getByText("1 blank to fill in").click();
  await button(page, "[Your name]").click();
  await expect.poll(() => selected(page)).toBe("[Your name]");
});

test("an edit is checked again without AI, and a failed check says so", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto(OPEN);
  await box(page).fill("Hello. It is the easiest tool on the market.");
  await expect(side(page).getByRole("heading", { name: "1 claim needs a source" })).toBeVisible();
  await expect.poll(() => server.sent.filter((item) => item.key === "checkDraft").length).toBe(1);
  await expect(side(page).getByText("They are underlined in the text. Fix them or delete them.")).toBeVisible();
  server.now({ checkDraft: REFUSED });
  await box(page).fill("Hello there.");
  await expect(side(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ checkDraft: { claims: claimsIn(""), stops: [] } });
  await button(page, "Try again").click();
  await expect(side(page).getByRole("alert")).toBeHidden();
  await expect(side(page).getByRole("heading", { name: "No claims without a source" })).toBeVisible();
});

test("a claim can go to the Brain as a draft, which approves nothing", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto(OPEN);
  await button(page, "Add as a fact: It is the easiest tool on the market.").click();
  const dialog = page.getByRole("dialog", { name: "Add this as a fact" });
  await expect(dialog.getByRole("textbox", { name: "The fact, in a sentence" })).toHaveValue("It is the easiest tool on the market.");
  await dialog.getByRole("button", { name: "Save as a draft" }).click();
  await expect(dialog.getByRole("textbox", { name: "Short name" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Short name" }).fill("Ease of use");
  await dialog.getByRole("button", { name: "Save as a draft" }).click();
  await expect(said(page)).toContainText("The sentence stays marked until someone approves it there.");
  expect(server.last("saveFact").body).toMatchObject({ key: "proof.ease_of_use", type: "proof", approve: false, basedOn: null, seen: null });
  await expect(marks(page)).toHaveCount(2);
});

test("saving, a clash with someone else, and an earlier version", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto(OPEN);
  await page.getByRole("textbox", { name: "Name of this draft" }).fill("Email for Dana");
  await expect(page.getByText("Not saved yet")).toBeVisible();
  await button(page, "Save").click();
  await expect(said(page)).toHaveText("Draft saved.");
  expect(server.last("saveDraft").body).toEqual({ title: "Email for Dana", text: TEXT, mark: "mark-1" });

  await side(page).getByText("Earlier versions (1)").click();
  await button(page, /^Bring back the version of/).click();
  await expect(box(page)).toHaveValue("An older text.");
  server.now({ saveDraft: new Refusal(409, "draft_changed", "Someone else changed this draft since you opened it, so yours wasn't saved.", "Copy your text, reload the page, and put in what is still missing.") });
  await button(page, "Save").click();
  await expect(page.getByRole("alert")).toBeFocused();
  expect(server.last("saveDraft").body).toMatchObject({ mark: "mark-3" });
  await expect(box(page)).toHaveValue("An older text.");
  await page.getByRole("textbox", { name: "Name of this draft" }).fill(" ");
  await button(page, "Save").click();
  await expect(page.getByRole("textbox", { name: "Name of this draft" })).toHaveAccessibleDescription(/Give the draft a name\./);
});

test("text that wasn't saved is still there after a look at another page", async ({ page, api }) => {
  await api(writing());
  await page.goto(OPEN);
  await box(page).fill("My own words.");
  await page.getByRole("link", { name: "Back to recipes and drafts" }).click();
  await page.getByRole("link", { name: DRAFT.title }).click();
  await expect(page.getByText("Your unsaved changes are back.")).toBeVisible();
  await expect(box(page)).toHaveValue("My own words.");
  await button(page, "Use the saved version").click();
  await expect(box(page)).toHaveValue(TEXT);
});

test("copying takes the headings and lists along, or plain text", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await api(writing());
  await page.goto(OPEN);
  const read = (type: string) => page.evaluate(async (kind) => (await (await navigator.clipboard.read())[0]!.getType(kind)).text(), type);
  await button(page, "Copy").click();
  await expect(said(page)).toHaveText("Copied. 2 claims still need a source.");
  expect(await read("text/html")).toContain("<h2>Subject line</h2>");
  expect(await read("text/html")).toContain("<li>It is the easiest tool on the market.</li>");
  await button(page, "Copy as plain text").click();
  await expect.poll(() => read("text/plain")).toMatch(/^Subject line\n\nThree sites, one schedule\n\nEmail\n\n/);
});

test("material goes in where the cursor is, and an email brings the legal reminder", async ({ page, api }) => {
  await api(writing());
  await page.goto(OPEN);
  await expect(side(page)).toContainText("your postal address, and a way to opt out that works.");
  await box(page).fill("They say:");
  await side(page).getByText("Facts and quotes to write from").click();
  await button(page, `Insert the quote: ${QUOTE}`).click();
  await expect(box(page)).toHaveValue(`They say: “${QUOTE}” (Marlow Clinics)`);
  await expect(box(page)).toBeFocused();
  await button(page, "Preview").click();
  await expect(page.locator(".write-preview")).toContainText("They say:");
  await button(page, "Edit").click();
  await expect(box(page)).toBeVisible();
});

test("a claim without a source keeps it from being marked ready, and a ready draft can be hidden again", async ({ page, api }) => {
  const server = await api(writing({ readyDraft: new Refusal(409, "draft_open_claims", "This draft says something that has no source, so it can't go out yet.", "Change or take out each marked sentence.") }));
  await page.goto(OPEN);
  await expect(side(page).getByText("You can mark it ready once every claim has a source.")).toBeVisible();
  await button(page, "Mark it ready for readers").click();
  await expect(page.getByRole("alert")).toContainText("has no source");
  await expect(page.getByRole("alert")).toBeFocused();
  server.now({ readyDraft: writing().readyDraft });
  await button(page, "Mark it ready for readers").click();
  await expect.poll(() => server.lastBody("readyDraft")).toEqual({ ready: true, mark: "mark-1" });
  await expect(side(page).getByText("Readers can see it", { exact: true })).toBeVisible();
  await button(page, "Hide it from readers").click();
  await expect(said(page)).toHaveText("Readers can't see this draft any more.");
});

/** Every mail link that the page opens. The click goes on as it would for a person. */
async function mails(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => { const seen: string[] = []; Object.assign(window, { mails: seen }); addEventListener("click", (event) => { const link = (event.target as Element).closest?.("a"); if (link?.href.startsWith("mailto:")) seen.push(link.href); }, true); });
  return () => page.evaluate(() => (window as unknown as { mails: string[] }).mails);
}
const PARTS = "## Subject lines\n\n- Your schedule for Monday\n- Nights & weekends\n\n## Email\n\nHello Ann,\n\nReply with **yes**.\n\n## Nudge\n\nOne more thought.";

test("a ready draft opens in the mail program by keyboard, with the subject and the part someone picked, and no address", async ({ page, api }) => {
  const opened = await mails(page), broken: string[] = [];
  page.on("console", (message) => { if (/content security policy/i.test(message.text())) broken.push(message.text()); });
  const draft = { ...READY, text: PARTS, claims: [] };
  const server = await api(writing({ draft, handOverDraft: ({ body }) => mailFrom(PARTS, body as Parameters<typeof mailFrom>[1])! }));
  await page.goto(OPEN);
  await expect(side(page).getByText("You add the address and press Send there. Groundroot never sends.")).toBeVisible();
  await button(page, "Open in your mail program").press("Enter");
  await expect(side(page).getByText("Your mail program should open now.")).toBeVisible();
  expect(server.lastBody("handOverDraft")).toEqual({ mark: "mark-2", subject: 0, part: 0 });
  expect(await opened()).toEqual(["mailto:?subject=Your%20schedule%20for%20Monday&body=Hello%20Ann%2C%0D%0A%0D%0AReply%20with%20yes."]);
  await side(page).getByRole("combobox", { name: "Subject" }).selectOption("Nights & weekends");
  await expect(side(page).getByText("Your mail program should open now.")).toHaveCount(0);
  await side(page).getByRole("combobox", { name: "Which part" }).selectOption("Nudge");
  await button(page, "Open in your mail program").click();
  await expect.poll(opened).toHaveLength(2);
  expect((await opened())[1]).toBe("mailto:?subject=Nights%20%26%20weekends&body=One%20more%20thought.");
  await expect(page).toHaveURL(new RegExp("draft=draft-000001"));
  expect(broken).toEqual([]);
});

test("a draft that isn't ready can't be handed over, and the server has the last word", async ({ page, api }) => {
  const opened = await mails(page);
  const server = await api(writing());
  await page.goto(OPEN);
  await expect(side(page).getByText("Mark the draft ready first.")).toBeVisible();
  await expect(button(page, "Open in your mail program")).toHaveCount(0);
  server.now({ draft: READY, handOverDraft: new Refusal(409, "draft_open_claims", "This draft says something that has no source, so it can't go out yet.", "Change or take out each marked sentence.") });
  await page.reload();
  await button(page, "Open in your mail program").click();
  await expect(side(page).getByRole("alert")).toContainText("has no source");
  expect(await opened()).toEqual([]);
  await box(page).fill("Something else.");
  await expect(side(page).getByText("Save your changes and mark the draft ready first.")).toBeVisible();
  await expect(button(page, "Open in your mail program")).toHaveCount(0);
});

test("a text too long for a mail link is copied first, and the page says so", async ({ page, api, context }) => {
  const opened = await mails(page), long = "Staff get their shifts by text message. ".repeat(60).trim();
  await api(writing({ draft: { ...READY, text: long, claims: [] }, handOverDraft: { subject: "Your schedule", text: long } }));
  await page.goto(OPEN);
  await expect(side(page).getByText("This draft has no subject line, so add one in the mail.")).toBeVisible();
  await button(page, "Open in your mail program").click();
  await expect(side(page).getByText("This text is too long to hand over in one go")).toBeVisible();
  expect(await opened()).toEqual([]);
  // If the browser refuses to copy, no mail opens without its text.
  await page.evaluate(() => { const real = navigator.clipboard.writeText.bind(navigator.clipboard); let first = true; navigator.clipboard.writeText = (text) => { if (first) { first = false; return Promise.reject(new Error("no")); } return real(text); }; });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(page, "Copy the text and open the mail").click();
  await expect(side(page).getByRole("alert")).toContainText("Your browser didn't let us copy.");
  expect(await opened()).toEqual([]);
  await button(page, "Copy the text and open the mail").click();
  await expect(side(page).getByText("The text is copied, and a mail with only the subject should open now.")).toBeVisible();
  expect(await opened()).toEqual(["mailto:?subject=Your%20schedule"]);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(long);
});

test("deleting a draft asks first, then goes back to the list", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto(OPEN);
  await button(page, "Delete draft").click();
  server.now({ module: writePage({ drafts: DRAFTS.slice(1) }) });
  await page.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
  await expect(page).toHaveURL("/m/write");
  await expect(page.getByRole("link", { name: DRAFT.title })).toBeHidden();
});

test("an owner changes a recipe, goes back to ours, and adds one", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto("/m/write?recipe=battlecard");
  await button(page, "Change this recipe").click();
  const change = page.getByRole("dialog", { name: "Change Battlecard" });
  await change.getByRole("textbox", { name: "Words, at least" }).fill("900");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change.getByText("The first number must be the smaller one.")).toBeVisible();
  await change.getByRole("textbox", { name: "Words, at least" }).fill("100");
  const changed = RECIPES.map((item) => (item.name === "battlecard" ? { ...item, origin: "changed" as const } : item));
  server.now({ module: writePage({ recipes: changed }) });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(said(page)).toHaveText("Saved the recipe: Battlecard.");
  const original = RECIPES.find((item) => item.name === "battlecard")!.recipe;
  expect(server.last("saveRecipe")).toMatchObject({ params: { name: "battlecard" }, body: { add: false, recipe: { ...original, quotes: ["reason to buy", "competitor", "praise"], words: { from: 100, to: original.words.to } } } });
  await button(page, "Go back to the original").click();
  await page.getByRole("dialog").getByRole("button", { name: "Go back" }).click();
  await expect(said(page)).toHaveText("The original recipe is back.");

  await page.goto("/m/write");
  await button(page, "Add your own recipe").click();
  const add = page.getByRole("dialog", { name: "Add your own recipe" });
  await add.getByRole("textbox", { name: "Title" }).fill("Event invite");
  await add.getByRole("textbox", { name: "What it is for, in one line" }).fill("Get people to an event.");
  await add.getByRole("textbox", { name: "How to write it" }).fill("Write to one person. Say what they get, when and where.");
  await add.getByRole("textbox", { name: "Parts of the draft" }).fill("Subject line | Under 50 characters.\nEmail");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toBeHidden();
  expect(server.last("saveRecipe")).toMatchObject({ params: { name: "own-event-invite" }, body: { add: true, recipe: { title: "Event invite", sections: [{ name: "Subject line", hint: "Under 50 characters." }, { name: "Email", hint: "" }] } } });
});

test("an editor can't change recipes, and a reader only reads what is ready", async ({ page, api }) => {
  const server = await api(writing({ session: asEditor() }));
  await page.goto("/m/write?recipe=battlecard");
  await expect(button(page, "Write a draft")).toBeVisible();
  await expect(button(page, "Change this recipe")).toBeHidden();

  server.now({ session: asReader(), module: readerPage([]) });
  await page.goto("/m/write");
  await expect(page.getByText("When an owner or editor marks a draft ready, you'll find it here.")).toBeVisible();
  server.now({ module: readerPage(), draft: { ...READY, claims: [], notes: [], versions: [], material: { facts: [], quotes: [] } } });
  await page.reload();
  await page.getByRole("link", { name: "Battlecard for Brindlecrew" }).click();
  await expect(page.getByRole("article")).toContainText("Reply if you want to see it with your own sites.");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(button(page, "Copy")).toBeVisible();
});

test("loading, a draft that is gone, and no facts yet", async ({ page, api }) => {
  const server = await api(writing({ draft: NEVER }));
  await page.goto(OPEN);
  await expect(page.locator(".skeleton")).toBeVisible();
  server.now({ draft: new Refusal(404, "not_found", "We couldn't find that.", "It may have been deleted.") });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("We couldn't find that.");
  server.now({ module: REFUSED });
  await page.goto("/m/write");
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: writePage({}, { state: "needs_data", body: null, module: { ...writePage().module, needs: ["facts"], dataReady: false } }), session: { ...withWrite(), sampleLoaded: false } });
  await page.reload();
  await expect(page.getByText("This page needs approved facts")).toBeVisible();
});

// --- How it looks ---

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
async function check(page: Page, how: string) {
  const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
}
const unfold = async (page: Page) => { await box(page).waitFor(); await page.locator(".write-side details").evaluateAll((all) => { for (const item of all) (item as HTMLDetailsElement).open = true; }); };
const press = (name: string) => async (page: Page) => { await button(page, name).last().click(); };
const looks: [name: string, path: string, answers?: Answers, open?: (page: Page) => Promise<void>][] = [
  ["the recipes", "/m/write"],
  ["the recipes without AI", "/m/write", { module: writePage({ ai: "limit" }) }],
  ["a recipe", "/m/write?recipe=webinar-follow-up"],
  ["a draft", OPEN, {}, async (page) => { await box(page).waitFor(); }],
  ["a draft, unfolded", OPEN, {}, unfold],
  ["an outline", OPEN, { draft: { ...DRAFT, claims: [], versions: [], notes: [], text: "## Subject line\n\n[Names the next step.]\n\n## Email\n\n[Under 150 words.]" } }, async (page) => { await box(page).waitFor(); }],
  ["a ready draft with changes", OPEN, { draft: READY }, async (page) => { await box(page).fill(`${TEXT}\nMore.`); }],
  ["a mail that opens", OPEN, { draft: { ...READY, text: PARTS, claims: [] } }, async (page) => { await press("Open in your mail program")(page); await page.getByText("Your mail program should open now.").waitFor(); }],
  ["a mail that is too long", OPEN, { draft: READY, handOverDraft: { subject: "x", text: "x".repeat(2_000) } }, async (page) => { await press("Open in your mail program")(page); await page.getByText("This text is too long").waitFor(); }],
  ["the preview", OPEN, {}, press("Preview")],
  ["the fact dialog", OPEN, {}, press("Add as a fact: Clinics cut overtime by 31% with us.")],
  ["the recipe dialog", "/m/write?recipe=battlecard", {}, async (page) => { await press("Change this recipe")(page); await page.getByText("What it may read").click(); }],
  ["what a reader sees", OPEN, { session: asReader(), module: readerPage(), draft: READY }],
];
for (const [name, path, answers, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(writing(answers));
    await page.goto(path);
    await page.waitForFunction(() => document.querySelector("h2") && !document.querySelector(".skeleton"));
    await open?.(page);
    const shot = async (how: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/write-${name.replace(/\W+/g, "-")}-${how}.png`, fullPage: true }); };
    await check(page, "light");
    await shot("wide");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check(page, "dark");
    await shot("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check(page, "phone");
    await dark(page, false);
    await shot("phone");
    // The marks sit exactly behind their words: both layers break their lines in the same places.
    if (await box(page).isVisible()) expect(await page.locator(".write-paper").evaluate((paper) => { const [layer, area] = [...paper.children] as [HTMLElement, HTMLTextAreaElement]; return [layer.clientWidth - area.clientWidth, area.scrollHeight <= area.clientHeight, getComputedStyle(layer).fontSize === getComputedStyle(area).fontSize]; })).toEqual([0, true, true]);
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => {
      const sheet = document.styleSheets[0]!;
      sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
      return document.documentElement.scrollWidth - document.documentElement.clientWidth;
    })).toBe(0);
    const small = await page.locator("button:visible, .button:visible").evaluateAll((all) => all.filter((element) => { const { width, height } = element.getBoundingClientRect(); return width < 24 || height < 24; }).map((element) => element.textContent));
    expect(small).toEqual([]);
  });
}

test("the late note shows like on every page", async ({ page, api }) => {
  await api(writing({ session: withWrite(OWNER), module: writePage({}, { state: "late" }) }));
  await page.goto("/m/write");
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
});

test("a saved answer becomes a draft: from Ask, by way of a recipe, for those who can write", async ({ page, api }) => {
  const answers = { answers: [{ id: "o1", answer: ANSWER }] };
  const server = await api(writing({ module: askPage(), answers }));
  await page.goto("/m/ask");
  await page.locator("summary").filter({ hasText: ANSWER.question }).click();
  server.now({ module: writePage() });
  await page.getByRole("link", { name: "Turn into a draft" }).click();
  await expect(page).toHaveURL("/m/write?answer=o1");
  await expect(page.getByText("Your answer from Ask goes in as material")).toBeVisible();
  await page.getByRole("link", { name: "LinkedIn post", exact: true }).click();
  await button(page, "Write a draft").click();
  await expect(page).toHaveURL(OPEN);
  expect(server.last("createDraft").body).toMatchObject({ recipe: "linkedin-post", answer: "o1" });

  await page.goto("about:blank"); // the page still reads its list, and must not get the answer for Ask
  server.now({ session: asReader(), module: askPage() });
  await page.goto("/m/ask");
  await page.locator("summary").filter({ hasText: ANSWER.question }).click();
  await expect(button(page, "Copy")).toBeVisible();
  await expect(page.getByRole("link", { name: "Turn into a draft" })).toBeHidden();
});

test("what someone types while a save is on its way stays, and isn't called saved", async ({ page, api }) => {
  const server = await api(writing());
  await page.goto(OPEN);
  await box(page).fill("First words.");
  let answer!: () => void;
  const waits = new Promise<void>((done) => { answer = done; });
  await page.route("**/api/write/drafts/**", async (route) => { if (route.request().method() !== "GET" && !route.request().url().endsWith("/check")) await waits; await route.fallback(); });
  await button(page, "Save").click();
  await box(page).fill("First words. And more.");
  answer();
  await expect(said(page)).toHaveText("Draft saved.");
  await expect(box(page)).toHaveValue("First words. And more.");
  await expect(page.getByText("Not saved yet")).toBeVisible();
  expect(server.last("saveDraft").body).toMatchObject({ text: "First words." });
});
