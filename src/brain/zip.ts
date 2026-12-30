// A plain .zip, written without packing and read with or without it. It covers
// what a computer makes when someone zips a folder, and refuses the rest.
import { AppError } from "../core/errors.ts";
import "./errors.ts";

type Bytes = Uint8Array<ArrayBuffer>;
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const UTF8 = 0x0800;
export const LIMITS = { files: 2000, fileBytes: 1_000_000, allBytes: 10_000_000 };

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Hands out the parts of a .zip one file at a time, so that only one is in memory. */
export class ZipWriter {
  private readonly index: Bytes[] = [];
  private offset = 0;
  private readonly text = new TextEncoder();

  add(path: string, content: string): Bytes {
    const name = this.text.encode(path), data = this.text.encode(content), crc = crc32(data);
    // Version 2.0, UTF-8 names, not packed, Jan 1, 1980 (the format has no "unknown").
    const about = [20, UTF8, 0, 0, 0x21];
    const local = record(LOCAL, about, [crc, data.length, data.length], [name.length, 0]);
    this.index.push(join(record(CENTRAL, [20, ...about], [crc, data.length, data.length], [name.length, 0, 0, 0, 0], [0, this.offset]), name));
    const out = join(local, name, data);
    this.offset += out.length;
    return out;
  }
  end(): Bytes {
    const index = join(...this.index);
    return join(index, record(END, [0, 0, this.index.length, this.index.length], [index.length, this.offset], [0]));
  }
}
/** A signature, then groups of 2-byte and 4-byte numbers in turn. */
function record(signature: number, ...groups: number[][]): Bytes {
  const out = new DataView(new ArrayBuffer(4 + groups.reduce((sum, group, i) => sum + group.length * (i % 2 ? 4 : 2), 0)));
  out.setUint32(0, signature, true);
  let at = 4;
  groups.forEach((group, i) => group.forEach((value) => {
    if (i % 2) { out.setUint32(at, value, true); at += 4; } else { out.setUint16(at, value, true); at += 2; }
  }));
  return new Uint8Array(out.buffer);
}
function join(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export const isZip = (file: Uint8Array): boolean => file[0] === 0x50 && file[1] === 0x4b;

/** Every file in the .zip. Folders are left out. Sizes are counted while unpacking, not believed. */
export async function readZip(file: Bytes): Promise<{ path: string; text: string | null }[]> {
  const bad = () => new AppError("import_unreadable");
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  try {
    let end = file.length - 22;
    while (end >= 0 && end > file.length - 65_558 && view.getUint32(end, true) !== END) end--;
    if (end < 0 || view.getUint32(end, true) !== END) throw bad();
    const count = view.getUint16(end + 10, true);
    if (count > LIMITS.files) throw new AppError("import_too_large");
    let at = view.getUint32(end + 16, true), total = 0;
    const files: { path: string; text: string | null }[] = [];
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== CENTRAL) throw bad();
      const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true), packed = view.getUint32(at + 20, true);
      const nameLength = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true);
      const path = new TextDecoder().decode(file.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (path.endsWith("/")) continue;
      if (flags & 1 || (method !== 0 && method !== 8) || view.getUint32(start, true) !== LOCAL) throw bad();
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      if (from + packed > file.length) throw bad();
      const data = file.slice(from, from + packed);
      const unpacked = method === 0 ? (data.length > LIMITS.fileBytes ? null : data) : await unpack(data);
      total += unpacked?.length ?? LIMITS.fileBytes;
      if (total > LIMITS.allBytes) throw new AppError("import_too_large");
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
async function unpack(data: Bytes): Promise<Bytes | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > LIMITS.fileBytes) return null;
    parts.push(part);
  }
  return join(...parts);
}
