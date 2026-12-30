// Writes a .zip without packing, part by part, so that only one part is in
// memory. It imports nothing, so scripts/export-zip.test.mjs can run it as it is.

export type Bytes = Uint8Array<ArrayBuffer>;
export const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const UTF8 = 0x0800;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
/** Pass the result so far to go on with the next part of the same file. */
export function crc32(bytes: Uint8Array, soFar = 0): number {
  let c = soFar ^ 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Hands out the parts of a .zip one file at a time, so that only one is in memory. */
export class ZipWriter {
  private readonly index: Bytes[] = [];
  private offset = 0;
  private readonly text = new TextEncoder();

  add(path: string, content: string): Bytes {
    const data = this.text.encode(content);
    return join(this.head({ path, crc: crc32(data), size: data.length }), data);
  }
  /** What goes before a file's content, for one whose content is written elsewhere. Heads go in the order of the files. */
  head({ path, crc, size }: ZipFile): Bytes {
    const name = this.text.encode(path);
    // Version 2.0, UTF-8 names, not packed, Jan 1, 1980 (the format has no "unknown").
    const about = [20, UTF8, 0, 0, 0x21];
    this.index.push(join(record(CENTRAL, [20, ...about], [crc, size, size], [name.length, 0, 0, 0, 0], [0, this.offset]), name));
    const local = join(record(LOCAL, about, [crc, size, size], [name.length, 0]), name);
    this.offset += local.length + size;
    return local;
  }
  /** False once it is more than this kind of .zip can hold: 4 GB, or 65,535 files. */
  get fits(): boolean {
    return this.offset + this.index.reduce((sum, part) => sum + part.length, 0) < 0xffffffff && this.index.length < 0xffff;
  }
  end(): Bytes {
    const index = join(...this.index);
    return join(index, record(END, [0, 0, this.index.length, this.index.length], [index.length, this.offset], [0]));
  }
}
export type ZipFile = { path: string; crc: number; size: number };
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
export function join(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
