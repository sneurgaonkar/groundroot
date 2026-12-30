// Dates as this page writes them, and a brief as text to paste elsewhere.
import type { Returns } from "../../core/contract.ts";
import { addDays, localDay } from "../../core/dates.ts";
import { clock } from "../../web/format.ts";

export type Brief = Returns<"briefs">["briefs"][number];
export type Line = Brief["who"][number];

/** "Wednesday, Mar 3, 2027". A stored day has no time zone, so none may shift it. */
export const longDay = (day: string): string => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${day}T00:00:00.000Z`));
/** "tomorrow", "today", or the day itself. */
export function nearDay(day: string, zone: string, now = new Date()): string {
  const today = localDay(now, zone);
  return day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : longDay(day);
}
export const dayOfMeeting = (startsAt: string, zone: string): string => localDay(new Date(startsAt), zone);

export const PARTS = [["who", "Who's coming"], ["standing", "Where things stand"], ["said", "What they last said"], ["questions", "Ask them"]] as const;
export const sourceOf = (brief: Brief, line: Line) => brief.sources.find((source) => line.some((part) => part.source === source.id));

const said = (line: Line) => line.map((part) => (part.kind === "quote" ? `"${part.text}"` : part.text)).join("");
/** Plain text, with the source behind each line, so that a pasted brief still shows where it came from. */
export function briefText(brief: Brief, zone: string, origin: string): string {
  const { meeting } = brief;
  const from = (line: Line) => { const source = sourceOf(brief, line); return source ? ` (${source.label}: ${origin}${source.link})` : ""; };
  return [
    `${meeting.company}: ${longDay(dayOfMeeting(meeting.startsAt, zone))}, ${clock(meeting.startsAt, zone)}`, meeting.title,
    ...(brief.summary.length > 0 ? ["", brief.summary.map(said).join(" ")] : []),
    ...PARTS.flatMap(([key, title]) => (brief[key].length === 0 ? [] : ["", title, ...brief[key].map((line) => `- ${said(line)}${from(line)}`)])),
    ...(brief.notes.length > 0 ? ["", ...brief.notes] : []),
  ].join("\n");
}
