// The whole brain as Markdown files in a .zip, and a look at such a file before
// anything is saved. Saving is a person's choice, in approval.ts.
import { and, eq, gt, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { importPreview } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { documents, facts, user } from "../db/schema.ts";
import { targetFor } from "../metrics/target-rules.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { cleanDocument } from "./documents.ts";
import { listed, sameFact } from "./facts.ts";
import { readFile, writeDocument, writeFact, type ReadFile } from "./files.ts";
import { stateOf } from "./playbook.ts";
import { checkValue, cleanText } from "./values.ts";
import { ZipWriter } from "./zip-writer.ts";
import { isZip, LIMITS, readZip } from "./zip.ts";

export type Preview = z.output<typeof importPreview>;
const PAGE = 500;
const README = `# A Groundroot brain

Each file in "facts" is one fact, and each file in "documents" is one text. "facts/drafts" holds the ones nobody has approved yet.
You can read and change them in any text editor, zip the folder again and import it into Groundroot. Nothing is saved before you have looked at it there.
A fact with "audience: internal" is for your team only. Take its file out before you give this folder to anyone else.
Older versions, sources and questions are not included.
`;

/** Every path and text of an export: approved facts, drafts, then the newest version of each document. */
export async function* exportFiles(db: Db): AsyncGenerator<{ path: string; text: string }> {
  yield { path: "README.md", text: README };
  const drafts = new Map<string, number>();
  for (let after = ""; ;) {
    const rows = await db.select({ fact: facts, owner: user.name }).from(facts).leftJoin(user, eq(user.id, facts.ownerId))
      .where(and(ne(facts.status, "retired"), gt(facts.id, after))).orderBy(facts.id).limit(PAGE);
    for (const { fact, owner } of rows) {
      const { key, type, reviewBy, statement, audience, sayLine } = fact;
      const value = checkValue("", fact.valueJson);
      const status = fact.status === "approved" ? "approved" : "draft";
      const nth = status === "draft" ? (drafts.get(key) ?? 0) + 1 : 1;
      if (status === "draft") drafts.set(key, nth);
      yield { path: `facts/${status === "draft" ? "drafts/" : ""}${key}${nth > 1 ? `-${nth}` : ""}.md`, text: writeFact({ key, type, status, owner, reviewBy, value: "value" in value ? value.value : null, statement, audience, sayLine, confirmedOn: fact.lastConfirmedAt?.toISOString().slice(0, 10) ?? null }) };
    }
    if (rows.length < PAGE) break;
    after = rows.at(-1)!.fact.id;
  }
  const slugs = await db.selectDistinct({ slug: documents.slug }).from(documents).orderBy(documents.slug);
  for (const { slug } of slugs) {
    const [row] = await db.select().from(documents).where(eq(documents.slug, slug)).orderBy(sql`${documents.version} desc`).limit(1);
    if (row) yield { path: `documents/${slug}.md`, text: writeDocument(cleanDocument(row)) };
  }
}

export function exportZip(db: Db): ReadableStream<Uint8Array> {
  const files = exportFiles(db);
  const zip = new ZipWriter();
  return new ReadableStream({
    async pull(controller) {
      try {
        const next = await files.next();
        controller.enqueue(next.done ? zip.end() : zip.add(next.value.path, next.value.text));
        if (next.done) controller.close();
      } catch (error) {
        // The answer has begun, so all that is left is to break the download off, visibly.
        await recordError(db, codeOf(error), "/api/brain/export");
        controller.error(new Error("export_stopped"));
      }
    },
  });
}

export async function readUpload(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > LIMITS.allBytes) throw new AppError("import_too_large");
    parts.push(part);
  }
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/;
/** Null for a path we can use. Nothing is ever written to such a path, but one like this has no honest reason. */
function badPath(path: string): string | null {
  if (path.length > 300 || /[\\\u0000-\u001f:]/.test(path) || path.startsWith("/") || path.split("/").some((part) => part === "" || part === "." || part === "..")) return "Its place in the .zip isn't one we accept.";
  if (!/^(facts|facts\/drafts|documents)\/[^/]+\.md$/.test(path)) return "We read only .md files in \"facts\" and \"documents\".";
  return null;
}

async function unwrap(file: Uint8Array<ArrayBuffer>): Promise<{ path: string; read: ReadFile }[]> {
  if (file.length === 0) throw new AppError("import_empty");
  if (!isZip(file)) return [{ path: "This file", read: file.length > LIMITS.fileBytes ? { kind: "refused", why: "It is larger than 1 MB." } : readFile(new TextDecoder().decode(file)) }];
  const files = (await readZip(file)).filter(({ path }) => !JUNK.test(path));
  // Zipping a folder on a Mac or in Windows often adds that folder's own name in front.
  const top = files[0]?.path.split("/")[0];
  const wrapped = top !== undefined && !["facts", "documents", "..", "."].includes(top) && files.every(({ path }) => path.startsWith(`${top}/`));
  const found = files.map(({ path, text }) => ({ path: wrapped ? path.slice(top.length + 1) : path, text })).filter(({ path }) => path !== "README.md");
  if (found.length === 0) throw new AppError("import_empty");
  return found.map(({ path, text }) => {
    const bad = badPath(path) ?? (text === null ? "It is larger than 1 MB." : null);
    return { path: path.slice(0, 300), read: bad ? { kind: "refused", why: bad } : readFile(text!) };
  });
}

