// Granola with a pasted workspace key: transcripts of meetings, only read.
//
// Keys and what each can see: https://docs.granola.ai/help-center/sharing/integrations/granola-api
// The list: https://docs.granola.ai/api-reference/list-notes
// One note: https://docs.granola.ai/api-reference/get-note
// A long transcript: https://docs.granola.ai/api-reference/get-transcript
// Limits: https://docs.granola.ai/introduction (5 requests a second)
//
// Granola doesn't say in its API whether everyone agreed to the notes. And
// a note also holds a summary, pictures and links. None of that is kept.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collectCalls, expectShape, instantText, NO_TRANSCRIPT_YET, shortText } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import { stateOf } from "../status.ts";
import type { CallRecord, Connector, ConnectionSettings, Page, Skipped } from "../types.ts";

const API = "https://public-api.granola.ai/v1/notes";
/** Each note is a request of its own, and a page is one step of a sync. */
const PER_PAGE = 5;
const LINES_PER_PAGE = 100;
/** As many lines as one call may have here. */
const MOST_LINE_PAGES = 200;

const listed = z.object({ notes: z.array(z.unknown()), hasMore: z.boolean(), cursor: z.string().min(1).max(4_000).nullish() });
const listedNote = z.object({ id: z.string().regex(/^not_[A-Za-z0-9]{14}$/), deleted_at: z.string().nullish() });
const person = z.object({ name: z.string().nullish(), email: z.string().nullish() });
const line = z.object({
  speaker: z.object({ attribution: z.string().nullish(), diarization_label: z.string().nullish(), name: z.string().nullish() }).nullish(),
  text: z.string().nullish(), start_time: z.string().nullish(), end_time: z.string().nullish(),
});
const note = z.object({
  id: z.string(), title: z.unknown(), owner: person.nullish(), created_at: z.unknown(), deleted_at: z.string().nullish(),
  calendar_event: z.object({ invitees: z.array(z.object({ email: z.string().nullish() })).nullish(), scheduled_start_time: z.string().nullish() }).nullish(),
  attendees: z.array(person).nullish(), transcript: z.array(line).nullish(),
});
const linePage = z.object({ transcript: z.array(z.unknown()), hasMore: z.boolean(), cursor: z.string().min(1).max(4_000).nullish() });

const ask = async ({ key }: ConnectionSettings, path: string, query: Record<string, string>): Promise<Answer> => {
  if (!key) throw new AppError("tool_signed_out");
  const asked = new URLSearchParams(query).toString();
  const answer = await send("granola", `${API}${path}${asked && `?${asked}`}`, { method: "GET", key });
  throwIfBusy(answer.status, answer.waitSeconds);
  if (answer.status === 401) throw new AppError("granola_key_wrong");
  return answer;
};
function refuse({ status }: Answer): never {
  throw new AppError(status === 403 ? "granola_refused" : "tool_refused");
}

async function list(settings: ConnectionSettings, query: Record<string, string>): Promise<z.output<typeof listed>> {
  const answer = await ask(settings, "", query);
  return answer.status === 200 ? expectShape(listed, answer.body) : refuse(answer);
}

/** One note with all of its lines. null when it is gone, or not ready. */
async function open(settings: ConnectionSettings, id: string): Promise<unknown> {
  const whole = await ask(settings, `/${id}`, { include: "transcript" });
  if (whole.status === 200) return whole.body;
  if (whole.status === 404) return null;
  if (whole.status !== 413) return refuse(whole);
  // Too long for one answer, so the note comes alone and its lines in pages.
  const alone = await ask(settings, `/${id}`, {});
  if (alone.status === 404) return null;
  if (alone.status !== 200) return refuse(alone);
  const lines: unknown[] = [];
  let cursor: string | null | undefined;
  for (let n = 0; n < MOST_LINE_PAGES; n++) {
    const answer = await ask(settings, `/${id}/transcript`, { page_size: String(LINES_PER_PAGE), ...(cursor && { cursor }) });
    if (answer.status !== 200) return refuse(answer);
    const page = expectShape(linePage, answer.body);
    lines.push(...page.transcript);
    cursor = page.cursor;
    if (!page.hasMore || !cursor) return { ...(alone.body as object), transcript: lines };
  }
  return { ...(alone.body as object), transcript: "too long" };
}

