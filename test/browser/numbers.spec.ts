// The Numbers page and the numbers on Home.
import { BOARD, LATE, LEAD_ROWS } from "./board.ts";
import { expect, NEVER, numbersPage, READER, REFUSED, test, withNumbers } from "./mock.ts";

test("a card says its value, its change and its trend in words, and opens the rows", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/m/numbers");
  const leads = page.getByRole("article").filter({ has: page.getByRole("link", { name: "Leads", exact: true }) });
  await expect(leads).toContainText("31");
  await expect(leads).toContainText("Below the usual 56.");
  await expect(leads.getByRole("img")).toHaveAccessibleName("The last 12 weeks, from 52 to 31. Lowest 31, highest 60.");
  // What isn't known is never a zero.
  await expect(page.getByRole("article").filter({ has: page.getByRole("link", { name: "Ad spend" }) })).toContainText("Not known");
  await expect(page.getByRole("article").filter({ hasText: "Search clicks with your name" })).toContainText("Not complete");

  await leads.getByRole("link").click();
  await expect(page).toHaveURL(/metric=leads/);
  await expect(page.getByRole("heading", { level: 2, name: "Leads", exact: true })).toBeFocused();
  await expect(page.getByText("Marlow Clinics")).toBeVisible();
  await expect(page.getByText("Showing 2 of 31 rows.")).toBeVisible();
  await expect(page.getByText("Imported contacts don't count.")).toBeVisible();

  // More rows join the first ones, and a failure keeps them.
  server.now({ numberRows: REFUSED });
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByText("Marlow Clinics")).toBeVisible();
  server.now({ numberRows: { ...LEAD_ROWS, next: null, rows: [{ id: "l3", kind: "lead", title: "Pinecrest Care", detail: null, on: "2027-02-24", value: 1 }] } });
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByText("Showing 3 of 31 rows.")).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();

  await page.getByRole("button", { name: "LinkedIn" }).click();
  await expect(page.getByText("Only LinkedIn.")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
});

test("the bridge is a table that adds up, and each part opens its deals", async ({ page, api }) => {
  await api({ session: withNumbers() });
  await page.goto("/m/numbers");
  const bridge = page.getByRole("table", { name: /open pipeline went/ });
  await expect(bridge.getByRole("row")).toHaveText([/What happened/, /Open at the start\$1,310,000/, /New\+\$80,000/, /Raised\+\$25,000/, /Lowered−\$31,000/, /Won−\$48,000/, /Lost−\$156,000/, /Open at the end\$1,180,000/]);
  await expect(page.getByText(/5 open deals worth \$60,000 moved to a later month/)).toBeVisible();
  await bridge.getByRole("link", { name: "Lost" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Lost" })).toBeFocused();
  await expect(page.getByText("Bellwether Dental, 40 seats")).toBeVisible();
});

test("picking days works by keyboard, keeps the address, and refuses what can't be", async ({ page, api }) => {
  const server = await api({ session: withNumbers(READER) });
  await page.goto("/m/numbers");
  await page.getByRole("link", { name: "This week" }).focus();
  server.now({ numbers: LATE });
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/period=this_week/);
  await expect(page.getByRole("link", { name: "This week" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Late", { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Other days" }).click();
  await page.getByLabel("First day").fill("2027-02-20");
  await page.getByLabel("Last day").fill("2027-02-10");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page.getByText("The first day is after the last one.")).toBeVisible();
  server.now({ numbers: { ...BOARD, period: { from: "2027-02-01", to: "2027-02-10" } } });
  await page.getByLabel("First day").fill("2027-02-01");
  await page.getByRole("button", { name: "Show these days" }).click();
  await expect(page).toHaveURL(/from=2027-02-01&to=2027-02-10/);
  await expect(page.getByRole("heading", { name: "Feb 1, 2027 to Feb 10, 2027" })).toBeVisible();
});

test("another period loads, fails and tries again without losing the page", async ({ page, api }) => {
  const server = await api({ session: withNumbers(), numbers: NEVER });
  await page.goto("/m/numbers?period=last_4_weeks");
  await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeAttached();
  server.now({ numbers: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ numbers: BOARD });
  await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
});

test("a shared link to a period is answered by the page itself, without asking twice", async ({ page, api }) => {
  const opened = numbersPage(BOARD);
  const server = await api({ session: withNumbers(), module: { ...opened, body: { ...BOARD, preset: "last_4_weeks" } }, numbers: NEVER });
  const asked = page.waitForRequest(/\/api\/modules\/numbers/);
  await page.goto("/m/numbers?period=last_4_weeks");
  expect(new URL((await asked).url()).search).toBe("?period=last_4_weeks");
  await expect(page.getByRole("heading", { name: "Pipeline bridge" })).toBeVisible();
  expect(server.sent.some((item) => item.key === "numbers")).toBe(false);
});

test("Home shows what waits and links only to pages that are there", async ({ page, api }) => {
  const server = await api({ session: withNumbers() });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "1 problem to look at" })).toBeVisible();
  // Brain and Connections aren't in this workspace's menu.
  await expect(page.getByText("2 draft facts to check")).toBeVisible();
  await expect(page.getByRole("link", { name: "2 draft facts to check" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Leads", exact: true })).toHaveAttribute("href", "/m/numbers?metric=leads");

  const add = (name: string, title: string) => ({ ...withNumbers().modules[1]!, name, title });
  server.now({ session: { ...withNumbers(), modules: [...withNumbers().modules, add("brain", "Brain"), add("connections", "Connections")] } });
  await page.reload();
  await expect(page.getByRole("link", { name: "2 draft facts to check" })).toHaveAttribute("href", "/m/brain");
  await expect(page.getByText("1 of 3 done.")).toBeVisible();
  await page.getByRole("link", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Leads", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "See the fact in Brain" })).toHaveAttribute("href", "/m/brain?fact=definition.lead");
});
