// The Ask page: asking, what an answer opens, saving, and every way it can stop.
import type { Page } from "@playwright/test";
import { ANSWER, given, PLAIN, stop } from "./answers.ts";
import { askPage, expect, NEVER, READER, Refusal, REFUSED, test, withAsk } from "./mock.ts";

const OFF = new Refusal(409, "ai_off", "The AI is switched off here, so nothing was sent to it.", "Use the ready-made questions below. They work without AI.");
const LIMIT = new Refusal(429, "ai_limit", "This month's AI spending limit is used up.", "Use the ready-made questions, which are free.");
const MANY = new Refusal(429, "too_many_tries", "That was too many tries.", "Wait 15 minutes, then try again.");

test("asking by keyboard moves to the answer, and its numbers open their rows", async ({ page, api }) => {
  const server = await api({ session: withAsk(READER) });
  await page.goto("/m/ask");
  const box = page.getByRole("textbox", { name: "Your question" });
  await box.focus();
  await page.keyboard.type("how many leads");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("last week?");
  await page.keyboard.press("Enter");
  expect(server.last("ask").body).toEqual({ question: "how many leads\nlast week?" });
  const answer = page.getByRole("article", { name: ANSWER.question });
  await expect(answer.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(answer).toContainText("You got 311 new leads last week."); // 31, and the mark of source 1
  await expect(answer).toContainText("First call with Marlow Clinics");
  await expect(answer).toContainText("Late: New leads may be missing the newest days.");
  await expect(answer).toContainText("Sample data was loaded, so this can include the made-up company.");
  await expect(box).toHaveValue("");
  await answer.getByRole("link", { name: "31", exact: true }).click();
  await expect(page).toHaveURL("/m/numbers?metric=leads&from=2027-02-22&to=2027-02-28");
});

test("an empty question is marked, and nothing is sent", async ({ page, api }) => {
  const server = await api({ session: withAsk() });
  await page.goto("/m/ask");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Your question" });
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription(/Type a question\./);
  expect(server.sent.filter((item) => item.key === "ask")).toEqual([]);
});

test("six good questions show first, and the rest behind one click", async ({ page, api }) => {
  const label = (n: number) => `Ready question ${n}?`;
  const ids = ["leads_week", "pipeline_change", "spend_channels", "customers_price", "won_quarter", "qualified_month", "campaigns_now"] as const;
  const full = { ready: ids.map((id, i) => ({ id, label: label(i + 1) })), examples: ["Typed one?", "Typed two?", "Typed three?"] };
  const server = await api({ session: withAsk(), module: askPage(full) });
  await page.goto("/m/ask");
  const list = page.getByRole("region", { name: "Good questions to start with" });
  const shown = list.locator("li:visible");
  await expect(shown).toHaveText([...[1, 2, 3, 4].map((n) => `${label(n)} No AI`), "Typed one?", "Typed two?"]);
  await expect(list).toContainText("The ones marked “No AI” always work.");
  await list.getByText("More questions").press("Enter");
  await expect(shown).toHaveCount(10);
  await list.getByRole("button", { name: label(7) }).click();
  expect(server.last("askReady").body).toEqual({ id: "campaigns_now" });
  // Without AI, only the questions that need none are offered.
  server.now({ module: askPage({ ...full, ai: "off" }) });
  await page.reload();
  await expect(shown).toHaveText([1, 2, 3, 4, 5, 6].map(label));
  await expect(list).toContainText("These use no AI. They always work.");
});

test("a ready-made question needs no AI", async ({ page, api }) => {
  const server = await api({ session: withAsk() });
  await page.goto("/m/ask");
  await page.getByRole("button", { name: PLAIN.question }).click();
  expect(server.last("askReady").body).toEqual({ id: "leads_week" });
  await expect(page.getByRole("article").getByRole("listitem").first()).toContainText("New leads, last week: 31");
  await page.getByText("New leads, week by week").click();
  await expect(page.getByRole("table")).toContainText("Feb 22 to Feb 28, 2027");
  expect(server.sent.filter((item) => item.key === "ask")).toEqual([]);
});

test("a slow answer says so, and can be stopped", async ({ page, api }) => {
  await page.clock.install();
  await api({ session: withAsk(), ask: NEVER });
  await page.goto("/m/ask");
  const box = page.getByRole("textbox", { name: "Your question" });
  await box.fill("how many leads?");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "how many leads?" })).toContainText("Looking it up…");
  await page.clock.runFor(9_000);
  await expect(page.getByText("Still working. The AI is slower than usual.")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Still working")).toBeHidden();
  await expect(page.getByRole("alert")).toBeHidden();
  // The question is still there to change.
  await expect(box).toHaveValue("how many leads?");
  await expect(box).toBeFocused();
  await page.keyboard.press("Enter");
  await page.clock.runFor(101_000);
  await expect(page.getByRole("alert")).toContainText("This is taking too long.");
});

