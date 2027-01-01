// The calls panel and the part of Settings about calls: states, flows, and how
// they look and read. Nothing was read yet, so the panel is all there is on the Voices page.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { CALLS, DETAIL, ITEMS, NOT_WRITTEN, PREVIEW, VOICES_PAGE, withVoices, WRITTEN } from "./calls-answers.ts";
import { type Answers, CALLS_STATE, EDITOR, expect, NEVER, READER, Refusal, REFUSED, test } from "./mock.ts";
import { dark } from "./looks.ts";

const dialog = (page: Page) => page.getByRole("dialog");
const press = (where: Page | Locator, name: string) => where.getByRole("button", { name, exact: true }).click();
const answers = (more: Answers = {}): Answers => ({ session: withVoices(), module: VOICES_PAGE, ...CALLS, ...more });
type Start = (more?: Answers) => ReturnType<Parameters<Parameters<typeof test>[2]>[0]["api"]>;
const opener = (page: Page, api: Start): Start => async (more) => {
  const server = await api(answers(more));
  await page.goto("/m/voices");
  return server;
};
const NO_CONSENT = { callsState: { ...CALLS_STATE, consent: null, stored: 0, questions: 0 }, calls: { calls: [], before: null } };
const file = (name: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from("Maya Ortiz: Hello.\nBram Tallowell: Hi.") });
const choose = async (page: Page, ...names: string[]) => { await press(page, "Upload transcripts"); await dialog(page).getByLabel("Transcripts to upload").setInputFiles(names.map(file)); await press(dialog(page), "Continue"); };

