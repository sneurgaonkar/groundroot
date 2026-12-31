// The content studio: topics, a person's voice, and the check beside a draft.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Topics, VoiceBody } from "../../src/modules/write/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, Refusal, REFUSED, test } from "./mock.ts";
import { asReader, DRAFT, LEGAL, withWrite, writeModule, writePage, writing } from "./write-answers.ts";
import { dark } from "./looks.ts";

const page_ = (name: string, title: string) => ({ name, title, section: "What to write", description: "Made up for a test.", needs: [], reads: [], dataReady: true });
const about = { ...writeModule, pages: [page_("topics", "Topics"), page_("voice", "Your voice")] };
const signedIn = (session: typeof OWNER) => ({ ...session, modules: session.modules.map((one) => (one.name === "write" ? about : one)) });
const TOPICS: Topics = {
  page: "topics", people: [{ id: "u1", name: "Maya Ortiz" }, { id: "u2", name: "Dev Kowalczyk" }], pages: 48,
  topics: [
    { id: "topic-0001", title: "Filling a sick day", brief: "For office managers.", status: "planned", origin: "person", dueOn: "2027-02-20", late: true, owner: { id: "u1", name: "Maya Ortiz" }, draft: null, repeats: { title: "What to do when a nurse calls in sick", url: "https://quillmere.example/blog/nurse-calls-in-sick" }, mark: "10" },
    { id: "topic-0002", title: "nurse scheduling app", brief: null, status: "writing", origin: "search", dueOn: null, late: false, owner: null, draft: { id: DRAFT.id, title: DRAFT.title }, repeats: null, mark: "11" },
    { id: "topic-0003", title: "Free shift templates", brief: null, status: "dropped", origin: "search", dueOn: null, late: false, owner: null, draft: null, repeats: null, mark: "12" },
  ],
  search: { sample: true, notes: ["The newest days are still coming in."], period: { from: "2027-02-01", to: "2027-02-28" }, more: 3, ideas: [{ origin: "search", ref: "clinic shift swap", title: "clinic shift swap", repeats: null, gap: { kind: "next_page", query: "clinic shift swap", page: "/features/trades", seen: 420, clicks: 6, place: 12.34 } }] },
  questions: { more: 0, ideas: [{ origin: "question", ref: "buyer_question.no_app", title: "Does my team have to install an app?", repeats: null, gap: null }] },
};
const VOICE: VoiceBody = { page: "voice", others: ["Dev Kowalczyk"], mine: { about: "Runs the sales team.", how: "Short sentences.", avoid: ["synergy"], stories: [{ title: "The parking lot", text: "I called eleven people to fill one shift." }], approvedAt: "2027-02-01T10:00:00.000Z", mark: "20" } };
const shown = (which: 0 | 1, body: Topics | VoiceBody) => homePage({ module: about, page: about.pages[which], sample: false, asOf: null, body });
const answers = (more: Answers = {}): Answers => writing({ session: signedIn(withWrite()), subPage: ({ params }) => (params.page === "topics" ? shown(0, TOPICS) : shown(1, VOICE)), ...more });

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const side = (page: Page) => page.getByRole("complementary", { name: "Help with this draft" });
const said = (page: Page) => page.locator(".said");
const OPEN = "/m/write?draft=draft-000001";

test("topics: loading, an error with another try, and an empty list", async ({ page, api }) => {
  const server = await api(answers({ subPage: NEVER }));
  await page.goto("/m/write/topics");
  await expect(page.getByText("Loading Topics")).toBeAttached();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: shown(0, { ...TOPICS, topics: [], search: null, pages: 0, questions: { ideas: [], more: 0 } }) });
  await button(page, "Try again").click();
  await expect(page.getByRole("heading", { name: "No topics yet" })).toBeVisible();
  await expect(page.getByText("No search numbers yet.")).toBeVisible();
  await expect(page.getByText("so nobody checked whether a topic repeats one")).toBeVisible();
});

