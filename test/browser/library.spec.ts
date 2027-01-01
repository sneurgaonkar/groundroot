// The library: reading, copying in one click, adding a file, and an owner's yes.
import AxeBuilder from "@axe-core/playwright";
import type { Returns } from "../../src/core/contract.ts";
import type { Library } from "../../src/modules/write/output.ts";
import { type Answers, expect, homePage, NEVER, OWNER, Refusal, REFUSED, test } from "./mock.ts";
import { asEditor, asReader, withWrite, writeModule } from "./write-answers.ts";
import { dark } from "./looks.ts";

type File = Returns<"libraryFile">;
const about = { ...writeModule, pages: [{ name: "library", title: "Library", section: "Shared with the team", description: "What your team shares.", needs: [], reads: [], dataReady: true }] };
const withLibrary = (session: typeof OWNER) => ({ ...session, modules: session.modules.map((one) => (one.name === "write" ? about : one)) });
const TEXT = "# Call notes\n\n<img src=x onerror=alert(1)>\n\nList the next steps, and who does them.";
const APPROVED: File = { id: "file-0001", kind: "skill", title: "Call notes", purpose: "Turns rough notes into next steps.", needs: "Your notes from the call", worksWith: ["Any chat tool"], status: "approved", author: "Dev Kowalczyk", isMine: false, savedAt: "2027-02-28T14:00:00.000Z", mark: "m1", body: TEXT };
const WAITING: File = { ...APPROVED, id: "file-0002", kind: "prompt", title: "Subject lines", purpose: "Ten subject lines for one email.", worksWith: [], needs: null, status: "waiting", mark: "m2" };
const RETIRED: File = { ...APPROVED, id: "file-0003", title: "Old notes", status: "retired" };
const row = ({ body: _body, ...rest }: File) => rest;
const listed = (body: Partial<Library> = {}) => homePage({ module: about, page: about.pages[0], sample: false, asOf: null, body: { page: "library", canEdit: true, files: [APPROVED, WAITING, RETIRED].map(row), ours: [{ id: "ours:cold-email", title: "Cold email", purpose: "A first email." }], ...body } satisfies Library });
const answers = (more: Answers = {}): Answers => ({ session: withLibrary(withWrite()), subPage: listed(), libraryFile: ({ params }) => [APPROVED, WAITING, RETIRED].find((one) => one.id === params.id) ?? { ...APPROVED, id: params.id!, title: "Cold email", body: "---\ntitle: Cold email\n" }, ...more });
const PATH = "/m/write/library";

test("loading, an error with another try, and an empty library each say what to do", async ({ page, api }) => {
  const server = await api(answers({ subPage: NEVER }));
  await page.goto(PATH);
  await expect(page.getByText("Loading Library")).toBeAttached();
  server.now({ subPage: REFUSED });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Something went wrong on our side.");
  server.now({ subPage: listed({ files: [] }) });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Nothing shared yet" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Comes with Groundroot" })).toContainText("Cold email");
});

