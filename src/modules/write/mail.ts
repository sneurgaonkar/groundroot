// A finished draft on its way into the person's own mail program. This file
// only makes a link that opens an empty mail with a subject and a text. The
// person adds the address and presses Send there. Nothing in Groundroot can.
import { cleaned, toPlain } from "./copy.ts";

/** Some mail programs, above all on Windows, cut a link off after about 2,000 characters, without a word. */
export const MOST_LINK = 1_900;
/** Even in a script where each letter takes nine characters in a link, a subject of this length fits. */
const MOST_SUBJECT = 200;

export type Mail = { subject: string; text: string };
/** What someone can pick from: the subject lines in the draft, and its parts. */
export type Choices = { subjects: string[]; parts: { name: string; text: string }[] };
/** A place in the lists above. Without a part, it is the whole draft. */
export type Pick = { subject: number | null; part: number | null };

const sections = (text: string) => cleaned(text).split(/^(?=## )/m).flatMap((section) => {
  const [, name = "The start", body = ""] = /^(?:## +(.*)(?:\n|$))?([\s\S]*)$/.exec(section)!;
  return body.trim() === "" ? [] : [{ name: toPlain(name), body: body.trim(), section: section.trim() }];
});
const split = (text: string) => {
  const all = sections(text), isSubject = ({ name }: { name: string }) => /^subject\b/i.test(name);
  const rest = all.filter((one) => !isSubject(one));
  return rest.length === 0 ? { heads: [], rest: all } : { heads: all.filter(isSubject), rest };
};

export function choicesIn(text: string): Choices {
  const { heads, rest } = split(text);
  return {
    subjects: heads.flatMap(({ body }) => toPlain(body).split("\n")).map((line) => line.replace(/^(?:-|\d+\.) +/, "").trim()).filter((line) => line !== "" && line.length <= MOST_SUBJECT),
    parts: rest.map(({ name, body }) => ({ name, text: toPlain(body) })),
  };
}
/** An email opens with its first subject and its first part. Any other draft opens whole. */
export const firstPick = ({ subjects }: Choices): Pick => (subjects.length > 0 ? { subject: 0, part: 0 } : { subject: null, part: null });

/** null when the draft has no such subject or part. */
export function mailFrom(text: string, pick: Pick): Mail | null {
  const { subjects, parts } = choicesIn(text);
  const subject = pick.subject === null ? "" : subjects[pick.subject];
  const words = pick.part === null ? toPlain(split(text).rest.map((one) => one.section).join("\n\n")) : parts[pick.part]?.text;
  return subject === undefined || !words ? null : { subject, text: words };
}

/** Half of a broken sign can't stand in a link. */
const inLink = (text: string) => encodeURIComponent(text.replace(/\p{Surrogate}/gu, "\uFFFD").replace(/\r?\n/g, "\r\n"));
/**
 * The link names no address, ever. Every sign that could start another field,
 * such as "&bcc=", is written so that it stays part of the words. When the text
 * doesn't fit, the link leaves it out whole, and `whole` is false.
 */
export function mailLink({ subject, text }: Mail): { href: string; whole: boolean } {
  const start = `mailto:?subject=${inLink(subject)}`, full = `${start}&body=${inLink(text)}`;
  return full.length <= MOST_LINK ? { href: full, whole: true } : { href: start, whole: false };
}
