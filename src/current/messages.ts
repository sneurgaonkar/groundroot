// Sentences from the team chat, from the moment they are saved until they go:
// after 90 days, when their channel isn't picked any more, when someone is
// forgotten, and with the connection. What stands on them goes with them.
import type { MessageRecord } from "../connectors/types.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { sql } from "drizzle-orm";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { jsonChunks, markSeen, saveRows } from "../db/bulk.ts";
import { SAMPLE_PREFIX, teamMessages } from "../db/schema.ts";
import { cleaner, mayHold } from "../your-data/clean.ts";
import { addPrints, emailPrint, recordPrint } from "../your-data/forgotten.ts";

export const KEEP_MESSAGE_DAYS = 90;
const DAY_MS = 86_400_000;
/** The tool under which a sentence is on the list of what may not come back. */
const TOOL = "slack_channels";
type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;

/** Whoever keeps a fact about the product speaks for it, and whoever owns deals in the CRM is in sales. Both are found by the email of their account here. */
async function groupsOf({ DB, ENCRYPTION_SECRET: secret }: Keys): Promise<Map<string, { id: string; group: "product" | "sales" | "team" }>> {
  const [users, owners] = await DB.batch<{ id: string; email: string; product: number }>([
    DB.prepare("SELECT id, email, EXISTS (SELECT 1 FROM facts f WHERE f.owner_id = u.id AND f.status = 'approved' AND f.type IN ('feature', 'product')) AS product FROM user u"),
    DB.prepare("SELECT DISTINCT email_hash AS email FROM owners WHERE is_active = 1 AND email_hash IS NOT NULL"),
  ]);
  const sellers = new Set(owners!.results.map(({ email }) => email));
  return new Map(await Promise.all(users!.results.map(async ({ id, email, product }) => {
    const hash = await emailFingerprint(secret, email);
    return [hash, { id, group: product ? "product" : sellers.has(hash) ? "sales" : "team" }] as const;
  })));
}

/** The author's fingerprint stands at the end of a sentence's ID, so that someone without an account can be forgotten too. */
const idWith = (externalId: string, hash: string | null) => `${externalId}|${hash ?? ""}`;

/** The statements that save a page. Whoever asked to be forgotten is taken out at the end of the same batch. */
export async function saveMessages(env: Keys, sourceId: string, records: readonly MessageRecord[], now: Date): Promise<D1PreparedStatement[]> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const groups = await groupsOf(env);
  const prints: [string, string][] = [];
  const rows = await Promise.all([...new Map(records.map((one) => [one.externalId, one])).values()].map(async ({ externalId, channel, text, link, saidAt, authorEmail }) => {
    const hash = authorEmail && await emailFingerprint(secret, authorEmail), author = hash ? groups.get(hash) : undefined, id = idWith(externalId, hash);
    prints.push([id, await recordPrint(secret, TOOL, "messages", id)], ...(authorEmail ? [[id, await emailPrint(secret, authorEmail)] as [string, string]] : []));
    return { id: newId(), sourceId, externalId: id, updatedAt: now, channel, text, link, saidAt: new Date(saidAt), userId: author?.id ?? null, roleGroup: author?.group ?? null };
  }));
  return [
    ...markSeen(DB, teamMessages, sourceId, rows.map((row) => row.externalId), now), ...saveRows(DB, teamMessages, rows),
    ...[...jsonChunks(prints)].map((chunk) => DB.prepare("DELETE FROM team_messages WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)").bind(chunk, sourceId)),
  ];
}

// Evidence that isn't a sentence has no `message`, and NULL would count as "not in" an empty list.
const MESSAGE = "CASE WHEN e.type = 'object' THEN e.value ->> 'message' END";
const missing = `${MESSAGE} IS NOT NULL AND ${MESSAGE} NOT IN (SELECT id FROM team_messages)`;
/** Suggestions and questions whose sentence is gone. With `decided`, also those that a person has answered. */
const unfounded = (decided: boolean): [string, string] => [
  `DELETE FROM proposed_changes WHERE ${decided ? "" : "status = 'open' AND "}EXISTS (SELECT 1 FROM json_each(evidence_json) e WHERE ${missing})`,
  `DELETE FROM decisions WHERE kind = 'current' AND ${decided ? "" : "status = 'open' AND "}EXISTS (SELECT 1 FROM json_each(evidence_json, '$.items') e WHERE ${missing})`,
];
export const dropUnfounded = (db: Db, { decided }: { decided: boolean }) => { const [changes, questions] = unfounded(decided); return [db.run(sql.raw(changes)), db.run(sql.raw(questions))] as const; };

/** For the night. The sample's days are made up, so it never ages. */
export const dropOldMessages = async (db: Db, now: Date): Promise<void> => void await db.batch([
  db.delete(teamMessages).where(sql`said_at < ${now.getTime() - KEEP_MESSAGE_DAYS * DAY_MS} AND id NOT GLOB ${`${SAMPLE_PREFIX}*`}`), ...dropUnfounded(db, { decided: false }),
]);

/** What was kept of every channel but these. */
export const dropOtherChannels = (db: Db, sourceId: string, channels: readonly string[]) => [
  db.delete(teamMessages).where(sql`source_id = ${sourceId} AND substr(external_id, 1, instr(external_id, ':') - 1) NOT IN (SELECT value FROM json_each(${JSON.stringify(channels)}))`),
  ...dropUnfounded(db, { decided: true }),
];

/** Sentences that this person wrote, or that name them. `texts` are their own words. */
export async function messagesOf({ DB, ENCRYPTION_SECRET: secret }: Keys, { emails, names }: { emails: readonly string[]; names: readonly string[] }): Promise<{ ids: string[]; own: Map<string, string>; forget: D1PreparedStatement[] }> {
  const hashes = await Promise.all(emails.map((email) => emailFingerprint(secret, email)));
  const { where, values } = mayHold(names, emails, 3);
  const { text: clean } = cleaner({ names: [...names], emails: [...emails] });
  const { results } = await DB.prepare(`SELECT id, external_id AS externalId, text, (substr(external_id, instr(external_id, '|') + 1) IN (SELECT value FROM json_each(?1)) OR user_id IN (SELECT id FROM user WHERE lower(email) IN (SELECT value FROM json_each(?2)))) AS own
    FROM team_messages WHERE own${values.length > 0 ? ` OR ${where("text")}` : ""}`).bind(JSON.stringify(hashes), JSON.stringify(emails), ...values).all<{ id: string; externalId: string; text: string; own: number }>();
  const theirs = results.filter((one) => one.own === 1 || clean(one.text).named);
  const ids = theirs.map(({ id }) => id);
  return {
    ids, own: new Map(theirs.filter(({ own }) => own === 1).map(({ id, text }) => [id, text])),
    forget: [
      // They are still in the chat, so the list keeps them from coming back.
      ...addPrints(DB, await Promise.all(theirs.map((one) => recordPrint(secret, TOOL, "messages", one.externalId)))),
      ...[...jsonChunks(ids)].map((chunk) => DB.prepare("DELETE FROM team_messages WHERE id IN (SELECT value FROM json_each(?1))").bind(chunk)),
      ...unfounded(true).map((one) => DB.prepare(one)),
    ],
  };
}
