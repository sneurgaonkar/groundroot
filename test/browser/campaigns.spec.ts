// The Campaigns page: its states, every flow in it, and how it looks and reads.
import type { Page } from "@playwright/test";
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/campaigns/output.ts";
import { looksRight } from "./looks.ts";
import { type Answers, expect, homePage, NEVER, OWNER, READER, Refusal, REFUSED, test } from "./mock.ts";

const about: Returns<"module">["module"] = { name: "campaigns", title: "Campaigns", description: "What is running and what's next, with tagged links, a launch list and what each one brought in.", menu: { group: "work", note: null }, release: 3, roles: ["owner", "editor", "reader"], enabled: true, dataReady: true, needs: [], reads: [], actions: [], pages: [] };
const owner = { ...OWNER, modules: [OWNER.modules[0]!, about] }, reader = { ...READER, modules: [READER.modules[0]!, about] };
type Campaign = Body["campaigns"][number];
const none: Campaign["result"] = { leads: null, qualified: null, spend: null, costPerQualified: null, notes: [] };
const campaign = (id: string, name: string, more: Partial<Campaign> = {}): Campaign => ({
  id, name, goal: null, audience: null, channel: "LinkedIn", startsOn: "2027-01-04", endsOn: null, budget: null, currency: "USD", linkTag: id, plannedLeads: null, matchRules: [], formIds: [], status: "running", ownerId: null, owner: null, steps: null, links: [], version: 1, result: none, ...more,
});
const CLINICS = campaign("clinics", "LinkedIn: clinic managers", {
  goal: "40 demo requests", audience: "Clinic managers with 20 to 200 people", budget: 960_000, ownerId: "u2", owner: "Dev Kowalczyk",
  steps: [{ id: "s1", text: "The landing page is live and says the same as the ad", done: true }, { id: "s2", text: "Sales knows it's coming and what to say", done: false }],
  links: [{ id: "k1", label: "LinkedIn ad", url: "https://quillmere.example/clinics?utm_source=linkedin&utm_medium=paid-social&utm_campaign=clinics" }],
  result: { leads: 61, qualified: 14, spend: 412_000, costPerQualified: 29_429, notes: ["The newest day in the uploaded file is Feb 27, 2027."] },
});
const FULL: Body = {
  today: "2027-03-01", weekStartsOn: 1, currency: "USD", canEdit: true,
  campaigns: [
    CLINICS,
    campaign("news", "Monthly newsletter", { channel: "Email", result: { ...none, leads: 9, qualified: 0, notes: ["Ad spend has no ad spend under this campaign's tag or name."] } }),
    campaign("sick-days", "Webinar: covering sick days", { channel: "Events", status: "planned", startsOn: "2027-03-18", endsOn: "2027-03-18", steps: [{ id: "a", text: "Book the speaker", done: false }] }),
    campaign("late", "Google: spring offer", { channel: "Google Ads", status: "planned", startsOn: "2027-02-26", endsOn: "2027-03-26" }),
    campaign("someday", "Partner page", { channel: "Referral", status: "planned", startsOn: null }),
    campaign("retarget", "LinkedIn: people who came back", { status: "paused", startsOn: "2027-02-01" }),
    campaign("fall", "Fall trade show", { channel: "Events", status: "ended", startsOn: "2026-10-05", endsOn: "2026-10-07" }),
  ],
  leftOut: 0,
  unplanned: [{ label: "Clinics West", platform: "linkedin_ads", channel: "LinkedIn", spend: 118_000, currency: "USD", firstDay: "2027-02-08" }],
  changes: [
    { id: "c1", kind: "campaign", title: '"LinkedIn: people who came back" was paused', channel: "LinkedIn", happenedOn: "2027-02-24", byHand: true },
    { id: "c2", kind: "import", title: "300 old contacts were imported from a file", channel: null, happenedOn: "2027-02-10", byHand: false },
  ],
  people: [{ id: "u2", name: "Dev Kowalczyk" }, { id: "u1", name: "Maya Ortiz" }],
  forms: [{ id: "f1", name: "Demo request" }, { id: "f2", name: "Newsletter" }],
};
const REPORT: Returns<"campaignReport"> = {
  id: "clinics", name: "LinkedIn: clinic managers", currency: "USD", asOf: "2027-03-01T08:10:00.000Z", late: false, more: [],
  plan: [
    { id: "time", title: "Days", unit: "days", planned: null, value: 57, share: null, say: "Since Jan 4, 2027. The plan has no last day." }, { id: "spend", title: "Spend", unit: "money", planned: 960_000, value: 412_000, share: 0.43, say: "$5,480 of the budget is left." },
    { id: "leads", title: "Leads", unit: "count", planned: 40, value: 58, share: 1.45, say: "The plan is reached." }, { id: "cost", title: "Cost per lead", unit: "money", planned: 24_000, value: 7_103, share: 0.3, say: "$168.97 less than planned." },
  ],
  steps: [
    { id: "clicks", title: "Clicked an ad", value: 1_320, share: null, say: "Clicks as the ad platforms count them, not people." }, { id: "form", title: "Sent a form", value: null, share: null, say: "Demo request. The CRM doesn't say which form a contact sent, so it isn't counted here." },
    { id: "people", title: "Left their details", value: 58, share: 1, say: "New people in the CRM with this campaign's name. Each counts once, however many forms they sent." }, { id: "deal", title: "Their company got a deal", value: 9, share: 0.16, say: "Only companies that were new to the CRM with this campaign." },
  ],
  waiting: { total: 41, rows: [{ id: "l1", company: "Larkhollow Family Clinic", employees: 42, segment: "Clinics", person: "Priya Nair", since: "2027-01-06", days: 54 }, { id: "l2", company: null, employees: null, segment: null, person: "Tom Reyes", since: "2027-01-08", days: 52 }] },
  waitingSay: "", sizes: [{ label: "11 to 50 people", people: 40 }, { label: "Size not known", people: 18 }],
  deals: { total: 1, open: 1_200_000, won: 0, rows: [{ id: "d1", name: "Larkhollow rollout", company: "Larkhollow Family Clinic", stage: "Demo", state: "open", amount: 1_200_000, currency: "USD", on: "2027-01-20" }] },
  notes: ["3 companies got a deal, but were in the CRM before this campaign. So they aren't counted as coming from it."],
};
type List = NonNullable<Returns<"campaignList">["list"]>;
const MAIL = (text: string, wait: number, subject = "") => ({ subject, text: `Hi {{firstName}},\n\n${text}\n\n{{senderName}}\n\n{{postalAddress}}\n{{optOut}}`, wait });
const WINTER: Campaign = campaign("winter", "Winter: clinics with more than one site", { channel: "Cold email" });
const OUTREACH: Returns<"outreach"> = {
  series: { who: "Office managers at clinics with more than one site", whyNow: "Winter is when many people call in sick.", nextStep: "Reply with a yes.", sender: "Maya from Quillmere Shifts", address: "12 Sample Street, Columbus, OH 43004",
    emails: [MAIL("who finds the cover at {{companyName}} when someone calls in sick?", 0, "Sick calls at six"), MAIL("one more thought: try writing down for a week who you called first.", 4), MAIL("this is my last email. Have a good winter.", 7)], other: { subject: "Who covers a sick day?", text: "Hi {{firstName}},\n\nwhom do you call first?\n\n{{senderName}}\n{{postalAddress}}\n{{optOut}}" } },
  saved: { mark: "m1", at: "2027-03-01T14:00:00.000Z", by: "Maya Ortiz" }, ai: "on", list: { usable: 412, checkedAt: "2027-03-01T13:00:00.000Z" },
  checks: [
    { id: "list", title: "A list that was just checked", ok: true, say: "412 people with a usable email. They're looked up again at each download.", items: [] }, { id: "words", title: "Every email is complete", ok: true, say: "Each has its text, your postal address and a way to opt out.", items: [] },
    { id: "claims", title: "Every claim has a source", ok: true, say: "Nothing is claimed that the Brain can't back.", items: [] }, { id: "topics", title: "Nobody is given legal, tax, medical or money advice by accident", ok: true, say: "No such topic is touched.", items: [] },
  ],
  signedOff: null,
  results: {
    emails: [{ step: 1, delivered: 388, bounced: 24, replied: 21, optedOut: 6 }, { step: 2, delivered: 361, bounced: 0, replied: 9, optedOut: 4 }], people: { delivered: 388, replied: 30, optedOut: 10, known: 26, met: 11, deals: 3, amount: 2_400_000 }, currency: "USD", notes: ["4 people who replied aren't in your CRM, so we can't see whether a meeting or a deal followed."],
    test: { title: "Too early, about 500 more delivered emails needed for each version", why: "A has 6.2% and B has 4.6%. If both were the same, luck alone would show a gap this large about 51 in 100 times.", versions: [{ name: "A", delivered: 193, replied: 12 }, { name: "B", delivered: 195, replied: 9 }] },
  },
};
const NOT_YET: Returns<"outreach"> = { ...OUTREACH, results: null, list: null, checks: [
  { ...OUTREACH.checks[0]!, ok: false, say: "No list is checked for this campaign yet." }, OUTREACH.checks[1]!,
  { ...OUTREACH.checks[2]!, ok: false, say: "These sentences have no source. Change them, or add what is true to the Brain.", items: [{ where: "Email 2", text: "Our customers cut overtime by 31 percent.", why: "No approved fact has this number." }] },
  { ...OUTREACH.checks[3]!, ok: false, say: "Read these sentences. If they are right, sign them off.", items: [{ where: "Email 1, version A", text: "What did your lawyer say?", why: "This may be about a legal topic." }] },
] };
const LIST: List = {
  id: "l1", checkedAt: "2027-03-01T14:10:00.000Z", expiresAt: "2027-03-02T14:10:00.000Z", verdict: "fix", title: "Fix: look at a few things first", why: ["Some emails are missing or can't be right. Correct them in your file and upload it again, or leave those people out."],
  rows: 212, left: 187, usable: 184, out: [{ id: "opted_out", title: "Opted out of emails", count: 2 }, { id: "customer", title: "Customers", count: 19 }, { id: "duplicate", title: "On the list twice", count: 4 }], marked: [{ id: "broken_email", title: "An email that can't be right", count: 3 }],
  notes: ["The Brain has no approved competitors, so none could be taken out."],
  file: {
    outTotal: 25, out: [{ n: 4, who: "Priya Nair", email: "priya@larkhollow.example", company: "Larkhollow Family Clinic", say: "Larkhollow Family Clinic is a customer." }, { n: 9, who: null, email: null, company: null, say: "Asked to be forgotten, so the row isn't shown." }],
    markedTotal: 3, marked: [{ n: 31, who: "Tom Okafor", email: "tom(at)tarn.example", company: null, say: "The email can't be right." }],
  },
};
const OPEN_DAY: Campaign = campaign("openday", "Open day for clinics", { channel: "Events", endsOn: "2027-02-20" });
const guest = (id: string, name: string | null, company: string | null, say: string) => ({ id, name, email: `${id}@${(company ?? "walk in").toLowerCase().replaceAll(" ", "-")}.example`, company, say });
const AFTER: Returns<"eventPeople"> = {
  counts: { invited: 214, signedUp: 96, came: 41, talked: 12 }, people: 219, known: 148, day: "2027-02-20", isOver: true, keep: { days: 60, until: "2027-04-22T00:00:00.000Z" }, ai: "on", greet: { total: 0, rows: [] },
  after: [
    { id: "talked", title: "Talked to you", total: 3, rows: [guest("ida", "Ida Moss", "Tarn Clinic", "Open deal: Tarn, two sites. Dev Kowalczyk looks after them."), guest("lee", "Lee Park", "Elm Dental", "In your CRM."), guest("walkin", null, null, "Not in your CRM yet.")] },
    { id: "came", title: "Came, without a talk you noted", total: 14, rows: Array.from({ length: 14 }, (_, i) => guest(`came${i}`, `Guest Number${i + 1}`, "Alder Care", "In your CRM.")) },
    { id: "missed", title: "Signed up, but didn't come", total: 2, rows: [guest("bo", "Bo Oak", "Oak Vets", "A customer. Maya Lindqvist looks after them."), guest("sam", "Sam Gray", "Fir Physio", "Not in your CRM yet.")] },
  ],
};
const BEFORE: Returns<"eventPeople"> = { ...AFTER, counts: { invited: 214, signedUp: 96, came: 0, talked: 0 }, day: "2027-03-20", isOver: false, after: null, greet: { total: 2, rows: [guest("ida", "Ida Moss", "Tarn Clinic", "Open deal: Tarn, two sites. Dev Kowalczyk looks after them. Signed up."), guest("bo", "Bo Oak", "Oak Vets", "A customer. Invited.")] } };
const NOBODY: Returns<"eventPeople"> = { ...AFTER, counts: null, people: 0, known: 0, after: null, isOver: false, keep: { days: 60, until: null } };
const csv = (name: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from("Email\na@tarn.example\n") });
const EMPTY: Body = { ...FULL, campaigns: [], unplanned: [], changes: [] };
const pageOf = (body: Body, more: Partial<Returns<"module">> = {}) => homePage({ module: about, body, ...more });
const answers = (body: Body = FULL, more: Answers = {}): Answers => ({
  session: owner, module: pageOf(body), campaignReport: REPORT, addCampaign: { id: "clinics" }, editCampaign: { ok: true }, moveCampaign: { ok: true }, deleteCampaign: { ok: true }, addStep: { ok: true }, tickStep: { ok: true }, removeStep: { ok: true },
  addLink: { url: "x" }, removeLink: { ok: true }, adoptCampaign: { id: "ad" }, logChange: { id: "n" }, removeChange: { ok: true }, campaignList: { list: LIST }, checkList: LIST, outreach: OUTREACH, saveSeries: OUTREACH, writeEmail: { subject: "A new subject", text: "Hi {{firstName}},\n\nwritten by the AI.\n\n{{senderName}}\n{{postalAddress}}\n{{optOut}}" }, signOffSeries: OUTREACH, eventPeople: AFTER, loadEventList: { rows: 43, people: 41, added: 5, skipped: 1, own: 1 }, clearEvent: { ok: true }, keepEventLists: { ok: true }, draftForGroup: { id: "draft-1" }, loadResults: { rows: 412, added: 430, known: 12, skipped: 2, optedOut: 10 }, deleteList: { ok: true }, ...more,
});
const dialog = (page: Page) => page.getByRole("dialog");
const press = (within: Page | ReturnType<typeof dialog>, name: string | RegExp) => within.getByRole("button", { name, exact: true }).click();