test.describe("consent", () => {
  test("an owner confirms two things before anything can come in", async ({ page, api }) => {
    const server = await opener(page, api)(NO_CONSENT);
    await expect(page.getByRole("heading", { name: "Before the first transcript" })).toBeVisible();
    for (const state of ["California", "Florida", "Illinois", "Pennsylvania", "Washington"]) await expect(page.getByText(state)).toBeVisible();
    await expect(page.getByText(/patient data/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload transcripts" })).toHaveCount(0);
    await page.getByLabel(/We tell everyone/).check();
    await press(page, "Confirm");
    await expect(page.getByText("Tick this to go on.")).toHaveCount(1);
    expect(server.sent.some(({ key }) => key === "confirmConsent")).toBe(false);
    await page.getByLabel(/We keep out every call/).check();
    server.now({ callsState: { ...CALLS_STATE, stored: 0, questions: 0 } });
    await press(page, "Confirm");
    await expect(page.getByRole("button", { name: "Upload transcripts" })).toBeVisible();
    await expect(page.getByText("No calls yet")).toBeVisible();
    expect(server.last("confirmConsent").body).toEqual({ everyoneAgrees: true, noPatients: true });
  });
  test("nobody else can", async ({ page, api }) => {
    await opener(page, api)({ ...NO_CONSENT, session: withVoices(EDITOR) });
    await expect(page.getByText("An owner has to confirm first")).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  });
});

test("loading, an error with a way out, and a refresh that failed", async ({ page, api }) => {
  const server = await opener(page, api)({ callsState: NEVER });
  await expect(page.getByText("Loading your calls")).toBeAttached();
  server.now({ callsState: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ callsState: CALLS_STATE });
  await press(page, "Try again");
  await expect(page.getByText("Fennimore, first call")).toBeVisible();
  await press(page, "Pick the deal: Shift planning with Larkhollow");
  await dialog(page).getByLabel(/Larkhollow, 40 seats/).check();
  server.now({ calls: REFUSED });
  await press(dialog(page), "Save");
  await expect(page.getByText("This may be out of date.").first()).toBeVisible();
  await expect(page.getByText("Fennimore, first call")).toBeVisible();
});

test("a reader sees that calls took place, and nothing to change", async ({ page, api }) => {
  await opener(page, api)({ session: withVoices(READER), callDetail: { ...DETAIL, transcript: null } });
  await expect(page.getByRole("heading", { name: "Which deal was this about?" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload transcripts" })).toHaveCount(0);
  await press(page, "Open: Shift planning with Larkhollow");
  await expect(dialog(page)).toContainText("Only owners and editors can read what was said.");
  await expect(dialog(page).getByRole("button", { name: "Delete this call" })).toHaveCount(0);
});

test.describe("uploading", () => {
  test("each file is shown before it is saved, one after the other", async ({ page, api }) => {
    const server = await opener(page, api)({
      previewCall: ({ body }) => { const { name } = body as { name: string }; return name === "two.txt" ? { ...PREVIEW, already: true } : name === "three.txt" ? new Refusal(400, "call_no_speakers", "We can't see who is speaking in this file.", "Each part needs the speaker's name.") : PREVIEW; },
      saveCall: { id: "k5", added: true, asks: true },
    });
    await press(page, "Upload transcripts");
    await press(dialog(page), "Continue");
    await expect(dialog(page).getByRole("alert")).toContainText("No file is chosen yet.");
    await dialog(page).getByLabel("Transcripts to upload").setInputFiles(["one.txt", "two.txt", "three.txt"].map(file));
    await press(dialog(page), "Continue");
    await expect(dialog(page).getByRole("heading", { name: "Check file 1 of 3" })).toBeVisible();
    await expect(dialog(page).getByLabel("Title")).toHaveValue("Shift planning, Larkhollow Clinic");
    await expect(dialog(page).getByLabel("Day of the call")).toHaveValue("2027-02-26");
    await expect(dialog(page).getByRole("radio", { name: /Larkhollow Clinic/ })).toBeChecked();
    await expect(dialog(page).getByRole("checkbox", { name: "Bram Tallowell" })).toBeChecked();
    await expect(dialog(page).getByRole("checkbox", { name: "Maya Ortiz" })).not.toBeChecked();
    await press(dialog(page), "Save this call");
    await expect(dialog(page)).toContainText("This transcript is here already");
    expect(server.last("saveCall").body).toEqual({ name: "one.txt", content: Buffer.from("Maya Ortiz: Hello.\nBram Tallowell: Hi.").toString("base64"), title: "Shift planning, Larkhollow Clinic", day: "2027-02-26", companyId: "c1", customers: ["Bram Tallowell"] });
    await press(dialog(page), "Next file");
    await expect(dialog(page).getByRole("alert")).toContainText("We can't see who is speaking in this file.");
    await press(dialog(page), "Leave it out");
    for (const line of ["1 call saved.", "1 file was here already.", "1 file left out.", "For 1 call, more than one deal fits."]) await expect(dialog(page)).toContainText(line);
    await press(dialog(page), "Close");
    await expect(dialog(page)).toHaveCount(0);
  });

  test("nothing is guessed: a missing day, two likely companies and unknown speakers wait for the person", async ({ page, api }) => {
    const server = await opener(page, api)({ previewCall: { ...PREVIEW, day: null, companies: [...PREVIEW.companies, { id: "c3", name: "Lark & Co", why: "Its name is in the file" }], speakers: PREVIEW.speakers.map((one) => ({ ...one, customer: null })) } });
    await choose(page, "one.txt");
    await press(dialog(page), "Save this call");
    await expect(dialog(page).getByText("Pick the day of the call.")).toBeVisible();
    await dialog(page).getByLabel("Day of the call").fill("2027-02-25");
    await press(dialog(page), "Save this call");
    await expect(dialog(page).getByRole("alert")).toContainText("No company is picked yet.");
    await dialog(page).getByRole("searchbox", { name: "Find another company" }).fill("fenn");
    await page.keyboard.press("Enter"); // searches, and doesn't send the form
    await expect(dialog(page).getByText("One company found.")).toBeVisible();
    await dialog(page).getByRole("radio", { name: "Fennimore" }).check();
    await press(dialog(page), "Save this call");
    await expect(dialog(page).getByRole("alert")).toContainText("No customer is picked yet.");
    await dialog(page).getByRole("checkbox", { name: "Bram Tallowell" }).check();
    await press(dialog(page), "Save this call");
    await expect(dialog(page)).toContainText("1 call saved.");
    expect(server.last("findCompanies").body).toEqual({ search: "fenn" });
    expect(server.last("saveCall").body).toMatchObject({ day: "2027-02-25", companyId: "c2", customers: ["Bram Tallowell"] });
  });

  test("a file that is too large never leaves the computer", async ({ page, api }) => {
    const server = await opener(page, api)();
    await press(page, "Upload transcripts");
    await dialog(page).getByLabel("Transcripts to upload").setInputFiles({ ...file("big.txt"), buffer: Buffer.alloc(5_000_001, "a") });
    await press(dialog(page), "Continue");
    await expect(dialog(page).getByRole("alert")).toContainText("This file is too large");
    expect(server.sent.some(({ key }) => key === "previewCall")).toBe(false);
  });
});

test("a long list of calls starts short, and a button shows the rest before it asks for older ones", async ({ page, api }) => {
  const many = Array.from({ length: 12 }, (_, i) => ({ ...ITEMS[2]!, id: `m${i}`, title: `Call number ${i + 1}` }));
  await opener(page, api)({ callsState: { ...CALLS_STATE, questions: 0 }, calls: { calls: many, before: "1|m11" } });
  await expect(page.getByText(/^Call number/)).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Show older calls" })).toHaveCount(0);
  await press(page, "Show more calls");
  await expect(page.getByText(/^Call number/)).toHaveCount(12);
  await expect(page.getByRole("button", { name: "Show older calls" })).toBeVisible();
});

test("which deal: a person picks, by keyboard too", async ({ page, api }) => {
  const server = await opener(page, api)();
  await page.getByRole("button", { name: "Pick the deal: Shift planning with Larkhollow" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("radio", { name: /Larkhollow, second site/ })).toBeVisible();
  await expect(dialog(page).getByRole("radio", { name: /Larkhollow, 2025/ })).toBeHidden();
  await press(dialog(page), "Save");
  await expect(dialog(page).getByRole("alert")).toContainText("No deal is picked yet.");
  await dialog(page).getByRole("radio", { name: /Larkhollow, 40 seats/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog(page).getByRole("radio", { name: /Larkhollow, second site/ })).toBeChecked();
  server.now({ callsState: { ...CALLS_STATE, questions: 0 } });
  await press(dialog(page), "Save");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Which deal was this about?" })).toHaveCount(0);
  expect(server.last("matchCall")).toMatchObject({ params: { id: "k1" }, body: { companyId: "c1", dealId: "d2" } });
});

test("a call: its words, older ones, other customers, and deleting it with a second question", async ({ page, api }) => {
  const server = await opener(page, api)();
  await press(page, "Show older calls");
  await expect(page.getByText("An older call")).toBeVisible();
  await press(page, "Open: Shift planning with Larkhollow");
  await expect(dialog(page)).toContainText("We use a spreadsheet, and it takes two days a week.");
  await expect(dialog(page)).toContainText("1:06");
  await press(dialog(page), "Show more");
  await expect(dialog(page)).toContainText("What would change?");
  await press(dialog(page), "Change who the customers are");
  await dialog(page).getByRole("checkbox", { name: /Maya Ortiz/ }).check();
  await press(dialog(page), "Save");
  await expect(dialog(page).getByRole("button", { name: "Delete this call" })).toBeVisible();
  expect(server.last("setCustomers").body).toEqual({ customers: ["p1", "Maya Ortiz"] });
  await press(dialog(page), "Delete this call");
  expect(server.sent.some(({ key }) => key === "deleteCall")).toBe(false);
  await expect(dialog(page)).toContainText("This can't be undone.");
  await press(dialog(page), "Cancel");
  await press(dialog(page), "Delete this call");
  server.now({ calls: { calls: ITEMS.slice(1), before: null }, callsState: { ...CALLS_STATE, questions: 0 } });
  await press(dialog(page), "Delete the call");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Shift planning with Larkhollow")).toHaveCount(0);
  expect(server.last("deleteCall").params).toEqual({ id: "k1" });
});

test.describe("the write-up of a call", () => {
  const LINK = "/m/voices?open=k1";
  const part = (page: Page) => dialog(page).getByRole("region", { name: "Write-up" });
  const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string }).copied);
  const clipboard = (page: Page, works = true) => page.addInitScript((yes) => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { if (!yes) throw new Error("no"); (window as unknown as { copied: string }).copied = text; } } }); }, works);

  test("is made when someone asks, shows what each line stands on, and is copied by hand", async ({ page, api }) => {
    await clipboard(page);
    const server = await api(answers());
    await page.goto(LINK);
    await expect(part(page)).toContainText("Each line shows the words it comes from.");
    expect(server.sent.some(({ key }) => key === "writeUpCall")).toBe(false);
    // By keyboard, as everything here.
    await part(page).getByRole("button", { name: "Write it up", exact: true }).focus();
    await page.keyboard.press("Enter");
    const step = part(page).getByRole("listitem").filter({ hasText: "Send the security answers." }).first();
    await expect(step).toContainText("Us Send the security answers. (by Friday, Mar 5, 2027)");
    await expect(step).toContainText("I'll send you the security answers by Friday.");
    await expect(step).toContainText("Maya Ortiz, 14:10");
    await expect(step.getByRole("link")).toHaveCount(0); // The page of companies isn't on here.
    // Old and new, side by side, and no button that would change anything.
    await expect(part(page)).toContainText("Groundroot changes nothing there.");
    for (const [title, before, after] of [["Next step", "Not copied here", "Send the security answers (by Friday)"], ["Close date", "Apr 15, 2027", "Mar 31, 2027"], ["Stage", "Demo", "Proposal"]] as const) {
      const row = part(page).getByRole("listitem").filter({ hasText: `${title} now` });
      await expect(row).toContainText(before);
      await expect(row).toContainText(after);
      await expect(row.getByRole("button")).toHaveCount(0);
    }
    await expect(part(page).getByRole("link", { name: /Open the deal in HubSpot/ })).toHaveAttribute("href", "https://app.hubspot.com/contacts/1234567/record/0-3/77");
    await expect(part(page).getByRole("button", { name: /Write it/ })).toHaveCount(0);
    await press(part(page), "Copy the note");
    await expect(page.getByText("Copied. Paste it into your CRM.")).toBeAttached();
    expect(await copied(page)).toBe([
      "Shift planning with Larkhollow, Feb 26, 2027", "Summary\n- They plan shifts in a spreadsheet and lose time to it.\n- They want to sign once the security answers look fine.", "Agreed\n- The trial starts at their first clinic.",
      "Next steps\n- Us: Send the security answers. (by Friday, Mar 5, 2027)\n- Customer: Ask the IT lead to look at it. (next week)", `The call: ${new URL(page.url()).origin}/m/voices?open=k1`,
    ].join("\n\n"));
    expect(server.sent.filter(({ key }) => /match|set|delete|mark|approve/i.test(key))).toEqual([]);
    // Closing takes the call out of the address.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");
  });

  test("without the AI, what was picked out is there to copy, and a failure can be tried again", async ({ page, api }) => {
    await clipboard(page);
    const server = await api(answers({ writeUpCall: { writeUp: { ...NOT_WRITTEN, trouble: "failed" } } }));
    await page.goto(LINK);
    await press(part(page), "Write it up");
    await expect(part(page).getByRole("alert")).toContainText("so nothing was saved");
    await expect(part(page)).toContainText("I'll send you the security answers by Friday.");
    await press(part(page), "Copy the note");
    await expect.poll(() => copied(page)).toContain("Promised on the call\n- “I'll send you the security answers by Friday.”");
    server.now({ writeUpCall: new Refusal(409, "call_too_long", "This call is too long to write up in one go.", "Write the note yourself.") });
    await press(part(page), "Try again");
    await expect(part(page)).toContainText("This call is too long to write up in one go.");
    for (const [ai, words] of [["off", "The AI is switched off here"], ["limit", "spending limit is used up"]] as const) {
      server.now({ callWriteUp: { writeUp: { ...NOT_WRITTEN, ai } } });
      await page.reload();
      await expect(part(page)).toContainText(words);
      await expect(part(page).getByRole("button", { name: "Write it up" })).toHaveCount(0);
    }
  });

  test("loading, an error with a way out, and one that is out of date", async ({ page, api }) => {
    const server = await api(answers({ callWriteUp: NEVER }));
    await page.goto(LINK);
    await expect(dialog(page).getByText("Loading the write-up")).toBeAttached();
    // The call itself doesn't wait for it.
    await expect(dialog(page)).toContainText("How do you plan shifts today?");
    server.now({ callWriteUp: REFUSED });
    await page.reload();
    await expect(dialog(page).getByRole("alert")).toContainText("Something went wrong on our side.");
    server.now({ callWriteUp: { writeUp: { ...NOT_WRITTEN, state: "changed" } } });
    await press(dialog(page), "Try again");
    await expect(part(page)).toContainText("changed since this was written");
    await press(part(page), "Write it again");
    await expect(part(page)).toContainText("The trial starts at their first clinic.");
  });

  test("a reader sees it only with the call, and can't ask for one", async ({ page, api }) => {
    const reader = withVoices(READER);
    const server = await api(answers({ session: reader, callDetail: { ...DETAIL, transcript: null }, callWriteUp: { writeUp: null } }));
    await page.goto(LINK);
    await expect(dialog(page)).toContainText("Only owners and editors can read what was said.");
    expect(server.sent.some(({ key }) => key === "callWriteUp")).toBe(false);
    server.now({ callDetail: DETAIL, callWriteUp: { writeUp: { ...WRITTEN, deal: { ...WRITTEN.deal!, link: null } } } });
    await page.reload();
    await expect(part(page)).toContainText("The trial starts at their first clinic.");
    await expect(part(page).getByRole("link", { name: /HubSpot/ })).toHaveCount(0);
    server.now({ callWriteUp: { writeUp: NOT_WRITTEN } });
    await page.reload();
    await expect(dialog(page)).toContainText("How do you plan shifts today?");
    await expect(part(page)).toHaveCount(0);
  });

  test("a link to a call that is gone says so, and a browser that doesn't copy too", async ({ page, api }) => {
    await clipboard(page, false);
    const server = await api(answers({ callWriteUp: { writeUp: WRITTEN } }));
    await page.goto(LINK);
    await press(part(page), "Copy the note");
    await expect(part(page)).toContainText("Your browser didn't let us copy.");
    server.now({ callDetail: new Refusal(404, "not_found", "There is nothing here.", "It may have been deleted.") });
    await page.reload();
    await expect(dialog(page)).toContainText("There is nothing here.");
    await press(dialog(page), "Close");
    await expect(dialog(page)).toHaveCount(0);
  });
});

