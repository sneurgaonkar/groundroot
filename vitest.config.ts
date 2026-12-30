import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside Cloudflare's own local runtime, on a filled local database.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      miniflare: {
        bindings: {
          SETUP_CODE: "test-setup-code",
          ENCRYPTION_SECRET: "test-only-secret-that-is-long-enough-000",
          TEST_MIGRATIONS: await readD1Migrations("migrations"),
          TEST_MIGRATIONS_SEARCH: await readD1Migrations("migrations-search"),
        },
      },
    })),
  ],
  // Password checks are slow on purpose, and one test does fifty of them. Five seconds, the default, is too tight for a busy computer.
  test: { testTimeout: 30_000, include: ["src/**/*.test.ts", "sample/**/*.test.ts", "evals/**/*.test.ts", "test/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
});
