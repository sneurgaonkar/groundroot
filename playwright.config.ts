// Two sets of browser tests. "mocked" opens the real built screens with made-up
// answers, to reach every state. "live" uses the whole app on a local database.
import { defineConfig, devices } from "@playwright/test";

const LIVE_STATE = ".wrangler/live-test";
const chrome = devices["Desktop Chrome"];

// Playwright starts these one after the other, so the live server finds the
// screens that the first one built.
const mockedServer = {
  command: "npm run build && npx --no-install wrangler dev --config test/browser/static.jsonc --port 4310",
  url: "http://localhost:4310/icon.svg",
  timeout: 60_000,
};
// Local only, with a fresh and empty database each time, so it starts at setup.
// The second one is where the first one's backup is restored, so they share a password.
const liveServer = (port: number) => {
  const state = `${LIVE_STATE}-${port}`;
  return {
    command: [
      `node -e "require('node:fs').rmSync('${state}', { recursive: true, force: true })"`,
      `npx --no-install wrangler d1 migrations apply DB --local --persist-to ${state}`,
      `npx --no-install wrangler d1 migrations apply SEARCH --local --persist-to ${state}`,
      `npx --no-install wrangler dev --port ${port} --persist-to ${state} --var SETUP_CODE:live-test-setup-code --var ENCRYPTION_SECRET:live-test-only-secret-long-enough-000`,
    ].join(" && "),
    url: `http://localhost:${port}/healthz`,
    timeout: 90_000,
  };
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
  webServer: [mockedServer, liveServer(4320), liveServer(4321)],
});