test.describe("in Settings", () => {
  const calls = (page: Page) => page.getByRole("region", { name: "Calls" });
  test("fewer days ask first when they delete something tonight", async ({ page, api }) => {
    const server = await api({ ...CALLS, olderCalls: { calls: 12 } });
    await page.goto("/settings#calls");
    const field = calls(page).getByLabel("Delete transcripts after this many days");
    await field.fill("3");
    await press(calls(page), "Save days");
    await expect(calls(page).getByText("Enter 7 days or more.")).toBeVisible();
    await field.fill("60");
    await press(calls(page), "Save days");
    await expect(dialog(page).getByRole("heading", { name: "Delete 12 transcripts tonight?" })).toBeVisible();
    expect(server.sent.some(({ key }) => key === "keepCalls")).toBe(false);
    await press(dialog(page), "Keep 60 days and delete");
    await expect(dialog(page)).toHaveCount(0);
    expect(server.last("keepCalls").body).toEqual({ days: 60 });
    await field.fill("365");
    await press(calls(page), "Save days");
    await expect.poll(() => server.last("keepCalls").body).toEqual({ days: 365 });
  });
  test("consent can be withdrawn, and says what happens to what is there", async ({ page, api }) => {
    const server = await api(CALLS);
    await page.goto("/settings");
    await expect(calls(page)).toContainText("Maya Ortiz confirmed on Feb 1, 2027");
    await press(calls(page), "Withdraw this");
    await expect(dialog(page)).toContainText("Calls that are here already stay until their time is over.");
    server.now({ callsState: { ...CALLS_STATE, consent: null } });
    await press(dialog(page), "Withdraw it");
    await expect(calls(page)).toContainText("No transcript comes in until you confirm this.");
    expect(server.last("withdrawConsent")).toBeTruthy();
  });
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [name: string, more: Answers, open: (page: Page) => Promise<unknown>][] = [
  ["calls", {}, (page) => page.getByText("Fennimore, first call").waitFor()],
  ["calls-consent", NO_CONSENT, async (page) => { await press(page, "Confirm"); await page.getByText("Tick this to go on.").first().waitFor(); }],
  ["calls-upload", {}, async (page) => { await press(page, "Upload transcripts"); }],
  ["calls-check", {}, async (page) => { await choose(page, "one.txt"); await dialog(page).getByLabel("Title").waitFor(); }],
  ["calls-match", {}, async (page) => { await press(page, "Pick the deal: Shift planning with Larkhollow"); await dialog(page).locator("summary").click(); }],
  ["calls-one", {}, async (page) => { await press(page, "Open: Shift planning with Larkhollow"); await dialog(page).getByText("How do you plan shifts today?").waitFor(); }],
  ["calls-write-up", { callWriteUp: { writeUp: WRITTEN } }, async (page) => { await page.setViewportSize({ width: 1280, height: 1900 }); await press(page, "Open: Shift planning with Larkhollow"); await dialog(page).getByRole("button", { name: "Copy the note" }).waitFor(); }],
  ["calls-write-up-off", { callWriteUp: { writeUp: { ...NOT_WRITTEN, ai: "off" } } }, async (page) => { await press(page, "Open: Shift planning with Larkhollow"); await dialog(page).getByText("The AI is switched off here").waitFor(); }],
  ["calls-customers", {}, async (page) => { await press(page, "Open: Shift planning with Larkhollow"); await press(dialog(page), "Change who the customers are"); }],
  ["calls-delete", {}, async (page) => { await press(page, "Open: Shift planning with Larkhollow"); await press(dialog(page), "Delete this call"); }],
];
for (const [name, more, open] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await opener(page, api)(more);
    await open(page);
    const shoot = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: ["calls", "calls-consent"].includes(name) });
    };
    await page.emulateMedia({ reducedMotion: "reduce" });
    await shoot("light");
    await dark(page);
    await shoot("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await shoot("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg"));
      return document.documentElement.scrollWidth > width ? ["the whole page"] : wide.map((element) => `${element.tagName}.${element.className}`);
    })).toEqual([]);
  });
}

test("a call that was left out says so in the list", async ({ page, api }) => {
  await api(answers({ calls: { calls: [{ ...ITEMS[0]!, transcript: "read", asks: null, leftOut: "one_speaker" }], before: null } }));
  await page.goto("/m/voices");
  const row = page.locator("li", { hasText: "Shift planning with Larkhollow" }).last();
  await expect(row.locator(".tag")).toHaveText("Left out");
  await expect(row).toContainText("Its transcript doesn't tell the speakers apart.");
});
