import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("the migrations match src/db/schema.ts", (t) => {
  // drizzle-kit reads its folder as a path inside the repo, so the copy goes there.
  mkdirSync(join(repo, ".wrangler"), { recursive: true });
  const copy = mkdtempSync(join(repo, ".wrangler/schema-check-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(join(repo, "migrations"), copy, { recursive: true });
  execFileSync(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "generate", "--dialect", "sqlite", "--schema", "./src/db/schema.ts", "--out", relative(repo, copy).replaceAll("\\", "/")], { cwd: repo, stdio: "pipe" });
  const sql = (folder) => readdirSync(folder).filter((file) => file.endsWith(".sql"));
  assert.deepEqual(sql(copy), sql(join(repo, "migrations")), "src/db/schema.ts changed without a migration. Run npm run db:generate and commit the result.");
});
