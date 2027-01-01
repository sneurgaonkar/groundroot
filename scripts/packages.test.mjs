import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareVersions } from "./changelog.mjs";

// Packages that our tools ask for in a version with a known hole. "overrides" in
// package.json puts the fixed one in its place. Remove a line there, and its line
// here, once the tool itself asks for a fixed version.
const FIXED = { ws: "8.23.4", esbuild: "0.25.0" };

test("no copy of these packages is older than its security fix", () => {
  const { packages } = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  for (const [name, fixed] of Object.entries(FIXED)) {
    const copies = Object.entries(packages).filter(([path]) => path.endsWith(`node_modules/${name}`));
    assert.ok(copies.length > 0, `${name} is gone. Remove it from this test and from "overrides".`);
    for (const [path, { version }] of copies) assert.ok(compareVersions(version, fixed) >= 0, `${path} is ${version}, and the fix is in ${fixed}.`);
  }
});
