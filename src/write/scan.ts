// Looks for keys and personal data in a file for the library, before it is saved.
// It says the line and the kind and never the value, so what it finds goes nowhere.
// It knows common forms, not all of them: an owner still reads each file.
export type Found = { line: number; kind: string };

const KEY = "a key or password";
/** Forms that only a key has. */
const KEYS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY|PuTTY-User-Key-File/, "a private key"],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/, "an AWS key"],
  [/(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20}|github_pat_\w{20})/, "a GitHub key"],
  [/(?<![A-Za-z0-9])xox[a-z]-[\w-]{10}|(?<![A-Za-z0-9])xapp-[\w-]{10}|hooks\.slack\.com\/services\/\w/, "a Slack key"],
  [/environment\.api\.powerplatform\.com(?::443)?\/\S{0,300}[?&]sig=\w/, "the address of a Teams workflow"],
  [/outlook\.(?:office365|office|live)\.com\/owa\/calendar\/\S{20,400}calendar\.(?:ics|html)/i, "the link of a published calendar"],
  [/(?<![A-Za-z0-9])(?:AIza[\w-]{30}|ya29\.[\w-]{10}|GOCSPX-[\w-]{10})/, "a Google key"],
  [/(?<![A-Za-z0-9])(?:[rsp]k_(?:live|test)_\w{10}|whsec_\w{10})/, "a Stripe key"],
  [/(?<![A-Za-z0-9])pat-[a-z]{2,3}\d-[\da-f-]{10}/i, "a HubSpot key"],
  [/(?<![A-Za-z0-9])3MVG[\w.]{20}/, "a Salesforce key"],
  [/(?<![A-Za-z0-9])grk_\w{10}/, "a Groundroot key"],
  [/(?<![A-Za-z0-9])(?:sk-[\w-]{16}|glpat-[\w-]{10}|npm_\w{20}|hf_\w{16}|shp(?:at|ss|ca)_\w{16}|lin_api_\w{10}|ntn_\w{20}|figd_[\w-]{10}|dop_v1_\w{10}|SG\.[\w-]{10,60}\.[\w-]{10})/, KEY],
  [/(?<![\w-])eyJ[\w-]{8,4000}\.eyJ[\w-]{8}/, "a sign-in token"],
];
/** "https://name:password@host", unless the password is only a stand-in. */
const IN_ADDRESS = /[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,100}:([^\s/@]{1,200})@/gi;
const NAMED = /(?:api[ _-]?key|secret(?:[ _-]?key)?|(?:access|auth|bearer|private)[ _-]?(?:key|token)|token|passw(?:or)?d|passphrase|pwd|authorization)["'`*]{0,3}\s{0,5}(?:[:=]|\bis\b)>?\s{0,5}["'`*]{0,3}\s{0,3}(?:(?:bearer|basic|token)\s{1,5})?([^\s"'`,;]{8,300})/gi;
const BEARER = /\bbearer\s{1,5}([\w.~+/-]{16,300})/gi;
const STAND_IN = /^(?:[<[{$%(]|your|my[_-]|the[_-]|x{3}|\*{3}|\.{3}|process\.env|os\.environ|env[.[(]|import\.meta|redacted|placeholder|changeme|example)/i;
const isMixed = (text: string) => /\d/.test(text) && /[a-z]/i.test(text);
/** Hex, or letters of both sizes and digits with no pattern to them. A long name in code repeats itself more. */
const LONG = /(?<![A-Za-z0-9_+=-])[A-Za-z0-9_+=-]{32,400}(?![A-Za-z0-9_+=-])/g;
function isRandom(text: string): boolean {
  if (/^[\da-f-]+$/i.test(text)) return isMixed(text);
  if (!/\d.*\d/.test(text) || !/[a-z]/.test(text) || !/[A-Z]/.test(text)) return false;
  const times = new Map<string, number>();
  for (const sign of text) times.set(sign, (times.get(sign) ?? 0) + 1);
  return [...times.values()].reduce((sum, n) => sum - (n / text.length) * Math.log2(n / text.length), 0) > 4;
}

const EMAIL = /(?<![\w.+-])([\w.+-]{1,64})@((?:[\p{L}\d-]{1,63}\.){1,5}\p{L}{2,24})(?![\p{L}\d])/giu;
/** Domains that nobody can own, the stand-ins people type, and "git@" in an address of a repository. */
const isMadeUp = (name: string, domain: string) => /(?:^|\.)(?:example(?:\.(?:com|org|net))?|test|invalid)$/i.test(domain) || name.toLowerCase() === "git"
  || (/^(?:you|your[._-]?(?:name|email)|name|first(?:name)?[._]?last(?:name)?|firstname|email|user)$/i.test(name) && /^(?:(?:your)?(?:company|domain)|email)\.com$/i.test(domain));
const PHONE = /(?<![\w.,/-])(?:\+\d(?:[\s().-]{0,2}\d){7,14}|(?:1[\s.-])?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4})(?![\w-]|[.,]\d)/g;
/** 555-0100 to 555-0199 are kept free for made-up numbers. */
const isFreeNumber = (digits: string) => /555\d?01\d\d$/.test(digits);
const CARD = /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-]|\.\d)/g;
const IBAN = /(?<![A-Z\d])[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?(?![A-Z\d])/g;
function isCard(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { const n = Number(digits.at(-1 - i)) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return sum % 10 === 0 && !/^(\d)\1+$/.test(digits);
}
function isIban(text: string): boolean {
  let rest = 0;
  for (const sign of text.slice(4) + text.slice(0, 4)) for (const digit of String(Number.parseInt(sign, 36))) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

/** Signs that a reader can't see, and an AI can: they can carry orders, or turn a line around. */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/u;
/** Harmless in a word or an emoji, but they could split a key. */
const JOINERS = /[\u00AD\u034F\u200C\u200D\uFE00-\uFE0F]/g;
const linesOf = (text: string): string[] => text.split("\n").map((line) => line.replace(JOINERS, "").normalize("NFKC"));
const any = (line: string, pattern: RegExp, test: (match: RegExpMatchArray) => boolean) => [...line.matchAll(pattern)].some(test);

function kindsIn(line: string): string[] {
  const keys = KEYS.filter(([pattern]) => pattern.test(line)).map(([, kind]) => kind);
  const real = ([, value]: RegExpMatchArray) => !STAND_IN.test(value!);
  const isKey = any(line, IN_ADDRESS, (match) => real(match) && !/^pass(?:word)?$/i.test(match[1]!)) || any(line, NAMED, (match) => real(match) && isMixed(match[1]!)) || any(line, BEARER, (match) => real(match) && isMixed(match[1]!));
  const digits = (match: RegExpMatchArray) => match[0].replace(/\D/g, "");
  return [
    ...keys, ...(keys.length === 0 && isKey ? [KEY] : []),
    ...(keys.length === 0 && !isKey && any(line, LONG, ([text]) => isRandom(text)) ? ["a long random text, which looks like a key"] : []),
    ...(any(line, EMAIL, ([, name, domain]) => !isMadeUp(name!, domain!)) ? ["an email address"] : []),
    ...(any(line, PHONE, (match) => !isFreeNumber(digits(match))) ? ["a phone number"] : []),
    ...(any(line, CARD, (match) => isCard(digits(match))) ? ["a card number"] : []),
    ...(/(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/.test(line) ? ["a social security number"] : []),
    ...(any(line, IBAN, ([text]) => isIban(text.replaceAll(" ", ""))) ? ["a bank account number"] : []),
  ];
}

export function scan(text: string): Found[] {
  const hidden = text.split("\n").map((line) => HIDDEN.test(line));
  return linesOf(text).flatMap((line, i) => [...(hidden[i] ? ["a hidden character"] : []), ...kindsIn(line)].map((kind) => ({ line: i + 1, kind })));
}

const WORD = /\p{L}[\p{L}\p{M}'’-]*/gu;
export type Named = { /** As it stands there. */ written: string; lines: number[] };
/** Two to four words in a row, where the first and the last start with a capital, as names do, and "Last, First". By their small letters. */
export function namesIn(text: string): Map<string, Named> {
  const found = new Map<string, Named>();
  const add = (written: string, line: number) => {
    const one = found.get(written.toLowerCase());
    if (!one) found.set(written.toLowerCase(), { written, lines: [line] });
    else if (one.lines.at(-1) !== line) one.lines.push(line);
  };
  for (const [i, line] of linesOf(text).entries()) {
    const words = [...line.matchAll(WORD)].map((match) => ({ word: match[0].replaceAll("’", "'").replace(/'s$|[-']+$/i, ""), from: match.index, to: match.index + match[0].length, big: /^\p{Lu}/u.test(match[0]) }));
    for (const [at, first] of words.entries()) {
      if (!first.big) continue;
      let written = first.word;
      for (const [n, next] of words.slice(at + 1, at + 4).entries()) {
        const between = line.slice(words[at + n]!.to, next.from);
        if (n === 0 && next.big && /^,\s+$/.test(between)) add(`${next.word} ${first.word}`, i + 1);
        if (!/^\.?\s+$/.test(between)) break;
        written += `${between[0] === "." ? "." : ""} ${next.word}`;
        if (next.big) add(written, i + 1);
        // Without the middle name.
        if (next.big && n > 0) add(`${first.word} ${next.word}`, i + 1);
      }
    }
  }
  return found;
}

/** The same text with a sign in place of each address, phone, card and bank number, for an AI that needs only the wording. */
export const hideContacts = (text: string): string => [EMAIL, PHONE, CARD, IBAN].reduce((left, pattern) => left.replace(pattern, "[contact detail]"), text);
