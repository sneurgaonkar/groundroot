// Reads the transcript files that recorders and people make. Everything in them
// is only text to us: nothing is run, followed or believed.
import { AppError } from "../core/errors.ts";
import { readDocx } from "./docx.ts";
import "./errors.ts";

export type Line = { speaker: string; email: string | null; startSecond: number | null; text: string };
export type Transcript = { lines: Line[]; /** What stands above the first speaker, such as a title. */ header: string; };

export const MAX_LINES = 20_000;
export const MAX_LETTERS = 2_000_000;
export const MAX_SPEAKERS = 100;
/** A speaker's short sentences in a row become one line up to this length, so that a line says something by itself. */
const LINE_LETTERS = 500;
/** A longer stretch without a break is cut at the end of a sentence. */
const LONGEST = 1_200;
const NAME_LETTERS = 100;

const EMAIL = /[^\s<>()[\],;:"@]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,5}/gi;
export const emailsIn = (text: string): string[] => [...new Set((text.slice(0, 20_000).match(EMAIL) ?? []).map((email) => email.toLowerCase()))].slice(0, 50);

const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
const NAME = String.raw`[\p{L}\p{N}][^:[\]<>|\t]{0,80}?(?:<[^<>\s]{3,120}>)?`;
const OPEN = String.raw`[[(]?`;
const CLOSE = String.raw`[\])]?`;
type Found = { name: string; time: string | null; rest: string };
const rule = (pattern: string, make: (match: string[]) => Found) => {
  const test = new RegExp(`^${pattern}$`, "u");
  return (line: string): Found | null => {
    const match = test.exec(line);
    const found = match && make(match);
    return found && isName(found.name, found.time !== null) ? found : null;
  };
};
/** Ways to write who speaks, the surest first. One file uses one of them all the way through. */
const STYLES = [
  // "[00:01:02] Maya Ortiz: Good morning" and "Maya Ortiz (0:05): Good morning"
  [rule(`${OPEN}(${TIME})${CLOSE}\\s*[-–]?\\s*(${NAME})\\s*:\\s*(.*)`, (m) => ({ time: m[1]!, name: m[2]!, rest: m[3]! })),
    rule(`(${NAME})\\s*[[(](${TIME})[\\])]\\s*:\\s*(.*)`, (m) => ({ time: m[2]!, name: m[1]!, rest: m[3]! }))],
  // "Maya Ortiz   0:05" on a line of its own, with the words below
  [rule(`(${NAME})\\s*[-–|,]?\\s*${OPEN}(${TIME})${CLOSE}`, (m) => ({ time: m[2]!, name: m[1]!, rest: "" })),
    rule(`${OPEN}(${TIME})${CLOSE}\\s*[-–|]?\\s*(${NAME})`, (m) => ({ time: m[1]!, name: m[2]!, rest: "" }))],
  // "Maya Ortiz: Good morning"
  [rule(`(${NAME})\\s*:(?:\\s+(.*))?`, (m) => ({ time: null, name: m[1]!, rest: m[2] ?? "" }))],
] as const;

/** A sentence that happens to end in a colon isn't a name. Next to a time, there is less doubt. */
function isName(name: string, timed: boolean): boolean {
  const bare = name.replace(EMAIL, "").replace(/[<>]/g, "").trim();
  if (!/\p{L}/u.test(name) || /[?!;…"“”]/u.test(bare)) return false;
  const words = bare.split(/\s+/);
  if (words.length > 7) return false;
  return timed || /^(?:speaker|customer|caller|agent|host|guest)\b/i.test(bare) || (!bare.includes(",") && !words.some((word) => /^\p{Ll}\p{L}{3}/u.test(word)));
}

function seconds(time: string | null): number | null {
  if (time === null) return null;
  const parts = time.replace(/[.,].*$/, "").split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

const flat = (text: string) => text.replace(/[\s\u200b-\u200f\u2028-\u202e\ufeff]+/gu, " ").replace(/[\p{Cc}]/gu, "").trim();
/** A name, apart from an email that stands next to it. */
function speakerOf(written: string): { speaker: string; email: string | null } {
  const email = emailsIn(written)[0] ?? null;
  const name = flat(written.replace(EMAIL, "").replace(/[<>]|\(\s*\)/g, "")).slice(0, NAME_LETTERS);
  // Without a name, the part before the @ stands for it. An email is never kept as text.
  return { speaker: name || email?.split("@")[0] || "", email };
}

/** Joins what one person says in a row, cuts what is too long, and refuses what is too much. */
export function tidyLines(raw: Iterable<Line>): Line[] {
  const lines: Line[] = [];
  const speakers = new Set<string>();
  let letters = 0;
  for (const { speaker: written, email, startSecond, text: words } of raw) {
    const text = flat(words);
    if (!text) continue;
    const { speaker, email: inName } = speakerOf(written);
    const who = { speaker: speaker || "Unknown speaker", email: email ?? inName };
    letters += text.length;
    speakers.add(who.speaker);
    const last = lines.at(-1);
    if (last?.speaker === who.speaker && last.email === who.email && last.text.length + text.length < LINE_LETTERS) last.text += ` ${text}`;
    else for (const part of cut(text)) lines.push({ ...who, startSecond, text: part });
    if (lines.length > MAX_LINES || letters > MAX_LETTERS || speakers.size > MAX_SPEAKERS) throw new AppError("call_file_large");
  }
  return lines;
}

function* cut(text: string): Generator<string> {
  let at = 0;
  while (text.length - at > LONGEST) {
    const piece = text.slice(at, at + LONGEST);
    const end = Math.max(piece.lastIndexOf(". "), piece.lastIndexOf("? "), piece.lastIndexOf("! "));
    const size = end > LINE_LETTERS ? end + 1 : piece.lastIndexOf(" ") > LINE_LETTERS ? piece.lastIndexOf(" ") : LONGEST;
    yield text.slice(at, at + size).trim();
    at += size;
  }
  yield text.slice(at).trim();
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", lrm: "", rlm: "" };
export const decodeEntities = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name) return entities[name.toLowerCase()] ?? whole;
  const code = decimal ? Number(decimal) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : "";
});

/** The line above the words in .sbv, the captions of YouTube: 0:00:01.000,0:00:04.500 */
const SBV_TIMES = new RegExp(`^\\s*${TIME},${TIME}\\s*$`);
/** .vtt, .srt and .sbv: blocks with a time, and the words under it. https://www.w3.org/TR/webvtt1/ */
function* cues(text: string, kind: "vtt" | "srt" | "sbv", known: readonly string[] | null = null): Generator<Line> {
  let current: { speaker: string; email: string | null } | null = null;
  const plain = STYLES[2][0]!;
  for (const block of (kind === "sbv" ? text.trim() : text).split(/\n{2,}/)) {
    const rows = block.split("\n");
    // In .sbv every block starts with its time and nothing else is allowed. A block without one is refused, so that its words are never dropped in silence.
    if (kind === "sbv" && !SBV_TIMES.test(rows[0]!)) throw new AppError("call_file_unreadable");
    const at = kind === "sbv" ? 0 : rows.findIndex((row) => row.includes("-->"));
    if (at < 0 || /^(?:NOTE|STYLE|REGION)\b/.test(rows[0]!)) continue;
    if (known) current = null;
    const startSecond = seconds(new RegExp(`^\\s*(${TIME})`).exec(rows[at]!)?.[1] ?? null);
    for (const row of rows.slice(at + 1)) {
      // One row can hold several voices: <v Maya Ortiz>Good morning.</v>
      for (const part of row.split(/(?=<v[.\s])/)) {
        const voice = /^<v(?:\.[^\s>.]{1,60})*\s+([^>]{1,200})>/.exec(part);
        const words = decodeEntities(part.slice(voice?.[0].length ?? 0).replace(/<[^<>]{0,200}>/g, ""));
        const name = voice ? undefined : known?.find((one) => flat(words).startsWith(`${one}:`));
        const named = voice ? null : name ? { name } : plain(flat(words).slice(0, 2_000));
        if (voice) current = speakerOf(decodeEntities(voice[1]!));
        else if (named) current = speakerOf(named.name);
        const said = named ? flat(words).slice(flat(words).indexOf(":") + 1) : words;
        if (flat(said)) yield { ...(current ?? { speaker: "", email: null }), startSecond, text: said };
      }
    }
  }
}

function fromText(text: string): Transcript {
  const rows = text.split("\n").map((row) => row.replace(/\s+/g, " ").trim());
  // Only the start of a row can name a speaker.
  const heads = rows.map((row) => row.slice(0, 2_000));
  const read = (style: (typeof STYLES)[number], row: string) => { for (const one of style) { const found = one(row); if (found) return found; } return null; };
  const counts = STYLES.map((style) => heads.reduce((n, row) => n + (row && read(style, row) ? 1 : 0), 0));
  const style = STYLES[counts.findIndex((n) => n >= 2)] ?? STYLES[counts.findIndex((n) => n > 0)];
  if (!style) throw new AppError("call_no_speakers");
  const lines: Line[] = [];
  const header: string[] = [];
  let current: Omit<Line, "text"> | null = null;
  rows.forEach((row, i) => {
    if (!row) return;
    const found = read(style, heads[i]!);
    if (found) {
      current = { ...speakerOf(found.name), startSecond: seconds(found.time) };
      const rest = found.rest + row.slice(heads[i]!.length);
      if (rest) lines.push({ ...current, text: rest });
    } else if (current) lines.push({ ...current, text: row });
    else if (header.length < 30) header.push(heads[i]!.slice(0, 300));
  });
  return { lines, header: header.join("\n") };
}

/** Recorders write UTF-8. Older programs on Windows write UTF-16 or its own Western letters. */
function decode(file: Uint8Array): string {
  if (file[0] === 0xff && file[1] === 0xfe) return new TextDecoder("utf-16le").decode(file);
  if (file[0] === 0xfe && file[1] === 0xff) return new TextDecoder("utf-16be").decode(file);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(file);
  } catch {
    return new TextDecoder("windows-1252").decode(file);
  }
}

export async function readTranscript(name: string, file: Uint8Array<ArrayBuffer>): Promise<Transcript> {
  const kind = /\.([a-z0-9]{1,5})$/i.exec(name.trim())?.[1]?.toLowerCase();
  if (!kind || !["txt", "vtt", "srt", "sbv", "docx"].includes(kind)) throw new AppError(kind === "docm" ? "call_file_macros" : "call_file_kind");
  const text = kind === "docx" ? await readDocx(file) : decode(file);
  // A picture or a program with the wrong name.
  if (text.includes("\0") || text.startsWith("%PDF-") || (kind !== "docx" && text.startsWith("PK\u0003"))) throw new AppError("call_file_unreadable");
  const rows = text.replace(/\r\n?/g, "\n").replace(/^\ufeff/, "");
  if (kind === "vtt" && !/^WEBVTT\b/.test(rows)) throw new AppError("call_file_unreadable");
  const read = kind === "vtt" || kind === "srt" || kind === "sbv" ? { lines: [...cues(rows, kind)], header: "" } : fromText(rows);
  if (read.lines.length === 0) throw new AppError(kind === "txt" || kind === "docx" ? "call_no_speakers" : "call_file_unreadable");
  if (!read.lines.some(({ speaker }) => speaker)) throw new AppError("call_no_speakers");
  return { ...read, lines: tidyLines(read.lines) };
}

/**
 * The transcript that a recorder sends as .vtt. It names the speaker in every block, so a block without a name isn't
 * counted as the last speaker's. `names` are the people who were there, whose names can be written in any way.
 */
export function spokenLines(text: string, names: readonly string[]): Line[] {
  const rows = text.replace(/\r\n?/g, "\n").replace(/^\ufeff/, "");
  return /^WEBVTT\b/.test(rows) ? [...cues(rows, "vtt", names.map(flat).filter(Boolean).toSorted((a, b) => b.length - a.length))] : [];
}

/** From the first to the last time in it. null when there are none. */
export function minutesOf(lines: readonly Pick<Line, "startSecond">[]): number | null {
  const last = lines.reduce((most, { startSecond }) => Math.max(most, startSecond ?? 0), 0);
  return last > 0 && last < 86_400 ? Math.max(1, Math.round(last / 60)) : null;
}

/** A day written so that it can't be misread: 2027-03-01, 2027_03_01 or 20270301. "3/1" could be two days, so it is left to the person. */
export function dayIn(text: string): string | null {
  const match = /(?<!\d)(20\d\d)([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/.exec(text);
  if (!match) return null;
  const day = `${match[1]}-${match[3]}-${match[4]}`;
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day) ? day : null;
}
