// The copy to the company's own BigQuery, on the Connections page and wherever
// a person is forgotten or everything is deleted.
import type { Page } from "@playwright/test";
import { looksRight } from "./looks.ts";
import { type Asked, connection, connectionsPage, COPY_ON, EDITOR, expect, FOUND, NEVER, NO_COPY, REFUSED, Refusal, test, WITH_CONNECTIONS, YOUR_DATA } from "./mock.ts";

const session = WITH_CONNECTIONS;
const module = connectionsPage({ hubspot: connection("hubspot") });
const PATH = "/m/connections#copy";
const part = (page: Page) => page.getByRole("region", { name: "Copy to your BigQuery" });
const dialog = (page: Page) => page.getByRole("dialog");
const PASSWORD = "tangerine bicycle parade";
const keyFile = { name: "key.json", mimeType: "application/json", buffer: Buffer.from("{\"type\":\"service_account\"}") };

test("loading, an error and then what it is, for an owner", async ({ page, api }) => {
  const server = await api({ session, module, copyOut: NEVER });
  await page.goto(PATH);
  await expect(part(page).locator(".skeleton").first()).toBeVisible();
  server.now({ copyOut: REFUSED });
  await page.reload();
  await expect(part(page).getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ copyOut: NO_COPY });
  await part(page).getByRole("button", { name: "Try again" }).click();
  await expect(part(page).getByText("Once a day, Groundroot can copy its own tables there")).toBeVisible();
  await looksRight(page, "copy to BigQuery, off", true);
});