test("one click copies an approved file from the list, and a failure says why", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const server = await api(answers({ session: withLibrary(asReader()), subPage: listed({ canEdit: false, files: [row(APPROVED)] }) }));
  await page.goto(PATH);
  await expect(page.getByRole("button", { name: "Add a file" })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy Call notes" }).click();
  await expect(page.locator(".said")).toHaveText("Copied: Call notes.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TEXT);
  server.now({ libraryFile: new Refusal(404, "not_found", "We couldn't find that.", "Check the address, or go back to Home.") });
  await page.getByRole("button", { name: "Copy Cold email" }).click();
  await expect(page.getByRole("alert")).toContainText("We couldn't find that.");
});

test("a file is shown as text and never as a page", async ({ page, api }) => {
  await api(answers());
  await page.goto(PATH);
  await page.getByRole("link", { name: "Call notes", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Call notes" })).toBeFocused();
  const text = page.getByRole("region", { name: "Text of the file" });
  await expect(text).toHaveText(TEXT);
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.getByText("Your notes from the call")).toBeVisible();
  await page.getByRole("link", { name: "Back to the library" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeFocused();
});

test("an owner reads a waiting file and approves exactly that one", async ({ page, api }) => {
  const server = await api(answers({ decideLibraryFile: () => { server.now({ libraryFile: { ...WAITING, status: "approved", mark: "m3" } }); return { ...WAITING, status: "approved", mark: "m3" }; } }));
  await page.goto(PATH);
  await page.getByRole("region", { name: "Waiting for an owner" }).getByRole("link", { name: "Subject lines" }).click();
  await expect(page.getByText("Read all of it before you approve.")).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator(".said")).toHaveText("Approved: Subject lines.");
  expect(server.last("decideLibraryFile").body).toEqual({ to: "approved", mark: "m2" });
  await expect(page.getByRole("button", { name: "Take out of use" })).toBeVisible();
});

test("an editor adds a file, and hears at its field what has to go", async ({ page, api }) => {
  const server = await api(answers({ session: withLibrary(asEditor()), saveLibraryFile: new Refusal(400, "library_private", "Nothing was saved, because the file holds a key or personal data.", "Take it out.", { body: "Line 2 holds a Slack key." }) }));
  await page.goto(PATH);
  await page.getByRole("button", { name: "Add a file" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Follow-ups");
  await dialog.getByLabel("What it is for, in one line").fill("Writes the email after a call.");
  await dialog.getByLabel("AI tools it works with").fill("Any chat tool, Any chat tool , Another one");
  await dialog.getByLabel("Pick a text file").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0, 0xff]) });
  await expect(dialog.getByText("Pick a text file, such as SKILL.md")).toBeVisible();
  await dialog.getByLabel("Pick a text file").setInputFiles({ name: "SKILL.md", mimeType: "text/markdown", buffer: Buffer.from("# Follow-ups\nWrite it.") });
  await expect(dialog.getByLabel("Text", { exact: true })).toHaveValue("# Follow-ups\nWrite it.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByLabel("Text", { exact: true })).toBeFocused();
  await expect(dialog.getByText("Line 2 holds a Slack key.")).toBeVisible();
  const first = server.last("saveLibraryFile").params.id;
  server.now({ saveLibraryFile: { ...WAITING, title: "Follow-ups" } });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".said")).toHaveText("Saved. It waits for an owner.");
  const last = server.last("saveLibraryFile");
  expect(last.params.id).toBe(first);
  expect(last.body).toEqual({ kind: "skill", title: "Follow-ups", purpose: "Writes the email after a call.", needs: null, worksWith: ["Any chat tool", "Another one"], body: "# Follow-ups\nWrite it.", mark: null });
  // Someone else's file.
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
});

test("a search looks at the title, the purpose and the tools", async ({ page, api }) => {
  await api(answers());
  await page.goto(PATH);
  await page.getByLabel("Find a file").fill("chat notes");
  await expect(page.locator("main .rows a:visible")).toHaveText(["Call notes"]);
  await page.getByLabel("Find a file").fill("zebra");
  await expect(page.getByText("Nothing matches. Try another word.")).toBeVisible();
});

type AxePage = ConstructorParameters<typeof AxeBuilder>[0]["page"];
for (const [name, path] of [["list", PATH], ["file", `${PATH}?file=file-0002`], ["form", PATH]] as const) {
  test(`looks and reads right: ${name}`, async ({ page, api }) => {
    await api(answers());
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    if (name === "form") await page.getByRole("button", { name: "Add a file" }).click();
    await page.locator(name === "file" ? "pre" : name === "form" ? "dialog" : ".rows").first().waitFor();
    const check = async (how: string) => {
      const { violations } = await new AxeBuilder({ page: page as unknown as AxePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((item) => `${how}: ${item.id} ${item.nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), how).toBeLessThanOrEqual(0);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/library-${name}-${how}.png`, fullPage: true });
    };
    await check("light");
    await dark(page);
    await check("dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await check("phone");
    await page.setViewportSize({ width: 320, height: 640 });
    await check("narrow");
  });
}
