// The page "Internal links": its states, the look over the website, deciding, and how it looks and reads.
import type { Returns } from "../../src/core/contract.ts";
import type { LinksBody } from "../../src/modules/write/output.ts";
import { looksRight } from "./looks.ts";
import { type Answers, expect, homeModule, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";

const about: Returns<"subPage">["module"] = { ...homeModule, name: "write", title: "Write", description: "First drafts.", menu: { group: "work", note: null }, release: 3, pages: [{ name: "links", title: "Internal links", section: "Your website", description: "Places on your own pages where a link would help.", needs: [], reads: [], dataReady: true }] };
const owner = { ...OWNER, modules: [homeModule, about] }, reader = { ...READER, modules: [homeModule, about] };
const page = (path: string, title: string | null) => ({ url: `https://harborlane.example${path}`, title });
const SICK = page("/guides/sick-days", "Covering sick days"), ON_CALL = page("/guides/on-call", "On-call schedules that people accept");
const LINK: LinksBody["links"][number] = { id: "l1", from: SICK, to: ON_CALL, phrase: "on-call schedule", sentence: "A fair on-call schedule means that nobody is talked into coming in.", state: "open", by: null, at: null, onSite: null };
const decided = { by: "Dev Kowalczyk", at: "2027-03-01T15:00:00.000Z" };
const FULL: LinksBody = {
  page: "links", canEdit: true, ai: "on", sample: false,
  round: { startedAt: "2027-03-01T15:00:00.000Z", pages: 240, done: 200, left: 0, later: 40, failed: 2, refused: 1, unanswered: 1, cut: 1, untitled: 3 },
  links: [LINK, { ...LINK, id: "l2", to: page("/guides/float", null), phrase: "small float pool", sentence: "Some keep a small float pool for that." },
    { ...LINK, id: "l3", from: ON_CALL, to: SICK, phrase: "call in sick", sentence: "Two people call in sick.", state: "approved", ...decided, onSite: "there" },
    { ...LINK, id: "l4", from: page("/pricing", "Pricing"), phrase: "on call", sentence: "Somebody is on call.", state: "approved", ...decided, onSite: "gone" },
    { ...LINK, id: "l5", from: page("/a", "A"), state: "rejected", ...decided }],
};
const FRESH: LinksBody = { ...FULL, links: [], round: { startedAt: null, pages: 240, done: 0, left: 0, later: 240, failed: 0, refused: 0, unanswered: 0, cut: 0, untitled: 0 } };
const pageOf = (body: LinksBody): Returns<"subPage"> => ({ module: about, page: about.pages[0]!, state: "ready", asOf: null, sample: body.sample, body });
const answers = (body = FULL, more: Answers = {}): Answers => ({ session: owner, subPage: pageOf(body), decideLink: { ok: true }, lookForLinks: { looked: 8, found: 1, left: 0 }, ...more });
const AT = "/m/write/links";

test("loading, error, and the first look", async ({ page, api }) => {
  const server = await api(answers(FRESH, { subPage: NEVER }));
  await page.goto(AT);
  await expect(page.getByRole("heading", { level: 1, name: "Internal links" })).toBeVisible();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: pageOf(FRESH) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "No links suggested yet" })).toBeVisible();
  await expect(page.getByText("Groundroot knows 240 pages.")).toBeVisible();
  await page.getByRole("button", { name: "Look for links" }).click();
  await expect(page.getByRole("status").filter({ hasText: "8 pages looked at, 1 new link suggested." })).toBeVisible();
  expect(server.sent.filter((one) => one.key === "lookForLinks").map((one) => one.body)).toEqual([{ start: true }]);
});

test("a look goes on until nothing is left, and a refusal says what to do", async ({ page, api }) => {
  const server = await api(answers(FULL, { lookForLinks: { looked: 8, found: 0, left: 3 } }));
  await page.goto(AT);
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(page.getByText("3 to go. You can leave this page.")).toBeVisible();
  server.now({ lookForLinks: new Refusal(503, "ai_unavailable", "The AI service didn't answer in time.", "Try again in a minute.") });
  await expect(page.getByRole("alert")).toContainText("The AI service didn't answer in time.");
  await expect(page.getByRole("button", { name: "Look again" })).toBeEnabled();
  expect(server.sent.filter((one) => one.key === "lookForLinks").slice(1).every((one) => (one.body as { start: boolean }).start === false)).toBe(true);
});

test("what a look left out is said", async ({ page, api }) => {
  await api(answers());
  await page.goto(AT);
  for (const line of ["200 of 240 pages looked at.", "2 pages couldn't be read.", "1 page asked programs to stay away.", "For 1 page the AI gave no usable answer.", "1 page is so long", "40 pages don't fit into this round", "3 pages aren't known by title yet"]) await expect(page.getByText(line)).toBeVisible();
});

test("a person decides, and sees how an approved link stands", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto(AT);
  await expect(page.locator("mark").first()).toHaveText("on-call schedule");
  await expect(page.getByText("On your website", { exact: true })).toBeVisible();
  await expect(page.getByText("The page changed")).toBeVisible();
  await page.getByRole("button", { name: 'Approve: "on-call schedule" to On-call schedules that people accept' }).click();
  await expect(page.getByRole("status").filter({ hasText: "Now add it on your website." })).toBeVisible();
  await page.getByRole("button", { name: 'No: "small float pool" to /guides/float' }).click();
  await expect.poll(() => server.sent.filter((one) => one.key === "decideLink").map((one) => one.body)).toEqual([{ to: "approved" }, { to: "rejected" }]);
});

test("without AI, and for a reader, there is nothing to press", async ({ page, api }) => {
  const server = await api(answers({ ...FULL, ai: "off" }));
  await page.goto(AT);
  await expect(page.getByText("This needs the AI, which is switched off here.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Look/ })).toHaveCount(0);
  server.now({ session: reader, subPage: pageOf({ ...FULL, canEdit: false, ai: null, links: FULL.links.filter((one) => one.state === "approved") }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Approved" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
});

for (const [name, body] of [["full", FULL], ["first", FRESH], ["sample", { ...FULL, sample: true }]] as const) {
  test(`looks right: ${name}`, async ({ page, api }) => {
    await api(answers(body));
    await page.goto(AT);
    await expect(page.getByRole("heading", { level: 1, name: "Internal links" })).toBeVisible();
    await expect(name === "first" ? page.getByRole("button", { name: "Look for links" }) : page.locator("mark").first()).toBeVisible();
    await looksRight(page, `internal-links-${name}`, true);
  });
}
