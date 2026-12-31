import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { cleanColumn, cleaner, mayHold } from "./clean.ts";

const LINE = "Honestly, we lost two days a week to the old spreadsheet.";
const clean = cleaner({ names: ["Odalys María Vantrell"], emails: ["odalys@vantrell.example"], said: [LINE, "Not this quarter.", "Yes.", "We only plan the night shift."] });

test.each([
  ["Intro with Odalys Vantrell", "Intro with [removed]"],
  ["ODALYS  MARÍA VANTRELL called", "[removed] called"],
  ["Odalys Mari\u0301a Vantrell", "[removed]"],
  ["Vantrell, Odalys: renewal", "[removed]: renewal"],
  ["see odalys-vantrell and odalys.vantrell@home.example", "see [removed] and [removed]@home.example"],
  ["Ask Odalys@Vantrell.example.", "Ask [removed]."],
])("takes a person out of %j", (text, wanted) => {
  expect(clean.text(text)).toEqual({ value: wanted, named: true, quoted: false });
});

test.each(["Odalys said hi", "Odalys Vantrelli", "Modalys Vantrell", "x-odalys@vantrell.example", "odalys@vantrell.example.org", "We lost two days", "Yes."])("leaves %j alone", (text) => {
  expect(clean.text(text)).toEqual({ value: text, named: false, quoted: false });
});

test("takes out words copied from what they said, however the copy was cut or typed", () => {
  expect(clean.text(`One clinic: “…we lost TWO days a week to the old spreadsheet” (May).`)).toEqual({ value: "One clinic: “…[removed]” (May).", named: false, quoted: true });
  expect(clean.text("Not this quarter!")).toEqual({ value: "[removed]", named: false, quoted: true });
  expect(clean.text("Not this quarter, but the next one looks good")).toMatchObject({ quoted: false });
});

test("a turn of phrase that others use too stays, and a whole short line inside a text goes", () => {
  expect(clean.text("They lost two days a week to paperwork, honestly.")).toMatchObject({ quoted: false });
  expect(clean.text('She wrote: "We only plan the night shift", and left.').value).toBe('She wrote: "[removed]", and left.');
});

test("goes through JSON without breaking it, and leaves other text as it was", () => {
  const body = { question: "What did Odalys Vantrell say?", lines: [[{ kind: "quote", text: LINE }, { n: 3, ok: true, none: null }]] };
  const { value, named, quoted } = cleanColumn(clean, JSON.stringify(body));
  expect(JSON.parse(value)).toEqual({ question: "What did [removed] say?", lines: [[{ kind: "quote", text: "[removed]." }, { n: 3, ok: true, none: null }]] });
  expect([named, quoted]).toEqual([true, true]);
  expect(cleanColumn(clean, "[Odalys Vantrell] on pricing").value).toBe("[[removed]] on pricing");
  expect(cleanColumn(clean, '{"a" :1}').value).toBe('{"a" :1}');
  const when = new Date(0);
  expect(clean.json({ when }).value.when).toBe(when);
});

test("one word is not a name we can look for", () => {
  expect(cleaner({ names: ["Odalys", ""] }).text("Odalys").named).toBe(false);
  expect(mayHold(["Odalys"], [], 1)).toMatchObject({ values: [] });
  expect(mayHold(["Odalys"], [], 1).where("x")).toBe("0");
});

test("the database finds every row that may hold them, also with other letters than a to z", async () => {
  const names = ["Zoë Ångström", "山田 太郎"];
  const { where, values } = mayHold(names, ["zoe@one.example"], 1);
  const texts = ["zoë ångström", "ZOË ÅNGSTRÖM", "Zoe\u0308 A\u030angstro\u0308m", "Angström, Zoë", "山田 太郎", "ZOE@ONE.EXAMPLE", "Zoology"];
  const found = await env.DB.batch<{ hit: number }>(texts.map((text) => env.DB.prepare(`SELECT ${where(`?${values.length + 1}`)} AS hit`).bind(...values, text)));
  expect(found.map(({ results }) => results[0]!.hit)).toEqual([1, 1, 1, 1, 1, 1, 0]);
  const both = cleaner({ names, emails: ["zoe@one.example"] });
  expect(texts.map((text) => both.text(text).named)).toEqual([true, true, true, false, true, true, false]);

  // Without a name to go by, only the address counts, in any letters and anywhere in the text.
  const byEmail = mayHold([], ["zoe@one.example"], 1);
  const lines = ["Write to Zoe@One.example, please", "zoe at one.example", "zoe@two.example", null];
  const hits = await env.DB.batch<{ hit: number | null }>(lines.map((text) => env.DB.prepare(`SELECT ${byEmail.where(`?${byEmail.values.length + 1}`)} AS hit`).bind(...byEmail.values, text)));
  expect(hits.map(({ results }) => Boolean(results[0]!.hit))).toEqual([true, false, false, false]);

  // The quick way to look stops at a zero byte, and takes no more than 50 bytes.
  const long = `Vantrell${"o".repeat(60)}`;
  const byName = mayHold(["Odalys Vantrell", `Odalys ${long}`], ["odalys@vantrell.example"], 1);
  const odd = ["note\0 by ODALYS VANTRELL", "é, then odalys vantrell", "note\0 odalys@VANTRELL.example", `odalys ${long}`, "note\0 by odalys", "100% odalys_vantrel"];
  const places = await env.DB.batch<{ hit: number | null }>(odd.map((text) => env.DB.prepare(`SELECT ${byName.where(`?${byName.values.length + 1}`)} AS hit`).bind(...byName.values, text)));
  expect(places.map(({ results }) => Boolean(results[0]!.hit))).toEqual([true, true, true, true, false, false]);
});

test("finds a copy wherever it starts, in lines of any length and next to words they use too", () => {
  const lines = ["Zebra finches sing at dawn here", "Our shift leads swap mornings by hand on paper every week", "Payroll runs late when hours don't match the rota"];
  const { text } = cleaner({ said: lines });
  for (const line of lines) {
    const words = line.split(" ");
    for (let from = 0; from + Math.min(8, words.length) <= words.length; from++) {
      const copy = words.slice(from, from + 8).join(" ");
      // Words of their own just before and after the copy must neither hide it nor go with it.
      for (let before = 0; before < 20; before++) for (const filler of ["other", "Late,"]) {
        const lead = `${filler} `.repeat(before);
        expect(text(`${lead}${copy.toUpperCase()}. Unseen it is`).value).toBe(`${lead}[removed]. Unseen it is`);
      }
    }
  }
  expect(text("Our shift leads swap mornings by pen, on foot").quoted).toBe(false);
  // Other letters, and another way to type an apostrophe.
  const other = cleaner({ said: ["Änderungen am Dienstplan können wir nicht jeden Tag prüfen", "We can't tell who's on until it's far too late", "Genau so war’s"] });
  for (const copy of ["ÄNDERUNGEN am Dienstplan können wir nicht jeden Tag", "We can’t tell who’s on until it’s far", "can't tell—who's on… until it's far too"]) expect(other.text(`Then: “${copy}”.`).quoted).toBe(true);
  expect(other.text("genau SO war's!").value).toBe("[removed]");
});