test("loading, empty, error and late", async ({ page, api }) => {
  const server = await api(answers(EMPTY, { module: NEVER }));
  await page.goto("/m/campaigns");
  await expect(page.getByRole("heading", { level: 1, name: "Campaigns" })).toBeVisible();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now(answers(EMPTY));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "No campaigns yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a campaign" })).toHaveCount(1);
  server.now({ module: pageOf(FULL, { state: "late" }) });
  await page.reload();
  await expect(page.getByRole("note")).toContainText("Late");
  await expect(page.getByRole("link", { name: "LinkedIn: clinic managers", exact: true })).toBeVisible();
});

test("the page leads with what runs, then what comes next, and marks one that should have started", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/campaigns");
  await expect(page.locator("main h2")).toHaveText(["Running now", "Coming up", "Paused", "Calendar", "Spending, not planned here", "Ended", "What changed"]);
  await expect(page.getByRole("region", { name: "Running now" })).toContainText("61 leads, $4,120 spent, $294 per qualified lead");
  const next = page.getByRole("region", { name: "Coming up" }).getByRole("listitem");
  await expect(next).toHaveText([/^Google: spring offer.*Due to start/, /^Webinar.*1 thing left on its list/, /^Partner page.*No dates yet/]);
});

test("adding one checks the amount, saves the plan and opens it", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/campaigns");
  await press(page, "Add a campaign");
  await expect(dialog(page).getByLabel("Name")).toBeVisible();
  await press(dialog(page), "Add the campaign");
  await expect(dialog(page).getByLabel("Name")).toBeFocused();
  await dialog(page).getByLabel("Name").fill("Spring: clinics");
  await expect(dialog(page).getByLabel("Link tag")).toHaveAttribute("placeholder", "spring-clinics");
  await dialog(page).getByLabel("Budget in USD").fill("a lot");
  await press(dialog(page), "Add the campaign");
  await expect(dialog(page).getByText("Enter an amount, such as 5000.")).toBeVisible();
  await dialog(page).getByLabel("Budget in USD").fill("$12,000");
  await dialog(page).getByLabel("Leads you plan").fill("forty");
  await press(dialog(page), "Add the campaign");
  await expect(dialog(page).getByText("Enter a whole number, such as 40.")).toBeVisible();
  await dialog(page).getByLabel("Leads you plan").fill("40");
  await dialog(page).getByText("Its names and forms in your tools").click();
  await dialog(page).getByLabel("What else your tools call it").fill("Q1 clinics push\n\nclinics_2027");
  await dialog(page).getByLabel("Demo request").check();
  await dialog(page).getByLabel("Channel").selectOption("Email");
  await dialog(page).getByLabel("First day").fill("2027-03-08");
  await dialog(page).getByLabel("Owner").selectOption({ label: "Maya Ortiz" });
  await press(dialog(page), "Add the campaign");
  await expect(page).toHaveURL(/campaign=clinics/);
  expect(server.last("addCampaign").body).toEqual({ name: "Spring: clinics", goal: null, audience: null, channel: "Email", startsOn: "2027-03-08", endsOn: null, budget: 1_200_000, linkTag: "", ownerId: "u1", plannedLeads: 40, matchRules: ["Q1 clinics push", "clinics_2027"], formIds: ["f1"] });
  await expect(page.getByText("The campaign is planned.")).toBeVisible();
});

