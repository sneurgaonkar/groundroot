// The Runs page, and the switch for the morning message.
import { ALERT, expect, OWNER, READER, Refusal, RUNS, test } from "./mock.ts";

test("each run says what ran, how it went and where to fix it", async ({ page, api }) => {
  const asked: unknown[] = [];
  await api({ runs: ({ query }) => { asked.push(query.only); return query.only ? { ...RUNS, runs: [RUNS.runs[2]!] } : RUNS; } });
  await page.goto("/runs");
  const failed = page.getByRole("listitem").filter({ hasText: "Sync of HubSpot" });
  await expect(failed).toContainText("1,204 records came in, 3 records left out.");
  await expect(failed).toContainText("HubSpot doesn't accept the key any more.");
  await expect(failed).toContainText("took 4 min");
  await expect(failed.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/m/connections");
  await expect(page.getByText("In the next morning message")).toBeVisible();
  await expect(page.getByText("That's everything.")).toBeVisible();

  await page.getByRole("switch", { name: "Show only what went wrong" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("heading", { name: "Nightly work" })).toBeVisible();
  await expect(page.getByText("Morning message", { exact: true })).toBeHidden();
  expect(asked).toEqual([undefined, "problems"]);
});

test("older runs load below the newer ones", async ({ page, api }) => {
  await api({ runs: ({ query }) => (query.before ? { ...RUNS, runs: [{ ...RUNS.runs[0]!, id: "old", title: "An older run" }], nightly: [] } : { ...RUNS, before: "1.a" }) });
  await page.goto("/runs");
  await page.getByRole("button", { name: "Show older" }).click();
  await expect(page.getByText("An older run")).toBeVisible();
  await expect(page.getByText("Sync of HubSpot").first()).toBeVisible();
});

test("it says when nothing has run for too long", async ({ page, api }) => {
  await api({ runs: { ...RUNS, late: { since: "2027-02-26T08:00:00.000Z" } } });
  await page.goto("/runs");
  await expect(page.getByRole("status").filter({ hasText: "No scheduled work has finished since" })).toContainText("Cron Trigger");
});

test("a reader has no Runs page", async ({ page, api }) => {
  await api({ session: READER, alerts: { alerts: [ALERT] } });
  await page.goto("/settings");
  await expect(page.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Your AI assistant" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Runs" })).toHaveCount(0);
});

test("the morning message needs a chat, and then turns on", async ({ page, api }) => {
  const server = await api({ session: { ...OWNER, workspace: { ...OWNER.workspace!, chat: [] } }, morningNote: new Refusal(409, "morning_no_slack", "Neither Slack nor Teams is connected, so there is nowhere to send a morning message.", "Connect one under Connections, and then turn this on.") });
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "Send one morning message" });
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Connect one under Connections");
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("One message in Slack or Teams at 8 AM")).toBeVisible();
  server.now({ morningNote: () => { server.now({ session: { ...OWNER, workspace: { ...OWNER.workspace!, morningNote: true, chat: ["slack", "teams"] } } }); return { ok: true as const }; } });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("One message in Slack and Teams at 8 AM")).toBeVisible();
  expect(server.last("morningNote").body).toEqual({ on: true });
});
