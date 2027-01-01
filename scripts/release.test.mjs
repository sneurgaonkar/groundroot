import assert from "node:assert/strict";
import { test } from "node:test";
import { changelogSections, compareVersions } from "./changelog.mjs";
import { planRelease } from "./release.mjs";

const changelog = "# Changelog\n\nIntro.\n\n## 0.1.0 (Unreleased)\n\n- New\n\n## 0.0.2 - 2027-02-01\n\n- Fixed a thing\n\n## 0.0.1 - 2027-01-10\n\n- First\n";
const [a, b] = ["a".repeat(40), "b".repeat(40)];

test("the changelog splits into versions", () => {
  assert.deepEqual(changelogSections(changelog).map(({ version, released }) => [version, released]), [["0.1.0", false], ["0.0.2", true], ["0.0.1", true]]);
  assert.equal(changelogSections(changelog)[1].notes, "- Fixed a thing");
  assert.ok(compareVersions("0.0.10", "0.0.9") > 0 && compareVersions("1.0.0", "0.9.9") > 0 && compareVersions("1.2.3", "1.2.3") === 0);
});

test("a new version gets a tag and its own notes", () => {
  assert.deepEqual(planRelease({ version: "0.0.2", changelog, commit: a, tagged: null }), { tag: "v0.0.2", title: "Groundroot 0.0.2 (alpha)", isAlpha: true, notes: "- Fixed a thing", isTagged: false });
  const later = planRelease({ version: "1.0.0", changelog: "## 1.0.0 - 2028-01-01\n\n- Ready\n", commit: a, tagged: null });
  assert.deepEqual([later.title, later.isAlpha], ["Groundroot 1.0.0", false], "from 1.0 on it is no alpha");
});

test("a second run on the same commit is harmless, and a tag never moves", () => {
  assert.equal(planRelease({ version: "0.0.2", changelog, commit: a, tagged: a }).isTagged, true);
  assert.throws(() => planRelease({ version: "0.0.2", changelog, commit: a, tagged: b }), /already out, at commit bbbbbbb\. A tag never moves/);
});

test("no notes or no date means no release", () => {
  assert.throws(() => planRelease({ version: "0.0.3", changelog, commit: a, tagged: null }), /no notes for 0\.0\.3/);
  assert.throws(() => planRelease({ version: "0.1.0", changelog, commit: a, tagged: null }), /still calls 0\.1\.0 unreleased/);
});
