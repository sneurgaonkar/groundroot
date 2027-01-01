import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHOICES, placeBeside, QUESTION, readChoice, readRegion, regionOf, REGIONS } from "./regions.mjs";

test("an answer is understood as a number, a name or a code", () => {
  Object.entries(REGIONS).forEach(([code, { label }], i) => {
    for (const said of [String(i + 1), ` ${label} `, label.toUpperCase(), code]) assert.equal(readChoice(said), code, said);
    assert.ok(QUESTION.includes(`${i + 1}. ${label}`));
  });
  for (const said of ["", "7", "Not sure", "not-sure"]) assert.equal(readChoice(said), null, said);
  for (const said of ["0", "8", "Europe", "US", "the moon", "constructor", "12"]) assert.equal(readChoice(said), undefined, said);
  assert.equal(readRegion("Western North America"), "wnam");
  assert.equal(readRegion(undefined), null);
});

test("people where Cloudflare has no region are told the nearest one", () => {
  assert.match(QUESTION, /In South America, 2 is the nearest\. In Africa, it's 3\. In the Middle East, it's 4\./);
  assert.match(QUESTION, /no promise that data stays in a country/);
});

test("what Cloudflare says about a place is read, and nothing is guessed", () => {
  assert.equal(regionOf("WEUR"), "weur");
  for (const text of [undefined, null, "", "MOON"]) assert.equal(regionOf(text), null);
  assert.equal(placeBeside("apac", "ICN"), "aws:ap-northeast-2");
  assert.equal(placeBeside("apac", undefined), "aws:ap-southeast-1");
  assert.equal(placeBeside("weur", "NRT"), "aws:eu-west-3");
});

test("the app and the Deploy button's form use the same names", () => {
  const app = readFileSync(new URL("../src/core/regions.ts", import.meta.url), "utf8");
  for (const [code, { label }] of Object.entries(REGIONS)) assert.ok(app.includes(`${code}: "${label}"`), label);
  const form = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).cloudflare.bindings.TEAM_REGION.description;
  for (const label of CHOICES) assert.ok(form.includes(`**${label}**`), label);
});
