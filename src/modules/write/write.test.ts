import { expect, test } from "vitest";
import { place, toHtml, toPlain, without } from "./copy.ts";

test("a copied draft keeps its headings, lists and bold words, and nothing in it becomes a tag", () => {
  const text = "## A <b>title</b>\n\nOne **bold** \"word\" & more.\n\n1. First\n2. Second\n\n- <img src=x onerror=alert(1)>";
  expect(toHtml(text)).toBe('<h2>A &lt;b&gt;title&lt;/b&gt;</h2>\n<p>One <strong>bold</strong> &quot;word&quot; &amp; more.</p>\n<ol><li>First</li><li>Second</li></ol>\n<ul><li>&lt;img src=x onerror=alert(1)&gt;</li></ul>');
  expect(toHtml("[Click](javascript:alert(1))")).not.toContain("href");
  expect(toPlain("## A title\n\nOne **bold** word.\n\n1. First\n2. Second")).toBe("A title\n\nOne bold word.\n\n1. First\n2. Second");
});

test("claims are found again in changed text, in order, and one that was edited has no place", () => {
  const claims = [{ text: "Same." }, { text: "Gone." }, { text: "Same." }];
  expect(place("New. Same. Edited. Same.", claims).map(({ start, end }) => [start, end])).toEqual([[5, 10], [19, 24]]);
});

test("a deleted sentence takes its space, and its bullet, along", () => {
  const cut = (text: string, part: string) => without(text, text.indexOf(part), text.indexOf(part) + part.length);
  expect(cut("One. Two. Three.", "Two.")).toBe("One. Three.");
  expect(cut("One. Two.", "One.")).toBe("Two.");
  expect(cut("- One.\n- Two.\n- Three.", "Two.")).toBe("- One.\n- Three.");
  expect(cut("- One. Two.\n- Three.", "One.")).toBe("- Two.\n- Three.");
  expect(cut("First.\n\nMiddle.\n\nLast.", "Middle.")).toBe("First.\n\nLast.");
  expect(cut("Middle.\n\nLast.", "Middle.")).toBe("Last.");
});
