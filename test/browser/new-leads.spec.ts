// New leads without an owner: the suggestion with its rule, the rules, and what the page says when it can't know.
import { LEADS, leadsAnswer, withLists, type Leads } from "./follow-ups-answers.ts";
import { dark } from "./looks.ts";
import { EDITOR, expect, NEVER, READER, REFUSED, Refusal, test, WITH_CONNECTIONS } from "./mock.ts";

const PATH = "/m/follow-ups/leads";
const ok = { ok: true } as const;
const came = (leads: Leads, session = withLists(EDITOR)) => ({ session, subPage: leadsAnswer(leads), newLeads: leads });

test("each lead shows who could take it, and the rule that says so", async ({ page, api }) => {
  await api(came(LEADS));
  await page.goto(PATH);
  const leads = page.getByRole("region", { name: "4 new leads without an owner" });
  for (const [who, words] of [["Dana Reyes", "Could go to Ari FalkOwns the company"], ["Sam Birch", "Could go to Bea LundRule: The West"], ["A new contact", "Could go to Cleo MarshRule: Everyone else, taking turns"], ["Noor Ellis", "No rule fits"]] as const) await expect(leads.getByRole("listitem").filter({ hasText: who })).toContainText(words);
  await expect(leads.getByRole("link", { name: "Harborlane Family Medicine" })).toHaveAttribute("href", "/m/accounts?company=c1");
  const rules = page.getByRole("region", { name: "Who could take a lead" });
  await expect(rules.getByRole("listitem").first()).toContainText("The owner of the companyAlways first");
  await expect(rules).toContainText("In West or Northwest · Clinic group · 50 staff or more");
  await expect(rules).toContainText("1 person in this rule left your CRM.");
});

test("a rule is added, changed, moved and deleted with the keyboard", async ({ page, api }) => {
  const server = await api({ ...came(LEADS), saveRoutingRule: ok, orderRoutingRules: ok, removeRoutingRule: ok });
  await page.goto(PATH);
  await page.getByRole("button", { name: "Add a rule" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Large groups");
  await dialog.getByLabel("Staff, at least").fill("many");
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Staff, at least")).toBeFocused();
  await expect(dialog.getByText("Enter a whole number, or leave it empty.")).toBeVisible();
  await dialog.getByLabel("Staff, at least").fill("1,000");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Pick at least one person.")).toBeVisible();
  await dialog.getByLabel("Region").fill("West, South");
  await dialog.getByLabel("Ari Falk").check();
  await dialog.getByLabel("Cleo Marsh").check();
  server.now({ saveRoutingRule: new Refusal(409, "rule_owner_gone", "Someone in this rule isn't an owner in your CRM any more.", "Reload the page and pick who should get these leads.") });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("isn't an owner in your CRM any more");
  const first = server.last("saveRoutingRule")!;
  server.now({ saveRoutingRule: ok });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  // The same ID both times, so trying again never adds a second one.
  expect(server.last("saveRoutingRule")).toMatchObject({ params: first.params, body: { name: "Large groups", enabled: true, regions: ["West", "South"], segments: [], minEmployees: 1000, maxEmployees: null, ownerIds: ["o1", "o3"] } });
  await page.getByRole("button", { name: "Change The West" }).click();
  await expect(dialog.getByLabel("Region")).toHaveValue("West, Northwest");
  await expect(dialog.getByLabel("Bea Lund")).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Move up: Everyone else" }).click();
  await expect.poll(() => server.last("orderRoutingRules")?.body).toEqual({ ids: ["r2", "r1"] });
  await page.getByRole("button", { name: "Delete The West" }).click();
  await dialog.getByRole("button", { name: "Delete it" }).click();
  await expect.poll(() => server.last("removeRoutingRule")?.params).toMatchObject({ id: "r1" });
});

test("a reader can't change the rules, and the page says what it can't know", async ({ page, api }) => {
  const server = await api(came({ ...LEADS, canEdit: false }, withLists(READER)));
  await page.goto(PATH);
  await expect(page.getByText("Owners and editors can change these.")).toBeVisible();
  await expect(page.locator("#main").getByRole("button")).toHaveCount(0);
  const show = async (more: Partial<Leads>) => { const leads = { ...LEADS, leads: [], total: 0, ...more }; server.now({ ...came(leads, withLists(WITH_CONNECTIONS)) }); await page.reload(); };
  await show({});
  await expect(page.getByText("Every new lead of the last 30 days has an owner.")).toBeVisible();
  await show({ state: "silent", silent: ["Our CRM"] });
  await expect(page.getByText("Our CRM hasn't told us who owns a contact or a company.")).toBeVisible();
  await show({ state: "none", rules: [], owners: [] });
  await expect(page.getByText("No tool brings new leads yet")).toBeVisible();
  await expect(page.getByText("so a lead from a new company gets no suggestion")).toBeVisible();
  await expect(page.getByText("Your CRM hasn't sent the names of its owners yet")).toBeVisible();
});

test("the page while it loads, and when it fails", async ({ page, api }) => {
  const server = await api({ ...came(LEADS), subPage: NEVER });
  await page.goto(PATH);
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: leadsAnswer(LEADS) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("4 new leads without an owner")).toBeVisible();
});

test("nothing is cut off, and pictures of it", async ({ page, api }) => {
  await api(came(LEADS));
  for (const [how, width, colorScheme] of [["light", 1280, "light"], ["dark", 1280, "dark"], ["phone", 320, "dark"]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(PATH);
    await expect(page.getByText("4 new leads without an owner")).toBeVisible();
    await dark(page, colorScheme === "dark");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), how).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-leads-${how}.png`, fullPage: true });
    await page.getByRole("button", { name: "Change The West" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-leads-rule-${how}.png` });
  }
});
