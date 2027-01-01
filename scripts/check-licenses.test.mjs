import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkLicenses, isAllowed, noticesProblem, packagePath, packagesFromLock, writeNotices } from "./check-licenses.mjs";

const item = (name, license) => ({ name, version: "1.0.0", license, path: `node_modules/${name}` });

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-licenses-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("a planted AGPL package is refused, shipped or not", () => {
  const packages = [item("fine", "MIT"), item("planted", "AGPL-3.0-only")];
  assert.match(checkLicenses(packages, new Set(["planted"]))[0], /^planted 1\.0\.0 \(AGPL-3\.0-only\) ships in the app/);
  assert.match(checkLicenses(packages, new Set())[0], /planted 1\.0\.0 .* isn't on the list/);
  assert.deepEqual(checkLicenses([packages[0]], new Set(["fine"])), []);
});

test("an allowed build tool still may not ship", () => {
  const tool = [item("lightningcss", "MPL-2.0")];
  assert.deepEqual(checkLicenses(tool, new Set()), []);
  assert.equal(checkLicenses(tool, new Set(["lightningcss"])).length, 1);
  assert.equal(checkLicenses([item("lightningcss", "GPL-3.0-only")], new Set()).length, 1);
  assert.equal(checkLicenses([item("other-tool", "MPL-2.0")], new Set()).length, 1);
});

test("a missing or unknown license is refused", () => {
  for (const license of [undefined, "", "UNLICENSED", "SEE LICENSE IN LICENSE", "Custom"]) {
    assert.equal(checkLicenses([item("odd", license)], new Set()).length, 1);
  }
  assert.equal(checkLicenses([], new Set(["ghost"])).length, 1);
});

test("OR needs one allowed license, AND needs all", () => {
  assert.ok(isAllowed("MIT OR Apache-2.0"));
  assert.ok(isAllowed("(GPL-3.0-only OR MIT)"));
  assert.ok(isAllowed("MIT AND ISC"));
  assert.ok(!isAllowed("MIT AND LGPL-3.0-or-later"));
  assert.ok(!isAllowed("(MIT OR ISC) AND GPL-3.0-only"));
});

test("a bundled file leads back to its package", () => {
  assert.equal(packagePath("../../x/node_modules/hono/dist/a.js"), "node_modules/hono");
  assert.equal(packagePath("node_modules/a/node_modules/@b/c/index.js?v=1"), "node_modules/a/node_modules/@b/c");
  assert.equal(packagePath("\0/x/node_modules/react/index.js"), "node_modules/react");
  assert.equal(packagePath("src/worker.ts"), null);
});

test("the installed copy's license wins over the lock file", (t) => {
  const root = folder(t);
  mkdirSync(join(root, "node_modules/a"), { recursive: true });
  writeFileSync(join(root, "node_modules/a/package.json"), JSON.stringify({ license: "AGPL-3.0-only" }));
  const lock = { packages: { "": {}, "node_modules/a": { version: "1.0.0", license: "MIT" }, "node_modules/x/node_modules/@b/c": { version: "2.0.0", license: "ISC" } } };
  const packages = packagesFromLock(lock, root);
  assert.deepEqual(packages.map(({ name, license }) => [name, license]), [["a", "AGPL-3.0-only"], ["@b/c", "ISC"]]);
});

test("old notices fail, and fresh ones hold the copyright text", (t) => {
  const root = folder(t);
  mkdirSync(join(root, "node_modules/a"), { recursive: true });
  writeFileSync(join(root, "node_modules/a/LICENSE"), "Copyright (c) A Person\r\n");
  const notices = writeNotices(root, [item("a", "MIT")]);
  assert.match(notices, /## a 1\.0\.0[\s\S]*Copyright \(c\) A Person/);
  const path = join(root, "NOTICES.md");
  assert.match(noticesProblem(path, notices), /out of date/);
  writeFileSync(path, notices.replaceAll("\n", "\r\n"));
  assert.equal(noticesProblem(path, notices), null);
  assert.match(noticesProblem(path, writeNotices(root, [{ ...item("a", "MIT"), version: "1.0.1" }])), /out of date/);
});

test("a package that ships without a copyright line is refused", (t) => {
  const root = folder(t);
  mkdirSync(join(root, "node_modules/a"), { recursive: true });
  assert.throws(() => writeNotices(root, [item("a", "MIT")]), /has no license file/);
  assert.match(writeNotices(root, [item("a", "Apache-2.0")]), /comes without a license file/);
});
