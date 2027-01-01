// Files someone adds for the Brain to read: help articles, a deck, an export of
// a wiki. Only their text is kept, encrypted, and only until it was read.
import { z } from "zod";
import { connection } from "../ai/limit.ts";
import { readHtml } from "../brain/website.ts";
import { cleanText } from "../brain/values.ts";
import { isZip, readZip } from "../brain/zip.ts";
import { decryptBytes, encryptBytes } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Text } from "./pages.ts";

defineErrors({
  learn_file_kind: { status: 400, what: "We can't read this kind of file.", next: "Use a PDF, Word, PowerPoint, text, Markdown or web page file, or a .zip of text, Markdown and web page files." },
  learn_file_zip: { status: 400, what: "There is nothing in this .zip that we can read.", next: "From a .zip we read text, Markdown and web pages. Take out PDF, Word and PowerPoint files and add each on its own." },
  learn_file_empty: { status: 400, what: "There is no text in this file.", next: "If it holds pictures of pages, such as a scan, save it as a PDF with text and try again." },
  learn_file_gone: { status: 409, what: "A file you added isn't here any more.", next: "Take it out of the list and add it again." },
});

const FOLDER = "learn/";
const DAY = 86_400_000;
const PIECE = 9_000;
/** About 150 pages of a book. */
const MOST_LETTERS = 400_000;
const WORKED_OUT = /\.(?:pdf|docx|pptx|odt)$/i, PLAIN = /\.(?:md|markdown|txt)$/i, PAGE = /\.html?$/i;
/** Worth a word when they are left out of a .zip. Pictures aren't. */
const HOLDS_TEXT = /\.(?:pdf|docx?|pptx?|xlsx?|odt|csv|rtf|zip)$/i;
const JUNK = /(^|\/)(__MACOSX\/|\.)/;

const kept = z.object({ name: z.string(), /** Too long: the rest was left out. */ cut: z.boolean(), /** Files in a .zip that we couldn't read. */ skipped: z.number(), texts: z.array(z.object({ ref: z.string(), title: z.string().nullable(), text: z.string() })) });

/** A long text in pieces that end at the end of a paragraph, so that a sentence is never cut in two. */
export function pieces(ref: string, text: string): Text[] {
  const out: Text[] = [];
  for (let rest = cleanText(text); rest !== "";) {
    if (rest.length <= PIECE) { out.push({ ref, title: ref, text: rest }); break; }
    const at = Math.max(rest.lastIndexOf("\n", PIECE), rest.lastIndexOf(". ", PIECE) + 1);
    const cut = at > PIECE / 2 ? at : PIECE;
    out.push({ ref, title: ref, text: rest.slice(0, cut).trim() });
    rest = rest.slice(cut).trim();
  }
  return out;
}

async function textIn(env: Env, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (PLAIN.test(name)) return new TextDecoder().decode(bytes);
  if (PAGE.test(name)) return (await readHtml(bytes, MOST_LETTERS)).text;
  const ai = connection(env);
  if (!ai) throw new AppError("ai_off");
  // Cloudflare turns it into text. Pictures in it would go to an AI model, so they are left out.
  const done = await ai.toMarkdown({ name, blob: new Blob([bytes]) }, { conversionOptions: { pdf: { images: { convert: false } }, docx: { images: { convert: false } } } } as ConversionRequestOptions).catch(() => null);
  if (!done || done.format === "error") throw new AppError("import_unreadable");
  return done.data;
}

export async function keepFile(env: Env, name: string, bytes: Uint8Array<ArrayBuffer>, now: Date): Promise<{ id: string; name: string; texts: number; cut: boolean }> {
  const short = name.split(/[/\\]/).at(-1)!.slice(-200);
  const packed = /\.zip$/i.test(short) && isZip(bytes);
  if (!packed && ![WORKED_OUT, PLAIN, PAGE].some((kind) => kind.test(short))) throw new AppError("learn_file_kind");
  const found = packed
    ? (await readZip(bytes, { wanted: (path) => !JUNK.test(path) && (PLAIN.test(path) || PAGE.test(path)) })).filter(({ path }) => !JUNK.test(path))
    : [{ path: short, text: await textIn(env, short, bytes) }];
  const files = found.flatMap(({ path, text }) => (text === null ? [] : [{ path, text }]));
  // No text means another kind of file, or one that is too large.
  const skipped = found.filter(({ path, text }) => text === null && [HOLDS_TEXT, PLAIN, PAGE].some((kind) => kind.test(path))).length;
  const texts: Text[] = [];
  let letters = 0, cut = false;
  for (const { path, text } of files) {
    const plain = packed && PAGE.test(path) ? (await readHtml(new TextEncoder().encode(text), MOST_LETTERS)).text : text;
    for (const piece of pieces(packed ? `${short}: ${path.split("/").at(-1)!}` : short, plain)) {
      if (letters + piece.text.length > MOST_LETTERS) { cut = true; break; }
      letters += piece.text.length;
      texts.push(piece);
    }
  }
  if (texts.length === 0) throw new AppError(skipped > 0 ? "learn_file_zip" : "learn_file_empty");
  await dropOldFiles(env, now);
  const id = newId();
  await env.FILES.put(FOLDER + id, await encryptBytes(env.ENCRYPTION_SECRET, FOLDER + id, new TextEncoder().encode(JSON.stringify({ name: short, cut, skipped, texts }))));
  return { id, name: short, texts: texts.length, cut };
}

export async function openFile(env: Env, id: string): Promise<z.output<typeof kept>> {
  const file = await env.FILES.get(FOLDER + id);
  if (!file) throw new AppError("learn_file_gone");
  return kept.parse(JSON.parse(new TextDecoder().decode(await decryptBytes(env.ENCRYPTION_SECRET, FOLDER + id, new Uint8Array(await file.arrayBuffer())))));
}
export const dropFiles = (env: Env, ids: readonly string[]): Promise<void> => (ids.length === 0 ? Promise.resolve() : env.FILES.delete(ids.map((id) => FOLDER + id)));
/** Of someone who added a file and then closed the page, or of a run that died. */
export async function dropOldFiles(env: Env, now: Date): Promise<void> {
  const { objects } = await env.FILES.list({ prefix: FOLDER });
  const old = objects.filter(({ uploaded }) => now.getTime() - uploaded.getTime() > DAY).map(({ key }) => key);
  if (old.length > 0) await env.FILES.delete(old);
}
