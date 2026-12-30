// Only for tests: made-up transcripts as files.
import { CENTRAL, crc32, END, join, LOCAL, type Bytes } from "../brain/zip-writer.ts";

export const bytes = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;
export const base64 = (file: Uint8Array): string => { let out = ""; for (let at = 0; at < file.length; at += 8_192) out += String.fromCharCode(...file.subarray(at, at + 8_192)); return btoa(out); };

async function deflate(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
}
const numbers = (signature: number, list: [value: number, size: 2 | 4][]): Bytes => {
  const view = new DataView(new ArrayBuffer(4 + list.reduce((sum, [, size]) => sum + size, 0)));
  view.setUint32(0, signature, true);
  let at = 4;
  for (const [value, size] of list) { if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += size; }
  return new Uint8Array(view.buffer);
};
/** A packed .zip, the way Word writes one. */
export async function zip(files: Record<string, string>): Promise<Bytes> {
  const parts: Uint8Array[] = [], index: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = bytes(path), data = bytes(content), packed = await deflate(data);
    const about: [number, 2 | 4][] = [[20, 2], [0, 2], [8, 2], [0, 2], [0x21, 2], [crc32(data), 4], [packed.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const local = join(numbers(LOCAL, about), name, packed);
    index.push(join(numbers(CENTRAL, [[20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name));
    parts.push(local);
    offset += local.length;
  }
  const list = join(...index);
  return join(...parts, list, numbers(END, [[0, 2], [0, 2], [index.length, 2], [index.length, 2], [list.length, 4], [offset, 4], [0, 2]]));
}
const NAMESPACE = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
export const wordBody = (rows: readonly string[]) => `<?xml version="1.0" encoding="UTF-8"?><w:document ${NAMESPACE}><w:body>${rows.map((row) => `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t xml:space="preserve">${row}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`;
export const docx = (rows: readonly string[], more: Record<string, string> = {}) => zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": wordBody(rows), ...more });

export const CALL = `Shift planning, Larkhollow Clinic
2027-01-11

Maya Ortiz: How do you plan shifts today?
Bram Tallowell: We use a spreadsheet, and it takes two days a week.
Maya Ortiz: What would change if it took an hour?
Bram Tallowell: I could finally hire. The price has to be right, though.`;
