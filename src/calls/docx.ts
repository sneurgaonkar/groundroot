// The words of a Word file, and nothing else. A .docx is a .zip: only the one
// part with the text is opened. Links, pictures, macros and parts kept
// elsewhere are never followed, because nothing here looks at them.
import { isZip, readZip } from "../brain/zip.ts";
import { AppError } from "../core/errors.ts";
import { decodeEntities } from "./transcript.ts";

const BODY = "word/document.xml";
/** Word needs about ten letters of markup for each one of text. */
const LIMITS = { files: 2_000, fileBytes: 20_000_000, allBytes: 20_000_000 };

export async function readDocx(file: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!isZip(file)) throw new AppError("call_file_unreadable");
  const parts = await readZip(file, { limits: LIMITS, wanted: (path) => path === BODY }).catch((error: unknown) => {
    if (error instanceof AppError) throw new AppError(error.code === "import_too_large" ? "call_file_large" : "call_file_unreadable");
    throw error;
  });
  if (parts.some(({ path }) => /vbaProject|vbaData/i.test(path))) throw new AppError("call_file_macros");
  const body = parts.find(({ path }) => path === BODY);
  if (!body) throw new AppError("call_file_unreadable");
  if (body.text === null) throw new AppError("call_file_large");
  return wordsOf(body.text);
}

/** One pass from tag to tag, so a broken or hostile file can't make it slow. */
function wordsOf(xml: string): string {
  // Word never writes these. They are how XML pulls in other files or grows without end.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(xml)) throw new AppError("call_file_unreadable");
  const text: string[] = [];
  let inText = false;
  for (let at = 0; ;) {
    const open = xml.indexOf("<", at);
    if (inText) text.push(decodeEntities(xml.slice(at, open < 0 ? undefined : open)));
    if (open < 0) break;
    const close = xml.indexOf(">", open);
    if (close < 0) throw new AppError("call_file_unreadable");
    const tag = /^<(\/?)w:(t|tab|br|cr|p)(?=[\s/>])/.exec(xml.slice(open, open + 12));
    if (tag?.[2] === "t") inText = !tag[1] && xml[close - 1] !== "/";
    else if (tag?.[2] === "p" && tag[1]) text.push("\n");
    else if (tag?.[2] === "tab") text.push("\t");
    else if (tag && tag[2] !== "p" && !tag[1]) text.push("\n");
    at = close + 1;
  }
  return text.join("");
}
