// The page "AI answers": its states, every flow in it, and how it looks and reads.
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { AnswersBody } from "../../src/modules/signals/output.ts";
import { looksRight } from "./looks.ts";
import { type Answers, connectionsModule, expect, homeModule, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";

const about: Returns<"subPage">["module"] = { ...homeModule, name: "signals", title: "Signals", description: "What changed outside.", menu: { group: "work", note: null }, release: 4, pages: [{ name: "answers", title: "AI answers", section: "Look outside", description: "What AI models answer when a buyer asks them.", needs: [], reads: [], dataReady: true }] };
const owner = { ...OWNER, modules: [homeModule, about, connectionsModule] }, reader = { ...READER, modules: [homeModule, about] };
const answer = (more: Partial<AnswersBody["questions"][number]["answers"][number]> = {}): AnswersBody["questions"][number]["answers"][number] => ({
  id: "a1", title: "OpenAI", model: "model-a", askedAt: "2027-03-01T11:45:00.000Z", named: ["Brindlecrew", "Harbor Lane"],
  text: "Two come up.\n\nBrindlecrew is large [1]. Harbor Lane takes three months to set up [2]. <img src=x onerror=alert(1)> [Click me](https://evil.example)",
  cited: [{ url: "https://brindlecrew.example/pricing", title: "Brindlecrew pricing", own: false }, { url: "http://old.example/list", title: "An old list", own: false }, { url: "https://harborlane.example/", title: null, own: true }], ...more,
});
const FULL: AnswersBody = {
  page: "answers", canEdit: true, isOwner: true, sample: false, month: "2027-03", months: ["2027-03", "2027-02"], thisMonth: "2027-03", us: "Harbor Lane",
  counts: [{ provider: "openai", title: "OpenAI", answers: 2, namesUs: 1, firstUs: 0, citesUs: 1, before: { answers: 2, namesUs: 0 } }, { provider: "perplexity", title: "Perplexity", answers: 1, namesUs: 0, firstUs: 0, citesUs: 0, before: null }],
  names: [{ name: "Brindlecrew", own: false, answers: 3 }, { name: "Harbor Lane", own: true, answers: 1 }],
  claims: [
    { id: "c1", answerId: "a1", sentence: "Harbor Lane takes three months to set up.", fact: "A typical clinic is live nine days after it signs.", factKey: "proof.setup_time", state: "open", by: null, at: null, title: "OpenAI", question: "How long does the setup take?" },
    { id: "c2", answerId: "a2", sentence: "Harbor Lane costs $19.", fact: "The Standard plan is $9 per person per month.", factKey: "price.standard", state: "wrong", by: "Dev Kowalczyk", at: "2027-03-01T15:00:00.000Z", title: "Perplexity", question: "What is the best tool?" },
  ],
  unchecked: 1, skipped: 2,
  questions: [
    { id: "q1", question: "How long does the setup take?", on: true, namesUs: false, answers: [answer(), answer({ id: "a2", title: "Perplexity", named: [], cited: [], text: "It depends." })] },
    { id: "q2", question: "What is the best tool?", on: false, namesUs: false, answers: [] }, { id: "q3", question: "Is Harbor Lane any good?", on: true, namesUs: true, answers: [] },
  ],
  companies: [
    { kind: "openai", title: "OpenAI", state: "on", why: null, calls: 3, answers: 1 }, { kind: "anthropic", title: "Anthropic", state: "off", why: null, calls: 0, answers: 0 },
    { kind: "perplexity", title: "Perplexity", state: "stopped", why: { what: "Your account there has no credit left.", next: "Add some there." }, calls: 4, answers: 1 },
  ],
  willAsk: 2, mostCalls: 40, cost: { lowUsd: 0.021, highUsd: 0.74, pricesFrom: "2026-12-30" },
};
const EMPTY: AnswersBody = { ...FULL, month: null, months: [], counts: [], names: [], claims: [], unchecked: 0, skipped: 0, questions: [], willAsk: 0, companies: FULL.companies.map((one) => ({ ...one, state: "none", why: null, calls: 0, answers: 0 })) };
const pageOf = (body: AnswersBody, more: Partial<Returns<"subPage">> = {}): Returns<"subPage"> => ({ module: about, page: about.pages[0]!, state: "ready", asOf: null, sample: false, body, ...more });
const answers = (body = FULL, more: Answers = {}): Answers => ({ session: owner, subPage: pageOf(body), addQuestions: { added: 2 }, switchQuestion: { ok: true }, removeQuestion: { ok: true }, switchAsking: { ok: true }, decideClaim: { ok: true }, ...more });
const bodies = (server: { sent: { key: string; body: unknown }[] }, key: string) => server.sent.filter((one) => one.key === key).map((one) => one.body);
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const AT = "/m/signals/answers";

test("loading, error, empty and nothing asked yet", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { subPage: NEVER }));
  await page.goto(AT);
  await expect(page.getByRole("heading", { level: 1, name: "AI answers" })).toBeVisible();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: pageOf(EMPTY) });
  await button(page, "Try again").click();
  await expect(page.getByRole("heading", { name: "No questions yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Connections for OpenAI" })).toHaveAttribute("href", "/m/connections");
  server.now({ subPage: pageOf({ ...FULL, month: null, months: [], counts: [], names: [], claims: [] }) });
  await page.reload();
  await expect(page.getByText("No answers yet. The questions are asked in the morning")).toBeVisible();
});