test("an edit that meets someone else's keeps the text and can be saved again", async ({ page, api }) => {
  const server = await api(answers(FULL, { editCampaign: new Refusal(409, "campaign_changed", "Someone else changed this campaign while you had it open.", "Your text is still here.") }));
  await page.goto("/m/campaigns?campaign=clinics");
  await press(page, "Edit");
  await expect(dialog(page).getByText("Link tag: clinics")).toBeVisible(); // it has a saved link
  await dialog(page).getByLabel("Goal").fill("50 demo requests");
  server.now({ module: pageOf({ ...FULL, campaigns: [{ ...CLINICS, version: 2 }] }) });
  await press(dialog(page), "Save");
  await expect(dialog(page).getByRole("alert")).toContainText("Someone else changed this campaign");
  await expect(dialog(page).getByLabel("Goal")).toHaveValue("50 demo requests");
  server.now({ editCampaign: { ok: true } });
  await press(dialog(page), "Save");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("editCampaign").body).toMatchObject({ seen: 2, goal: "50 demo requests", linkTag: "clinics", budget: 960_000 });
});

test("the full report opens from the campaign, says what isn't counted, and shows who waits", async ({ page, api }) => {
  const server = await api(answers(FULL, { campaignReport: NEVER }));
  await page.goto("/m/campaigns?campaign=clinics");
  await page.getByRole("link", { name: "Open the full report" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "LinkedIn: clinic managers: the full report" })).toBeFocused();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ campaignReport: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ campaignReport: REPORT });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("row", { name: /^Leads/ })).toContainText("40");
  await expect(page.getByRole("row", { name: /^Sent a form/ })).toContainText("–");
  const waiting = page.getByRole("region", { name: "No meeting yet" });
  await expect(waiting).toContainText("41 people without a meeting");
  await expect(waiting.getByRole("listitem").first()).toContainText("Priya Nair · 42 employees · Clinics");
  await expect(waiting).toContainText("These are the first 2.");
  await expect(page.getByText("were in the CRM before this campaign")).toBeVisible();
  server.now({ campaignReport: { ...REPORT, late: true, waiting: null, waitingSay: "Connect a calendar to see who had a meeting.", deals: null, sizes: [], notes: [] } });
  await page.reload();
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  await expect(page.getByText("Connect a calendar to see who had a meeting.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the campaign" }).click();
  await expect(page.getByRole("heading", { name: "Launch list" })).toBeVisible();
});

