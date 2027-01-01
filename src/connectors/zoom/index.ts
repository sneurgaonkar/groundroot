// Zoom with an app that the company made in its own account: the transcripts
// that Zoom writes of its meetings, only read.
//
// This is the "meeting transcript". The transcript of a cloud recording is
// another thing: it sits at the same kind of address as the video, behind a
// right that lists every recording. So that one isn't read. It can be uploaded.
//
// Which meetings there are, who was in them, and the words:
// https://developers.zoom.us/docs/api/meetings/
// Zoom tells everyone in the meeting about it, but the API doesn't say who
// agreed: https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0059819
import { z } from "zod";
import { spokenLines } from "../../calls/transcript.ts";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collect, instantText, NO_TRANSCRIPT_YET, shortText } from "../records.ts";
import { stateOf } from "../status.ts";
import { callRecord, type CallRecord, type Connector, type ConnectionSettings, type Page, type Skipped } from "../types.ts";
import { zoomApi, type NoWords, type Participant, type ZoomApi } from "./call.ts";

/** One look at the list covers this many days. */
const WINDOW_DAYS = 7;
const DAY = 86_400_000;
/** A page stops after this many requests. One meeting takes three, or one if only the team was in it. */
const PAGE_REQUESTS = 12;

const meeting = z.object({
  meeting_uuid: z.string().regex(/^[\w+/=-]{1,100}$/), meeting_topic: z.unknown(), meeting_host_email: z.unknown(),
  meeting_start_time: z.iso.datetime({ offset: true }), meeting_end_time: z.string().nullish(),
});
type Meeting = z.output<typeof meeting>;
/** The days we are at, and the last meeting that was read there. Zoom's own mark for a page ends after 15 minutes, and a sync can stop for days. */
const place = z.object({ at: z.iso.datetime(), after: z.string().max(300) });

const WHY: Record<Exclude<NoWords, "gone">, string> = {
  wait: NO_TRANSCRIPT_YET,
  none: "Zoom has no transcript of it.",
  refused: "Zoom doesn't let the app read its transcript.",
  elsewhere: "Zoom keeps its transcript at an address that isn't on our list, so nothing was asked there. Upload it as a file instead.",
};

function readPlace(position: string | null, from: string): z.output<typeof place> {
  if (position === null) return { at: new Date(from).toISOString(), after: "" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(position);
  } catch {
    throw new AppError("tool_refused");
  }
  const { data } = place.safeParse(parsed);
  if (!data) throw new AppError("tool_refused");
  return data;
}

const placeOf = ({ meeting_start_time, meeting_uuid }: Meeting) => `${new Date(meeting_start_time).toISOString()} ${meeting_uuid}`;
const idOf = (item: unknown) => shortText((item as { meeting_uuid?: unknown } | null)?.meeting_uuid);

function toCall(one: Meeting, people: readonly Participant[], text: string): object {
  const start = Date.parse(one.meeting_start_time), end = Date.parse(one.meeting_end_time ?? "");
  const guests = people.map(({ name, user_email, internal_user }) => ({ name: shortText(name), email: shortText(user_email), internal: internal_user ?? null }));
  const host = shortText(one.meeting_host_email);
  return {
    externalId: one.meeting_uuid, title: shortText(one.meeting_topic), startedAt: instantText(one.meeting_start_time),
    minutes: end > start ? Math.max(1, Math.round((end - start) / 60_000)) : null, internalOnly: false,
    guests: host && !guests.some(({ email }) => email?.toLowerCase() === host.toLowerCase()) ? [...guests, { name: null, email: host, internal: true }] : guests,
    lines: spokenLines(text, guests.flatMap(({ name }) => name ?? [])),
  };
}

/** The words are only fetched if someone from outside was there. */
async function readOne(api: ZoomApi, one: Meeting): Promise<object | { why: string } | null> {
  const people = await api.people(one.meeting_uuid);
  if (people === null) return { why: "Too many people were in it for a call." };
  if (people.length > 0 && people.every(({ internal_user }) => internal_user === true)) return null;
  const words = await api.words(one.meeting_uuid);
  if ("text" in words) return toCall(one, people, words.text);
  return words.none === "gone" ? null : { why: WHY[words.none] };
}

export function zoomConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const api = zoomApi(settings);
  return {
    connect: () => api.check(),
    status: () => stateOf(() => api.check()),
    read: reader({
      "calls.page": async ({ position, from, to }): Promise<Page<CallRecord>> => {
        const here = readPlace(position, from);
        const end = Math.min(Date.parse(here.at) + WINDOW_DAYS * DAY, Date.parse(to));
        const found = await api.meetings(here.at, new Date(end).toISOString());
        const known = new Map<string, Meeting>();
        const skipped: Skipped[] = [];
        for (const item of found) {
          const { data } = meeting.safeParse(item);
          if (data) known.set(data.meeting_uuid, data);
          // Said once, on the first page of these days.
          else if (here.after === "") skipped.push({ ref: idOf(item) ?? "A meeting", why: "It isn't in a form we can read." });
        }
        const left = [...known.values()].sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1)).filter((one) => placeOf(one) > here.after);
        const calls: object[] = [];
        const before = api.asked();
        let last: Meeting | undefined;
        let done = 0;
        for (const one of left) {
          if (api.asked() - before >= PAGE_REQUESTS) break;
          const read = await readOne(api, one);
          if (read && "why" in read) skipped.push({ ref: one.meeting_uuid, why: (read as { why: string }).why });
          else if (read) calls.push(read);
          last = one;
          done++;
        }
        const next = done < left.length ? { at: here.at, after: placeOf(last!) } : end < Date.parse(to) ? { at: new Date(end).toISOString(), after: "" } : null;
        const made = collect(calls, callRecord, (one) => one as object, (one) => (one as { externalId: string }).externalId);
        return { records: made.records, skipped: [...skipped, ...made.skipped], next: next && JSON.stringify(next) };
      },
      count: async () => null,
    }),
    // Only Zoom can end an app. The access note tells the owner where.
    disconnect: async () => {},
  };
}