test("topics: an idea goes on the list or is dropped, and a topic is added and edited by keyboard", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/write/topics");
  await expect(page.getByText("Just below the first page: /features/trades is at place 12.3, seen 420 times, with 6 clicks.")).toBeVisible();
  await expect(page.getByText("May repeat a page you have:")).toBeVisible();
  await button(page, "Drop clinic shift swap").click();
  await expect.poll(() => server.lastBody("decideIdea")).toEqual({ origin: "search", ref: "clinic shift swap", to: "dropped" });
  await expect(said(page)).toHaveText("Dropped: clinic shift swap");
  await button(page, "Add Does my team have to install an app?").click();
  await expect.poll(() => server.lastBody("decideIdea")).toEqual({ origin: "question", ref: "buyer_question.no_app", to: "idea" });

  await button(page, "Edit Filling a sick day").press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit this topic" });
  await dialog.getByRole("textbox", { name: "What it is about" }).fill("");
  await dialog.getByRole("button", { name: "Save" }).press("Enter");
  await expect(dialog.getByRole("textbox", { name: "What it is about" })).toBeFocused();
  server.now({ saveTopic: new Refusal(409, "topic_changed", "Someone else changed this topic since you opened it, so nothing was saved.", "Copy what you typed.") });
  await dialog.getByRole("textbox", { name: "What it is about" }).fill("A sick day, filled");
  await dialog.getByRole("button", { name: "Save" }).press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("nothing was saved");
  expect(server.lastBody("saveTopic")).toEqual({ title: "A sick day, filled", brief: "For office managers.", status: "planned", ownerId: "u1", dueOn: "2027-02-20", mark: "10" });
});

test("a topic starts a draft by way of a recipe, in the voice of someone who approved it", async ({ page, api }) => {
  const server = await api(answers({ module: writePage({ voices: [{ id: "u2", name: "Dev Kowalczyk" }] }) }));
  await page.goto("/m/write/topics");
  await page.getByRole("link", { name: "Start a draft: Filling a sick day" }).click();
  await expect(page.getByText("Pick what to write for your topic.")).toBeVisible();
  await page.getByRole("link", { name: "LinkedIn post" }).click();
  await expect(page.getByText("The title and the brief of your topic go in as material.")).toBeVisible();
  await page.getByRole("combobox", { name: "Whose voice is it in?" }).selectOption("Dev Kowalczyk");
  await button(page, "Write a draft").click();
  await expect.poll(() => server.lastBody("createDraft")).toMatchObject({ recipe: "linkedin-post", topic: "topic-0001", voice: "u2" });
});

type Review = NonNullable<Returns<"draft">["review"]>;
const REVIEW: Review = {
  current: true, at: "2027-03-02T09:00:00.000Z", by: "Dev Kowalczyk", ai: { language: "ran", buyer: "no_buyer" }, more: false, leftOut: true,
  comments: [
    { id: "claim_0001", pass: "stop", grade: "must", quote: "Clinics cut overtime by 31% with us.", note: "Nobody can sign this off.", status: "open" },
    { id: "ai_000001", pass: "machine", grade: "should", quote: "You build the schedule for three sites, so you hear about a gap first.", note: "Say what the gap is.", status: "open" },
    { id: "code_0001", pass: "filler", grade: "small", quote: "These words are gone.", note: "Cut it.", status: "dismissed" },
  ],
};

test("the quality check: what it found, what didn't run, and an answer to a comment", async ({ page, api }) => {
  const server = await api(answers({ reviewDraft: { ...DRAFT, review: REVIEW }, decideComment: { ...DRAFT, review: { ...REVIEW, comments: REVIEW.comments.map((one) => (one.id === "ai_000001" ? { ...one, status: "dismissed" as const } : one)) } } }));
  await page.goto(OPEN);
  await button(page, "Check this draft").click();
  await expect.poll(() => server.lastBody("reviewDraft")).toEqual({ mark: "mark-1" });
  await expect(said(page)).toHaveText("Checked. 2 comments.");
  await expect(side(page).getByText("The doubtful buyer didn't read it.")).toBeVisible();
  await expect(side(page).getByText("Lines with a contact detail, or that are internal, didn't go to the AI.")).toBeVisible();
  await expect(button(page, /^Leave it as it is: Clinics cut/)).toHaveCount(0);
  await button(page, /^Leave it as it is: You build/).click();
  await expect.poll(() => server.lastBody("decideComment")).toEqual({ status: "dismissed" });
  await expect(side(page).getByText("Answered (2)")).toBeVisible();
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Something else.");
  await expect(side(page).getByText("For an earlier version")).toBeVisible();
  await expect(button(page, "Save and check")).toBeVisible();
  // An answer to a comment leaves alone what isn't saved yet.
  await side(page).getByText("Answered (2)").click();
  await button(page, "Open again: These words are gone.").click();
  await expect.poll(() => server.lastBody("decideComment")).toEqual({ status: "open" });
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveValue("Something else.");
});

