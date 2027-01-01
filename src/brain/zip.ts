// Reads a plain .zip, packed or not. It covers what a computer makes when
// someone zips a folder, and refuses the rest.
import { AppError } from "../core/errors.ts";
import "./errors.ts";

import { CENTRAL, crc32, END, join, LOCAL, type Bytes } from "./zip-writer.ts";

export const LIMITS = { files: 2000, fileBytes: 1_000_000, allBytes: 10_000_000 };

export const isZip = (file: Uint8Array): boolean => file[0] === 0x50 && file[1] === 0x4b;

type Options = { limits?: typeof LIMITS; /** The files to unpack. The others are only listed, with no text. */ wanted?: (path: string) => boolean };

/** Every file in the .zip. Folders are left out. Sizes are counted while unpacking, not believed. */
export async function readZip(file: Bytes, { limits = LIMITS, wanted = () => true }: Options = {}): Promise<{ path: string; text: string | null }[]> {
  const bad = () => new AppError("import_unreadable");
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  try {
    let end = file.length - 22;
    while (end >= 0 && end > file.length - 65_558 && view.getUint32(end, true) !== END) end--;
    if (end < 0 || view.getUint32(end, true) !== END) throw bad();
    const count = view.getUint16(end + 10, true);
    if (count > limits.files) throw new AppError("import_too_large");
    let at = view.getUint32(end + 16, true), total = 0;
    const files: { path: string; text: string | null }[] = [];
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== CENTRAL) throw bad();
      const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true), packed = view.getUint32(at + 20, true);
      const nameLength = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true);
      const path = new TextDecoder().decode(file.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (path.endsWith("/")) continue;
      if (!wanted(path)) { files.push({ path, text: null }); continue; }
      if (flags & 1 || (method !== 0 && method !== 8) || view.getUint32(start, true) !== LOCAL) throw bad();
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      if (from + packed > file.length) throw bad();
      const data = file.slice(from, from + packed);
      const unpacked = method === 0 ? (data.length > limits.fileBytes ? null : data) : await unpack(data, limits.fileBytes);
      total += unpacked?.length ?? limits.fileBytes;
      if (total > limits.allBytes) throw new AppError("import_too_large");
      if (unpacked && crc32(unpacked) !== crc) throw bad();
      files.push({ path, text: unpacked && new TextDecoder().decode(unpacked) });
    }
    return files;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw bad(); // A place outside the file, or packed data that is broken.
  }
}

/** Null if it grows past the limit for one file. */
async function unpack(data: Bytes, most: number): Promise<Bytes | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > most) return null;
    parts.push(part);
  }
  return join(...parts);
}
