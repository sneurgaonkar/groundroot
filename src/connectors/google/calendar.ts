// Google Calendar: who the team meets, from the calendars that people share
// with the service account. Descriptions, places, links and attachments are
// never asked for, so Google doesn't send them.
//
// The whole window is read each time. Google can also send only what changed,
// but then a meeting that moves into the window would never arrive.
import { z } from "zod";
import { utcRange } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { domainOf, ownDomainsOf } from "../../core/domains.ts";
import { reader } from "../reader.ts";
import { collect, expectShape, shortText } from "../records.ts";
import { MOST_GUESTS, meetingRecord, type Choice, type Connector, type ConnectionSettings, type MeetingRecord, type Page, type Reads, type Skipped } from "../types.ts";
import type { AskGoogle } from "./call.ts";

const FIELDS = "accessRole,nextPageToken,items(iCalUID,recurringEventId,status,eventType,visibility,summary,start,originalStartTime,organizer/email,attendees(email,self,resource,responseStatus))";
const PAGE_SIZE = "250";
/** Google answers one of these when a calendar isn't shared, or is no longer there. */
const NOT_SHARED = ["tool_choice_gone", "google_no_access_calendar"];

const list = z.object({ accessRole: z.string().optional(), nextPageToken: z.string().min(1).optional(), items: z.array(z.unknown()).default([]) });
const time = z.object({ date: z.string().optional(), dateTime: z.iso.datetime({ offset: true }).optional() });
const event = z.object({
  iCalUID: z.string().min(1).max(1000), recurringEventId: z.string().optional(), status: z.string().optional(), eventType: z.string().optional(), visibility: z.string().optional(), summary: z.string().optional(),
  start: time, originalStartTime: time.optional(), organizer: z.object({ email: z.string().optional() }).optional(),
  attendees: z.array(z.object({ email: z.string().optional(), self: z.boolean().optional(), resource: z.boolean().optional(), responseStatus: z.string().optional() })).default([]),
});

export const calendarsOf = ({ choice }: ConnectionSettings): string[] => choice?.id.split(" ").filter(Boolean) ?? [];
export const calendarChoice = (addresses: readonly string[]): Choice => ({ id: addresses.join(" "), label: addresses.length === 1 ? "1 calendar" : `${addresses.length} calendars` });

export function calendarReads(ask: AskGoogle, settings: ConnectionSettings): Connector["read"] {
  return reader({ "meetings.page": (params) => readMeetings(ask, settings, params), choices: () => readable(ask, settings), count: async () => null });
}

