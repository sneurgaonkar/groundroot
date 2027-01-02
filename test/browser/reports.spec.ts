// The reports: a minute's read, the copy that stays while a new one is made, and the rows behind each number.
import { looksRight } from "./looks.ts";
import { expect, NEVER, READER, REFUSED, test } from "./mock.ts";
import { abPage, allReports, ASSISTANTS, BEHIND, CONTENT, EMAIL, EVENTS, FUNNEL, GROUP, groupsPage, LOST_BEHIND, NO_WEBSITE, NOT_BILLED_BEHIND, PAID, PIPELINE, QUOTES_BEHIND, reportPage, REVENUE, SEARCH, SIGNUPS, WEBSITE, WIN_LOSS, withReports } from "./report-answers.ts";

const session = withReports();

test("the first page says the main point of each report and leads to it", async ({ page, api }) => {
  await api({ session, module: allReports, subPage: reportPage(PIPELINE) });
  await page.goto("/m/reports");
  await expect(page.getByRole("listitem").filter({ hasText: "Key actions: 96" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Pipeline" }).click();
  await expect(page).toHaveURL(/\/m\/reports\/pipeline$/);
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
});

test("how fast new leads hear back is in hours and minutes, and what can't be known says so", async ({ page, api }) => {
  await api({ session, subPage: reportPage(FUNNEL) });
  await page.goto("/m/reports/funnel");
  const sources = page.getByRole("region", { name: "How fast new leads hear back, by source" });
  for (const line of ["LinkedIn3.3 hours3126", "Google Ads24 minutes129", "Events–41", "All new leads1 hour4736"]) await expect(sources.getByRole("row", { name: line.slice(0, 6) })).toHaveText(line);
  const why = "Your CRM doesn't share emails with Groundroot, so we can't know how fast a new lead hears back.";
  const [drop, answers] = FUNNEL.report.tables;
  await api({ session, subPage: reportPage({ ...FUNNEL, report: { ...FUNNEL.report, tables: [drop!, { ...answers!, note: why, rows: [] }] } }) });
  await page.reload();
  await expect(sources).toContainText(why);
  await expect(sources.getByRole("row")).toHaveCount(0);
});

test("a report starts with its main point, and a chart has a table", async ({ page, api }) => {
  await api({ session, subPage: reportPage(WEBSITE) });
  await page.goto("/m/reports/website");
  await expect(page.locator(".report-main")).toHaveText(/^Key actions: 96, which is 41 \(30%\) below/);
  const actions = page.getByRole("article").filter({ hasText: "Key actions" });
  await expect(actions).toContainText("134 in the 28 days before.");
  await expect(actions.locator(".against .icon")).toHaveCount(1);
  await expect(page.getByRole("article").filter({ hasText: "Visitors" }).locator(".against")).toHaveText(/^Close to the usual/);
  await expect(page.getByRole("img", { name: /^Visitors, week by week/ })).toBeVisible();
  await page.getByRole("button", { name: "Show as table" }).click();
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

test("the email report: rates say what they are shares of, one thing to look at first, and a rate opens each email's own", async ({ page, api }) => {
  await api({ session, subPage: reportPage(EMAIL), reportRows: { ...BEHIND, number: { ...BEHIND.number, id: "email_click_rate", title: "Click rate", unit: "rate", text: "People who clicked a link, as a share of the emails that were delivered." }, total: 2, next: null, rows: [{ id: "1", kind: "day", title: "Monthly newsletter", detail: "Mailchimp, 138 of 3,641", on: "2027-02-25", value: 0.0379 }, { id: "2", kind: "day", title: "Open house", detail: "Mailchimp, 52 of 4,586", on: "2027-02-16", value: 0.0113 }] } });
  await page.goto("/m/reports/email");
  const look = page.getByRole("group", { name: "What to look at first" });
  await expect(look.getByRole("row")).toHaveCount(2); // the names of the columns, and one suggestion
  await expect(look.getByRole("row").last()).toContainText("52 of 4,586 clicked");
  await expect(page.getByText("shares of the emails that were delivered, not of those that were sent")).toBeVisible();
  await expect(page.getByText(/^Opens: 43%/)).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /open/i })).toHaveCount(0);
  await page.getByRole("link", { name: "Click rate" }).click();
  await expect(page.getByRole("columnheader", { name: "Rate" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Monthly newsletter/ })).toContainText("3.8%");
  await expect(page.getByText("One row for each email, with its own rate.")).toBeVisible();
});

test("an A/B test by keyboard: wrong numbers are marked, then a verdict, and a change takes the old verdict away", async ({ page, api }) => {
  await api({ session, subPage: abPage([]) });
  await page.goto("/m/reports/ab");
  await expect(page.getByLabel("Take A from an email")).toHaveCount(0); // none was uploaded
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  await field("Delivered, A").fill("40");
  await page.keyboard.press("Tab");
  await page.keyboard.type("50");
  await page.keyboard.press("Enter");
  await expect(field("Delivered, B")).toHaveAccessibleDescription(/Type a whole number from 1 to 10,000,000/);
  await expect(field("Clicks, A")).toHaveAccessibleDescription(/can't be more than delivered/);
  await expect(field("Clicks, A")).toBeFocused();
  await field("Clicks, A").fill("3");
  await field("Delivered, B").fill("40");
  await field("Clicks, B").fill("5");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Too early, about 1,900 more delivered emails needed for each version.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Verdict" })).toBeFocused();
  await field("Clicks, B").fill("6");
  await expect(page.getByRole("heading", { name: "Verdict" })).toHaveCount(0);
});

test("an A/B test takes two uploaded emails, and works for ads and pages with their own words", async ({ page, api }) => {
  await api({ session, subPage: abPage() });
  await page.goto("/m/reports/ab");
  await page.getByLabel("Take A from an email").selectOption({ label: "Open house, short version, Feb 23, 2027" });
  await page.getByLabel("Take B from an email").selectOption({ label: "Hello from Quillmere, Feb 16, 2027" });
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByText(/One of these emails has clicks and the other one has replies/)).toBeVisible();
  await page.getByLabel("Take B from an email").selectOption({ label: "Open house, long version, Feb 23, 2027" });
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByText("A won.")).toBeVisible();
  await expect(page.getByText(/about 2 in 1,000 times/)).toBeVisible();
  await expect(page.getByRole("group", { name: "The two results" }).getByRole("row", { name: /^A/ })).toContainText("8.5%");
  await page.getByLabel("What did you test?").selectOption("ad");
  await expect(page.getByLabel("Take A from an email")).toHaveCount(0);
  for (const [name, value] of [["Clicks, A", "9"], ["Leads, A", "1"], ["Clicks, B", "12,000"], ["Leads, B", "0"]] as const) await page.getByRole("textbox", { name, exact: true }).fill(value);
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByText("A won.")).toBeVisible();
  await page.getByLabel("What did you test?").selectOption("page");
  await expect(page.getByRole("textbox", { name: "Key actions, B" })).toHaveValue("");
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

test("a page group says whether its rule is met, and a person decides by keyboard", async ({ page, api }) => {
  const server = await api({ session, subPage: ({ query }) => groupsPage(query.group ? GROUP : null), decidePageGroup: { ok: true } });
  await page.goto("/m/reports/groups");
  await expect(page.getByText("At that pace it takes about 1 more night.")).toBeVisible();
  await page.getByRole("link", { name: GROUP.name }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: GROUP.name })).toBeVisible();
  const rule = page.getByRole("region", { name: "Go on or stop?" });
  await expect(rule.getByRole("listitem").first()).toContainText("Then: 11 of 18");
  await expect(rule.getByRole("listitem").first()).toContainText("Not met");
  await expect(rule.getByText("The rule only advises. You decide.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Jan 18, 2027/ }).first()).toContainText("83%");
  await rule.getByRole("button", { name: "Pause" }).focus();
  await page.keyboard.press("Enter");
  server.now({ subPage: groupsPage({ ...GROUP, decision: { kind: "pause", by: "Maya Ortiz", at: "2027-03-01T15:00:00.000Z" } }) });
  await page.getByRole("dialog").getByRole("button", { name: "Pause" }).click();
  await expect(rule.getByText("Decided: Paused, by Maya Ortiz")).toBeVisible();
  expect(server.last("decidePageGroup").body).toEqual({ decision: "pause" });
  server.now({ subPage: groupsPage(null) });
  await page.goto("/m/reports/groups?group=gone");
  await expect(page.getByRole("heading", { name: "That page group isn't here any more" })).toBeVisible();
});

test("without a page group, only an owner is sent to Settings", async ({ page, api }) => {
  const server = await api({ session, subPage: groupsPage(null, { groups: [] }) });
  await page.goto("/m/reports/groups");
  await expect(page.getByRole("main").getByRole("link", { name: "Add a page group" })).toHaveAttribute("href", "/settings#page-groups");
  server.now({ session: withReports(READER) });
  await page.reload();
  await expect(page.getByText("An owner can add one in Settings.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Add a page group" })).toHaveCount(0);
});

test("an owner adds a page group in Settings, with its rule, and a launched one keeps its rule", async ({ page, api }) => {
  const one = { id: "g1", name: "Pages for each specialty", pattern: "/for/", urls: null, launchedOn: "2027-01-18", rule: { weeks: 4, indexed: 70, clicks: 40 }, launched: true, sample: false, seen: 5 };
  const server = await api({ session, pageGroups: { groups: [] }, addPageGroup: REFUSED, editPageGroup: { ok: true } });
  await page.goto("/settings#page-groups");
  await page.getByRole("button", { name: "Add a page group" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Pages for each specialty");
  await dialog.getByLabel("Their addresses start with").fill("/for/");
  await dialog.getByLabel("Launch day").fill("2027-05-03");
  await dialog.getByLabel("Clicks from Google").fill("40");
  await dialog.getByRole("button", { name: "Add the group" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ addPageGroup: { id: "g1" }, pageGroups: { groups: [one] } });
  await dialog.getByRole("button", { name: "Add the group" }).click();
  await expect(page.getByRole("link", { name: "Pages for each specialty" })).toHaveAttribute("href", "/m/reports/groups?group=g1");
  expect(server.last("addPageGroup").body).toEqual({ name: one.name, pattern: "/for/", urls: null, launchedOn: "2027-05-03", rule: { weeks: 4, indexed: 60, clicks: 40 } });
  await page.getByRole("button", { name: "Edit Pages for each specialty" }).click();
  await expect(dialog.getByText("This group has launched.")).toBeVisible();
  await expect(dialog.getByLabel("Launch day")).toHaveCount(0);
  await dialog.getByLabel("Name").fill("Specialties");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  expect(server.last("editPageGroup").body).toMatchObject({ name: "Specialties", rule: one.rule, seen: 5 });
  await page.getByRole("button", { name: "Add a page group" }).click();
  await looksRight(page, "page-group-form", false);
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

test("the AI assistants report says from which week it counts", async ({ page, api }) => {
  await api({ session, subPage: reportPage(ASSISTANTS), reportRows: BEHIND });
  await page.goto("/m/reports/assistants");
  await expect(page.getByRole("heading", { level: 1, name: "AI assistants" })).toBeVisible();
  await expect(page.getByText("counted on their own from the week of Feb 1, 2027").first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Which assistant" }).getByRole("row", { name: /ChatGPT/ })).toContainText("160");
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
  ["email", "/m/reports/email", { subPage: reportPage(EMAIL) }],
  ["A/B test", "/m/reports/ab", { subPage: abPage() }],
  ["search", "/m/reports/search", { subPage: reportPage(SEARCH) }],
  ["content", "/m/reports/content", { subPage: reportPage(CONTENT) }],
  ["groups", "/m/reports/groups", { subPage: groupsPage() }],
  ["group", "/m/reports/groups?group=g1", { subPage: groupsPage(GROUP) }],
  ["assistants", "/m/reports/assistants", { subPage: reportPage(ASSISTANTS) }],
  ["pipeline", "/m/reports/pipeline", { subPage: reportPage(PIPELINE) }],
  ["funnel", "/m/reports/funnel", { subPage: reportPage(FUNNEL) }],
  ["win and loss", "/m/reports/win-loss", { subPage: reportPage(WIN_LOSS) }],
  ["revenue", "/m/reports/revenue", { subPage: reportPage(REVENUE) }],
  ["signups", "/m/reports/signups", { subPage: reportPage(SIGNUPS) }],
  ["product events", "/m/reports/events", { subPage: reportPage(EVENTS) }],
  ["rows", "/m/reports/website?show=sessions&part=LinkedIn&from=2027-02-01&to=2027-02-28", { subPage: reportPage(WEBSITE), reportRows: BEHIND }],
  ["no website", "/m/reports/website", { subPage: reportPage(NO_WEBSITE) }],
] as const) {
  test(`the ${name} page looks right in light, dark and on a phone`, async ({ page, api }) => {
    await api({ session, ...answers });
    await page.goto(path);
    await expect(page.locator(name === "rows" ? ".detail tbody tr" : name === "reports" ? ".standout" : name === "groups" ? ".rows" : name === "A/B test" ? "form" : name === "no website" ? ".empty" : ".report-main").first()).toBeVisible();
    await looksRight(page, `report-${name.replaceAll("/", "")}`, true);
  });
}

test("Win and loss opens the deals and the quotes behind a number, by keyboard, and comes back", async ({ page, api }) => {
  const server = await api({ session, subPage: reportPage(WIN_LOSS), reportRows: LOST_BEHIND });
  await page.goto("/m/reports/win-loss");
  await expect(page.locator(".report-main")).toContainText("39 of 103 deals");
  await expect(page.getByText("next to the 182 days before")).toBeVisible();
  // It has no usual week to stand out from, and no verdict where there are too few deals.
  await expect(page.getByRole("heading", { name: "What stands out" })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Pellorota/ })).toContainText("Too few deals for a rate");
  await page.getByRole("link", { name: "17, Price, Lost deals" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Lost deals" })).toBeFocused();
  await expect(page.getByRole("cell", { name: /Aspen Clinic: all sites/ })).toContainText("Lost · $21,100 · 44 days to close · Price");
  server.now({ session, subPage: reportPage(WIN_LOSS), reportRows: QUOTES_BEHIND });
  await page.getByRole("link", { name: "Back to the win and loss report" }).click();
  await page.getByRole("link", { name: "18, Price, Quotes" }).click();
  await expect(page.getByRole("columnheader", { name: "Quote", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Count" })).toHaveCount(0);
  await expect(page.getByText("You can read this once an owner or editor clears it for use.")).toBeVisible();
  await looksRight(page, "report-win-loss-quotes", true);
});

test("Revenue shows each currency in its own table, and a gap opens its customers by keyboard", async ({ page, api }) => {
  await api({ session, subPage: reportPage(REVENUE), reportRows: NOT_BILLED_BEHIND });
  await page.goto("/m/reports/revenue");
  await expect(page.locator(".report-main")).toContainText("2 customers that were won more than a month ago have no invoice yet.");
  await expect(page.getByText("next to the month before")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What stands out" })).toHaveCount(0);
  const canada = page.getByRole("group", { name: "How recurring revenue moved, CAD" });
  await expect(canada.getByRole("row", { name: /February 2027/ })).toContainText("CA$3,796");
  await expect(page.getByRole("group", { name: "How recurring revenue moved, USD" }).getByRole("row", { name: /February 2027/ })).toContainText("-$1,730");
  await page.getByRole("link", { name: "2, Won, and nothing billed, Customers" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Won deals beside what was billed" })).toBeFocused();
  await expect(page.getByRole("cell", { name: /Aspen Clinic/ })).toContainText("Won $23,800, billed $0");
  await looksRight(page, "report-revenue-gap", true);
});

test("Funnel and Pipeline show the targets for their numbers, and how much of the time has passed", async ({ page, api }) => {
  const server = await api({ session: { ...session, modules: [...session.modules, { ...session.modules[0]!, name: "brain", title: "Brain" }] }, subPage: reportPage(FUNNEL) });
  await page.goto("/m/reports/funnel");
  const goals = page.locator(".goals");
  await expect(goals.getByRole("listitem").first()).toContainText("Jan 1, 2027 to Mar 31, 2027: 372 so far, 62% of the goal of 600, with 70% of the quarter gone.");
  await expect(page.getByText("contacts and deals, where the steps below count companies")).toBeVisible();
  await expect(goals.getByRole("link")).toHaveAttribute("href", "/m/brain?fact=target.leads_quarter");
  server.now({ session, subPage: reportPage(PIPELINE) });
  await page.goto("/m/reports/pipeline");
  await expect(goals).toContainText("$198,000 so far, 132% of the goal of $150,000");
  await expect(goals.getByRole("link")).toHaveCount(0);
  // A bar past its goal stays inside the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  server.now({ subPage: reportPage({ ...PIPELINE, report: { ...PIPELINE.report, targets: [] } }) });
  await page.goto("/m/reports/pipeline");
  await expect(page.locator(".report-main")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Targets" })).toHaveCount(0);
});