/** Lets the test send an answer line by line, which the pretend server can't. */
const inParts = (page: Page) => page.addInitScript(() => {
  const real = window.fetch;
  window.fetch = async (address, init) => {
    if (String(address) !== "/api/ask") return real(address, init);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    Object.assign(window, { sendLine: (text: string) => void writer.write(new TextEncoder().encode(text)), endLines: () => void writer.close() });
    return new Response(readable, { headers: { "content-type": "application/x-ndjson" } });
  };
});
const sendLine = (page: Page, text: string) => page.evaluate((line) => (window as unknown as { sendLine: (line: string) => void }).sendLine(line), text);
const endLines = (page: Page) => page.evaluate(() => (window as unknown as { endLines: () => void }).endLines());

test("the numbers show while the AI still writes, and the answer takes their place", async ({ page, api }) => {
  await inParts(page);
  await api({ session: withAsk() });
  await page.goto("/m/ask");
  const ask = async () => { await page.getByRole("textbox", { name: "Your question" }).fill("how many leads?"); await page.keyboard.press("Enter"); await page.waitForFunction(() => "sendLine" in window); };
  await ask();
  const early = `${JSON.stringify({ early: PLAIN })}\n`;
  await sendLine(page, early.slice(0, 40)); // a line can arrive in pieces
  await sendLine(page, early.slice(40));
  await expect(page.getByText("New leads, last week: 31").first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "how many leads?" })).toContainText("This is what we looked up.");
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0); // not an answer yet
  await sendLine(page, `${JSON.stringify({ done: given(ANSWER) })}\n`);
  await endLines(page);
  await expect(page.getByRole("article", { name: ANSWER.question })).toContainText("new leads last week.");
  await expect(page.getByText("This is what we looked up.")).toBeHidden();
  await expect(page.locator(".early")).toHaveCount(0);

  // An error, and a line that breaks off, leave no half answer behind.
  for (const [last, says] of [[`${JSON.stringify({ error: { code: "internal", what: "Something went wrong on our side.", next: "Try again.", fields: {}, ref: "abc" } })}\n`, "Something went wrong on our side."], ['{"done": {"ans', "We couldn't reach Groundroot."]] as const) {
    await page.evaluate(() => { delete (window as unknown as { sendLine?: unknown }).sendLine; });
    await ask();
    await sendLine(page, early);
    await expect(page.locator(".early")).toBeVisible();
    await sendLine(page, last);
    await endLines(page);
    await expect(page.getByRole("alert")).toContainText(says);
    await expect(page.locator(".early")).toHaveCount(0);
  }
});

