// The Automations page: the builder, the ready-made ones, testing, versions,
// files, and turning a note off for oneself.
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { toSkill } from "../../src/automations/skill.ts";
import { AS_OWNER, AS_READER, automationsPage, NONE, PLACES, ROW, SOME, TOP, TRIED, VERSIONS } from "./automations-answers.ts";
import { type Answers, expect, NEVER, REFUSED, Refusal, test } from "./mock.ts";
import { dark } from "./looks.ts";

const PATH = "/m/automations";
const session = AS_OWNER;
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const part = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const said = (page: Page) => page.locator(".said");
const says = (page: Page) => page.locator(".automation-says");

test("loading, error, none yet, and a refresh that fails", async ({ page, api }) => {
  const server = await api({ session, module: NEVER });
  await page.goto(PATH);
  await expect(page.getByText("Loading Automations")).toBeAttached();
  server.now({ module: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ module: automationsPage(NONE) });
  await button(page, "Try again").click();
  await expect(part(page, "Ready-made").getByRole("listitem")).toHaveCount(16);
  await expect(part(page, "Yours")).toHaveCount(0);

  server.now({ module: automationsPage(SOME), switchAutomation: { ok: true } });
  await page.reload();
  await expect(part(page, "Yours")).toBeVisible();
  server.now({ module: REFUSED });
  await page.getByRole("switch", { name: "Weekly list of quiet deals" }).click();
  await expect(page.getByText("This may be out of date.")).toBeVisible();
  await expect(part(page, "Yours")).toBeVisible();
});

test("large deals gone quiet: its owner, and #sales a week later, in two choices", async ({ page, api }) => {
  const server = await api({ session, module: automationsPage(NONE), automationPlaces: PLACES, addAutomation: { id: "a1" }, tryAutomation: TRIED });
  await page.goto(PATH);
  await button(page, "Use this: Large deals gone quiet").click();
  await expect(page.getByRole("heading", { name: "New automation" })).toBeFocused();
  await expect(says(page)).toContainText("14 days");
  await expect(says(page)).toContainText("$10,000");
  // The channel is the one thing that nobody else can know.
  await button(page, "Save, switched off").click();
  await expect(page.getByText("Pick a channel.")).toBeVisible();
  expect(server.sent.some(({ key }) => key === "addAutomation")).toBe(false);
  await page.getByLabel("Where").last().selectOption({ label: "#sales" });
  await expect(says(page)).toContainText("Then, 7 days later, if it's still true, tell #sales in Slack.");

  await button(page, "Test it first").click();
  await button(page, "Test it").click();
  await expect(dialog(page).getByRole("status")).toContainText("It would have acted 2 times in the last 30 days. Nothing was sent.");
  await expect(dialog(page)).toContainText("Maya Okafor, as a direct message");
  await expect(dialog(page)).toContainText("7 days later, if it was still true:");
  expect(server.last("tryAutomation").body).toEqual(TOP);
  await button(page, "Close").click();

  server.now({ module: automationsPage({ ...NONE, automations: [{ ...ROW, on: false, runs: [], total: 0, later: 0 }] }) });
  await button(page, "Save, switched off").click();
  await expect(said(page)).toContainText("Saved. Turn it on in the list when you're ready.");
  await expect(page).toHaveURL(/\/m\/automations$/);
  expect(server.last("addAutomation").body).toEqual(TOP);
});

