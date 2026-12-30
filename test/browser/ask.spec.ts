// The Ask page: asking, what an answer opens, saving, and every way it can stop.
import type { Page } from "@playwright/test";
import { ANSWER, CHATS, given, PLAIN, stop, turn } from "./answers.ts";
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
  await expect.poll(() => server.lastBody("ask")).toEqual({ question: "how many leads\nlast week?", chat: null, turn: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  const answer = page.getByRole("article", { name: ANSWER.question });
  await expect(answer.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(answer).toContainText("You got 311 new leads last week."); // 31, and the mark of source 1
  await expect(answer).toContainText("First call with Marlow Clinics");
  await expect(answer).toContainText("Late: New leads may be missing the newest days.");
  await expect(answer).toContainText("Sample data was loaded, so this can include the made-up company.");
  const next = page.getByRole("textbox", { name: "Ask a follow-up" });
  await expect(next).toHaveValue("");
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
  await expect.poll(() => server.lastBody("askReady")).toMatchObject({ id: "campaigns_now", chat: null });
  // Without AI, only the questions that need none are offered.
  server.now({ module: askPage({ ...full, ai: "off" }) });
  await page.goto("/m/ask");
  await expect(shown).toHaveText([1, 2, 3, 4, 5, 6].map(label));
  await expect(list).toContainText("These use no AI. They always work.");
});

test("a ready-made question needs no AI", async ({ page, api }) => {
  const server = await api({ session: withAsk() });
  await page.goto("/m/ask");
  await page.getByRole("button", { name: PLAIN.question }).click();
  await expect.poll(() => server.lastBody("askReady")).toMatchObject({ id: "leads_week", chat: null });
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
  const ask = async () => { await page.getByRole("textbox").fill("how many leads?"); await page.keyboard.press("Enter"); await page.waitForFunction(() => "sendLine" in window); };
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
    await page.goto("/m/ask");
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
  await page.goto("/m/ask");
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

test.describe("a chat", () => {
  const second = { ...ANSWER, question: "and the month before?" };
  const asked = (page: Page, question: string) => page.getByRole("textbox").fill(question).then(() => page.keyboard.press("Enter"));

  test("a follow-up goes on in the same chat, shows how it was read and what was looked at", async ({ page, api }) => {
    const server = await api({ session: withAsk() });
    await page.goto("/m/ask");
    await asked(page, "how many leads last week?");
    await expect(page).toHaveURL("/m/ask?chat=chat-1");
    server.now({ ask: { ...given(second, { id: "turn-2", reading: "How many leads did we get in January?" }), chat: { id: "chat-1", title: ANSWER.question } } });
    await asked(page, "and the month before?");
    const answers = page.getByRole("article");
    await expect(answers).toHaveCount(2);
    expect(server.last("ask").body).toMatchObject({ question: "and the month before?", chat: "chat-1" });
    const last = answers.last();
    await expect(last.getByRole("heading", { level: 2, name: second.question })).toBeFocused();
    await expect(last).toContainText("I read this as: How many leads did we get in January?");
    await last.getByText("What I looked at").click();
    await expect(last.getByRole("link", { name: "Numbers: New leads" })).toHaveAttribute("href", /^\/m\/numbers/);
    // The browser sends no earlier answer along.
    expect(server.last("ask").body).toEqual({ question: "and the month before?", chat: "chat-1", turn: expect.any(String) });
    expect(server.sent.filter(({ key }) => key === "chat")).toEqual([]);
    await page.getByRole("link", { name: "New chat" }).click();
    await expect(answers).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Your question" })).toBeVisible();
  });

  test("a lost connection asks again under the same ID, and another question gets its own", async ({ page, api }) => {
    const server = await api({ session: withAsk(), ask: REFUSED });
    await page.goto("/m/ask");
    const turns: string[] = [];
    for (const question of ["how many leads?", "how many leads?", "how many visits?"]) {
      const before = server.sent.length;
      await asked(page, question);
      await expect.poll(() => server.sent.length).toBeGreaterThan(before);
      await expect(page.getByRole("alert")).toBeFocused();
      await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeVisible();
      turns.push((server.last("ask").body as { turn: string }).turn);
    }
    expect(turns[0]).toBe(turns[1]);
    expect(turns[2]).not.toBe(turns[0]);
  });

  test("an older chat opens from the list, by keyboard, and can be renamed and deleted", async ({ page, api }) => {
    const server = await api({ session: withAsk(), chats: CHATS, chat: { id: "chat-2", title: "Prices for the board meeting", turns: [turn(PLAIN), turn(second, { id: "turn-2" })] } });
    await page.goto("/m/ask");
    const list = page.getByRole("region", { name: "Your chats" });
    await expect(list).toContainText("An owner can't either. A chat is deleted 90 days after its last question.");
    await list.getByRole("link", { name: "Prices for the board meeting" }).press("Enter");
    await expect(page).toHaveURL("/m/ask?chat=chat-2");
    await expect(page.getByRole("article")).toHaveCount(2);
    await expect(page.locator(".chat-bar p")).toBeFocused();
    expect(server.last("chat").params).toEqual({ id: "chat-2" });

    await list.getByRole("button", { name: "Rename the chat: Prices for the board meeting" }).click();
    const name = page.getByRole("dialog").getByRole("textbox", { name: "Name" });
    await name.fill("Board, March");
    await name.press("Enter");
    await expect(page.getByText("The chat has a new name.")).toBeVisible();
    expect(server.last("renameChat")).toMatchObject({ params: { id: "chat-2" }, body: { title: "Board, March" } });
    await expect(page.locator(".chat-bar")).toContainText("Board, March");

    await list.getByRole("button", { name: "Delete the chat: Prices for the board meeting" }).click();
    await expect(page.getByRole("dialog")).toContainText("Answers you saved from it stay.");
    server.now({ chats: { ...CHATS, chats: CHATS.chats.slice(0, 1) } });
    await page.getByRole("dialog").getByRole("button", { name: "Delete it" }).click();
    await expect(page).toHaveURL("/m/ask");
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(list.getByRole("listitem")).toHaveCount(1);
  });

  test("a chat that is loading, failed or gone says so", async ({ page, api }) => {
    const server = await api({ session: withAsk(), chat: NEVER });
    await page.goto("/m/ask?chat=chat-1");
    await expect(page.getByText("Loading this chat")).toBeAttached();
    server.now({ chat: REFUSED });
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
    server.now({ chat: { id: "chat-1", title: "Leads", turns: [turn(PLAIN)] } });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("article")).toHaveCount(1);
    server.now({ chat: new Refusal(404, "not_found", "x", "y") });
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("It may have been deleted, or it's someone else's.");
    await page.getByRole("link", { name: "New chat" }).click();
    await expect(page.getByRole("textbox", { name: "Your question" })).toBeVisible();
  });

  test("older chats come on asking", async ({ page, api }) => {
    await api({ session: withAsk(), chats: ({ query }) => (query.before ? { chats: [{ id: "chat-9", title: "The oldest", lastAt: "2027-01-01T15:00:00.000Z" }], before: null, keepDays: 90 } : { ...CHATS, before: "1.chat-2" }) });
    await page.goto("/m/ask");
    await page.getByRole("button", { name: "Show older chats" }).click();
    await expect(page.getByRole("region", { name: "Your chats" }).getByRole("listitem")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Show older chats" })).toHaveCount(0);
  });

  test("a draft starts in Write from an answer or from asking for one, but not for a reader", async ({ page, api }) => {
    const session = withAsk();
    const withWrite = { ...session, modules: [...session.modules, { ...session.modules[0]!, name: "write", title: "Write" }] };
    const server = await api({ session: withWrite });
    await page.goto("/m/ask");
    await asked(page, "what did they say?");
    await expect(page.getByRole("link", { name: "an email" })).toHaveAttribute("href", "/m/write?recipe=cold-email&answer=turn-1");
    const draft = { ...ANSWER, kind: "plain" as const, question: "write an email about that", lines: [[{ kind: "text" as const, text: "Write can start that for you.", source: null }]], sources: [], notes: [], page: { title: "Cold email", description: "", link: "/m/write?recipe=cold-email&answer=turn-1", draft: true as const } };
    server.now({ ask: given(draft, { id: "turn-2", looked: [] }) });
    await asked(page, "write an email about that");
    const last = page.getByRole("article").last();
    await expect(last.getByRole("link", { name: 'Start with "Cold email"' })).toHaveAttribute("href", draft.page.link);
    await expect(last.getByRole("button", { name: "Save" })).toHaveCount(0);
    server.now({ session: { ...withWrite, person: READER.person }, ask: given(ANSWER) });
    await page.goto("/m/ask");
    await asked(page, "what did they say?");
    await expect(page.getByRole("article")).toBeVisible();
    await expect(page.getByText("Draft from this:")).toHaveCount(0);
  });

  test("nothing in an answer becomes a picture, a page or a link", async ({ page, api }) => {
    const text = '<img src="https://elsewhere.example/x.png"> ![x](https://elsewhere.example/y.png) [here](https://elsewhere.example)';
    await api({ session: withAsk(), ask: given({ ...ANSWER, lines: [[{ kind: "text", text, source: null }]], sources: [] }) });
    await page.goto("/m/ask");
    await asked(page, "show me a picture");
    const answer = page.getByRole("article");
    await expect(answer).toContainText(text);
    await expect(answer.locator("img, iframe, .answer-text a")).toHaveCount(0);
  });

  test("an owner chooses how long chats stay, and hears how many go tonight", async ({ page, api }) => {
    const server = await api({ chatDays: ({ query }) => ({ days: 90, older: query.days ? 4 : 0 }) });
    await page.goto("/settings#chats");
    const part = page.getByRole("region", { name: "Chats with Ask" });
    await part.getByRole("spinbutton").fill("30");
    await part.getByRole("button", { name: "Save days" }).click();
    await expect(page.getByRole("dialog", { name: "Delete 4 chats tonight?" })).toBeVisible();
    expect(server.sent.filter(({ key }) => key === "keepChats")).toEqual([]);
    await page.getByRole("dialog").getByRole("button", { name: "Keep 30 days and delete" }).click();
    await expect(page.getByText("Chats are deleted 30 days after their last question.")).toBeVisible();
    expect(server.last("keepChats").body).toEqual({ days: 30 });
  });
});