test("off, at its limit, refused, not found and failed each say what to do next", async ({ page, api }) => {
  const server = await api({ session: withAsk(), module: askPage({ ai: "limit" }) });
  await page.goto("/m/ask");
  await expect(page.getByText("This month's AI limit is used up.")).toBeVisible();
  await expect(page.getByRole("textbox")).toBeHidden();
  await expect(page.getByRole("button", { name: PLAIN.question })).toBeVisible();

  const ask = async () => { await page.getByRole("textbox").fill("How many leads will we get?"); await page.keyboard.press("Enter"); };
  server.now({ module: askPage(), ask: given(stop("refused", "I can't predict that. I only show what has already happened.", "Ask how the number moved over the last 12 weeks.")) });
  await page.reload();
  await ask();
  await expect(page.getByRole("article")).toContainText("Ask how the number moved over the last 12 weeks.");
  await expect(page.getByRole("article").getByRole("button")).toHaveCount(0);

  for (const [answer, words] of [[REFUSED, "Try again."], [MANY, "Wait 15 minutes, then try again."]] as const) {
    server.now({ ask: answer });
    await ask();
    await expect(page.getByRole("alert")).toContainText(words);
    await expect(page.getByRole("alert")).toBeFocused();
    await expect(page.getByRole("textbox")).toHaveValue("How many leads will we get?");
  }
  // The server found out that the AI is off or used up. The box goes, and the ready questions stay.
  for (const [answer, words] of [[OFF, "Typed questions are off."], [LIMIT, "This month's AI limit is used up."]] as const) {
    server.now({ ask: answer });
    await page.reload();
    await ask();
    await expect(page.getByText(words)).toBeVisible();
    await expect(page.getByRole("textbox")).toBeHidden();
    await expect(page.getByRole("button", { name: PLAIN.question })).toBeVisible();
  }
});

test("saving keeps the signed answer, and deleting asks first", async ({ page, api }) => {
  const server = await api({ session: withAsk(), saveAnswer: REFUSED });
  await page.goto("/m/ask");
  await expect(page.getByText("Nothing saved yet.")).toBeVisible();
  await page.getByRole("button", { name: PLAIN.question }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ saveAnswer: { id: "o1" }, answers: { answers: [{ id: "o1", answer: PLAIN }] } });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. It's in the list below.")).toBeVisible();
  expect(server.last("saveAnswer").body).toEqual({ sealed: "signed.answer" });

  const saved = page.getByRole("region", { name: "Saved answers" });
  await saved.getByText(PLAIN.question).click();
  await saved.getByRole("button", { name: `Delete the answer to: ${PLAIN.question}` }).click();
  server.now({ answers: { answers: [] } });
  await page.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByText("The saved answer is deleted.")).toBeVisible();
  await expect(saved).toContainText("Nothing saved yet.");
  expect(server.last("deleteAnswer").params).toEqual({ id: "o1" });
});

test("a fact opens in the Brain, but only while that page is on", async ({ page, api }) => {
  const fact = given({ ...ANSWER, lines: [[{ kind: "fact", text: "The Standard plan is $9.", source: "s1" }]], sources: [{ id: "s1", kind: "fact", label: "Approved fact: price standard", detail: null, link: "/m/brain?fact=price.standard" }] });
  const server = await api({ session: withAsk(), askReady: fact });
  await page.goto("/m/ask");
  await page.getByRole("button", { name: PLAIN.question }).click();
  await expect(page.getByRole("article")).toContainText("Approved fact: price standard");
  await expect(page.getByRole("article").getByRole("link")).toHaveCount(0);
  const session = withAsk();
  server.now({ session: { ...session, modules: [...session.modules, { ...session.modules[0]!, name: "brain", title: "Brain" }] } });
  await page.reload();
  await page.getByRole("button", { name: PLAIN.question }).click();
  await expect(page.getByRole("link", { name: "The Standard plan is $9." })).toHaveAttribute("href", "/m/brain?fact=price.standard");
});

test("copying takes the sources along", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await api({ session: withAsk(), ask: given(ANSWER) });
  await page.goto("/m/ask");
  await page.getByRole("button", { name: "How did new leads change last week" }).click();
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Copied, with its sources.")).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("You got 31 new leads last week.\nMarlow Clinics said: \"We found you through a colleague.\"");
  expect(text).toMatch(/- New leads, last week \(Feb 22 to Feb 28, 2027\): http.*\/m\/numbers\?metric=leads/);
});
