import { expect, test } from "vitest";
import { OUTLOOK_LINK, TEAMS_ADDRESS } from "../connectors/test-helpers.ts";
import { RECIPES } from "../recipes/index.ts";
import { writeRecipe } from "../recipes/format.ts";
import { namesIn, scan } from "./scan.ts";

const kinds = (text: string) => scan(text).map(({ kind }) => kind);
const A = "a1B2c3D4e5F6g7H8i9J0";
/** In two parts, so that no tool that reads this file takes them for real. */
const KEYS: [string, string][] = [
  ["-----BEGIN RSA PRIV" + "ATE KEY-----", "a private key"], ["AKIA" + "ABCDEFGHIJKLMNOP", "an AWS key"], ["gh" + `p_${A}${A}`, "a GitHub key"], ["github" + `_pat_${A}${A}`, "a GitHub key"],
  ["xox" + `b-123456789012-${A}`, "a Slack key"], ["https://hooks.slack" + ".com/services/T0/B0/x", "a Slack key"], ["AI" + `za${A}${A}`, "a Google key"], ["sk" + `_live_${A}`, "a Stripe key"],
  ["pat" + "-na1-0a1b2c3d-1111-2222-3333-444455556666", "a HubSpot key"], ["3M" + `VG9${A}${A}`, "a Salesforce key"], ["gr" + `k_${A}`, "a Groundroot key"], ["s" + `k-proj-${A}`, "a key or password"], ["ey" + `J${A}.ey` + `J${A}.${A}`, "a sign-in token"],
  [TEAMS_ADDRESS, "the address of a Teams workflow"], [OUTLOOK_LINK, "the link of a published calendar"],
];

test("a planted key of each kind is found, wherever it stands", () => {
  for (const [key, kind] of KEYS) for (const line of [key, `Use ${key} here.`, `"key":"${key}"`, `\`${key}\``]) expect(kinds(line)[0], line).toBe(kind);
  for (const line of [`api_key = "${A}"`, `API-Key: ${A}`, `password: hunter2hunter2`, "**Password:** hunter2hunter2", "The password is hunter2hunter2", `client_secret => '${A}'`, `Authorization: Bearer ${A}`, `curl -H "Authorization: Bas${"ic dXNlcjpwYXNz9"}"`, "postgres://app:s3cretpass@db.internal/x"]) expect(kinds(line)[0], line).toBe("a key or password");
  for (const text of ["0123456789abcdef0123456789abcdef", `${A}zYxWvUtSrQpOnMlK`]) expect(kinds(`Send ${text} along`), text).toEqual(["a long random text, which looks like a key"]);
  // Split by signs that nobody sees, or in wide letters.
  expect(kinds("AK\u200DIA" + "ABCDEFGH\u00ADIJKLMNOP")).toEqual(["an AWS key"]);
  expect(kinds("ＡＫＩＡ" + "ABCDEFGHIJKLMNOP")).toEqual(["an AWS key"]);
});

test("personal data is found, and numbers and addresses that are made up on purpose aren't", () => {
  for (const [text, kind] of [["Write to ana@harborlane.co today", "an email address"], ["Call +1 212 867 5309", "a phone number"], ["(212) 867-5309", "a phone number"], ["212.867.5309", "a phone number"], ["+44 20 7946 1958", "a phone number"], ["4111 1111 1111 1111", "a card number"], ["123-45-6789", "a social security number"], ["GB82 WEST 1234 5698 7654 32", "a bank account number"]] as const) expect(kinds(text), text).toContain(kind);
  for (const text of ["ana@example.com", "ana@clinic.example", "Write to name@company.com", "git@github.com:acme/app.git", "Call (212) 555-0142", "+1 212 555 0142"]) expect(kinds(text), text).toEqual([]);
});

test("ordinary skills pass", () => {
  for (const text of [
    "Set your API key in the settings of the tool. Never paste a password.", "api_key: <your key here>", "token = process.env.API_TOKEN2", "password: ${DB_PASSWORD_1}", "secret: YOUR_SECRET_1", "max_tokens: 200000", "https://user:password@host/path",
    "Write 90 to 200 words between 2027-01-01 and 2027-12-31.", "Version 10.12.1.4, 1,234,567 rows, $1,200,300 in 2026", "Order 1234567890123", "👩‍💻 is an emoji of three signs", "export const getAllCustomerQuotesForTheWeeklyReview2 = 1",
    "https://docs.example.com/a/very/long/path/that/goes/on/and/on/Page2.html", "<script>alert(1)</script>",
  ]) expect(scan(text), text).toEqual([]);
  for (const [name, recipe] of RECIPES) expect(scan(writeRecipe(recipe)), name).toEqual([]);
});

test("it says each line and each kind, and signs that nobody sees count too", () => {
  expect(scan(`Hello\n\nana@harborlane.co and 212 867 5309\n${"AKIA" + "ABCDEFGHIJKLMNOP"}`)).toEqual([{ line: 3, kind: "an email address" }, { line: 3, kind: "a phone number" }, { line: 4, kind: "an AWS key" }]);
  for (const sign of ["\u200B", "\u202E", "\u2066", "\u{E0041}", "\0", "\u2028"]) expect(kinds(`Be${sign}kind`)).toEqual(["a hidden character"]);
});

test("names are looked for in every way people write them", () => {
  const names = [...namesIn("Ask Ana Moreno's team.\nMoreno, Ana\nJean-Luc de la Tour\nAna B. Moreno says no\nAna\nMoreno").entries()].map(([name, { lines }]) => `${name}: ${lines.join()}`);
  expect(names).toEqual(expect.arrayContaining(["ana moreno: 1,2,4", "jean-luc de la tour: 3", "ana b. moreno: 4"]));
});

test("a long line that is built to be slow isn't", () => {
  for (const part of ["a", "a.", "1 ", "A1", "a@", "Ana ", "password ", "eyJ", "://a:", "GB82 ", "+1-", "-----BEGIN "]) {
    const from = performance.now();
    scan(part.repeat(Math.floor(40_000 / part.length)));
    namesIn(part.repeat(Math.floor(40_000 / part.length)));
    expect(performance.now() - from, part).toBeLessThan(1500);
  }
});
