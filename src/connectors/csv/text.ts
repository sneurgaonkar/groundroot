// Turns the bytes of an upload into plain text, a piece at a time, so that a
// large file never sits in memory whole. Line breaks all become \n.
import { AppError } from "../../core/errors.ts";

export const MAX_BYTES = 90_000_000; // Cloudflare refuses a request over 100 MB on its Free and Pro plans
const PIECE = 256 * 1024;
/** Longest run without a single plain character, or row, that a real table could have. */
export const MAX_ROW = 1_000_000;

/** Pieces of one size, whatever sizes the network hands us. A piece is only valid until the next one. */
async function* pieces(body: ReadableStream<Uint8Array>, maxBytes: number): AsyncGenerator<Uint8Array> {
  const piece = new Uint8Array(PIECE);
  let filled = 0;
  let total = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > maxBytes) throw new AppError("upload_too_large");
    for (let at = 0; at < chunk.length;) {
      const part = chunk.subarray(at, at + PIECE - filled);
      piece.set(part, filled);
      filled += part.length;
      at += part.length;
      if (filled === PIECE) {
        yield piece;
        filled = 0;
      }
    }
  }
  if (filled > 0) yield piece.subarray(0, filled);
}

const startsWith = (bytes: Uint8Array, ...start: number[]) => start.every((byte, i) => bytes[i] === byte);

function refuseOtherFormats(bytes: Uint8Array): void {
  if (startsWith(bytes, 0x50, 0x4b) || startsWith(bytes, 0x1f, 0x8b)) throw new AppError("upload_zip"); // zip and xlsx, gzip
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new AppError("upload_zip"); // the old xls
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) throw new AppError("upload_pdf");
}

type Decode = (piece: Uint8Array | null) => string;

function utf16(name: "utf-16le" | "utf-16be"): Decode {
  const decoder = new TextDecoder(name, { fatal: true });
  return (piece) => {
    try {
      return piece ? decoder.decode(piece, { stream: true }) : decoder.decode();
    } catch {
      throw new AppError("upload_text_broken");
    }
  };
}

/**
 * UTF-8, or Windows-1252 as older versions of Excel save it. They look the
 * same until the first letter such as é, so that letter decides. A file that
 * has both kinds is refused, because half of its names would come out wrong.
 */
function utf8OrWindows(): Decode {
  const strict = new TextDecoder("utf-8", { fatal: true });
  const windows = new TextDecoder("windows-1252");
  let kind: "unknown" | "utf-8" | "windows" = "unknown";
  let left: Uint8Array = new Uint8Array();
  const decode = (bytes: Uint8Array): string => {
    if (kind === "windows") return windows.decode(bytes);
    try {
      const text = strict.decode(bytes);
      if (text.length !== bytes.length) kind = "utf-8";
      return text;
    } catch {
      if (kind === "utf-8" || firstLetterIsUtf8(strict, bytes)) throw new AppError("upload_text_broken");
      kind = "windows";
      return windows.decode(bytes);
    }
  };
  return (piece) => {
    if (!piece) return decode(left);
    const bytes = new Uint8Array(left.length + piece.length);
    bytes.set(left);
    bytes.set(piece, left.length);
    // Cut after a plain character, so that no letter is split between two pieces.
    let cut = bytes.length;
    while (cut > 0 && bytes[cut - 1]! >= 0x80) cut--;
    if (bytes.length - cut > MAX_ROW) throw new AppError("upload_not_table");
    left = bytes.slice(cut);
    return decode(bytes.subarray(0, cut));
  };
}

function firstLetterIsUtf8(strict: TextDecoder, bytes: Uint8Array): boolean {
  const start = bytes.findIndex((byte) => byte >= 0x80);
  const lead = bytes[start]!;
  const length = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
  try {
    strict.decode(bytes.subarray(start, start + length));
    return true;
  } catch {
    return false;
  }
}

export async function* readText(body: ReadableStream<Uint8Array>, maxBytes = MAX_BYTES): AsyncGenerator<string> {
  let decode: Decode | undefined;
  let started = false;
  let heldBack = "";
  const clean = (raw: string): string => {
    let text = heldBack + raw;
    heldBack = "";
    if (text.endsWith("\r")) {
      heldBack = "\r";
      text = text.slice(0, -1);
    }
    if (text.includes("\0")) throw new AppError("upload_not_table");
    if (!started && text.trim()) {
      started = true;
      if (/^\s*[<{[]/.test(text)) throw new AppError("upload_not_table"); // a web page or data for programs
    }
    return text.replaceAll(/\r\n?/g, "\n");
  };
  for await (const piece of pieces(body, maxBytes)) {
    if (!decode) {
      refuseOtherFormats(piece);
      decode = startsWith(piece, 0xff, 0xfe) ? utf16("utf-16le") : startsWith(piece, 0xfe, 0xff) ? utf16("utf-16be") : utf8OrWindows();
    }
    const text = clean(decode(piece));
    if (text) yield text;
  }
  const last = clean(decode?.(null) ?? "") + (heldBack ? "\n" : "");
  if (last) yield last;
  if (!started) throw new AppError("upload_empty");
}
