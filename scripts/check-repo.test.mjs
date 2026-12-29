import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_FILES, checkRepo, checkWorkflow, findBrokenLinks } from "./check-repo.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHA = "a".repeat(40);

function copyOfRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of REQUIRED_FILES) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(repo, file), join(root, file));
  }
  return root;
}

test("an untouched copy passes", (t) => {
  assert.deepEqual(checkRepo(copyOfRepo(t)), []);
});

test("a missing file is reported", (t) => {
  const root = copyOfRepo(t);
  rmSync(join(root, "SUPPORT.md"));
  assert.ok(checkRepo(root).includes("SUPPORT.md is missing."));
});

test("an edited license is reported", (t) => {
  const root = copyOfRepo(t);
  appendFileSync(join(root, "LICENSE"), "extra\n");
  assert.deepEqual(checkRepo(root), ["LICENSE was changed. Put the original back."]);
});

test("a new unsafe workflow is found", (t) => {
  const root = copyOfRepo(t);
  writeFileSync(join(root, ".github/workflows/extra.yaml"), "on: pull_request_target\n");
  assert.equal(checkRepo(root).length, 1);
});

test("triggers that hand secrets to outside code are refused", () => {
  assert.equal(checkWorkflow("x.yml", "on:\n  pull_request_target:\n").length, 1);
  assert.equal(checkWorkflow("x.yml", "on: [workflow_run]\n").length, 1);
  assert.deepEqual(checkWorkflow("x.yml", "on: pull_request # not pull_request_target\n"), []);
});

test("outside actions must be locked to a commit", () => {
  assert.equal(checkWorkflow("x.yml", "      - uses: actions/checkout@v7\n").length, 1);
  assert.equal(checkWorkflow("x.yml", "        uses: actions/checkout@main\n").length, 1);
  assert.deepEqual(checkWorkflow("x.yml", `      - uses: actions/checkout@${SHA} # v7\n`), []);
  assert.deepEqual(checkWorkflow("x.yml", "      - uses: ./.github/actions/local\n"), []);
});

test("CI may not use secrets", () => {
  const line = "  KEY: ${{ secrets.KEY }}\n";
  const ci = ".github/workflows/ci.yml";
  assert.equal(checkWorkflow(ci, line).length, 1);
  assert.equal(checkWorkflow(ci, "  ALL: ${{ toJSON(secrets) }}\n").length, 1);
  assert.equal(checkWorkflow(ci, "    secrets: inherit\n").length, 1);
  assert.deepEqual(checkWorkflow(ci, "      - name: Scan for secrets\n"), []);
  assert.deepEqual(checkWorkflow(".github/workflows/deploy-staging.yml", line), []);
});

test("broken links are found, and web links and code are ignored", () => {
  const text = "[a](LICENSE) [b](nope.md) [c](https://example.com) [d](#top) `[e](no.md)`\n```\n[f](no.md)\n```\n";
  assert.deepEqual(findBrokenLinks(repo, "README.md", text), [
    'README.md: the link to "nope.md" goes nowhere.',
  ]);
});