/** What is new, changed, the same or refused. It saves nothing. */
export async function previewImport(db: Db, file: Uint8Array<ArrayBuffer>): Promise<Preview> {
  const files = await unwrap(file);
  const keys = files.flatMap(({ read }) => (read.kind === "fact" ? read.fact.key : []));
  const slugs = files.flatMap(({ read }) => (read.kind === "document" ? read.document.slug : []));
  if (keys.length > 1000 || slugs.length > 200) throw new AppError("import_too_large");
  const [live, papers, people] = await db.batch([
    db.select().from(facts).where(and(ne(facts.status, "retired"), sql`${facts.key} in ${listed(keys)}`)).orderBy(sql`${facts.createdAt} desc`, sql`${facts}.rowid desc`).limit(5000),
    db.select().from(documents).where(sql`${documents.slug} in ${listed(slugs)} and ${documents.version} = (select max(n.version) from documents n where n.slug = documents.slug)`),
    db.select({ id: user.id, name: user.name }).from(user),
  ]);
  const seen = new Set<string>();
  const out: Preview = { facts: [], documents: [] };
  for (const { path, read } of files) {
    if (read.kind === "refused") {
      const refused = { path, state: "refused" as const, note: read.why, file: null, seen: null };
      if (path.startsWith("documents/")) out.documents.push(refused);
      else out.facts.push({ ...refused, asksApproval: false, now: null });
      continue;
    }
    if (read.kind === "document") {
      const { slug, title, markdown } = read.document;
      const now = papers.find((row) => row.slug === slug);
      const twice = seen.has(`document ${slug}`);
      seen.add(`document ${slug}`);
      const same = now && cleanText(now.markdown) === markdown && cleanText(now.title) === title;
      out.documents.push({ path, state: twice ? "refused" : same ? "same" : now ? "changed" : "new", note: twice ? "Another file here is the same document." : null, file: twice ? null : read.document, seen: now?.version ?? null });
      continue;
    }
    const rows = live.filter((row) => row.key === read.fact.key);
    const approved = rows.find((row) => row.status === "approved");
    // A file that doesn't say who may hear it, such as an old one, can't open up what is internal here.
    const from = approved ?? rows[0];
    const fact = { ...read.fact, audience: read.fact.audience ?? from?.audience ?? "public" as const, sayLine: read.fact.sayLine ?? from?.sayLine ?? null };
    const owners = people.filter((person) => person.name === fact.owner);
    const ownerId = owners.length === 1 ? owners[0]!.id : null;
    const alike = rows.filter((row) => sameFact(fact, row) && row.reviewBy === fact.reviewBy && (ownerId === null || row.ownerId === ownerId));
    const wantsApproval = fact.status === "approved";
    const waits = wantsApproval && alike.length > 0 && !alike.some((row) => row.status === "approved");
    // Two drafts of one fact can both be right. Two approved versions can't.
    const name = `${fact.key} ${wantsApproval ? "" : JSON.stringify([fact.statement, fact.value])}`;
    const twice = seen.has(name);
    seen.add(name);
    const note = twice ? "Another file here is the same fact." : waits ? "It is already waiting here as a draft." : fact.owner !== null && ownerId === null && alike.length === 0 ? "Nobody here has the name of its owner, or two people do, so it comes in without one." : wantsApproval && alike.length === 0 && fact.type === "feature" && stateOf(fact.value) === "live" ? "It says Live, so only the person who keeps it right can approve it." : null;
    // The form says so before someone saves, so a file does too.
    const target = fact.type === "target" && !twice && alike.length === 0 ? targetFor(fact.key, fact.value) : null;
    const uncounted = target && "problem" in target ? target.problem : null;
    out.facts.push({
      path, state: twice ? "refused" : alike.length > 0 ? "same" : rows.length > 0 ? "changed" : "new",
      note: [note, uncounted].filter(Boolean).join(" ") || null,
      asksApproval: wantsApproval, now: (approved ?? rows[0])?.statement ?? null, seen: rows[0]?.id ?? null,
      file: twice ? null : { key: fact.key, type: fact.type, statement: fact.statement, value: fact.value, ownerId, reviewBy: fact.reviewBy, audience: fact.audience, sayLine: fact.sayLine },
    });
  }
  return out;
}
