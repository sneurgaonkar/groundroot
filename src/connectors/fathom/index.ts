// Fathom with a pasted API key: transcripts of calls, only read.
//
// Meetings: https://developers.fathom.ai/api-reference/meetings/list-meetings
// Limits: https://developers.fathom.ai/api-overview (60 requests a minute, fewer with transcripts)
// Keys: https://developers.fathom.ai/quickstart and https://developers.fathom.ai/faq
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collectCalls, expectShape, instantText, shortText } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import type { CallRecord, Connector, ConnectionSettings, Page } from "../types.ts";

const API = "https://api.fathom.ai/external/v1/meetings";

const answer = z.object({ items: z.array(z.unknown()), next_cursor: z.string().min(1).max(2_000).nullish() });
const meeting = z.object({
  recording_id: z.union([z.number(), z.string()]), title: z.unknown(), meeting_title: z.unknown(), created_at: z.unknown(),
  recording_start_time: z.string().nullish(), recording_end_time: z.string().nullish(), scheduled_start_time: z.string().nullish(),
  calendar_invitees_domains_type: z.string().nullish(),
  calendar_invitees: z.array(z.object({ name: z.string().nullish(), email: z.string().nullish(), is_external: z.boolean().nullish(), matched_speaker_display_name: z.string().nullish() })).nullish(),
  recorded_by: z.object({ name: z.string().nullish(), email: z.string().nullish() }).nullish(),
  transcript: z.array(z.object({
    speaker: z.object({ display_name: z.string().nullish(), matched_calendar_invitee_email: z.string().nullish() }).nullish(), text: z.string().nullish(), timestamp: z.string().nullish(),
  })).nullish(),
});

async function ask(settings: ConnectionSettings, query: Record<string, string>): Promise<z.output<typeof answer>> {
  if (!settings.key) throw new AppError("tool_signed_out");
  const { status, body, waitSeconds } = await send("fathom", `${API}?${new URLSearchParams(query)}`, { method: "GET", key: settings.key, keyHeader: "x-api-key" });
  throwIfBusy(status, waitSeconds);
  if (status === 401) throw new AppError("fathom_key_wrong");
  if (status === 403) throw new AppError("tool_no_permission");
  if (status !== 200) throw new AppError("tool_refused");
  return expectShape(answer, body);
}

function secondsOf(timestamp: string | null | undefined): number | null {
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)/.exec(timestamp ?? "");
  return match && Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** One of their meetings as our call. */
function toCall(item: unknown): object | null {
  const parsed = meeting.safeParse(item);
  if (!parsed.success) return null;
  const one = parsed.data;
  const [start, end] = [one.recording_start_time, one.recording_end_time].map((time) => (time ? Date.parse(time) : NaN)) as [number, number];
  return {
    externalId: String(one.recording_id), title: shortText(one.meeting_title) ?? shortText(one.title),
    startedAt: instantText(one.recording_start_time ?? one.scheduled_start_time ?? one.created_at),
    minutes: end > start ? Math.max(1, Math.round((end - start) / 60_000)) : null,
    internalOnly: one.calendar_invitees_domains_type === "only_internal",
    guests: [
      ...(one.calendar_invitees ?? []).map((guest) => ({ name: shortText(guest.matched_speaker_display_name ?? guest.name), email: shortText(guest.email), internal: guest.is_external == null ? null : !guest.is_external })),
      ...(one.recorded_by ? [{ name: shortText(one.recorded_by.name), email: shortText(one.recorded_by.email), internal: true }] : []),
    ],
    lines: (one.transcript ?? []).map((line) => ({ speaker: line.speaker?.display_name ?? "", email: shortText(line.speaker?.matched_calendar_invitee_email), startSecond: secondsOf(line.timestamp), text: line.text ?? "" })),
  };
}
const idOf = (item: unknown) => { const { data } = z.object({ recording_id: z.union([z.number(), z.string()]) }).safeParse(item); return data ? String(data.recording_id) : null; };
const isReady = (item: unknown) => { const { data } = meeting.safeParse(item); return !data || (data.transcript ?? []).length > 0; };

export function fathomConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const check = () => ask(settings, {});
  return {
    connect: async () => void await check(),
    status: () => stateOf(check),
    read: reader({
      "calls.page": async ({ position, from, to }): Promise<Page<CallRecord>> => {
        const { items, next_cursor } = await ask(settings, { created_after: from, created_before: to, include_transcript: "true", ...(position && { cursor: position }) });
        return { ...collectCalls(items, toCall, idOf, isReady), next: next_cursor ?? null };
      },
      count: async () => null,
    }),
    // Only Fathom can end a key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
