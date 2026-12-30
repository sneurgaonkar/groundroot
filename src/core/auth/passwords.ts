// Refuses passwords that a guesser tries first: well-known ones, keyboard runs,
// repeats, and the person's or the workspace's own name with a year behind it.
// Length alone lets all of these through. It isn't a list of leaked passwords.
import { AppError } from "../errors.ts";

const RUNS = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1qaz2wsx3edc4rfv5tgb6yhn7ujm"].flatMap((run) => [run, [...run].reverse().join("")]);
const COMMON = (
  "groundroot password passwort passord pass welcome letmein iloveyou loveyou changeme trustno administrator admin login secret master default temporary temp testing test user guest root access " +
  "hello whatever freedom computer internet google company marketing sales office business football baseball basketball soccer hockey dragon monkey shadow sunshine princess superman batman starwars pokemon " +
  "michael jordan jennifer michelle charlie daniel thomas robert ashley jessica nicole hunter ginger pepper cheese cookie chocolate flower killer mustang corvette ferrari liverpool arsenal chelsea " +
  "spring summer autumn winter january february march april june july august september october november december monday friday sunday"
).split(" ");
const LOOKS_LIKE: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/** `about` is what a stranger could know: names, emails, the workspace's name. */
export function isEasyPassword(password: string, about: string[]): boolean {
  const typed = password.normalize("NFKC").toLowerCase();
  // One short piece over and over.
  if (/^(.{1,6})\1+.{0,3}$/u.test(typed)) return true;
  const own = about.flatMap((text) => text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((word) => word.length >= 3);
  const words = [...new Set([...own, ...COMMON])].sort((a, b) => b.length - a.length);

  // Take out everything a guesser would try, also as "p@ssw0rd". What is left has to be worth something by itself.
  const plain = withoutRuns(typed);
  let read = [...plain].map((sign) => LOOKS_LIKE[sign] ?? sign).join("");
  let left = plain;
  for (const word of words) {
    left = left.replaceAll(word, (found) => " ".repeat(found.length));
    for (let at = read.indexOf(word); at >= 0; at = read.indexOf(word)) {
      const gap = " ".repeat(word.length);
      read = read.slice(0, at) + gap + read.slice(at + word.length);
      left = left.slice(0, at) + gap + left.slice(at + word.length);
    }
  }
  return left !== typed && worth(left) < 4;
}

const worth = (text: string) => text.replace(/(19|20)\d\d/g, "").replace(/[^\p{L}\p{N}]/gu, "").replace(/^\d{1,4}|\d{1,4}$/g, "").length;

function withoutRuns(text: string): string {
  let out = "";
  for (let i = 0; i < text.length;) {
    let length = 0;
    for (const run of RUNS) for (let n = 4; i + n <= text.length && run.includes(text.slice(i, i + n)); n++) length = Math.max(length, n);
    out += length ? " ".repeat(length) : text[i];
    i += length || 1;
  }
  return out;
}

export function refuseEasyPassword(password: string, field: string, about: string[]): void {
  if (isEasyPassword(password, about)) throw new AppError("bad_input", { [field]: "That's one of the first things a guesser tries. Use a few random words that have nothing to do with you or your company." });
}