test("an owner turns it on with the keyboard, and every mistake is marked", async ({ page, api }) => {
  let sent: Asked | undefined;
  const server = await api({ session, module, copyOut: NO_COPY, turnOnCopy: new Refusal(409, "copy_same_key", "This service account already reads for Groundroot.", "Make one of its own.", { key: "Use the key of another service account." }) });
  await page.goto(PATH);
  await part(page).getByRole("button", { name: "Set up the copy" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByText("BigQuery User")).toBeVisible();
  // Neither people nor quotes, unless someone ticks them.
  await expect(dialog(page).getByLabel("Contacts, with names and emails")).not.toBeChecked();
  await expect(dialog(page).getByLabel("Customer quotes from calls")).not.toBeChecked();
  await expect(dialog(page)).toContainText("Google keeps old versions for 2 days, and its support can bring them back for 7 more");
  await looksRight(page, "copy to BigQuery, set up", true);
  await dialog(page).getByLabel("Name of the new dataset").press("Enter");
  await expect(dialog(page).getByText("Choose the file that Google downloaded.")).toBeVisible();
  await expect(dialog(page).getByText("Enter your password.")).toBeVisible();
  await dialog(page).getByLabel("Key file from Google").setInputFiles(keyFile);
  await dialog(page).getByLabel("European Union").check();
  await dialog(page).getByLabel("Contacts, with names and emails").check();
  await dialog(page).getByRole("textbox", { name: "Your Groundroot password" }).fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByText("Use the key of another service account.")).toBeVisible();
  server.now({ turnOnCopy: (asked) => { sent = asked; server.now({ copyOut: { ...COPY_ON, people: true, quotes: false, location: "EU", tables: 0, lastOkAt: null, running: true } }); return { ok: true }; } });
  await dialog(page).getByRole("button", { name: "Turn on the copy" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(sent!.body).toEqual({ key: "{\"type\":\"service_account\"}", dataset: "groundroot", location: "EU", people: true, quotes: false, password: PASSWORD });
  await expect(part(page).getByText("Copying", { exact: true })).toBeVisible();
  await expect(part(page).getByText("None yet")).toBeVisible();
  // It looks again by itself until the copy is there.
  server.now({ copyOut: { ...COPY_ON, people: true } });
  await expect(part(page).getByText("14 tables")).toBeVisible({ timeout: 10_000 });
});

test("while it is on it says what goes, when it last did, and who sees it there", async ({ page, api }) => {
  const server = await api({ session, module, copyOut: COPY_ON });
  await page.goto(PATH);
  await expect(part(page)).toContainText("harborlane-data.groundroot");
  await expect(part(page)).toContainText("quotes marked safe to use");
  await expect(part(page)).not.toContainText("contacts with their emails");
  await expect(part(page)).toContainText("Mar 1, 2027, 6:42 AM EST, 14 tables");
  await expect(part(page)).toContainText("Whoever can open this dataset at Google sees all of it");
  await looksRight(page, "copy to BigQuery, on", true);
  server.now({ copyNow: () => { server.now({ copyOut: { ...COPY_ON, running: true } }); return { ok: true }; } });
  await part(page).getByRole("button", { name: "Copy now" }).click();
  await expect(page.getByText("The copy has started.")).toBeVisible();
  await expect(part(page).getByRole("button", { name: "Copy now" })).toBeHidden();
});

test("a failed copy says why, and a late one what to do", async ({ page, api }) => {
  const server = await api({ session, module, copyOut: { ...COPY_ON, problem: { what: "Google didn't let the service account do that.", next: "In Google Cloud, give it the role BigQuery User." } } });
  await page.goto(PATH);
  await expect(part(page).getByRole("note")).toContainText("give it the role BigQuery User");
  await looksRight(page, "copy to BigQuery, failed", true);
  server.now({ copyOut: { ...COPY_ON, late: true } });
  await page.reload();
  await expect(part(page).getByRole("note")).toContainText("The last copy is more than two days old.");
});

test("changing what goes takes the password, and says that a table is deleted", async ({ page, api }) => {
  let sent: Asked | undefined;
  await api({ session, module, copyOut: COPY_ON, changeCopy: (asked) => { sent = asked; return { ok: true }; } });
  await page.goto(PATH);
  await part(page).getByRole("button", { name: "Change the copy" }).click();
  await expect(dialog(page).getByLabel("Customer quotes from calls")).toBeChecked();
  await looksRight(page, "copy to BigQuery, change", true);
  await dialog(page).getByLabel("Customer quotes from calls").uncheck();
  await dialog(page).getByRole("textbox", { name: "Your Groundroot password" }).fill(PASSWORD);
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. A new copy has started.")).toBeVisible();
  expect(sent!.body).toEqual({ people: false, quotes: false, password: PASSWORD });
});

test("turning it off deletes the tables unless someone keeps them, and an old copy is pointed out", async ({ page, api }) => {
  const asked: unknown[] = [];
  const server = await api({ session, module, copyOut: COPY_ON });
  server.now({ turnOffCopy: (one) => { asked.push(one.body); server.now({ copyOut: { ...COPY_ON, state: "removing", running: true } }); return { ok: true }; } });
  await page.goto(PATH);
  await part(page).getByRole("button", { name: "Turn off the copy" }).click();
  await expect(dialog(page).getByLabel("Delete them")).toBeChecked();
  await looksRight(page, "copy to BigQuery, turn off", true);
  await dialog(page).getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(part(page)).toContainText("Groundroot is deleting its tables in harborlane-data.groundroot.");
  server.now({ copyOut: { ...COPY_ON, state: "removing", problem: { what: "Google didn't let the service account do that.", next: "Give it the role." } } });
  await page.reload();
  server.now({ turnOffCopy: (one) => { asked.push(one.body); server.now({ copyOut: { ...NO_COPY, dataset: "harborlane-data.groundroot", tables: 14 } }); return { ok: true }; } });
  await expect(part(page).getByRole("note")).toContainText("You can also delete the dataset yourself");
  await looksRight(page, "copy to BigQuery, not deleted", true);
  await part(page).getByRole("button", { name: "Forget the key" }).click();
  await expect(part(page).getByRole("note")).toContainText("forgetting a person doesn't reach it");
  await looksRight(page, "copy to BigQuery, old copy left", true);
  expect(asked).toEqual([{ tables: "delete" }, { tables: "keep" }]);
});

test("an editor sees how it stands and can't change it, and sees nothing while it is off", async ({ page, api }) => {
  const server = await api({ session: { ...EDITOR, modules: session.modules }, module, copyOut: COPY_ON });
  await page.goto(PATH);
  await expect(part(page)).toContainText("14 tables");
  await expect(part(page).getByRole("button")).toHaveCount(0);
  server.now({ copyOut: NO_COPY });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Who sees your data" })).toBeVisible();
  await expect(part(page)).toHaveCount(0);
});

test("forgetting someone says how long Google keeps them, and what is out of reach", async ({ page, api }) => {
  await api({ yourData: { ...YOUR_DATA, copy: { dataset: "harborlane-data.groundroot", state: "on" } }, lookUpPerson: FOUND });
  await page.goto("/your-data");
  await page.getByLabel("Their email address").fill("odalys@vantrell.example");
  await page.getByRole("button", { name: "Look them up" }).click();
  await page.getByLabel("Type the word forget to confirm").fill("forget");
  await page.getByRole("button", { name: "Forget this person" }).click();
  await expect(page.getByText("The copy in your BigQuery, harborlane-data.groundroot, until the new one")).toBeVisible();
  await expect(page.getByText("Copies of those tables that your analysts made.")).toBeVisible();
  await looksRight(page, "forgotten, with a copy in BigQuery", true);
});

test("deleting everything says plainly whether the copy is gone", async ({ page, api }) => {
  const server = await api({ deleteEverything: { left: ["Google BigQuery, the key for the copy"], copy: { dataset: "harborlane-data.groundroot", gone: false } } });
  const erase = async () => {
    await page.goto("/your-data#delete");
    await page.getByLabel("Type Harbor Lane Software to confirm").fill("Harbor Lane Software");
    await page.getByRole("textbox", { name: "Your password" }).fill(PASSWORD);
    await page.getByRole("textbox", { name: "Code" }).fill("123456");
    await page.getByRole("button", { name: "Delete everything" }).click();
  };
  await erase();
  await expect(page.getByText("The copy in your BigQuery may still be there.")).toBeVisible();
  await looksRight(page, "everything deleted, the copy perhaps not", true);
  server.now({ deleteEverything: { left: [], copy: { dataset: "harborlane-data.groundroot", gone: true } } });
  await page.goto("about:blank");
  await erase();
  await expect(page.getByText("Google's own undo for the tables in harborlane-data.groundroot")).toBeVisible();
});
