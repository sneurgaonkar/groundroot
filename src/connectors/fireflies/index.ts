// Fireflies with a pasted API key: transcripts of calls, only read. It is one
// GraphQL address, and the only question ever asked is the one below.
//
// Keys and paging: https://docs.fireflies.ai/fundamentals/authorization and
// https://docs.fireflies.ai/graphql-api/query/transcripts
// Fields: https://docs.fireflies.ai/schema/transcript and https://docs.fireflies.ai/schema/sentence
// Limits: https://docs.fireflies.ai/fundamentals/limits (the free plan has 500 requests a day)
// Errors: https://docs.fireflies.ai/miscellaneous/error-codes
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collectCalls, expectShape, instantText, shortText } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { TryAgain, type CallRecord, type Connector, type ConnectionSettings, type Page } from "../types.ts";

const API = "https://api.fireflies.ai/graphql";
/** Fireflies allows 50. Whole transcripts are large, so a page holds fewer. */
const PAGE = 10;
const TRANSCRIPTS = `query Transcripts($fromDate: DateTime, $toDate: DateTime, $limit: Int, $skip: Int) {
  transcripts(fromDate: $fromDate, toDate: $toDate, limit: $limit, skip: $skip) {
    id title date duration is_live organizer_email participants workspace_users
    meeting_attendees { displayName email name }
    sentences { speaker_name text start_time }
  }
}`;
const ONE = "query OneTranscript { transcripts(limit: 1) { id } }";

const answer = z.object({
  data: z.object({ transcripts: z.array(z.unknown()).nullish() }).nullish(),
  errors: z.array(z.object({ code: z.string().optional(), extensions: z.object({ code: z.string().optional() }).optional().catch(undefined) })).optional(),
});
const emails = z.array(z.string().nullable()).nullish().transform((list) => (list ?? []).flatMap((email) => email ?? []));
const transcript = z.object({
  id: z.string(), title: z.unknown(), date: z.unknown(), duration: z.number().nullish(), is_live: z.boolean().nullish(),
  organizer_email: z.string().nullish(), participants: emails, workspace_users: emails,
  meeting_attendees: z.array(z.object({ displayName: z.string().nullish(), email: z.string().nullish(), name: z.string().nullish() })).nullish(),
  sentences: z.array(z.object({ speaker_name: z.string().nullish(), text: z.string().nullish(), start_time: z.number().nullish() })).nullish(),
});

async function ask(settings: ConnectionSettings, query: string, variables: object = {}): Promise<unknown[]> {
  if (!settings.key) throw new AppError("tool_signed_out");
  const { status, body, waitSeconds } = await send("fireflies", API, { method: "POST", key: settings.key, body: { query, variables } });
  const parsed = answer.safeParse(body);
  // What went wrong stands in the answer. The status can be 200 all the same.
  const codes = parsed.success ? (parsed.data.errors ?? []).map((one) => one.extensions?.code ?? one.code ?? "") : [];
  if (status === 401 || codes.includes("auth_failed")) throw new AppError("fireflies_key_wrong");
  // Retry-After can be hours, when the day's requests are used up. The sync then goes on in the next night.
  if (codes.includes("too_many_requests")) throw new TryAgain("tool_slow_down", waitSeconds);
  if (codes.includes("request_timeout")) throw new TryAgain("tool_timeout");
  throwIfBusy(status, waitSeconds);
  if (status === 403 || codes.includes("forbidden") || codes.includes("require_ai_credits")) throw new AppError("tool_no_permission");
  if (status !== 200) throw new AppError("tool_refused");
  const { data, errors } = expectShape(answer, body);
  // One bad transcript comes with an error next to the good ones, so what is there still counts.
  if (data?.transcripts) return data.transcripts;
  throw new AppError(errors?.length ? "tool_refused" : "tool_bad_answer");
}

/** One of their transcripts as our call. */
function toCall(item: unknown): object | null {
  const parsed = transcript.safeParse(item);
  if (!parsed.success) return null;
  const { id, title, date, duration, organizer_email, participants, workspace_users, meeting_attendees, sentences } = parsed.data;
  const team = new Set(workspace_users.map((email) => email.toLowerCase()));
  const guests = [
    ...(meeting_attendees ?? []).map((one) => ({ name: shortText(one.displayName ?? one.name), email: shortText(one.email) })),
    ...[...participants, ...(organizer_email ? [organizer_email] : [])].map((email) => ({ name: null, email: shortText(email) })),
  ];
  return {
    externalId: id, title: shortText(title), startedAt: instantText(date), minutes: duration ? Math.max(1, Math.round(duration)) : null, internalOnly: false,
    guests: guests.map((one) => ({ ...one, internal: one.email && team.has(one.email.toLowerCase()) ? true : null })),
    lines: (sentences ?? []).map((one) => ({ speaker: one.speaker_name ?? "", email: null, startSecond: one.start_time == null ? null : Math.max(0, Math.floor(one.start_time)), text: one.text ?? "" })),
  };
}
const idOf = (item: unknown) => z.object({ id: z.string() }).safeParse(item).data?.id ?? null;
const isReady = (item: unknown) => { const { data } = transcript.safeParse(item); return !data || (!data.is_live && (data.sentences ?? []).length > 0); };

export function firefliesConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const check = () => ask(settings, ONE);
  return {
    connect: async () => void await check(),
    status: () => stateOf(check),
    read: reader({
      "calls.page": async ({ position, from, to }): Promise<Page<CallRecord>> => {
        const skip = Number(position ?? 0);
        if (!Number.isSafeInteger(skip) || skip < 0) throw new AppError("tool_refused");
        const items = await ask(settings, TRANSCRIPTS, { fromDate: from, toDate: to, limit: PAGE, skip });
        // Only an empty page is surely the last: a page may hold fewer when some can't be read.
        return { ...collectCalls(items, toCall, idOf, isReady), next: items.length > 0 ? String(skip + PAGE) : null };
      },
      count: async () => null,
    }),
    // Only Fireflies can end a key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
