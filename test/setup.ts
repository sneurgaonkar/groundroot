import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

type Migrations = Parameters<typeof applyD1Migrations>[1];
const test = env as Env & { TEST_MIGRATIONS: Migrations; TEST_MIGRATIONS_SEARCH: Migrations };

// Every test starts with empty, freshly migrated databases.
beforeEach(async () => {
  await reset();
  await applyD1Migrations(test.DB, test.TEST_MIGRATIONS);
  await applyD1Migrations(test.SEARCH, test.TEST_MIGRATIONS_SEARCH);
});