const eventsOf = async (ask: AskGoogle, calendar: string, query: Record<string, string>) =>
  expectShape(list, await ask(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar)}/events?${new URLSearchParams(query)}`));

/** null when the calendar can't be seen, or only as free and busy times. */
async function unlessHidden(work: () => Promise<z.output<typeof list>>): Promise<z.output<typeof list> | null> {
  try {
    const answer = await work();
    return answer.accessRole === "freeBusyReader" || answer.accessRole === "none" ? null : answer;
  } catch (error) {
    if (error instanceof AppError && NOT_SHARED.includes(error.code)) return null;
    throw error;
  }
}

/** The calendars in the settings that can be read right now. */
async function readable(ask: AskGoogle, settings: ConnectionSettings): Promise<Choice[]> {
  const found: Choice[] = [];
  for (const id of calendarsOf(settings)) if (await unlessHidden(() => eventsOf(ask, id, { maxResults: "1", fields: "accessRole" }))) found.push({ id, label: id });
  return found;
}

/** Throws if the key doesn't work, the service is off, or no calendar can be read any more. */
export async function checkCalendars(ask: AskGoogle, settings: ConnectionSettings): Promise<void> {
  const calendars = calendarsOf(settings);
  // Before any is added: the service account's own calendar, which is empty and always there.
  if (calendars.length === 0) return void (await eventsOf(ask, "primary", { maxResults: "1", fields: "accessRole" }));
  for (const id of calendars) if (await unlessHidden(() => eventsOf(ask, id, { maxResults: "1", fields: "accessRole" }))) return;
  throw new AppError("google_no_access_calendar");
}

/** Which calendar comes next, how many could be read so far, and Google's own place in it. */
const place = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.string().nullable()]);

async function readMeetings(ask: AskGoogle, settings: ConnectionSettings, { position, from, to }: Reads["meetings.page"]["params"]): Promise<Page<MeetingRecord>> {
  const calendars = calendarsOf(settings);
  if (calendars.length === 0) throw new AppError("tool_choice_missing");
  const [at, read, token] = place.safeParse(JSON.parse(position ?? "null")).data ?? [0, 0, null];
  const calendar = calendars[at];
  if (!calendar) return { records: [], skipped: [], next: null };
  const range = utcRange({ from, to });
  const answer = await unlessHidden(() => eventsOf(ask, calendar, {
    singleEvents: "true", showDeleted: "false", eventTypes: "default", timeMin: range.from.toISOString(), timeMax: range.to.toISOString(), maxResults: PAGE_SIZE, fields: FIELDS, ...(token && { pageToken: token }),
  }));
  const readNow = read + (answer && !token ? 1 : 0);
  const more = answer?.nextPageToken;
  const last = !more && at + 1 >= calendars.length;
  if (last && readNow === 0) throw new AppError("google_no_access_calendar");
  const next = last ? null : JSON.stringify(more ? [at, readNow, more] : [at + 1, readNow, null]);
  if (!answer) return { records: [], next, skipped: [{ ref: `Calendar ${at + 1}`, why: "It isn't shared with the service account any more, or only its free and busy times are. So its meetings aren't here." }] };
  return { ...toMeetings(answer.items, calendar, calendars), next };
}

/** Everything that isn't a meeting with someone else is passed over without a word. Only an event we can't read is noted. */
function toMeetings(items: readonly unknown[], calendar: string, calendars: readonly string[]): { records: MeetingRecord[]; skipped: Skipped[] } {
  const own = ownDomainsOf(calendars);
  const events = items.map((item) => event.safeParse(item).data ?? null).filter((one) => {
    if (!one) return true;
    const hidden = one.visibility === "private" || one.visibility === "confidential";
    const declined = one.attendees.some((guest) => guest.self && guest.responseStatus === "declined");
    return !hidden && !declined && one.start.dateTime !== undefined && one.status !== "cancelled" && (one.eventType ?? "default") === "default" && guestsOf(one, calendar, own).length > 0;
  });
  return collect(events, meetingRecord, (item) => {
    const one = item as z.output<typeof event> | null;
    if (!one) return null;
    // Every time of a repeating meeting has the same ID. When it was meant to start tells them apart, even after a move.
    const original = one.recurringEventId ? one.originalStartTime?.dateTime : undefined;
    return {
      externalId: original ? `${one.iCalUID}|${new Date(original).toISOString()}` : one.iCalUID, title: shortText(one.summary) ?? "Meeting without a title",
      startsAt: new Date(one.start.dateTime!).toISOString(), guests: guestsOf(one, calendar, own).slice(0, MOST_GUESTS),
    };
  }, () => "event");
}

/** Shared calendars and rooms have addresses here, such as group.calendar.google.com. */
const CALENDAR_ITSELF = /^(?:[a-z0-9-]+\.)*calendar\.google\.com$/;
function guestsOf({ attendees, organizer }: z.output<typeof event>, calendar: string, own: ReadonlySet<string>): string[] {
  const coming = attendees.filter((guest) => !guest.self && !guest.resource && guest.responseStatus !== "declined").map((guest) => guest.email);
  // An organizer can hide the guest list, and is then the only one we see.
  return [...new Set([...coming, organizer?.email].flatMap((email) => email?.trim().toLowerCase() ?? []))]
    .filter((email) => email.includes("@") && email.length <= 254 && email !== calendar && !own.has(domainOf(email)) && !CALENDAR_ITSELF.test(domainOf(email)));
}
