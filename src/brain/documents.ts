// Longer texts, such as a messaging guide. Every save is a new version, and
// older ones stay.
import { desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import type { API, documentRow } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { documents, user } from "../db/schema.ts";
import "./errors.ts";
import { mayEdit, type Person } from "./person.ts";
import { cleanText } from "./values.ts";

type DocumentRow = z.output<typeof documentRow>;
const columns = { slug: documents.slug, title: documents.title, version: documents.version, savedAt: documents.createdAt, savedByName: user.name };
const show = (row: { slug: string; title: string; version: number; savedAt: Date; savedByName: string | null }): DocumentRow => ({ ...row, savedAt: row.savedAt.toISOString() });

export const cleanDocument = <T extends { slug: string; title: string; markdown: string }>({ slug, title, markdown }: T) => ({ slug, title: cleanText(title).replaceAll(/[\n\t]/g, " "), markdown: cleanText(markdown) });

/** The newest version of each document. */
export async function listDocuments(db: Db, limit = 200): Promise<DocumentRow[]> {
  const rows = await db.select(columns).from(documents).leftJoin(user, eq(user.id, documents.editedBy))
    .where(sql`${documents.version} = (select max(n.version) from documents n where n.slug = ${documents.slug})`).orderBy(documents.title, documents.slug).limit(limit);
  return rows.map(show);
}

/** One document with its older versions. Readers get the newest only. */
export async function readDocument(db: Db, slug: string, version: number | null, older: boolean) {
  const versions = await db.select(columns).from(documents).leftJoin(user, eq(user.id, documents.editedBy)).where(eq(documents.slug, slug)).orderBy(desc(documents.version)).limit(older ? 100 : 1);
  const wanted = older && version !== null ? version : versions[0]?.version;
  const [row] = wanted === undefined ? [] : await db.select().from(documents).where(sql`${documents.slug} = ${slug} and ${documents.version} = ${wanted}`).limit(1);
  if (!row) throw new AppError("not_found");
  return { slug: row.slug, title: row.title, markdown: row.markdown, version: row.version, versions: versions.map(show) };
}

export async function saveDocument(db: Db, by: Person, input: z.output<typeof API.saveDocument.body>): Promise<{ version: number }> {
  const { slug, title, markdown } = cleanDocument(input);
  const [newest] = await db.select().from(documents).where(eq(documents.slug, slug)).orderBy(desc(documents.version)).limit(1);
  // The same text again, as after a lost answer, needs no new version.
  if (newest && newest.title === title && newest.markdown === markdown) return { version: newest.version };
  const version = (input.seen ?? 0) + 1;
  const id = newId();
  await changeIf(db, {
    no_access: mayEdit(db, by),
    [input.seen === null ? "document_exists" : "document_changed"]: sql`(select max(d.version) from documents d where d.slug = ${slug}) is ${input.seen}`,
  }, [
    db.insert(documents).values({ id, slug, title, markdown, version, editedBy: by.id }),
    auditInsert(db, { actorId: by.id, action: "document.save", targetKind: "document", targetId: id, result: "ok", ipHash: by.ipHash }),
  ]);
  return { version };
}
