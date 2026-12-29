import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTogether, whatIsMissing } from "./dev.mjs";

const forever = { args: ["-e", "setInterval(() => {}, 1000)"] };
const endsWith = (code) => ({ args: ["-e", `setTimeout(() => process.exit(${code}), 50)`] });

test("it says what to run first", (t) => {
  const root = mkdtempSync(join(tmpdir(), "groundroot-dev-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.match(whatIsMissing(root), /npm ci/);
  mkdirSync(join(root, "node_modules"));
  assert.match(whatIsMissing(root), /npm run setup/);
  writeFileSync(join(root, ".dev.vars"), "");
  assert.equal(whatIsMissing(root), null);
});

test("when one program fails, the other stops and the failure is passed on", { timeout: 10_000 }, async () => {
  assert.equal(await runTogether([forever, endsWith(3)]), 3);
});

test("Ctrl+C stops both and isn't a failure", { timeout: 10_000 }, async () => {
  const signals = new EventEmitter();
  const result = runTogether([forever, forever], { signals });
  setTimeout(() => signals.emit("SIGINT"), 100);
  assert.equal(await result, 0);
  assert.equal(signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM"), 0);
});
