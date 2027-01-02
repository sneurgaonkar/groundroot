// The security pages make claims with numbers. This keeps them in step with
// each other and with the code.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const cells = (line) => line.split("|").slice(1, -1).map((cell) => cell.trim().replaceAll("*", ""));
const list = read("docs/security-check-list.md").split("\n").filter((line) => /^\| \d+\.\d+\.\d+ \|/.test(line)).map(cells);
const summary = read("docs/security-check.md");

test("each point is in the list once, in order, with an answer and a proof or a reason", () => {
  assert.equal(list.length, 253);
  assert.equal(list.filter(([, level]) => level === "1").length, 70);
  const order = list.map(([id]) => id.split(".").reduce((sum, part) => sum * 1000 + Number(part), 0));
  assert.deepEqual(order, [...new Set(order)].sort((a, b) => a - b));
  for (const [id, , , answer, why] of list) {
    assert.match(answer, /^(Yes|No|Not needed)$/, id);
    assert.ok(why.length > 5, id);
    if (answer === "Not needed") assert.match(why, /^Because /, id);
  }
});

test("the counts and the open points in the summary come from the list", () => {
  const count = (rows, answer) => String(rows.filter((row) => row[3] === answer).length);
  const row = (rows) => [String(rows.length), count(rows, "Yes"), count(rows, "No"), count(rows, "Not needed")];
  const lines = summary.split("\n").filter((line) => /^\| \d+\. /.test(line)).map(cells);
  assert.equal(lines.length, 17);
  for (const [chapter, ...numbers] of lines) {
    const mine = list.filter(([id]) => id.startsWith(`${chapter.split(".")[0]}.`));
    assert.deepEqual(numbers, [...row(mine), mine.filter((one) => one[3] === "No").map(([id]) => id).join(", ")], chapter);
  }
  const [points, yes, no, not] = row(list);
  assert.deepEqual(cells(summary.split("\n").find((line) => line.startsWith("| **Total**"))).slice(1, 5), [points, yes, no, not]);
  assert.ok(summary.includes(`${yes} of ${points} points are met, ${no} are open and ${not} aren't needed.`));
  assert.ok(summary.includes(`Of the 70 points of level 1, ${count(list.filter(([, level]) => level === "1"), "No")} are open.`));
  const open = summary.slice(summary.indexOf("## Still open"), summary.indexOf("## For the owner"));
  assert.deepEqual([...new Set(open.match(/^\|.*?:/gm).join().match(/\d+\.\d+\.\d+/g))].sort(), list.filter((one) => one[3] === "No").map(([id]) => id).sort());
});

test("each file named as proof exists", () => {
  const named = [...`${list.flat().join(" ")} ${read("docs/security-rules.md")}`.matchAll(/`([\w.-]+(?:\/[\w.-]+)+|\w+\.(?:md|json|jsonc))`/g)].map((match) => match[1]);
  assert.ok(named.length > 150);
  assert.deepEqual([...new Set(named)].filter((path) => path !== "dist/web" && !existsSync(new URL(`../${path}`, import.meta.url))), []);
});