const timeOf = (time: string | null | undefined) => (time ? Date.parse(time) : NaN);

/** One of their notes as our call. */
function toCall(item: unknown): object | null {
  const parsed = note.safeParse(item);
  if (!parsed.success) return null;
  const one = parsed.data;
  const said = one.transcript ?? [];
  const start = timeOf(said[0]?.start_time), end = timeOf(said.at(-1)?.end_time);
  const owner = one.owner && { name: shortText(one.owner.name), email: shortText(one.owner.email), internal: true };
  const seen = new Set(owner?.email ? [owner.email.toLowerCase()] : []);
  const others = [...(one.attendees ?? []), ...(one.calendar_event?.invitees ?? []).map(({ email }) => ({ name: null, email }))].filter(({ email }) => {
    const plain = email?.trim().toLowerCase();
    if (!plain) return true;
    if (seen.has(plain)) return false;
    seen.add(plain);
    return true;
  });
  return {
    externalId: one.id, title: shortText(one.title), startedAt: instantText(said[0]?.start_time ?? one.calendar_event?.scheduled_start_time ?? one.created_at),
    minutes: end > start ? Math.max(1, Math.round((end - start) / 60_000)) : null, internalOnly: false,
    guests: [...others.map(({ name, email }) => ({ name: shortText(name), email: shortText(email), internal: null })), ...(owner ? [owner] : [])],
    lines: said.map(({ speaker, text, start_time }) => {
      // "me" is whoever took the note. "them" is everyone else together, so without a name nobody can tell who of them spoke.
      const mine = speaker?.attribution === "me";
      const at = Math.floor((timeOf(start_time) - start) / 1000);
      return { speaker: shortText(speaker?.name) ?? (mine ? owner?.name ?? "" : shortText(speaker?.diarization_label) ?? ""), email: mine ? owner?.email ?? null : null, startSecond: at >= 0 ? at : null, text: text ?? "" };
    }),
  };
}
const idOf = (item: unknown) => shortText((item as { id?: unknown } | null)?.id);
const isReady = (item: unknown) => { const { data } = note.safeParse(item); return !data || (data.transcript ?? []).length > 0; };

export function granolaConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const check = () => list(settings, { page_size: "1" });
  return {
    connect: async () => void await check(),
    status: () => stateOf(check),
    read: reader({
      "calls.page": async ({ position, from, to }): Promise<Page<CallRecord>> => {
        const { notes, hasMore, cursor } = await list(settings, { created_after: from, created_before: to, page_size: String(PER_PAGE), ...(position && { cursor: position }) });
        const items: unknown[] = [];
        const skipped: Skipped[] = [];
        for (const one of notes) {
          const { data } = listedNote.safeParse(one);
          if (!data) { skipped.push({ ref: idOf(one) ?? "A note", why: "It isn't in a form we can read." }); continue; }
          if (data.deleted_at) continue;
          const opened = await open(settings, data.id);
          if (opened === null) skipped.push({ ref: data.id, why: NO_TRANSCRIPT_YET });
          // Granola sends null, and not an empty list, when an admin has turned transcripts off for keys.
          else if ((opened as { transcript?: unknown }).transcript === null) skipped.push({ ref: data.id, why: "Granola gives out no transcript for it. An admin there can allow transcripts for keys." });
          else if (!(opened as { deleted_at?: unknown }).deleted_at) items.push(opened);
        }
        const made = collectCalls(items, toCall, idOf, isReady);
        return { records: made.records, skipped: [...skipped, ...made.skipped], next: hasMore ? cursor ?? null : null };
      },
      count: async () => null,
    }),
    // Only Granola can end a key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
