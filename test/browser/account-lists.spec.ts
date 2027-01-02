// Lists of companies to win: all lists, one list with its totals, adding companies, and those like the ones you won.
import { LIST, LISTS, listsAnswer, SIMILAR, withTargets } from "./account-lists-answers.ts";
import { looksRight } from "./looks.ts";
import { EDITOR, expect, NEVER, READER, REFUSED, Refusal, test } from "./mock.ts";

const PATH = "/m/accounts/lists";
const ok = { ok: true } as const;
const base = { session: withTargets(EDITOR), subPage: listsAnswer(LISTS), accountLists: LISTS, accountList: LIST, similarCompanies: SIMILAR };

test("a new list from what companies have in common, with the keyboard", async ({ page, api }) => {
  const server = await api({ ...base, saveAccountList: { id: "l9", companies: 12 } });
  await page.goto(PATH);
  await expect(page.getByRole("link", { name: "Target lists" })).toBeVisible();
  const lists = page.getByRole("region", { name: "Your lists" });
  await expect(lists.getByRole("listitem").first()).toContainText("Clinic groups in the WestMaya Calder looks after it3 companies");
  await expect(lists.getByRole("listitem").last()).toContainText("Nobody looks after it yet1 company");
  await page.getByRole("button", { name: "New list" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Large groups");
  await dialog.getByLabel("Start with").selectOption("filter");
  await dialog.getByLabel("Staff, at least").fill("many");
  await dialog.getByRole("button", { name: "Make the list" }).click();
  await expect(dialog.getByText("Enter a whole number, or leave it empty.")).toBeVisible();
  await dialog.getByLabel("Staff, at least").fill("1,000");
  await dialog.getByLabel("Region").fill("West, Midwest");
  await dialog.getByLabel("Owner in your CRM").selectOption("Ari Falk");
  await dialog.getByLabel("Only companies that never had a deal").check();
  server.now({ saveAccountList: new Refusal(409, "account_list_full", "A list holds 500 companies at most, and this would be more.", "Add fewer, or make a second list.") });
  await dialog.getByRole("button", { name: "Make the list" }).click();
  await expect(dialog.getByRole("alert")).toContainText("500 companies at most");
  const first = server.last("saveAccountList")!;
  server.now({ saveAccountList: { id: "l9", companies: 12 } });
  await dialog.getByRole("button", { name: "Make the list" }).click();
  await expect(page).toHaveURL(/\/m\/accounts\/lists\?list=l9$/);
  // The same ID both times, so trying again never makes a second one.
  expect(server.last("saveAccountList")).toMatchObject({ params: first.params, body: { name: "Large groups", filter: { segments: [], regions: ["West", "Midwest"], minEmployees: 1000, maxEmployees: null, ownerId: "o1", withoutDeal: true } } });
});

test("one list: its lines, the totals of its columns, and the weeks", async ({ page, api }) => {
  const server = await api({ ...base, takeOffAccountList: ok, saveAccountList: { id: "l1", companies: 3 }, removeAccountList: ok });
  await page.goto(`${PATH}?list=l1`);
  const companies = page.getByRole("region", { name: "Companies", exact: true });
  await expect(page.getByText("Maya Calder looks after it. Made Feb 8, 2027, from these conditions: Clinic group, in West, 150 staff or more.")).toBeVisible();
  await expect(companies.getByRole("row", { name: /^Harborlane/ })).toContainText("CustomerClinic group, 180 staffFitsYour CRM says 180 people work there.3Feb 25, 20272$38,0002 deals");
  await expect(companies.getByRole("row", { name: /^Aspenfield Clinic 3/ })).toContainText("Can't tell");
  await expect(companies.getByRole("row", { name: /^All 3/ })).toContainText("51 since Feb 15, 20272$38,0002 open");
  await expect(companies.getByRole("link", { name: "Harborlane Family Medicine" })).toHaveAttribute("href", "/m/accounts?company=c1");
  await expect(page.getByRole("region", { name: "By week" }).getByRole("row").nth(1)).toContainText("Not over yet");
  await expect(page.getByText("1 company has no industry in your CRM.")).toBeVisible();
  await page.getByRole("button", { name: "Take off: Aspenfield Clinic 2" }).click();
  await expect.poll(() => server.last("takeOffAccountList")?.body).toEqual({ companyIds: ["c2"] });
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Who looks after it").selectOption("Dev Kowalczyk");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect.poll(() => server.last("saveAccountList")?.body).toEqual({ name: "Clinic groups in the West", ownerId: "u2", filter: null });
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await expect(page).toHaveURL(/\/m\/accounts\/lists$/);
});

test("companies are added by name, from a file, and from those like the ones you won", async ({ page, api }) => {
  const found = { id: "c7", name: "Cedarbrook Clinic", domain: "cedarbrook.example", nextMeeting: null, deal: null, lastCall: null };
  const server = await api({ ...base, accounts: { accounts: [found, { ...found, id: "c1", name: "Harborlane Family Medicine" }], page: 1, more: false }, addToAccountList: ok, addFileToAccountList: { added: 2, already: 1, unknown: { count: 30, names: ["Nobody Knows", "Far Away Ltd"] }, unclear: { count: 1, names: ["Elm Clinic"] } } });
  await page.goto(`${PATH}?list=l1`);
  const add = page.getByRole("region", { name: "Add companies" });
  await add.getByRole("searchbox", { name: "Find a company to add" }).fill("clinic");
  await page.keyboard.press("Enter");
  await expect(add.getByRole("listitem").filter({ hasText: "Harborlane" })).toContainText("On the list");
  await add.getByRole("button", { name: "Add: Cedarbrook Clinic" }).click();
  await expect.poll(() => server.last("addToAccountList")?.body).toEqual({ companyIds: ["c7"] });
  await add.getByRole("button", { name: "Add the companies in this file" }).click();
  await expect(add.getByText("No file is chosen yet.")).toBeVisible();
  await add.getByLabel("Or a file with companies").setInputFiles({ name: "show.csv", mimeType: "text/csv", buffer: Buffer.from("Website\ncedarbrook.example\n") });
  await add.getByRole("button", { name: "Add the companies in this file" }).click();
  await expect(add).toContainText("2 companies are new on the list. 1 was on it already.");
  await expect(add).toContainText("30 companies aren't in your CRM: Nobody Knows, Far Away Ltd and 28 more.");
  await expect(add).toContainText("1 name belongs to more than one company, so we didn't guess: Elm Clinic.");
  const like = page.getByRole("region", { name: "More like the ones you won" });
  await expect(like.getByRole("listitem").first()).toContainText("Industry: Clinic group · Size: 100 to 249 people · Came from: LinkedIn7 of the 31 companies you won have all three.");
  await expect(like.getByRole("listitem").last()).toContainText("4 of the 31 companies you won have both.");
  await like.getByRole("button", { name: "Add: Larchmere Health Group" }).click();
  await expect.poll(() => server.last("addToAccountList")?.body).toEqual({ companyIds: ["c8"] });
});

test("a reader sees everything and changes nothing", async ({ page, api }) => {
  await api({ ...base, session: withTargets(READER), subPage: listsAnswer({ ...LISTS, canEdit: false }), accountLists: { ...LISTS, canEdit: false }, accountList: { ...LIST, canEdit: false } });
  await page.goto(PATH);
  await expect(page.getByRole("link", { name: "Clinic groups in the West" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New list" })).toHaveCount(0);
  await page.getByRole("link", { name: "Clinic groups in the West" }).click();
  await expect(page.getByRole("row", { name: /^All 3/ })).toBeVisible();
  await expect(page.getByText("Larchmere Health Group")).toBeVisible();
  for (const name of [/^Take off/, /^Change/, /^Delete/, /^Add/]) await expect(page.getByRole("button", { name })).toHaveCount(0);
});

test("only an owner turns news on, after reading what will be visited", async ({ page, api }) => {
  const mine = { ...LIST, news: { ...LIST.news, canSwitch: true } };
  const server = await api({ ...base, accountList: mine, watchAccountList: ok });
  await page.goto(`${PATH}?list=l1`);
  const news = page.getByRole("region", { name: "News about these companies" });
  await expect(news).toContainText("It's off until you turn it on.");
  await news.getByRole("button", { name: "Turn news on" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("100 pages a night at most");
  expect(server.sent.filter((one) => one.key === "watchAccountList")).toEqual([]);
  const on = { ...mine.news, on: true, looked: "2", waiting: "0", found: "1", refused: ["Aspenfield Clinic 2"], notes: ["No approved fact says which teams you serve."] };
  server.now({ accountList: { ...mine, news: on } });
  await looksRight(page, "target-list-news-dialog", false);
  await page.getByRole("button", { name: "Turn it on" }).click();
  await expect.poll(() => server.last("watchAccountList")).toMatchObject({ params: { id: "l1" }, body: { on: true } });
  await expect(news).toContainText("2 looked at, 0 waiting for a first visit. 1 piece of news found.");
  for (const words of ["Left alone, because their website asks programs not to visit: Aspenfield Clinic 2.", "No website in your CRM: Aspenfield Clinic 3.", "No approved fact says which teams you serve."]) await expect(news).toContainText(words);
  await news.getByRole("button", { name: /^Turn news off/ }).click();
  await expect.poll(() => server.last("watchAccountList")?.body).toEqual({ on: false });
  server.now({ accountList: { ...LIST, news: { ...on, canSwitch: false, ai: "off" } } });
  await page.goto(`${PATH}?list=l1`);
  await expect(news).toContainText("The AI is switched off");
  await expect(news.getByRole("button")).toHaveCount(0);
});

test("no list, an empty list, too few customers, loading and an error", async ({ page, api }) => {
  const server = await api({ ...base, subPage: listsAnswer({ ...LISTS, lists: [] }), accountLists: { ...LISTS, lists: [] }, accountList: NEVER });
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "No list yet" })).toBeVisible();
  await page.goto(`${PATH}?list=l1`);
  await expect(page.getByText("Loading this list")).toBeAttached();
  const zero = { companies: "0", people: "0", inTouch: "0", meetings: "0", openDeals: "0", openValue: "$0" };
  server.now({ accountList: { ...LIST, rows: [], totals: zero, notes: [], filter: null }, similarCompanies: { state: "few", won: 1, least: 3, total: 0, companies: [], notes: [] } });
  await page.goto(`${PATH}?list=l1`);
  await expect(page.getByText("Nobody is on this list yet. Add companies below.")).toBeVisible();
  await expect(page.getByText("You won 1 company so far that we know of. Once at least 3 of them")).toBeVisible();
  server.now({ accountList: REFUSED });
  await page.goto(`${PATH}?list=l1`);
  await expect(page.getByRole("alert")).toBeVisible();
});

for (const [name, path] of [["target-lists", PATH], ["target-list", `${PATH}?list=l1`]] as const) {
  test(`how it looks: ${name}`, async ({ page, api }) => {
    await api(base);
    await page.goto(path);
    await expect(page.getByText(path === PATH ? "After the trade show" : "Larchmere Health Group")).toBeVisible();
    await looksRight(page, name, true);
  });
}
