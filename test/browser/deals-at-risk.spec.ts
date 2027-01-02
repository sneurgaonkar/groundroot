// Deals at risk: the reasons and where they lead, whose deals, and what the page says when it can't know.
import { atRiskAnswer, RISKS, TEAM_RISKS, withLists, type Risks } from "./follow-ups-answers.ts";
import { EDITOR, expect, NEVER, READER, REFUSED, test, WITH_CONNECTIONS } from "./mock.ts";

const PATH = "/m/follow-ups/at-risk";
const came = (risks: Risks, session = withLists(EDITOR)) => ({ session, subPage: atRiskAnswer(risks), dealsAtRisk: risks });

test("each deal has its reasons, each reason leads to its record, and a draft is one click away", async ({ page, api }) => {
  await api(came(RISKS));
  await page.goto(PATH);
  await expect(page.getByText("3 of 9 open deals need a look.")).toBeVisible();
  const first = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Harborlane: all sites" }) });
  for (const [words, href] of [
    ["It was due to close on Feb 20, 2027.", "/m/accounts?company=c1#deal-d1"], ["They named Brindlecrew on the call of Feb 11, 2027.", "/m/voices?open=k1"],
    ["Only one person from the customer is involved.", "/m/accounts?company=c1#involved-d1"], ["The close date moved to a later day twice, last on Feb 2, 2027.", "/m/accounts?company=c1#entry-e4"],
    ["41 days in this stage, longer than 12 of 14 won deals were.", "/m/accounts?company=c1#entry-e3"],
  ] as const) await expect(first.getByRole("link", { name: words })).toHaveAttribute("href", href);
  await expect(first).toContainText("Next: Ask if it still goes ahead, and agree on a new date.");
  await expect(first.getByRole("link", { name: "Start a draft: Harborlane: all sites" })).toHaveAttribute("href", "/m/write?recipe=call-follow-up");
  // Without a company there is no page to lead to, and the reason still stands.
  const third = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "A deal without a company" }) });
  await expect(third).toContainText("No next meeting is booked.");
  await expect(third.getByRole("link")).toHaveText(["Start a draft"]);
  await expect(page.locator("#main")).not.toContainText("%");
});

test("an owner picks whose deals with the keyboard, and sees who owns each", async ({ page, api }) => {
  const asked: (string | undefined)[] = [];
  await api({ ...came(TEAM_RISKS, withLists(WITH_CONNECTIONS)), dealsAtRisk: ({ query }) => { asked.push(query.who); return { ...TEAM_RISKS, who: query.who ?? "all" }; } });
  await page.goto(PATH);
  await expect(page.getByRole("listitem").filter({ hasText: "Harborlane" }).first()).toContainText("Ari Falk");
  await expect(page.getByRole("listitem").filter({ hasText: "Aspenfield Clinic" }).first()).toContainText("Nobody owns it in the CRM");
  await page.getByLabel("Whose list").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page).toHaveURL(/who=o1/);
  await expect.poll(() => asked.at(-1)).toBe("o1");
});

test("a reader sees no draft, and an empty list says why", async ({ page, api }) => {
  const server = await api(came(RISKS, withLists(READER)));
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "Harborlane: all sites" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Start a draft/ })).toHaveCount(0);
  const show = async (more: Partial<Risks>) => { const risks = { ...RISKS, deals: [], total: 0, ...more }; server.now({ subPage: atRiskAnswer(risks), dealsAtRisk: risks }); await page.reload(); };
  await show({});
  await expect(page.getByText("No deal needs a look")).toBeVisible();
  await show({ open: 0, meetings: false, competitors: false });
  await expect(page.getByText("You own no open deal in your CRM.")).toBeVisible();
  await expect(page.getByText("We can't know for every deal whether a meeting is booked")).toBeVisible();
  await expect(page.getByText("Brain names no competitor yet")).toBeVisible();
  await show({ linked: false });
  await expect(page.getByText("We don't know yet who you are in the CRM")).toBeVisible();
  await show({ late: true });
  await expect(page.getByText("Some of this may be out of date.")).toBeVisible();
});

test("the page while it loads, and when it fails", async ({ page, api }) => {
  const server = await api({ ...came(RISKS), subPage: NEVER });
  await page.goto(PATH);
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: atRiskAnswer(RISKS) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("3 of 9 open deals need a look.")).toBeVisible();
});
