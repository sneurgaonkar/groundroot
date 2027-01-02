// Every page in its four states: loading, empty, error, and late or partial.
import { NO_KEYS } from "./assistant-answers.ts";
import { NO_NUMBERS } from "./board.ts";
import { type Answers, askPage, EMPTY_HOME, expect, homePage, NEVER, numbersPage, OWNER, READER, reviewModule, REFUSED, test, VISITOR, TOKEN, BACKUPS, ALERT, EVENTS, HEALTH, withAsk, withNumbers, YOUR_DATA } from "./mock.ts";

const EMPTY_HEALTH = { ok: true, version: "0.0.1", databaseBytes: null, databaseLimitBytes: 1e10, stored: [], aiSpendUsd: 0, jobs: [], sources: [], errors: [], place: { region: null, answerMs: 0, isFarFromYou: false } };
const noSample = { ...OWNER, sampleLoaded: false };

const pages: { path: string; title: string; key: keyof Answers; answers: Answers; empty: string; next?: { role: "link" | "button"; name: string } }[] = [
  { path: "/", title: "Home", key: "module", answers: { session: noSample, module: homePage({ body: EMPTY_HOME, asOf: null, sample: false }) }, empty: "Nothing here yet", next: { role: "link", name: "Load the sample company" } },
  { path: "/m/numbers", title: "Numbers", key: "module", answers: { session: withNumbers(noSample), module: numbersPage(NO_NUMBERS, { asOf: null, sample: false }) }, empty: "No numbers yet", next: { role: "link", name: "Look at it with sample data" } },
  { path: "/m/ask", title: "Ask", key: "module", answers: { session: withAsk(noSample), module: askPage({ examples: [], ready: [] }, { sample: false }) }, empty: "Nothing to ask about yet", next: { role: "link", name: "Try it with sample data" } },
  { path: "/people", title: "People", key: "people", answers: { people: { people: [], invites: [] } }, empty: "No links are waiting to be used.", next: { role: "button", name: "Invite someone" } },
  { path: "/activity", title: "Activity log", key: "audit", answers: { audit: { events: [], before: null } }, empty: "Nothing has happened yet" },
  { path: "/health", title: "Health", key: "health", answers: { health: EMPTY_HEALTH }, empty: "No tool is connected yet." },
  { path: "/runs", title: "Runs", key: "runs", answers: { runs: { runs: [], before: null, nightly: [], late: null } }, empty: "Nothing has run yet" },
  { path: "/your-data", title: "Your data", key: "yourData", answers: { yourData: YOUR_DATA }, empty: "No export yet.", next: { role: "button", name: "Make an export" } },
  { path: "/assistant", title: "Your AI assistant", key: "assistant", answers: { assistant: NO_KEYS }, empty: "None yet. Once you press Allow for one, it shows here.", next: { role: "button", name: "Make a key" } },
  { path: "/settings", title: "Settings", key: "backups", answers: { backups: { backups: [], running: false } }, empty: "No backup yet.", next: { role: "button", name: "Back up now" } },
];

for (const { path, title, key, answers, empty, next } of pages) {
  test(`${title}: loading, empty and error`, async ({ page, api }) => {
    const server = await api({ ...answers, [key]: NEVER });
    await page.goto(path);
    // The title is there at once, over the shape of what's coming.
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page).toHaveTitle(`${title} · Groundroot`);
    await expect(page.locator(".skeleton").first()).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Loading" }).first()).toBeAttached();

    server.now({ [key]: REFUSED });
    await page.reload();
    const problem = page.getByRole("alert");
    await expect(problem).toContainText("Something went wrong on our side.");
    await expect(problem).toContainText("Reference code: 3fa94c01b7de");

    server.now(answers);
    await problem.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText(empty)).toBeVisible();
    await expect(problem).toBeHidden();
    if (next) await expect(page.getByRole(next.role, { name: next.name })).toBeVisible();
  });
}

test("a page on late data says so first and still shows it", async ({ page, api }) => {
  const server = await api({ module: homePage({ state: "late", asOf: "2027-02-26T08:10:00.000Z" }) });
  await page.goto("/");
  await expect(page.getByText("Late: some of this is older than it should be.")).toBeVisible();
  await expect(page.getByText("The oldest part is from Feb 26, 2027, 3:10 AM EST.")).toBeVisible();
  await expect(page.getByText("LinkedIn campaign paused")).toBeVisible();

  server.now({ module: homePage({ state: "late", asOf: null }) });
  await page.reload();
  await expect(page.getByText("At least one tool hasn't finished sending its data.")).toBeVisible();
});

