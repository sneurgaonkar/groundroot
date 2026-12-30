// Only for tests: looks for words in everything that is stored, table by table
// and file by file as the database and R2 list them, so a new table or a new
// kind of file is covered without anyone remembering it here.
import { env } from "cloudflare:workers";
import { decryptBytes, decryptText } from "../core/crypto.ts";

const text = new TextDecoder();

export async function tableNames(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name <> 'd1_migrations'").all<{ name: string }>();
  return results.map(({ name }) => name);
}

/** Everything stored, as [place, content], with what we encrypted made readable. */
export async function everything(): Promise<[string, string][]> {
  const found: [string, string][] = [];
  for (const [db, label] of [[env.DB, "DB"], [env.SEARCH, "SEARCH"]] as const) {
    for (const name of await tableNames(db)) {
      const { results } = await db.prepare(`SELECT * FROM "${name}"`).all<Record<string, unknown>>();
      for (const row of results) {
        for (const [column, value] of Object.entries(row)) if (value !== null) found.push([`${label} ${name}.${column}`, value instanceof ArrayBuffer || Array.isArray(value) ? text.decode(new Uint8Array(value as ArrayBuffer)) : String(value)]);
        if (name === "people" && row.email_encrypted) found.push(["DB people email", await decryptText(env.ENCRYPTION_SECRET, `person:${row.id}`, String(row.email_encrypted)).catch(() => "made up by fillEveryTable")]);
      }
    }
  }
  for (let cursor: string | undefined, more = true; more;) {
    const list = await env.FILES.list({ cursor });
    for (const { key } of list.objects) {
      const bytes = new Uint8Array(await (await env.FILES.get(key))!.arrayBuffer());
      const plain = await decryptBytes(env.ENCRYPTION_SECRET, key, bytes).catch(() => bytes);
      found.push([`FILES ${key}`, `${key} ${text.decode(plain)}`]);
    }
    more = list.truncated;
    cursor = list.truncated ? list.cursor : undefined;
  }
  return found;
}

/** Where any of these words stand, in any letter case. */
export async function whereIs(words: readonly string[]): Promise<string[]> {
  const wanted = words.map((word) => word.toLowerCase());
  return (await everything()).filter(([, content]) => { const low = content.toLowerCase(); return wanted.some((word) => low.includes(word)); }).map(([place]) => place);
}