test("the numbers in the rules are the ones in the code", () => {
  const rules = read("docs/security-rules.md");
  for (const [file, code, words] of [
    ["src/core/auth/session.ts", "SESSION_LIFE = 7 * DAY", "| Longest life | 7 days |"],
    ["src/core/auth/session.ts", "SESSION_IDLE = DAY", "| Without use | 24 hours |"],
    ["src/core/auth/session.ts", "CODE_STEP_LIFE = 10 * 60_000", "| Second step after the password | 10 minutes |"],
    ["src/core/auth/session.ts", "PASSWORD_TRIES = 10", "| Typing your password again | 10 in 15 minutes |"],
    ["src/core/auth/two-step.ts", "SET_UP_MINUTES = 15", "| Setting up two-step sign-in | 15 minutes |"],
    ["src/core/auth/two-step.ts", "WRONG_PER_ACCOUNT = 10;", "| Wrong codes | 10 in 15 minutes, 30 a day |"],
    ["src/core/auth/two-step.ts", "WRONG_PER_DAY = 30;", "| Wrong codes | 10 in 15 minutes, 30 a day |"],
    ["src/core/auth/two-step.ts", "WRONG_PER_ADDRESS = 50;", "| Wrong codes | 50 in 15 minutes |"],
    ["src/core/auth/sign-in.ts", "FAILED_PER_ACCOUNT = 10;", "| Wrong passwords at sign-in | 10 in 15 minutes |"],
    ["src/core/auth/sign-in.ts", "FAILED_PER_ADDRESS = 50;", "| Wrong passwords at sign-in | 50 in 15 minutes |"],
    ["src/core/auth/setup-code.ts", "takeTry(db, `setup:${ipHash}`, 10)", "| Setup code | 10 in 15 minutes, 100 in total |"],
    ["src/core/auth/setup-code.ts", 'takeTry(db, "setup:all", 100)', "| Setup code | 10 in 15 minutes, 100 in total |"],
    ["src/core/auth/links.ts", "`link:${ctx.ipHash}`, 30)", "| Opening private links | 30 in 15 minutes |"],
    ["src/core/auth/links.ts", "invite: 7 * 24 * HOUR, reset: 24 * HOUR", "Works once, for 24 hours"],
    ["src/assistant/keys.ts", "WRONG_PER_ADDRESS = 30;", "| Wrong keys, codes and access for assistants | 30 in 15 minutes |"],
    ["src/assistant/routes.ts", "PER_KEY = 300;", "| Questions from an assistant | 300 in 15 minutes, and 1,000 |"],
    ["src/assistant/routes.ts", "PER_ADDRESS = 1_000;", "| Questions from an assistant | 300 in 15 minutes, and 1,000 |"],
    ["src/assistant/routes.ts", "MOST_KEYS = 10;", "| 10 for each person |"],
    ["src/assistant/sign-in.ts", "LOOKS_PER_PERSON = 60;", "| Opening our page for an assistant, and pressing Allow | 60 in 15 minutes, of which 30 may be"],
    ["src/assistant/programs.ts", "PER_PERSON = 30;", "| Opening our page for an assistant, and pressing Allow | 60 in 15 minutes, of which 30 may be"],
    ["src/assistant/sign-in.ts", "RENEWALS = 30;", "| Renewing access | 30 in 15 minutes, and 1,000 |"],
    ["src/assistant/sign-in.ts", "MOST_CONNECTED = 20;", "| At the same time | 20 for each person |"],
    ["src/core/api/assistant.ts", "KEY_DAYS = [90, 30, 365]", "90 days unless chosen otherwise, a year at most"],
    ["src/core/contract.ts", 'min(12, "Use at least 12 characters.").max(128', "12 to 128 characters"],
    ["src/core/http.ts", "DEFAULT_MAX_BYTES = 256 * 1024", "A body may have 256 KB"],
    ["src/ai/limit.ts", "DEFAULT_LIMIT_USD = 20", "$20 a month"],
    ["src/connectors/csv/text.ts", "MAX_BYTES = 90_000_000", "90 MB, 100,000 rows, 1,000 columns"],
    ["src/connectors/csv/table.ts", "MAX_ROWS = 100_000", "90 MB, 100,000 rows, 1,000 columns"],
    ["src/brain/zip.ts", "files: 2000, fileBytes: 1_000_000, allBytes: 10_000_000", "10 MB unpacked, 2,000 files, 1 MB each"],
    ["src/core/crypto.ts", "iterations: 100_000", "100,000 rounds"],
  ]) {
    assert.ok(read(file).includes(code), `${file} no longer has: ${code}. Change docs/security-rules.md and this line with it.`);
    assert.ok(rules.includes(words), `docs/security-rules.md no longer says: ${words}`);
  }
});