test("a page without its data says what it needs, and offers the sample to an owner", async ({ page, api }) => {
  const server = await api({ session: noSample });
  await page.goto("/m/weekly-review");
  await expect(page.getByRole("heading", { name: "This page needs deals and leads" })).toBeVisible();
  await page.getByRole("link", { name: "Look at it with sample data" }).click();
  await expect(page.getByRole("heading", { name: "Sample company" })).toBeFocused();

  server.now({ session: { ...READER, sampleLoaded: false, modules: [{ ...reviewModule, enabled: true }] } });
  await page.goto("/m/weekly-review");
  await expect(page.getByRole("heading", { name: "This page needs deals and leads" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Look at it with sample data" })).toBeHidden();
});

test("one failing part doesn't take the rest of the page with it", async ({ page, api }) => {
  await api({ alerts: REFUSED });
  await page.goto("/health");
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(page.getByText("48 MB of 10 GB used")).toBeVisible();
  await expect(page.getByText("Late", { exact: true })).toBeVisible();
});

test("Health says where the data is, and why pages may be slow", async ({ page, api }) => {
  const server = await api();
  await page.goto("/health");
  await expect(page.getByText("Your main database is in this region: North America, west. The app waited 4 ms for its last answer.")).toBeVisible();
  await expect(page.getByText(/pages may open more slowly for you|pages open slowly/)).toHaveCount(0);
  server.now({ health: { ...HEALTH, place: { region: "weur", answerMs: 140, isFarFromYou: true } } });
  await page.reload();
  await expect(page.getByText("You seem to be far from there, so pages may open more slowly for you than for people nearby.")).toBeVisible();
  await expect(page.getByText(/That's long, so pages open slowly\./)).toBeVisible();
  server.now({ health: { ...HEALTH, place: { region: null, answerMs: 0, isFarFromYou: false } } });
  await page.reload();
  await expect(page.getByText("Cloudflare doesn't say right now where your database is. The app waited less than 1 ms for its last answer.")).toBeVisible();
});

test("the first page tells an owner where the data is, while moving is still easy", async ({ page, api }) => {
  const server = await api({ session: noSample });
  await page.goto("/welcome");
  await expect(page.getByText(/Your data is kept in this region: North America, west\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "move it (opens a new tab)" })).toHaveAttribute("href", /runbook\.md#move-the-data-to-another-region$/);
  server.now({ health: { ...HEALTH, place: { ...HEALTH.place, region: null } } });
  await page.reload();
  await expect(page.getByRole("button", { name: "Load the sample company" })).toBeVisible();
  await expect(page.getByText(/kept in this region/)).toHaveCount(0);
});

test("what is on screen stays, with a note, when refreshing it fails", async ({ page, api }) => {
  const server = await api();
  await page.goto("/people");
  await page.getByRole("button", { name: "Cancel link for sam.whitlock@harborlane.example" }).click();
  server.now({ people: REFUSED, cancelInvite: { ok: true } });
  await page.getByRole("dialog").getByRole("button", { name: "Cancel the link" }).click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(page.getByText("Dev Kowalczyk", { exact: true })).toBeVisible();
});

test("older activity that can't load keeps the newer part", async ({ page, api }) => {
  await api({ audit: ({ query }) => (query.before ? REFUSED : EVENTS) });
  await page.goto("/activity");
  await page.getByRole("button", { name: "Show older" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("Made an invite link")).toBeVisible();
});

test("a running backup shows as running, then as done", async ({ page, api }) => {
  const server = await api({ backups: { ...BACKUPS, running: true } });
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Making a backup…" })).toBeVisible();
  server.now({ backups: BACKUPS });
  await expect(page.getByText("The backup has finished.")).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole("button", { name: "Back up now" })).toBeVisible();
});

test("a private link: loading, refused and incomplete", async ({ page, api }) => {
  const server = await api({ session: VISITOR, lookUpLink: NEVER });
  await page.goto(`/invite#${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Your invite" })).toBeVisible();
  await expect(page.locator(".skeleton")).toBeVisible();
  server.now({ lookUpLink: REFUSED });
  await page.goto("/sign-in");
  await page.goto(`/invite#${TOKEN}`);
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  await page.goto("/reset");
  await expect(page.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
});

test("if Groundroot itself can't be reached, it says so and can try again", async ({ page, api }) => {
  await api({ session: VISITOR });
  let down = true;
  await page.route("**/api/session", (route) => (down ? route.abort("internetdisconnected") : route.fallback()));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("We couldn't reach Groundroot.");
  await expect(page.getByRole("alert")).toContainText("Check your internet connection");
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("an answer that isn't readable, or has the wrong shape, is an error and not a broken page", async ({ page, api }) => {
  await api();
  let body = "<h1>502 Bad gateway</h1>";
  await page.route("**/api/people", (route) => route.fulfill({ status: 502, contentType: "text/html", body }));
  await page.goto("/people");
  await expect(page.getByRole("alert")).toContainText("sent an answer this page can't read");
  await expect(page.getByRole("alert")).toContainText("unreadable_502");
  await page.unroute("**/api/people");
  body = JSON.stringify({ people: [{ id: 7 }] });
  await page.route("**/api/people", (route) => route.fulfill({ contentType: "application/json", body }));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("unreadable_200");
});

test("a page whose code can't be fetched says to reload", async ({ page, api }) => {
  await api();
  await page.route("**/assets/people-*.js", (route) => route.abort());
  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "This page didn't open" })).toBeVisible();
  await page.unroute("**/assets/people-*.js");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
});

test("an owner sees open problems on every page, and all of them in Health", async ({ page, api }) => {
  const server = await api({ alerts: { alerts: [ALERT, { ...ALERT, id: "a2", kind: "database_size", what: "The database is 70% full.", next: "Remove old data." }] } });
  await page.goto("/people");
  const banner = page.getByRole("complementary", { name: "Problems" });
  await expect(banner).toContainText("The last backup didn't finish. Open Settings and start one now.");
  await banner.getByRole("link", { name: "See this and 1 more" }).click();
  await expect(page.getByText("The database is 70% full.")).toBeVisible();
  server.now({ session: READER });
  await page.goto("/");
  await expect(page.getByText("LinkedIn campaign paused")).toBeVisible();
  await expect(banner).toBeHidden();
});