test("built from nothing, with the keyboard only", async ({ page, api }) => {
  const server = await api({ session, module: automationsPage(NONE), automationPlaces: PLACES, addAutomation: { id: "a1" } });
  await page.goto(PATH);
  await button(page, "Add an automation").press("Enter");
  await page.getByLabel("What happens").selectOption("deal_moved");
  await page.getByLabel("How it moves").selectOption("back");
  await button(page, "Add a condition").press("Enter");
  await page.getByLabel("What", { exact: true }).selectOption("stage");
  await button(page, "Add a condition").press("Enter");
  await page.getByLabel("And", { exact: true }).selectOption("amount_from");
  await page.getByLabel("Amount", { exact: true }).fill("a lot");
  await page.getByLabel("Where").selectOption({ label: "Its owner in the CRM" });
  await expect(page.getByText("Only the owner sees it, in a direct message.")).toBeVisible();
  await expect(page.getByLabel("Name the deal and the company")).not.toBeChecked();
  await page.getByLabel("Name the deal and the company").press("Space");
  await button(page, "Change the wording of step 1").press("Enter");
  await page.getByLabel("What it says").fill("Please look at {deal}: {link}");
  await button(page, "Save, switched off").press("Enter");
  for (const wrong of ["Pick one.", "Enter a whole number, such as 10000.", "Give it a name."]) await expect(page.getByText(wrong)).toBeVisible();
  await page.getByLabel("Is", { exact: true }).selectOption({ label: "Demo" });
  await page.getByLabel("Amount", { exact: true }).fill("$25,000");
  await page.getByLabel("What it's called").fill("Falls back");
  await button(page, "Save, switched off").press("Enter");
  await expect(said(page)).toContainText("Saved.");
  expect(server.last("addAutomation").body).toEqual({
    title: "Falls back", when: "deal_moved", days: null, move: "back", at: null, anytime: false, only: [{ about: "stage", is: "s1" }, { about: "amount_from", value: 25_000 }],
    steps: [{ do: "note", after: null, to: { to: "owner" }, text: "Please look at {deal}: {link}", names: true }],
  });
});

test("another trigger keeps what still fits, and five conditions and three steps are the most", async ({ page, api }) => {
  await api({ session, module: automationsPage(NONE), automationPlaces: PLACES });
  await page.goto(`${PATH}?build=quiet`);
  for (let n = 0; n < 4; n++) await button(page, "Add a condition").click();
  await expect(button(page, "Add a condition")).toHaveCount(0);
  await button(page, "And later").click();
  await expect(button(page, "And later")).toHaveCount(0);
  await expect(page.getByLabel("At what time")).toHaveCount(1);
  // A failed sync has no owner, no conditions and no "still true".
  await page.getByLabel("What happens").selectOption("sync_failed");
  await expect(page.getByRole("group", { name: "Only if" })).toHaveCount(0);
  await expect(page.getByLabel("At what time")).toHaveCount(0);
  await expect(page.getByLabel("Where").first()).toHaveValue("chat");
  await expect(page.getByLabel("Name the deal and the company")).toHaveCount(0);
});

test("leads that nobody owns have no owner to pick or to write to, and a competitor can lead to a question", async ({ page, api }) => {
  const server = await api({ session, module: automationsPage(NONE), automationPlaces: PLACES, addAutomation: { id: "a9" } });
  await page.goto(`${PATH}?build=lead`);
  await button(page, "Add a condition").click();
  await page.getByLabel("What", { exact: true }).selectOption("owner");
  await page.getByLabel("What happens").selectOption("lead_unowned");
  await expect(page.getByRole("group", { name: "Only if" })).toContainText("It acts for every new lead.");
  await expect(page.getByLabel("Where").first()).toHaveValue("chat");
  await expect(page.getByLabel("Where").first().getByRole("option", { name: "Its owner in the CRM" })).toHaveCount(0);
  await expect(page.getByLabel(/^Name the/)).toHaveCount(0);
  await button(page, "Add a condition").click();
  await expect(page.getByLabel("What", { exact: true }).getByRole("option")).toHaveText(["Source", "Industry"]);
  await page.getByLabel("Is", { exact: true }).selectOption("Website");
  await expect(says(page)).toContainText("When new leads come in that nobody owns and the source is Website, post a note to Slack.");

  await page.goto(`${PATH}?build=competitor`);
  await expect(says(page)).toContainText("When a competitor comes up on an open deal for the first time, send the deal's owner a direct message in Slack.");
  await expect(page.getByLabel("At what time")).toHaveCount(0);
  await page.getByLabel("Name the deal and the company").check();
  await button(page, "Add a step").click();
  await page.getByLabel("And this").selectOption("question");
  await button(page, "Save, switched off").click();
  await expect(said(page)).toContainText("Saved.");
  expect(server.last("addAutomation").body).toMatchObject({ when: "competitor_named", days: null, only: [], steps: [{ do: "note", to: { to: "owner" }, names: true, text: "{what} It's {deal} with {company}. {link}" }, { do: "question", after: null }] });
});