test("pausing asks for the day, and says what it does and doesn't do", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/campaigns?campaign=clinics");
  await press(page, "Pause");
  await expect(dialog(page)).toContainText("It changes nothing in your ad tool");
  await expect(dialog(page).getByLabel("The day it happened")).toHaveValue("2027-03-01");
  await dialog(page).getByLabel("The day it happened").fill("2027-02-25");
  await press(dialog(page), "Pause");
  await expect(page.getByText("It's paused. The day is noted for your weekly review.")).toBeVisible();
  expect(server.last("moveCampaign")).toMatchObject({ params: { id: "clinics" }, body: { to: "paused", on: "2027-02-25" } });
  await page.goto("/m/campaigns?campaign=late");
  await expect(page.getByText("It was due to start on Feb 26, 2027.")).toBeVisible();
  await press(page, "Start");
  await expect(dialog(page).getByLabel("The day it happened")).toHaveValue("2027-02-26");
});

test("links: made, copied and removed", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const server = await api(answers());
  await page.goto("/m/campaigns?campaign=clinics");
  const links = page.getByRole("region", { name: "Tagged links" });
  await links.getByRole("button", { name: /^Copy: LinkedIn ad/ }).click();
  await expect(links.getByRole("status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CLINICS.links[0]!.url);
  await links.getByLabel("Page people should land on").fill("quillmere.example/demo");
  await expect(links.getByLabel("Where you'll use the link")).toHaveValue("linkedin_ad");
  await press(links, "Make a tagged link");
  await expect(page.getByText("Your link is ready to copy.")).toBeVisible();
  expect(server.last("addLink").body).toEqual({ address: "quillmere.example/demo", place: "linkedin_ad" });
  await links.getByRole("button", { name: /^Remove: LinkedIn ad/ }).click();
  await expect(page.getByText("The link is removed here.")).toBeVisible();
});

test("the launch list: tick, add and remove, and a refusal shows", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/campaigns?campaign=clinics");
  const list = page.getByRole("region", { name: "Launch list" });
  await expect(list).toContainText("1 of 2 done.");
  server.now({ module: pageOf({ ...FULL, campaigns: [{ ...CLINICS, steps: CLINICS.steps!.map((step) => ({ ...step, done: true })) }] }) });
  await list.getByRole("checkbox", { name: /Sales knows/ }).click();
  await expect(list).toContainText("2 of 2 done.");
  expect(server.last("tickStep")).toMatchObject({ params: { id: "clinics", step: "s2" }, body: { done: true } });
  await list.getByLabel("Something else to do").fill("Tell the front desk");
  await list.getByLabel("Something else to do").press("Enter");
  await expect(page.getByText("Added to the list.")).toBeVisible();
  await expect(list.getByLabel("Something else to do")).toHaveValue("");
  server.now({ removeStep: REFUSED });
  await list.getByRole("button", { name: /^Remove: The landing page/ }).click();
  await expect(list.getByRole("alert")).toBeVisible();
  server.now({ module: pageOf(FULL) });
  await page.goto("/m/campaigns?campaign=news");
  await page.getByRole("button", { name: /^Use our starting list/ }).click();
  await expect(page.getByText("The list is ready.")).toBeVisible();
  expect(server.last("addStep").body).toEqual({ text: null });
});