test("without AI the check says what nobody looked for, and a failed check says why", async ({ page, api }) => {
  const server = await api(answers({ reviewDraft: REFUSED }));
  await page.goto(OPEN);
  await button(page, "Check this draft").click();
  await expect(side(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ reviewDraft: { ...DRAFT, review: { ...REVIEW, ai: { language: "off", buyer: "off" }, comments: [] } } });
  await button(page, "Check this draft").click();
  await expect(side(page).getByText("Only the rules in code ran, because the AI is switched off here.")).toBeVisible();
});

test("a legal topic asks for a sign-off, and a download is refused until it's there", async ({ page, api }) => {
  const draft = { ...DRAFT, text: LEGAL, claims: [], stops: [{ area: "legal" as const, text: LEGAL }] };
  const server = await api(answers({ draft, exportDraft: new Refusal(409, "draft_needs_sign_off", "Nobody has signed off this version of the text.", "Read the marked sentences.") }));
  await page.goto(OPEN);
  await button(page, "Download as Markdown").click();
  await expect(side(page).getByRole("alert")).toContainText("Nobody has signed off");
  await button(page, "Sign off this text").click();
  const dialog = page.getByRole("dialog", { name: "Sign off this text?" });
  await dialog.getByRole("button", { name: "I answer for it" }).click();
  await expect.poll(() => server.lastBody("signOffDraft")).toEqual({ mark: "mark-1" });
  await expect(side(page).getByRole("heading", { name: "Signed off" })).toBeVisible();
  await expect(side(page).getByText("Maya Ortiz answers for this version")).toBeVisible();
  await page.getByRole("textbox", { name: "Text", exact: true }).fill(`${LEGAL} Now.`);
  await expect(side(page).getByRole("heading", { name: "Needs a sign-off" })).toBeVisible();
});

test("a voice: saved for later, approved, and a mistake is marked at its field", async ({ page, api }) => {
  const server = await api(answers({ session: signedIn(asReader()) }));
  await page.goto("/m/write/voice");
  await expect(page.getByText("Owners and editors can pick your name for a draft.")).toBeVisible();
  await button(page, "Add a story").click();
  await button(page, "Save and approve").click();
  await expect(page.getByRole("group", { name: "Story 2" }).getByRole("textbox", { name: "Name" })).toBeFocused();
  await button(page, "Take out story 2").click();
  await page.getByRole("textbox", { name: "Words you never use (optional)" }).fill("synergy, leverage, synergy");
  await button(page, "Save for later").click();
  await expect.poll(() => server.lastBody("saveVoice")).toEqual({ about: "Runs the sales team.", how: "Short sentences.", avoid: ["synergy", "leverage"], stories: VOICE.mine!.stories, approve: false, mark: "20" });
  await expect(said(page)).toHaveText("Saved. Nobody can use it until you approve it.");
  await button(page, "Delete my profile").click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
  await expect(said(page)).toHaveText("Your voice profile is deleted.");
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, path: string, more?: Answers, open?: (page: Page) => Promise<void>][] = [
  ["topics", "/m/write/topics", {}, async (page) => { await page.getByText("Dropped (1)").click(); }],
  ["a topic", "/m/write/topics", {}, async (page) => { await button(page, "Add a topic").click(); }],
  ["your voice", "/m/write/voice"],
  ["a checked draft", OPEN, { draft: { ...DRAFT, text: `${DRAFT.text}\n\n${LEGAL}`, stops: [{ area: "legal", text: LEGAL }], review: REVIEW, voice: { name: "Dev Kowalczyk", open: false }, topic: { id: "topic-0001", title: "Filling a sick day" } } }, async (page) => { await page.getByText("Answered (1)").click(); }],
];
for (const [name, path, more, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers(more));
    await page.goto(path);
    await page.waitForFunction(() => document.querySelector("h2") && !document.querySelector(".skeleton"));
    await open?.(page);
    const check = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/studio-${name.replace(/\W+/g, "-")}-${how}.png`, fullPage: true });
    };
    await check("light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}
