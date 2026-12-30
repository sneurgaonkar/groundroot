// Where the words behind a suggestion are. The words of a call are read from the
// call each time they are shown, so they go when it goes.
import { sql } from "drizzle-orm";
import { z } from "zod";
import { formatDay, localDay } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import type { Ref } from "./gather.ts";
import type { Evidence } from "./shape.ts";

const refs = z.array(z.union([z.object({ url: z.string(), quote: z.string() }), z.object({ line: z.string() }), z.object({ message: z.string() }), z.object({ change: z.string() }), z.object({ row: z.string() })]));
export const readRefs = (value: unknown) => refs.safeParse(value).data ?? [];

/** What stands behind a suggestion, in the words of the place it is from. What was deleted since is left out. */
export async function showRefs(db: Db, refs: readonly Ref[], timeZone: string): Promise<Map<string, Evidence>> {
  const ids = (name: "line" | "message" | "change" | "row") => JSON.stringify(refs.flatMap((ref) => (name in ref ? [(ref as Record<string, string>)[name]] : [])));
  const [lines, messages, others] = await Promise.all([
    db.all<{ id: string; text: string; at: number; company: string | null; customer: number }>(sql`select u.id as id, u.text as text, u.is_customer as customer, c.started_at as at, co.name as company from utterances u join calls c on c.id = u.call_id left join companies co on co.id = c.company_id
      where c.consent_confirmed = 1 and u.id in (select value from json_each(${ids("line")}))`),
    db.all<{ id: string; text: string; at: number; channel: string; link: string | null }>(sql`select id, text, said_at as at, channel, link from team_messages where id in (select value from json_each(${ids("message")}))`),
    db.all<{ id: string; text: string; label: string }>(sql`select id, title as text, 'Logged on ' || happened_on as label from changes where id in (select value from json_each(${ids("change")}))
      union all select id, name, 'New stage in your CRM' from stages where id in (select value from json_each(${ids("row")})) union all select id, name, 'New pipeline in your CRM' from pipelines where id in (select value from json_each(${ids("row")}))
      union all select id, name, 'New form' from forms where id in (select value from json_each(${ids("row")}))`),
  ]);
  return new Map<string, Evidence>([
    ...lines.map(({ id, text, at, company, customer }) => [id, { label: `${customer ? company ?? "A customer" : `Your team${company ? `, on a call with ${company}` : ""}`}, ${formatDay(localDay(new Date(at), timeZone))}`, text, link: null }] as const),
    ...messages.map(({ id, text, at, channel, link }) => [id, { label: `Your team in ${channel}, ${formatDay(localDay(new Date(at), timeZone))}`, text, link }] as const),
    ...others.map(({ id, text, label }) => [id, { label, text, link: null }] as const),
    ...refs.flatMap((ref) => ("url" in ref ? [[ref.url + ref.quote, { label: ref.url, text: ref.quote, link: ref.url }] as const] : [])),
  ]);
}
export const shownBy = (ref: Ref): string => ("url" in ref ? ref.url + ref.quote : Object.values(ref)[0]!);
