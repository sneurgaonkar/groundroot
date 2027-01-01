// Outlook: who the team meets, from calendars that people publish as a link.
// Whoever has such a link can read the calendar, so it is a key and is treated
// as one. Microsoft sends the whole calendar each time. Only titles, times and
// guests are looked at, by the same code that reads an uploaded file.
//
// How old Microsoft lets the link get isn't written anywhere. We read it twice
// a day, and a meeting that moved is here by the next morning unless Microsoft
// itself was later than that.
import { AppError } from "../../core/errors.ts";
import { utcRange } from "../../core/dates.ts";
import { ownDomainsOf } from "../../core/domains.ts";
import { z } from "zod";
import { readMeetings } from "../ics/read.ts";
import { reader } from "../reader.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import type { Connector, ConnectionSettings, MeetingRecord, Page, Reads } from "../types.ts";
import { companyOf, PUBLISHED } from "./link.ts";

const MOST_LINKS = 20;
/** One calendar can fail with one of these while the others are fine. */
const ONE_ONLY = ["outlook_link_gone", "outlook_no_guests", "outlook_too_large"];
const WHY: Record<string, string> = {
  outlook_link_gone: "Its link no longer works. So its meetings aren't here.",
  outlook_no_guests: "It doesn't say who is invited, so its meetings can't be matched to a company.",
  outlook_too_large: "It is too large to read. So its meetings aren't here.",
};

/** One link, or several with a space, a comma or nothing between them: a field of one line drops line breaks. */
export function tidyCalendarLinks(pasted: string): string {
  const links = pasted.split(/[\s,;]+|(?=(?:https?|webcal):\/\/)/i).filter(Boolean).map((link) => link.replace(/^(?:webcal|http):\/\//i, "https://"));
  if (links.some((link) => /\/calendar\.html$/i.test(link))) throw new AppError("outlook_link_html");
  // The text itself is checked. A browser would read "%2e" as a dot, and our list should never have to.
  if (links.length === 0 || !links.every((link) => PUBLISHED.some((form) => form.test(link)))) throw new AppError("outlook_link_form");
  const all = [...new Set(links)];
  if (all.length > MOST_LINKS) throw new AppError("outlook_too_many");
  return all.join(" ");
}

const linksOf = ({ key }: ConnectionSettings): string[] => key?.split(" ").filter(Boolean) ?? [];

async function readLink(link: string, range: { from: Date; to: Date }, links: readonly string[]): Promise<ReturnType<typeof readMeetings>> {
  const { status, text, waitSeconds } = await send("outlook_calendar", link, { method: "GET", calendar: true, tooLarge: "outlook_too_large" });
  throwIfBusy(status, waitSeconds);
  // A page to sign in, or any other page, isn't a calendar.
  if (status !== 200 || !/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new AppError("outlook_link_gone");
  const own = ownDomainsOf(links.flatMap((one) => companyOf(one) ?? []));
  const found = readMeetings(text, { ...range, zone: null, me: "", own });
  // An empty calendar is fine. One with entries of which none names a guest can't help.
  if (found.entries > 0 && !found.saysWho) throw new AppError("outlook_no_guests");
  return found;
}

const NOW = (): { from: Date; to: Date } => ({ from: new Date(), to: new Date() });

/** Which calendar comes next, and how many could be read so far. */
const place = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);

async function meetingsOf(settings: ConnectionSettings, { position, from, to }: Reads["meetings.page"]["params"]): Promise<Page<MeetingRecord>> {
  const links = linksOf(settings);
  if (links.length === 0) throw new AppError("not_connected");
  const [at, read] = place.safeParse(JSON.parse(position ?? "null")).data ?? [0, 0];
  const link = links[at];
  if (!link) return { records: [], skipped: [], next: null };
  const name = `Calendar ${at + 1}`;
  const isLast = at + 1 >= links.length;
  const next = (readable: number) => (isLast ? null : JSON.stringify([at + 1, readable]));
  try {
    const { records, skipped } = await readLink(link, utcRange({ from, to }), links);
    return { records, skipped: skipped.map(({ ref, why }) => ({ ref: `${name}, ${ref.toLowerCase()}`, why })), next: next(read + 1) };
  } catch (error) {
    if (!(error instanceof AppError) || !ONE_ONLY.includes(error.code) || (isLast && read === 0)) throw error;
    return { records: [], skipped: [{ ref: name, why: WHY[error.code]! }], next: next(read) };
  }
}

export function outlookConnector(settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const links = linksOf(settings);
  return {
    read: reader({ "meetings.page": (params) => meetingsOf(settings, params), count: async () => null }),
    // Each link has to work while someone is there to put it right.
    connect: async () => { for (const link of links) await readLink(link, NOW(), links); },
    // Later, one that still works is enough. The sync says which others don't.
    status: () => stateOf(async () => {
      let failed = new AppError("outlook_link_gone");
      for (const link of links) {
        try {
          return void await readLink(link, NOW(), links);
        } catch (error) {
          if (!(error instanceof AppError) || !ONE_ONLY.includes(error.code)) throw error;
          failed = error;
        }
      }
      throw failed;
    }),
    // Only the person can stop publishing, in Outlook. The access note says so.
    disconnect: async () => {},
  };
}
