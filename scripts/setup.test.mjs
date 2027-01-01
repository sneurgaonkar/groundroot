import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TEST_ACCOUNTS, TEST_PASSWORD, checkNode, readOptions, writeSecrets } from "./setup.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("setup refuses --remote and anything else it doesn't know", () => {
  assert.deepEqual(readOptions([]), { reset: false });
  assert.deepEqual(readOptions(["--reset"]), { reset: true });
  for (const arg of ["--remote", "--env=staging", "production"]) assert.throws(() => readOptions(["--reset", arg]), /only works on this laptop/);
});

test("an old Node is refused with the next step", () => {
  assert.throws(() => checkNode("20.19.0", "22.12"), /Install the version named in \.nvmrc/);
  assert.throws(() => checkNode("22.11.0", "22.12"), /you have 22\.11\.0/);
  for (const version of ["22.12.0", "22.24.0", "24.0.0"]) checkNode(version, "22.12");
});

test("secrets are made up once, kept private and never overwritten", (t) => {
  const file = join(folder(t), ".dev.vars");
  assert.equal(writeSecrets(file), true);
  const first = readFileSync(file, "utf8");
  assert.match(first, /^SETUP_CODE=[0-9a-f]{24}$/m);
  assert.match(first, /^ENCRYPTION_SECRET=[0-9a-f]{64}$/m);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o077, 0);
  assert.equal(writeSecrets(file), false);
  assert.equal(readFileSync(file, "utf8"), first);
});

test("setup works on a fresh copy, twice, and after a reset", { skip: !existsSync(join(repo, "node_modules/wrangler")) && "the packages aren't installed", timeout: 180_000 }, async (t) => {
  const root = folder(t);
  for (const path of ["package.json", "wrangler.jsonc", "migrations", "migrations-search", "sample", "src", "scripts/setup.mjs"]) cpSync(join(repo, path), join(root, path), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "junction");
  const run = (...args) => execFileSync(process.execPath, [join(root, "scripts/setup.mjs"), ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
  const { getPlatformProxy } = await import("wrangler");
  const { verifyPassword } = await import("better-auth/crypto");
  const look = async (work) => {
    const { env, dispose } = await getPlatformProxy({ configPath: join(root, "wrangler.jsonc"), persist: { path: join(root, ".wrangler/state/v3") }, remoteBindings: false });
    try { return await work(env.DB); } finally { await dispose(); }
  };
  const rows = (sql) => look(async (db) => (await db.prepare(sql).all()).results);

  const output = run();
  for (const { email } of TEST_ACCOUNTS) assert.ok(output.includes(email));
  assert.match(output, /npm run dev/);
  await look(async (db) => {
    await db.batch(["UPDATE account SET password = 'changed'", "INSERT INTO companies (id, source_id, external_id, name) VALUES ('mine', 'smp_source', 'mine', 'Mine')"].map((sql) => db.prepare(sql)));
  });

  run();
  const accounts = await rows("SELECT role, email, password, provider_id FROM user JOIN account ON user_id = user.id ORDER BY email");
  assert.deepEqual(accounts.map(({ role, email }) => [role, email]), [["editor", "editor@quillmere.example"], ["owner", "owner@quillmere.example"], ["reader", "reader@quillmere.example"]]);
  for (const { password, provider_id } of accounts) {
    assert.equal(provider_id, "credential");
    assert.equal(await verifyPassword({ hash: password, password: TEST_PASSWORD }), true);
  }
  const count = "SELECT (SELECT count(*) FROM workspace) AS workspaces, (SELECT count(*) FROM deals) AS deals, (SELECT count(*) FROM companies WHERE id = 'mine') AS mine";
  assert.deepEqual(await rows(count), [{ workspaces: 1, deals: 160, mine: 1 }]);

  const secrets = readFileSync(join(root, ".dev.vars"), "utf8");
  run("--reset");
  assert.deepEqual(await rows(count), [{ workspaces: 1, deals: 160, mine: 0 }]);
  assert.equal(readFileSync(join(root, ".dev.vars"), "utf8"), secrets);

  // New secrets can't open what the old ones sealed, so the sample is sealed again.
  const seal = "SELECT email_hash FROM people WHERE id = 'smp_staff_01'";
  const before = await rows(seal);
  rmSync(join(root, ".dev.vars"));
  run();
  assert.notDeepEqual(await rows(seal), before);

  assert.throws(() => run("--remote"), (error) => error.status === 1 && /only works on this laptop/.test(error.stderr));
});
