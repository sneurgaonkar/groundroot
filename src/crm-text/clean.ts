// From what a CRM holds to plain text: no tags, no hidden parts, and of an
// email only what this one says, without the emails it answers and without the
// signature. It goes through a text once, so a text made to be slow isn't.
import type { TextKind } from "../connectors/types.ts";
import { decodeEntities } from "../calls/transcript.ts";

/** A CRM takes far more, but nobody writes it by hand. */
const MOST_READ = 200_000;
export const MOST_KEPT = 4_000;

const BLOCKS = new Set("p div br li ul ol tr table h1 h2 h3 h4 h5 h6 hr section article header footer blockquote pre dd dt".split(" "));
/** What stands in these is never something someone wrote. */
const NOT_TEXT = new Set(["script", "style", "head", "title", "noscript", "template", "svg", "textarea", "iframe", "object"]);
const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "wbr", "area", "base", "col", "embed", "source", "track"]);
const HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?!\.?\d)|\shidden(?=[\s=/>]|$)/i;
/** The older email, or the signature, in an element of its own. */
const QUOTED = /gmail_quote|gmail_signature|yahoo_quoted|protonmail_quote|moz-cite-prefix|moz-signature|zmail_extra|OutlookMessageHeader/i;
/** From here on, everything is the older email. */
const REST_IS_QUOTED = /divRplyFwdMsg|appendonsend/i;

function withoutTags(html: string, email: boolean): string {
  const out: string[] = [];
  /** Inside an element that is left out: its name, and how many of that name are open. */
  let skipping: { name: string; open: number } | null = null;
  for (let at = 0; at < html.length;) {
    const from = html.indexOf("<", at);
    if (!skipping) out.push(html.slice(at, from < 0 ? undefined : from));
    if (from < 0) break;
    if (html.startsWith("<!--", from)) {
      const end = html.indexOf("-->", from + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const name = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(from, from + 24));
    if (!name && !/^<[!?]/.test(html.slice(from, from + 2))) { // a "<" that somebody typed
      if (!skipping) out.push("<");
      at = from + 1;
      continue;
    }
    const end = html.indexOf(">", from);
    if (end < 0) break;
    at = end + 1;
    if (!name) continue;
    const [closes, tag, about] = [name[1] === "/", name[2]!.toLowerCase(), html.slice(from, end)];
    const alone = VOID.has(tag) || about.endsWith("/");
    if (skipping) {
      if (tag === skipping.name && !alone) skipping.open += closes ? -1 : 1;
      if (skipping.open === 0) { skipping = null; out.push("\n"); }
      continue;
    }
    if (!closes && email && REST_IS_QUOTED.test(about)) break;
    if (!closes && !alone && (NOT_TEXT.has(tag) || HIDDEN.test(about) || (email && (tag === "blockquote" || QUOTED.test(about))))) skipping = { name: tag, open: 1 };
    else out.push(BLOCKS.has(tag) ? "\n" : tag === "td" || tag === "th" ? " " : "");
  }
  return out.join("");
}

const LONG_NAMES: Record<string, string> = { rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…", bull: "-", middot: "-", euro: "€", pound: "£", copy: "©", trade: "™", ensp: " ", emsp: " ", zwnj: "", shy: "" };

/** "On Monday, Bram wrote:" in the languages that email programs mostly speak. */
const ANSWERS = /^(?:On\s.{4,300}\swrote|Am\s.{4,300}\sschrieb.{0,150}|Le\s.{4,300}\sa écrit|El\s.{4,300}\sescribió|Il\s.{4,300}\sha scritto|Op\s.{4,300}\sschreef.{0,150}|Em\s.{4,300}\sescreveu)\s*:$/iu;
const DIVIDER = /^(?:[-_*]{2,}\s*(?:original|forwarded|ursprüngliche|message d'origine|mensaje original).{0,60}|_{10,}|begin forwarded message:?)$/iu;
const HEAD = /^\*?(?:From|Von|De|Da|Van)\s*:/iu;
const HEAD_NEXT = /^\*?(?:Sent|Date|To|Subject|Cc|Gesendet|Datum|An|Betreff|Envoyé|À|Objet|Enviado|Para|Asunto|Inviato|Verzonden|Aan|Onderwerp)\s*:/iu;
const SIGNATURE = /^(?:--|—|sent from (?:my|mail for)\b.{0,60}|get outlook for\b.{0,60}|sent via\b.{0,60}|von meinem .{1,40} gesendet)$/iu;
const LEGAL = /^\W{0,5}(?:confidentiality|disclaimer|this (?:e-?mail|message|communication)\b.{0,200}\b(?:confidential|intended|privileged))/iu;
const SIGN_OFF = /^(?:(?:all the |all my )?best|(?:(?:kind|best|warm|warmest|many) )?(?:regards|wishes)|(?:many )?thanks(?: (?:again|so much|a lot))?|thank you|cheers|sincerely|yours (?:truly|sincerely|faithfully)|talk soon|mit freundlichen grüßen|viele grüße|cordialement|saludos)[\s,.!-]*$/iu;
/** A name, a title, a company, two numbers and an address. More than that after "Thanks," is still the email. */
const SIGNATURE_LINES = 8;

function ownPart(lines: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, 600);
    // A long "On ... wrote:" is often broken into two or three lines.
    const broken = [line, `${line} ${lines[i + 1] ?? ""}`, `${line} ${lines[i + 1] ?? ""} ${lines[i + 2] ?? ""}`];
    if (broken.some((one) => ANSWERS.test(one)) || DIVIDER.test(line) || SIGNATURE.test(line) || LEGAL.test(line)) break;
    if (HEAD.test(line) && lines.slice(i + 1, i + 5).some((next) => HEAD_NEXT.test(next))) break;
    if (!line.startsWith(">")) kept.push(lines[i]!);
  }
  const off = kept.findLastIndex((line) => SIGN_OFF.test(line));
  return off > 0 && kept.length - off - 1 <= SIGNATURE_LINES ? kept.slice(0, off) : kept;
}

/** What someone wrote, line by line, in at most 4,000 characters. null if nothing is left. */
export function cleanText(raw: string, { kind, html }: { kind: TextKind; html: boolean }): string | null {
  const cut = raw.slice(0, MOST_READ);
  const text = html ? decodeEntities(withoutTags(cut, kind === "email").replace(/&([a-z]{3,6});/gi, (whole, name: string) => LONG_NAMES[name.toLowerCase()] ?? whole)) : cut;
  // Characters nobody can see could hide something, split a word, or stand for something in src/ai/verify.ts.
  const seen = text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\p{Cf}\p{Co}\p{Cs}\p{Cn}]|(?![\n\t])\p{Cc}/gu, "");
  const lines = seen.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line !== "");
  const whole = (kind === "email" ? ownPart(lines) : lines).join("\n");
  if (whole.length <= MOST_KEPT) return whole || null;
  const part = whole.slice(0, MOST_KEPT);
  return part.slice(0, Math.max(part.lastIndexOf(" "), part.lastIndexOf("\n"), MOST_KEPT - 200)).trimEnd();
}
