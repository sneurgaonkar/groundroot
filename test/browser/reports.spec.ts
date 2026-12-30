// The reports: a minute's read, the copy that stays while a new one is made, and the rows behind each number.
import { looksRight } from "./looks.ts";
import { expect, NEVER, READER, REFUSED, test } from "./mock.ts";
import { allReports, BEHIND, CONTENT, FUNNEL, NO_WEBSITE, PAID, PIPELINE, reportPage, SEARCH, SIGNUPS, WEBSITE, withReports } from "./report-answers.ts";

const session = withReports();

test("the first page says the main point of each report and leads to it", async ({ page, api }) => {
  await api({ session, module: allReports, subPage: reportPage(PIPELINE) });
  await page.goto("/m/reports");
  await expect(page.getByRole("listitem").filter({ hasText: "Key actions: 96" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Pipeline" }).click();
  await expect(page).toHaveURL(/\/m\/reports\/pipeline$/);
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
});

test("a report starts with its main point, and a chart has a table", async ({ page, api }) => {
  await api({ session, subPage: reportPage(WEBSITE) });
  await page.goto("/m/reports/website");
  await expect(page.locator(".report-main")).toHaveText(/^Key actions: 96, which is 41 \(30%\) below/);
  const actions = page.getByRole("article").filter({ hasText: "Key actions" });
  await expect(actions).toContainText("134 in the 28 days before.");
  await expect(actions.getByText("Unusual")).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "Visitors" }).getByText("Unusual")).toHaveCount(0);
  await expect(page.getByRole("img", { name: /^Visitors, week by week/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Every week in a table" }).getByRole("cell")).toHaveText(["1,900", "1,940", "1,980", "2,020"]);
  // A page without a row of its own before isn't a page with no visits.
  await expect(page.getByRole("group", { name: "Landing pages" }).getByRole("row", { name: /how-to-plan/ })).toContainText("3,000–40");
  await expect(page.getByText(/The data is from Mar 1, 2027/)).toBeVisible();
});

test("a number opens what it means and its rows by keyboard, and the way back", async ({ page, api }) => {
  const server = await api({ session, subPage: reportPage(WEBSITE), reportRows: BEHIND });
  await page.goto("/m/reports/website");
  await page.getByRole("link", { name: "1,930, LinkedIn, Visits" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/show=sessions&part=LinkedIn&from=2027-02-01&to=2027-02-28/);
  await expect(page.getByRole("heading", { level: 2, name: "Visits", exact: true })).toBeVisible();
  await expect(page.locator(".card-value")).toHaveCount(1); // the report before it is gone
  await expect(page.locator(".card-value")).toHaveText("1,930");
  await expect(page.getByText("Visits to your website, as your analytics tool counts them.")).toBeVisible();
  await expect(page.getByText("Showing 2 of 29 rows.")).toBeVisible();
  // A failure keeps the rows that are there.
  server.now({ reportRows: REFUSED });
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByText("Showing 2 of 29 rows.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the website report" }).click();
  await expect(page.locator(".report-main")).toBeVisible();
});

test("paid media: the platform's own leads beside ours, and a platform opens its rows by name", async ({ page, api }) => {
  await api({ session, subPage: reportPage(PAID), reportRows: { ...BEHIND, number: { ...BEHIND.number, id: "paid_people", title: "Leads from ads", text: "Each person counts once." }, total: 2 } });
  await page.goto("/m/reports/paid");
  const platforms = page.getByRole("group", { name: "Platforms" });
  await expect(page.getByText(/it differs: a platform counts each form again/)).toBeVisible();
  await expect(platforms.getByRole("row", { name: /^LinkedIn Ads/ })).toContainText("$6,000");
  await expect(page.getByText("different currencies can't be added up")).toBeVisible();
  await platforms.getByRole("link", { name: "18, LinkedIn Ads, Leads" }).click();
  await expect(page).toHaveURL(/show=paid_people&part=platform%3ALinkedIn/);
  await expect(page.getByRole("heading", { level: 2, name: "Leads from ads", exact: true })).toBeVisible();
  await expect(page.locator(".card-value")).toHaveCount(1); // the report before it is gone
  await expect(page.locator(".card-value")).toHaveText("18");
  await expect(page.getByText("LinkedIn Ads").first()).toBeVisible();
});

test("the search report says what moved, with a sign, and an empty list says so in words", async ({ page, api }) => {
  await api({ session, subPage: reportPage(SEARCH) });
  await page.goto("/m/reports/search");
  await expect(page.getByRole("group", { name: "Pages that won or lost clicks" }).getByRole("row", { name: /on-call-schedules/ })).toContainText("+92180884.94.9");
  await expect(page.getByRole("row", { name: /holiday-coverage/ })).toContainText("-28");
  await expect(page.getByText("No two of your pages share a search.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Pages that compete for the same search" })).toHaveCount(0);
});

test("the content report has a reason for each article, a way to the article, and the length it covers", async ({ page, api }) => {
  await api({ session, subPage: reportPage(CONTENT) });
  await page.goto("/m/reports/content");
  await expect(page.locator(".report-main")).toHaveText("2 of your 3 articles need work: 1 to refresh and 1 to remove.");
  await expect(page.getByRole("article").first()).toContainText("6,400 in the 84 days before.");
  const first = page.getByRole("group", { name: "Refresh: 1" });
  await expect(first).toContainText("Clicks from Google fell from 192 to 72 in 12 weeks.");
  const link = first.getByRole("link", { name: /^How to plan shifts/ });
  await link.focus();
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("href", /^https:\/\/quillmere\.example\/guides\//);
});

test("the old copy stays while a new one is made, and also when that fails", async ({ page, api }) => {
  const old = { ...WEBSITE, old: true, report: { ...WEBSITE.report, main: "The old main point." } };
  const server = await api({ session, subPage: reportPage(old), refreshReport: NEVER });
  await page.goto("/m/reports/website");
  await expect(page.getByRole("button", { name: "Making a new copy…" })).toBeVisible();
  await expect(page.getByText("The old main point.")).toBeVisible();
  server.now({ refreshReport: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await expect(page.getByText("The old main point.")).toBeVisible();
  server.now({ refreshReport: { ...WEBSITE, made: true } });
  await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".report-main")).toHaveText(/^Key actions/);
  await expect(page.getByRole("status").filter({ hasText: "up to date now" })).toBeVisible();
  server.now({ refreshReport: { ...WEBSITE, made: false } });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("This copy is less than two minutes old, so it stays.")).toBeVisible();
});

test("loading, error, late, and nothing to report", async ({ page, api }) => {
  const server = await api({ session, subPage: NEVER });
  await page.goto("/m/reports/website");
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: reportPage(WEBSITE, { state: "late" }) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  server.now({ subPage: reportPage(NO_WEBSITE, { asOf: null }) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing to report yet" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Connect a tool" })).toHaveAttribute("href", "/m/connections");
  server.now({ session: withReports(READER) });
  await page.reload();
  await expect(page.getByText("An owner can do that.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Connect a tool" })).toHaveCount(0);
});

