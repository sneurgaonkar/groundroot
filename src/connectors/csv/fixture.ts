// Only for tests: a connector over made-up CSV text, imported the way the
// routes do it, with the columns matched by their headings alone.
import { env } from "cloudflare:workers";
import { newId } from "../../core/ids.ts";
import { openDb } from "../../db/index.ts";
import { sources, workspace } from "../../db/schema.ts";
import { sealSettings } from "../settings.ts";
import { TOOLS } from "../tools.ts";
import type { Connector, TableObject, SourceRow, ToolKind } from "../types.ts";
import { importUpload } from "./import.ts";
import { openCsv } from "./index.ts";
import { guessMatch } from "./table.ts";
import { takeUpload } from "./upload.ts";

export const streamOf = (content: string | Uint8Array): ReadableStream<Uint8Array> => new Response(content as BodyInit).body!;

export async function addSource(kind: ToolKind, values: Partial<typeof sources.$inferInsert> = {}): Promise<SourceRow> {
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts" }).onConflictDoNothing();
  const [row] = await db.insert(sources).values({ id: newId(), kind, route: "csv", label: TOOLS[kind].title, status: "disconnected", allowedActions: [], ...values }).returning();
  return row!;
}

export async function csvFixture(kind: ToolKind, object: TableObject, content: string | Uint8Array, now = new Date(), fixed?: Record<string, string>, into?: SourceRow): Promise<{ connector: Connector; source: SourceRow; fileId: string }> {
  const db = openDb(env);
  const source = into ?? (await addSource(kind));
  const upload = TOOLS[kind].uploads.find((one) => one.object === object)!;
  const fileId = newId();
  const { columns } = await takeUpload(env, source.id, fileId, upload, streamOf(content));
  const [home] = await db.select().from(workspace);
  const { match } = await importUpload(env, { id: source.id, kind }, { fileId, object, upload, match: guessMatch(upload, columns), fixed, workspace: home!, now });
  const secretEncrypted = await sealSettings(env, source.id, { file: { id: fileId, object }, matches: { [object]: match } });
  const saved = { ...source, status: "connected" as const, secretEncrypted };
  await db.insert(sources).values(saved).onConflictDoUpdate({ target: sources.id, set: { status: "connected", secretEncrypted } });
  return { connector: await openCsv({ env, db }, saved), source: saved, fileId };
}