test("deleting asks first, and a campaign that is gone isn't a dead end", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/campaigns?campaign=clinics");
  await press(page, "Delete");
  expect(server.sent.some((one) => one.key === "deleteCampaign")).toBe(false);
  await press(dialog(page), "Delete it");
  await expect(page).toHaveURL(/campaigns$/);
  await page.goto("/m/campaigns?campaign=gone");
  await page.getByRole("link", { name: "See all campaigns" }).click();
  await expect(page.getByRole("heading", { name: "Running now" })).toBeVisible();
});

test("the calendar moves by keyboard, opens a campaign, and is a list for whoever asks", async ({ page, api }) => {
  await api(answers());
  await page.goto("/m/campaigns");
  const calendar = page.getByRole("region", { name: "Calendar" });
  await expect(calendar.getByRole("heading", { name: "March 2027" })).toBeVisible();
  await expect(calendar.locator(".week")).toHaveCount(5);
  await expect(calendar.locator(".week").nth(2).getByRole("link")).toHaveCount(5); // three that go on, one that ends later and the webinar
  await calendar.getByRole("link", { name: "Previous month" }).focus();
  await page.keyboard.press("Enter");
  await expect(calendar.getByRole("heading", { name: "February 2027" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(calendar.getByRole("link", { name: "This month" })).toBeFocused();
  await page.keyboard.press("Enter");
  await press(calendar, "Show as a list");
  await expect(calendar.locator(".month-grid")).toBeHidden();
  await calendar.getByRole("link", { name: "Webinar: covering sick days" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Webinar: covering sick days" })).toBeFocused();
});

test("on a phone the calendar is a list", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await api(answers());
  await page.goto("/m/campaigns?month=2026-10");
  const calendar = page.getByRole("region", { name: "Calendar" });
  await expect(calendar.locator(".month-grid")).toBeHidden();
  await expect(calendar.getByRole("listitem")).toHaveText(/Fall trade show.*Oct 5, 2026 to Oct 7, 2026/);
});

test("an ad campaign without a plan is added with one press, and a change is noted and removed", async ({ page, api }) => {
  const server = await api(answers());
  await page.goto("/m/campaigns");
  await press(page, "Add: Clinics West");
  await expect(page.getByText("Added. Open it to set a goal")).toBeVisible();
  expect(server.last("adoptCampaign").body).toEqual({ label: "Clinics West", platform: "linkedin_ads" });
  await press(page, "Note a change");
  await dialog(page).getByLabel("What changed").fill("New price page went live");
  await dialog(page).getByLabel("Kind").selectOption({ label: "Price" });
  await press(dialog(page), "Save");
  await expect(page.getByText("Noted. Your weekly review sees it.")).toBeVisible();
  expect(server.last("logChange").body).toEqual({ kind: "price", title: "New price page went live", happenedOn: "2027-03-01", channel: null });
  await expect(page.getByRole("button", { name: /^Remove: 300 old contacts/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Remove: "LinkedIn/ }).click();
  await press(dialog(page), "Remove it");
  await expect(dialog(page)).toBeHidden();
  expect(server.last("removeChange").params).toEqual({ id: "c1" });
});

test("a list is checked, says why each row went, and can be deleted at once", async ({ page, api }) => {
  const server = await api(answers(FULL, { campaignList: NEVER }));
  await page.goto("/m/campaigns?campaign=clinics");
  await page.getByRole("link", { name: "Check a list" }).click();
  await expect(page.locator(".skeleton").first()).toBeVisible();
  server.now({ campaignList: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ campaignList: { list: null } });
  await page.getByRole("button", { name: "Try again" }).click();
  await press(page, "Check this list");
  await expect(page.getByRole("alert")).toContainText("No file is chosen yet.");
  await page.getByLabel("File with your contacts").setInputFiles(csv("clinics.csv"));
  await expect(page.getByText("Ready: clinics.csv")).toBeVisible();
  server.now({ campaignList: { list: LIST } });
  await press(page, "Check this list");
  await expect(page.getByRole("heading", { name: "Fix: look at a few things first" })).toBeVisible();
  await page.getByText("Show 25 rows and why").click();
  await expect(page.getByRole("row", { name: /Priya Nair/ })).toContainText("is a customer");
  await expect(page.getByRole("row", { name: /^9 Not shown/ })).toContainText("Asked to be forgotten");
  await press(page, "Delete it now");
  server.now({ campaignList: { list: null } });
  await press(dialog(page), "Delete it");
  await expect(page.getByRole("heading", { name: "Choose a file" })).toBeVisible();
  // A day later only the counts are there.
  server.now({ campaignList: { list: { ...LIST, file: null } } });
  await page.reload();
  await expect(page.getByText("only these counts are left")).toBeVisible();
  await expect(page.getByRole("button", { name: /Download/ })).toHaveCount(0);
});

test("a reader reads everything and is offered nothing that changes it", async ({ page, api }) => {
  await api(answers({ ...FULL, canEdit: false, people: [] }, { session: reader }));
  for (const path of ["/m/campaigns", "/m/campaigns?campaign=clinics"]) {
    await page.goto(path);
    await expect(page.locator("main").getByRole("heading", { level: 2 }).first()).toBeVisible();
    await expect(page.locator("main").getByRole("button", { name: /Add|Edit|Delete|Pause|Start|End|Remove|Note/ })).toHaveCount(0);
  }
  await expect(page.getByText("To do: Sales knows it's coming")).toBeVisible();
  await expect(page.getByRole("link", { name: "Check a list" })).toHaveCount(0);
  await page.goto("/m/campaigns?campaign=clinics&view=list");
  await expect(page.getByText("only owners and editors can open it")).toBeVisible();
});

const WITH_WINTER: Body = { ...FULL, campaigns: [...FULL.campaigns, WINTER] };
test("a cold email: what stops the files is named, the AI writes one email, and saving goes on from what was open", async ({ page, api }) => {
  const server = await api(answers(WITH_WINTER, { outreach: NOT_YET }));
  await page.goto("/m/campaigns?campaign=winter");
  await page.getByRole("link", { name: "The emails" }).click();
  const gate = page.getByRole("region", { name: "Before you get the files" });
  await expect(gate).toContainText("Our customers cut overtime by 31 percent.");
  await expect(gate.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await press(gate, "Sign off these words");
  await press(dialog(page), "I answer for it");
  await expect(page.getByText("Signed off.")).toBeVisible();
  expect(server.sent.find((one) => one.key === "signOffSeries")!.body).toEqual({ mark: "m1" });

  const second = page.getByRole("group", { name: "Email 2" });
  await press(second, /^Write it with AI/);
  await expect(second.getByRole("textbox", { name: "Text" })).toHaveValue(/written by the AI/);
  await expect(gate).toContainText("You changed something.");
  await press(second, /^Put back/);
  await expect(second.getByRole("textbox", { name: "Text" })).toHaveValue(/writing down for a week/);
  await expect(gate).not.toContainText("You changed something.");
  await second.getByLabel("Days after the one before").fill("");
  await press(page, "Save the emails");
  await expect(second.getByText(/number of days/i)).toBeVisible();
  await second.getByLabel("Days after the one before").fill("3");
  server.now({ saveSeries: new Refusal(409, "outreach_changed", "Someone else changed these emails since you opened them, so yours weren't saved.", "Copy your text, and reload the page.") });
  await press(page, "Save the emails");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(second.getByLabel("Days after the one before")).toHaveValue("3");
  server.now({ saveSeries: { ...OUTREACH, saved: { ...OUTREACH.saved!, mark: "m2" } }, outreach: { ...OUTREACH, saved: { ...OUTREACH.saved!, mark: "m2" } } });
  await press(page, "Save the emails");
  await expect(page.getByText("The emails are saved and checked.")).toBeVisible();
  expect(server.sent.findLast((one) => one.key === "saveSeries")!.body).toMatchObject({ seen: "m1", series: { emails: [{}, { wait: 3 }, {}] } });
  await expect(gate.getByRole("button", { name: /^Download the people/ })).toBeVisible();
});

test("a cold email: results are loaded from a file, and a campaign of another channel says how to get here", async ({ page, api }) => {
  await api(answers(WITH_WINTER));
  await page.goto("/m/campaigns?campaign=winter&view=outreach");
  await page.getByLabel("File with the results").setInputFiles({ name: "results.csv", mimeType: "text/csv", buffer: Buffer.from("Email,Status,Version\na@b.example,replied,A\n") });
  await press(page, "Load the results");
  await expect(page.getByText("430 new results from 412 rows. 12 were known already. 2 rows said nothing we could count. 10 people opted out")).toBeVisible();
  await page.goto("/m/campaigns?campaign=clinics&view=outreach");
  await expect(page.getByText(/for campaigns with the channel Cold email/)).toBeVisible();
});

test("a cold email: loading and a failure show", async ({ page, api }) => {
  const server = await api(answers(WITH_WINTER, { outreach: NEVER }));
  await page.goto("/m/campaigns?campaign=winter&view=outreach");
  await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeAttached();
  server.now({ outreach: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
});

const WITH_EVENT: Body = { ...FULL, campaigns: [...FULL.campaigns, OPEN_DAY] };
test("an event: load who came, see who needs a follow-up, and draft an email for a group", async ({ page, api }) => {
  const server = await api(answers(WITH_EVENT, { eventPeople: NOBODY }));
  await page.goto("/m/campaigns?campaign=openday");
  await page.getByRole("link", { name: "Who came" }).click();
  await expect(page.getByRole("button", { name: "Delete them now" })).toHaveCount(0);
  server.now({ eventPeople: BEFORE });
  await page.reload();
  await expect(page.getByRole("region", { name: "Whom to greet" })).toContainText("Ida Moss");
  await expect(page.getByText("Who still needs a follow-up")).toHaveCount(0);
  await page.getByLabel("File with the people").setInputFiles(csv("came.csv"));
  await page.getByRole("radio", { name: /^Came/ }).check();
  server.now({ eventPeople: AFTER });
  await press(page, "Load this list");
  await expect(page.getByText("41 people from 43 rows, 5 of them new. 1 from your own team left out. 1 row left out")).toBeVisible();
  const group = page.getByRole("region", { name: "Who still needs a follow-up" });
  await expect(group).toContainText("Lee Park");
  await expect(group.getByText("Guest Number14")).toHaveCount(0);
  await press(group, "Show 4 more");
  await expect(group.getByText("Guest Number14")).toBeVisible();
  await press(group, "Draft an email for them: Signed up, but didn't come");
  await expect(dialog(page)).toContainText("no thanks for coming");
  await dialog(page).getByLabel("What were the two or three main points?").fill("Who covers a sick day.");
  server.now({ draftForGroup: new Refusal(409, "event_draft_wrong", "The AI wrote as if these people had been there, and your lists don't say so. We threw the draft away.", "Try again, or start without AI.") });
  await press(dialog(page), "Write it with AI");
  await expect(dialog(page).getByRole("alert")).toContainText("We threw the draft away");
  server.now({ draftForGroup: { id: "draft-1" } });
  await press(dialog(page), "Write it with AI");
  await expect(page).toHaveURL(/\/m\/write\?draft=draft-1/);
  const sent = server.sent.filter((one) => one.key === "draftForGroup").map((one) => one.body as { id: string });
  expect(sent[0]).toMatchObject({ group: "missed", how: "ai", about: "Who covers a sick day." });
  expect(sent[1]!.id).toBe(sent[0]!.id);
});

test("an event: an owner sets how long people are kept, others can't, and deleting asks first", async ({ page, api }) => {
  const server = await api(answers(WITH_EVENT));
  await page.goto("/m/campaigns?campaign=openday&view=event");
  await press(page, "Change the time");
  await dialog(page).getByLabel("Days after the event").fill("30");
  await press(dialog(page), "Save");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(server.sent.find((one) => one.key === "keepEventLists")!.body).toEqual({ days: 30 });
  await press(page, "Delete them now");
  await press(dialog(page), "Delete them");
  await expect(page.getByText("The people are deleted.")).toBeVisible();
  server.now({ session: { ...owner, person: { ...owner.person!, role: "editor" } } });
  await page.reload();
  await expect(page.getByText("An owner can change the time.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change the time" })).toHaveCount(0);
  await page.goto("/m/campaigns?campaign=clinics&view=event");
  await expect(page.getByText(/for campaigns with the channel Events and webinars/)).toBeVisible();
});

test("an event: loading and a failure show", async ({ page, api }) => {
  const server = await api(answers(WITH_EVENT, { eventPeople: NEVER }));
  await page.goto("/m/campaigns?campaign=openday&view=event");
  await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeAttached();
  server.now({ eventPeople: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
});

const looks: [name: string, path: string, body: Body, open?: (page: Page) => Promise<unknown>][] = [
  ["campaigns", "/m/campaigns", FULL], ["campaigns-empty", "/m/campaigns", EMPTY], ["campaign", "/m/campaigns?campaign=clinics", FULL], ["campaign-planned", "/m/campaigns?campaign=late", FULL],
  ["campaign-add", "/m/campaigns", FULL, async (page) => { await press(page, "Add a campaign"); await press(dialog(page), "Add the campaign"); await dialog(page).getByText("Enter a name.").waitFor(); }],
  ["campaign-report", "/m/campaigns?campaign=clinics&view=report", FULL], ["campaign-list", "/m/campaigns?campaign=clinics&view=list", FULL, async (page) => { await page.getByText("Show 25 rows and why").click(); await page.getByText("Show 3 rows").click(); }], ["campaign-outreach", "/m/campaigns?campaign=winter&view=outreach", WITH_WINTER], ["campaign-pause", "/m/campaigns?campaign=clinics", FULL, (page) => press(page, "Pause")], ["campaign-change", "/m/campaigns", FULL, (page) => press(page, "Note a change")],
  ["campaign-event", "/m/campaigns?campaign=openday&view=event", WITH_EVENT],
];
for (const [name, path, body, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers(body));
    await page.goto(path);
    if (path.includes("view=outreach")) await expect(page.getByText("What came back")).toBeVisible();
    await expect(page.locator("main h2").first()).toBeVisible();
    if (path.includes("view=report")) await expect(page.getByRole("heading", { name: "Good to know" })).toBeVisible();
    await open?.(page);
    await looksRight(page, name, open === undefined);
  });
}