for (const [name, path, answers] of [
  ["reports", "/m/reports", { module: allReports }],
  ["website", "/m/reports/website", { subPage: reportPage(WEBSITE) }],
  ["paid media", "/m/reports/paid", { subPage: reportPage(PAID) }],
  ["search", "/m/reports/search", { subPage: reportPage(SEARCH) }],
  ["content", "/m/reports/content", { subPage: reportPage(CONTENT) }],
  ["pipeline", "/m/reports/pipeline", { subPage: reportPage(PIPELINE) }],
  ["funnel", "/m/reports/funnel", { subPage: reportPage(FUNNEL) }],
  ["signups", "/m/reports/signups", { subPage: reportPage(SIGNUPS) }],
  ["rows", "/m/reports/website?show=sessions&part=LinkedIn&from=2027-02-01&to=2027-02-28", { subPage: reportPage(WEBSITE), reportRows: BEHIND }],
  ["no website", "/m/reports/website", { subPage: reportPage(NO_WEBSITE) }],
] as const) {
  test(`the ${name} page looks right in light, dark and on a phone`, async ({ page, api }) => {
    await api({ session, ...answers });
    await page.goto(path);
    await expect(page.locator(name === "rows" ? ".detail tbody tr" : name === "reports" ? ".standout" : name === "no website" ? ".empty" : ".report-main").first()).toBeVisible();
    await looksRight(page, `report-${name}`, true);
  });
}