test("an answer is plain text, and only an https page can be opened", async ({ page, api }) => {
  await api(answers());
  await page.goto(AT);
  await expect(page.getByRole("group", { name: "Answers that name Harbor Lane" }).getByRole("row", { name: /OpenAI/ })).toContainText("1 of 20 of 20 of 21 of 2");
  await expect(page.getByRole("row", { name: /Perplexity/ })).toContainText("Not known");
  await page.getByText("OpenAI: names Brindlecrew, Harbor Lane").click();
  const text = page.locator(".model-text").first();
  await expect(text).toContainText("<img src=x onerror=alert(1)> [Click me](https://evil.example)");
  await expect(text.locator("a, img")).toHaveCount(0);
  await expect(page.locator(".cited").first().getByRole("link")).toHaveText([/Brindlecrew pricing/, /https:\/\/harborlane\.example\//]);
  await expect(page.getByText("1 answer isn't compared yet.")).toBeVisible();
  await expect(page.getByText("2 sentences were left out of the comparison")).toBeVisible();
  await expect(page.getByText("It holds a name of your company.")).toBeVisible();
});

test("a person decides about each sentence", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto(AT);
  await button(page, /^It's wrong: Harbor Lane takes/).click();
  await expect(page.getByRole("status").filter({ hasText: "Marked as wrong." })).toBeVisible();
  await page.getByText("Show 1 you decided about").click();
  await expect(page.getByText("Decided by Dev Kowalczyk")).toBeVisible();
  await button(page, /^Decide again/).click();
  await expect.poll(() => bodies(server, "decideClaim")).toEqual([{ claim: "c1", to: "wrong" }, { claim: "c2", to: "open" }]);
});

test("adding questions keeps what was typed when it is refused, and pausing and deleting work", async ({ page, api }) => {
  const server = await api(answers(FULL, { addQuestions: new Refusal(400, "answers_names_us", "A question names your own company, so the answer would always be about you.", "Ask in another way.") }));
  await page.goto(AT);
  await button(page, "Add questions").click();
  await dialog(page).getByLabel("One question on each line").fill("Is Harbor Lane good?\n\nWhich tool is best?");
  await button(page, "Add them").click();
  await expect(dialog(page).getByRole("alert")).toContainText("A question names your own company");
  await expect(dialog(page).getByLabel("One question on each line")).toHaveValue(/Harbor Lane/);
  server.now({ addQuestions: { added: 2 } });
  await button(page, "Add them").click();
  await expect(page.getByRole("status").filter({ hasText: "2 questions added." })).toBeVisible();
  expect(bodies(server, "addQuestions").at(-1)).toEqual({ questions: ["Is Harbor Lane good?", "Which tool is best?"] });
  await button(page, "Pause: How long does the setup take?").click();
  await expect.poll(() => bodies(server, "switchQuestion")).toEqual([{ on: false }]);
  await button(page, "Delete: What is the best tool?").click();
  await expect(dialog(page)).toContainText("Every answer to it is deleted too");
  await button(page, "Delete it").click();
  await expect(page.getByRole("status").filter({ hasText: "are deleted." })).toBeVisible();
});

test("an owner sees the likely cost before switching it on", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto(AT);
  await expect(page.getByText("Your account there has no credit left. Add some there.")).toBeVisible();
  await button(page, "Switch on: Anthropic").click();
  await expect(dialog(page)).toContainText("Likely between $0.02 and $0.74 a month for your 2 questions.");
  await expect(dialog(page)).toContainText("never asked more than 40 times a month");
  expect(bodies(server, "switchAsking")).toEqual([]);
  await button(page, "Switch it on").click();
  await expect.poll(() => bodies(server, "switchAsking")).toEqual([{ on: true }]);
  await button(page, "Switch off: OpenAI").click();
  await expect.poll(() => bodies(server, "switchAsking")).toEqual([{ on: true }, { on: false }]);
});

test("the used-up limit is said, and another month can be opened", async ({ page, api }) => {
  await api(answers({ ...FULL, companies: [{ ...FULL.companies[0]!, calls: 40 }, ...FULL.companies.slice(1)] }));
  await page.goto(AT);
  await expect(page.getByText("This month's 40 calls are used up")).toBeVisible();
  const asked = page.waitForRequest(/month=2027-02/);
  await page.getByLabel("Month", { exact: true }).selectOption("2027-02");
  await asked;
});

test("a reader reads, and changes nothing", async ({ page, api }) => {
  await api(answers({ ...FULL, canEdit: false, isOwner: false }, { session: reader }));
  await page.goto(AT);
  await expect(page.getByRole("heading", { name: "Sentences that don't fit your facts" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
});

for (const [name, body] of [["full", FULL], ["empty", EMPTY], ["sample", { ...FULL, sample: true }]] as const) {
  test(`looks right: ${name}`, async ({ page, api }) => {
    await api(answers(body));
    await page.goto(AT);
    await expect(page.locator("main h2").first()).toBeVisible();
    if (name === "full") await page.getByText("OpenAI: names Brindlecrew").click();
    await looksRight(page, `ai-answers-${name}`, true);
  });
}
test("looks right: the cost", async ({ page, api }) => {
  await api(answers());
  await page.goto(AT);
  await button(page, "Switch on: Anthropic").click();
  await expect(dialog(page)).toBeVisible();
  await looksRight(page, "ai-answers-cost", false);
});
