// Dates as this page writes them, and a brief as text to paste elsewhere.
import type { Returns } from "../../core/contract.ts";
import type { DealRole } from "../../core/api/accounts.ts";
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

/** What someone does in a deal. `does` goes after "Nobody on this deal". */
export const ROLES: Record<DealRole, { title: string; hint: string; does: string }> = {
  decides: { title: "Decides", hint: "has the last word", does: "decides" },
  pays: { title: "Pays", hint: "holds the budget", does: "pays" },
  uses: { title: "Uses it", hint: "works with it every day", does: "would use it" },
  checks: { title: "Checks", hint: "looks at contract, security or law", does: "checks it" },
};
export const NO_ROLE = "No role yet";
export const peopleOnDeal = (count: number): string =>
  count === 0 ? "We see no contact on this deal. Link one in your CRM, or add one here." : count === 1 ? "Only one contact is on this deal. If they leave, you know nobody there." : `${count} contacts are on this deal.`;
