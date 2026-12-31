// Your data: the export, forgetting someone, and deleting everything.
import { EXPORT_READY, expect, file, FOUND, NEW_INSTALL, NO_COUNTS, OWNER, READER, REFUSED, Refusal, test, YOUR_DATA } from "./mock.ts";

test("make an export, wait for it, download it", async ({ page, api }) => {
  const running = { ...YOUR_DATA, export: { ...YOUR_DATA.export, state: "running" as const } };
  const server = await api({ startExport: () => { server.now({ yourData: running }); return { ok: true }; }, downloadExport: file("groundroot-export-2027-03-01.zip", "PK") });
  await page.goto("/settings");
  await page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your data" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your data" })).toBeFocused();
  await page.getByRole("button", { name: "Make an export" }).click();
  await expect(page.getByRole("button", { name: "Making the export…" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("You can leave this page and come back.")).toBeVisible();
  server.now({ yourData: EXPORT_READY });
  await expect(page.getByText("Ready since Mar 1, 2027, 9:05 AM EST, 47 MB. It is deleted by itself on Mar 2, 2027, 9:05 AM EST.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Your export is ready to download.")).toBeVisible();
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the export" }).click();
  expect((await saved).suggestedFilename()).toBe("groundroot-export-2027-03-01.zip");
});

test("a refresh that fails while it runs keeps what is there, with a note", async ({ page, api }) => {
  const server = await api({ yourData: { ...YOUR_DATA, export: { ...YOUR_DATA.export, state: "running" } } });
  await page.goto("/your-data");
  await expect(page.getByRole("button", { name: "Making the export…" })).toBeVisible();
  server.now({ yourData: REFUSED });
  await expect(page.getByText("This may be out of date.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Making the export…" })).toBeVisible();
});

test("forget someone with the keyboard alone", async ({ page, api }) => {
  const counts = { ...FOUND.counts, records: 2 };
  const server = await api({ lookUpPerson: ({ body }) => ((body as { picked: string[] }).picked.length > 0 ? { ...FOUND, counts } : FOUND), forgetPerson: { counts } });
  await page.goto("/your-data");
  await page.getByLabel("Their email address").focus();
  await page.keyboard.type("Odalys@Vantrell.example");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "What we found" })).toBeFocused();
  await expect(page.getByText("1 contact record")).toBeVisible();
  await expect(page.getByText("41 lines they said in calls")).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.getByText("2 contact records")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Odalys Vantrell (Trade show list, no email)" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Type the word forget to confirm")).toBeFocused();
  await page.keyboard.type("yes");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Type the word forget to confirm")).toHaveAccessibleDescription(/Type the word forget\./);
  expect(server.sent.some(({ key }) => key === "forgetPerson")).toBe(false);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Forget");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "They're forgotten here" })).toBeFocused();
  await expect(page.getByText("Your weekly backups, until about Apr 26, 2027.")).toBeVisible();
  await expect(page.getByText("Cloudflare's own undo for the database, until Mar 31, 2027.")).toBeVisible();
  expect(server.last("forgetPerson").body).toEqual({ email: "odalys@vantrell.example", name: "", picked: ["p2"], confirm: "forget" });
  expect(page.url()).not.toContain("odalys");
});

test("nobody found, a member of the team, and something that stopped partway each say what to do", async ({ page, api }) => {
  const server = await api({ lookUpPerson: { people: [], names: [], counts: NO_COUNTS, untraceable: 0 } });
  await page.goto("/your-data");
  await page.getByRole("button", { name: "Look them up" }).click();
  await expect(page.getByText("Enter an email address, or a name if there is none.")).toBeVisible();
  await page.getByLabel("Their email address").fill("nobody@home.example");
  await page.getByRole("button", { name: "Look them up" }).click();
  await expect(page.getByText("We found nothing about them.")).toBeVisible();
  server.now({ forgetPerson: new Refusal(500, "forget_unfinished", "Something stopped us partway.", "Press Forget this person again.") });
  await page.getByLabel("Type the word forget to confirm").fill("forget");
  await page.getByRole("button", { name: "Forget this person" }).click();
  await expect(page.getByRole("alert")).toContainText("Press Forget this person again.");
  await expect(page.getByLabel("Type the word forget to confirm")).toHaveValue("forget");
  await page.getByRole("button", { name: "Cancel" }).click();
  server.now({ lookUpPerson: new Refusal(409, "person_is_member", "This is someone who signs in to Groundroot, so nothing was removed.", "Open People and remove them there first.") });
  await page.getByLabel("Their email address").fill("dev@harborlane.example");
  await page.getByRole("button", { name: "Look them up" }).click();
  await expect(page.getByRole("alert")).toContainText("Open People and remove them there first.");
});

test("delete everything: a wrong password or code is marked, then it says goodbye and leads to setup", async ({ page, api }) => {
  const wrong = new Refusal(400, "password_wrong", "That password isn't right.", "Try again.", { password: "That isn't your password." });
  const server = await api({ deleteEverything: wrong });
  await page.goto("/your-data#delete");
  await page.getByLabel("Type Harbor Lane Software to confirm").fill("Harbor Lane Software");
  await page.getByRole("textbox", { name: "Your password" }).fill("not my password");
  await page.getByRole("textbox", { name: "Code" }).fill("123 456");
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByRole("textbox", { name: "Your password" })).toBeFocused();
  await expect(page.getByText("That isn't your password.")).toBeVisible();
  server.now({ deleteEverything: new Refusal(400, "code_wrong", "That code isn't right.", "Wait for the next one.", { code: "Enter another code." }) });
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByRole("textbox", { name: "Code" })).toBeFocused();
  server.now({ deleteEverything: { left: ["Slack"], copy: null }, session: NEW_INSTALL });
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByRole("heading", { name: "Your data is being deleted" })).toBeVisible();
  await expect(page.getByText("Delete the key in Slack too.")).toBeVisible();
  await page.getByRole("button", { name: "Close this page" }).click();
  await expect(page.getByLabel("Setup code")).toBeVisible();
});

test("after a restore the note stays until an owner says it's done", async ({ page, api }) => {
  const server = await api({ yourData: { ...YOUR_DATA, restored: { madeAt: "2027-02-21T09:00:00.000Z" } }, confirmRestored: () => { server.now({ yourData: YOUR_DATA }); return { ok: true }; } });
  await page.goto("/your-data");
  await expect(page.getByText("a backup made on Feb 21, 2027, 4:00 AM EST")).toBeVisible();
  await page.getByRole("button", { name: "That's done" }).click();
  await expect(page.getByText("People you asked us to forget may be back.")).toBeHidden();
});

test("others see whom to ask, and no link to it in Settings", async ({ page, api }) => {
  const server = await api({ session: READER });
  await page.goto("/your-data");
  await expect(page.getByRole("heading", { name: "Only owners can use this page" })).toBeVisible();
  expect(server.sent.some(({ key }) => key === "yourData")).toBe(false);
  await page.goto("/settings");
  await expect(page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your data" })).toBeHidden();
  server.now({ session: OWNER });
  await page.reload();
  await expect(page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your data" })).toBeVisible();
});
