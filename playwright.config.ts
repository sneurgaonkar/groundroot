// Two sets of browser tests. "mocked" opens the real built screens with made-up
// answers, to reach every state. "live" uses the whole app on a local database.
import { existsSync, readdirSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const LIVE_FOLDER = "test/browser/live";
const LIVE_STATE = ".wrangler/live-test";
const hasLive = existsSync(LIVE_FOLDER) && readdirSync(LIVE_FOLDER).some((file) => file.endsWith(".spec.ts"));
const chrome = devices["Desktop Chrome"];

// Playwright starts these one after the other, so the live server finds the
// screens that the first one built.
const mockedServer = {
  command: "npm run build && npx --no-install wrangler dev --config test/browser/static.jsonc --port 4310",
  url: "http://localhost:4310/icon.svg",
  timeout: 60_000,
};
// Local only, with a fresh and empty database each time, so it starts at setup.
const liveServer = {
  command: [
    `node -e "require('node:fs').rmSync('${LIVE_STATE}', { recursive: true, force: true })"`,
    `npx --no-install wrangler d1 migrations apply DB --local --persist-to ${LIVE_STATE}`,
    `npx --no-install wrangler d1 migrations apply SEARCH --local --persist-to ${LIVE_STATE}`,
    `npx --no-install wrangler dev --port 4320 --persist-to ${LIVE_STATE} --var SETUP_CODE:live-test-setup-code --var ENCRYPTION_SECRET:live-test-only-secret-long-enough-000`,
  ].join(" && "),
  url: "http://localhost:4320/icon.svg",
  timeout: 90_000,
};

export default defineConfig({
  testDir: "test/browser",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: "list",
  projects: [
    { name: "mocked", testMatch: "*.spec.ts", testIgnore: "live/**", use: { ...chrome, baseURL: "http://localhost:4310" } },
    // One at a time and in order: these tests share a database.
    { name: "live", testMatch: "live/*.spec.ts", fullyParallel: false, workers: 1, use: { ...chrome, baseURL: "http://localhost:4320" } },
  ],
  webServer: hasLive ? [mockedServer, liveServer] : [mockedServer],
});