test("without the Slack app only the team's chat can be picked, and the page says how to get more", async ({ page, api }) => {
  await api({ session: { ...session, workspace: { ...session.workspace!, chat: ["teams"] } }, module: automationsPage({ ...NONE, contact: false }), automationPlaces: { ...PLACES, chats: ["teams"], app: false, channels: [] } });
  await page.goto(`${PATH}?build=quiet`);
  await expect(page.getByLabel("Where").first()).toHaveValue("chat");
  await expect(page.getByLabel("Where").first().getByRole("option")).toHaveCount(1);
  await expect(page.getByText("an owner connects Slack channels under Connections").first()).toBeVisible();
  await expect(page.getByText("Your CRM doesn't tell Groundroot about emails, calls and meetings yet")).toBeVisible();
});

test("on, off, what it did, changed, brought back and removed", async ({ page, api }) => {
  const server = await api({ session, module: automationsPage(SOME), automationPlaces: PLACES, switchAutomation: { ok: true }, changeAutomation: { ok: true }, automationVersions: VERSIONS, restoreAutomation: { ok: true }, removeAutomation: { ok: true } });
  await page.goto(PATH);
  const yours = part(page, "Yours");
  const toggle = yours.getByRole("switch", { name: "Large deals gone quiet" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(said(page)).toContainText("The automation is off. What still waited isn't sent.");
  expect(server.last("switchAutomation").body).toEqual({ on: false });
  await expect(yours).toContainText("1 second step waits for its day.");
  await page.getByText("What it did (3)").click();
  for (const state of ["Not done", "Note goes out in working hours", "Done"]) await expect(yours.getByText(state, { exact: true })).toBeVisible();
  // One that this version can't read can only be removed.
  await expect(yours.getByRole("listitem").filter({ hasText: "comet" }).getByRole("switch")).toHaveCount(0);

  await button(page, "Change: Large deals gone quiet").click();
  await page.getByLabel("After how many days").fill("21");
  await button(page, "Save").click();
  await expect(said(page)).toContainText("The earlier version is kept.");
  expect(server.last("changeAutomation")).toMatchObject({ params: { id: "a1" }, body: { ...TOP, days: 21 } });

  await yours.getByText("More for Large deals gone quiet").click();
  await button(page, "Earlier versions: Large deals gone quiet").click();
  await expect(dialog(page)).toContainText("21 days");
  await button(page, "Bring back version 1").click();
  await expect(said(page)).toContainText("The earlier version is back.");
  expect(server.last("restoreAutomation").params).toEqual({ id: "a1", version: "1" });
  await button(page, "Remove: Large deals gone quiet").click();
  server.now({ module: automationsPage(NONE) });
  await button(page, "Remove").click();
  await expect(yours).toHaveCount(0);
});

test("a downloaded file opens in the builder with its places still to pick, and a bad one says why", async ({ page, api }) => {
  const server = await api({ session, module: automationsPage(SOME), automationPlaces: PLACES, addAutomation: { id: "a9" } });
  await page.goto(PATH);
  await part(page, "Yours").getByText("More for Large deals gone quiet").click();
  await button(page, "Download: Large deals gone quiet").click();
  const coming = page.waitForEvent("download");
  await button(page, "Download").click();
  const file = await coming, text = await readFile(await file.path(), "utf8");
  expect([file.suggestedFilename(), text]).toEqual(["SKILL.md", toSkill(TOP, "USD")]);
  expect(text).not.toContain("#sales");

  const load = async (content: string) => { await dialog(page).getByLabel("Skill file").setInputFiles({ name: "SKILL.md", mimeType: "text/markdown", buffer: Buffer.from(content) }); await button(page, "Open it").click(); };
  await button(page, "Load a file").click();
  await load(text.replace("Note to its owner", "Run a script"));
  await expect(dialog(page).getByRole("alert")).toContainText("Groundroot doesn't know this step, so the file isn't loaded.");
  await load(text);
  await expect(dialog(page)).toBeHidden();
  await button(page, "Save, switched off").click();
  await expect(page.getByText("Pick a channel.")).toBeVisible();
  await page.getByLabel("Where").last().selectOption({ label: "#sales" });
  await button(page, "Save, switched off").click();
  await expect(said(page)).toContainText("Saved.");
  expect(server.last("addAutomation").body).toEqual(TOP);
});

test("a reader sees only what comes to them, and can turn it off", async ({ page, api }) => {
  const server = await api({ session: AS_READER, module: automationsPage({ ...NONE, yours: SOME.yours }), muteAutomation: { ok: true } });
  await page.goto(`${PATH}#yours`);
  await expect(part(page, "Ready-made")).toHaveCount(0);
  await expect(button(page, "Add an automation")).toHaveCount(0);
  const toggle = part(page, "Notes to you").getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  server.now({ module: automationsPage({ ...NONE, yours: [{ ...SOME.yours[0]!, muted: true }] }) });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(server.last("muteAutomation")).toMatchObject({ params: { id: "a1" }, body: { muted: true } });
  server.now({ module: automationsPage(NONE) });
  await page.reload();
  await expect(page.getByRole("heading", { name: "No automation writes to you" })).toBeVisible();
});

test("one that is gone, and a refusal while saving, say what to do", async ({ page, api }) => {
  await api({ session, module: automationsPage(NONE), automationPlaces: PLACES, addAutomation: new Refusal(409, "automation_exists", "You already have this automation.", "Find it in the list. If it is off, turn it on there.") });
  await page.goto(`${PATH}?build=gone`);
  await expect(page.getByRole("heading", { name: "That automation isn't here any more" })).toBeVisible();
  await page.goto(`${PATH}?build=close-passed`);
  await button(page, "Save, switched off").click();
  await expect(page.getByRole("alert")).toContainText("You already have this automation.");
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
const looks: [string, string, Answers, ((page: Page) => Promise<void>)?][] = [
  ["everything", PATH, { module: automationsPage(SOME) }, async (page) => { await page.evaluate(() => document.querySelectorAll("details").forEach((one) => { one.open = true; })); }],
  ["none", PATH, { module: automationsPage(NONE) }],
  ["builder", `${PATH}?build=quiet`, { module: automationsPage(NONE), automationPlaces: PLACES }],
  ["builder-with-mistakes", `${PATH}?build=new`, { module: automationsPage(NONE), automationPlaces: PLACES }, async (page) => { await button(page, "Add a condition").click(); await button(page, "Change the wording of step 1").click(); await button(page, "Save, switched off").click(); }],
  ["test", PATH, { module: automationsPage(SOME), tryAutomation: TRIED }, async (page) => { await button(page, "Test it: Large deals gone quiet").click(); await button(page, "Test it").click(); await dialog(page).getByRole("status").waitFor(); }],
  ["versions", PATH, { module: automationsPage(SOME), automationVersions: VERSIONS }, async (page) => { await page.getByText("More for Large deals gone quiet").click(); await button(page, "Earlier versions: Large deals gone quiet").click(); await button(page, "Bring back version 1").waitFor(); }],
];
for (const [name, path, answers, then] of looks) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api({ session, ...answers });
    await page.goto(path);
    await page.getByRole("region", { name: "Ready-made" }).or(page.locator(".builder")).first().waitFor();
    await then?.(page);
    for (const [how, width, colorScheme] of [["wide", 1280, "light"], ["dark", 1280, "dark"], ["phone", 390, "light"]] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await dark(page, colorScheme === "dark");
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${how}.png`, fullPage: !(await page.getByRole("dialog").count()) });
    }
    await page.setViewportSize({ width: 320, height: 640 });
    const out = await page.evaluate(() => {
      const sheet = document.styleSheets[0]!;
      sheet.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length);
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > width + 1 && !element.closest(".scroll, .hidden, svg")).map((element) => `${element.tagName}.${element.className}`);
    });
    expect(out).toEqual([]);
    const small = await page.locator("button:visible, .button:visible").evaluateAll((all) => all.filter((element) => { const { width, height } = element.getBoundingClientRect(); return width < 24 || height < 24; }).map((element) => element.textContent));
    expect(small).toEqual([]);
  });
}
