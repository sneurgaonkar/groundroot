// Reads the meetings out of an .ics calendar file. Titles, times and guests
// are all it looks at. Every other line, such as a description, is dropped the
// moment it is read.
import { AppError, defineErrors } from "../../core/errors.ts";
import { domainOf } from "../../core/domains.ts";
import { MOST_GUESTS, type MeetingRecord, type Skipped } from "../types.ts";
import { occurrences, readRule, readTime } from "./repeat.ts";
import { zoneOf, type ClockChange, type ToInstant } from "./zones.ts";

defineErrors({
  ics_wrong_file: { status: 400, what: "That isn't a calendar file.", next: "Save your calendar as a file that ends in .ics, and upload that. If you got a .zip file, open it first: the .ics files are inside." },
  ics_too_large: { status: 413, what: "That calendar file is larger than 20 MB.", next: "Save a shorter part of the calendar, such as this month and the next, and upload that." },
  ics_no_guests: { status: 400, what: "The meetings in that file don't say who is invited, so none can be matched to a company.", next: "If your calendar app asks how much detail to save, choose full details. Then upload the new file. Nothing was changed." },
  ics_none_near: { status: 400, what: "That file has no meetings with someone from outside, from 7 days ago to 14 days from now.", next: "Save the calendar again today, with these weeks in it, and upload the new file. Nothing was changed." },
});

type Prop = { value: string; params: Record<string, string> };
type Entry = Record<string, Prop[]>;
const OF_EVENTS = new Set(["UID", "SUMMARY", "DTSTART", "RRULE", "RDATE", "EXDATE", "RECURRENCE-ID", "STATUS", "CLASS", "ATTENDEE", "ORGANIZER", "X-MICROSOFT-CDO-ALLDAYEVENT"]);
const OF_ZONES = new Set(["TZID", "DTSTART", "RRULE", "TZOFFSETFROM", "TZOFFSETTO"]);
const MOST_EVENTS = 50_000;

/** One line, already joined: NAME;PARAM=value;PARAM="value":the rest. */
function readLine(line: string): { name: string; prop: Prop } | null {
  const head = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):/.exec(line);
  if (!head) return null;
  const params: Record<string, string> = {};
  for (const [, name, value] of head[2]!.matchAll(/;([A-Za-z0-9-]+)=("[^"]*"|[^";:]*)/g)) params[name!.toUpperCase()] = value!.replaceAll('"', "");
  return { name: head[1]!.toUpperCase(), prop: { value: line.slice(head[0].length), params } };
}

/** A long line goes on after a line break and one space. */
function* linesOf(text: string): Generator<string> {
  let whole = "";
  for (const { 0: line } of text.matchAll(/[^\r\n]+/g)) {
    if (line.startsWith(" ") || line.startsWith("\t")) whole += line.slice(1);
    else {
      if (whole) yield whole;
      whole = line;
    }
  }
  if (whole) yield whole;
}

const offsetOf = (text: string | undefined): number | null => {
  const match = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(text?.trim() ?? "");
  return match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000 : null;
};

function readParts(text: string): { events: Entry[]; zones: Map<string, ClockChange[]> } {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new AppError("ics_wrong_file");
  const events: Entry[] = [];
  const zones = new Map<string, ClockChange[]>();
  const open: { name: string; entry: Entry }[] = [];
  for (const line of linesOf(text)) {
    const read = readLine(line);
    if (!read) continue;
    const { name, prop } = read;
    const inside = open.at(-1);
    if (name === "BEGIN") open.push({ name: prop.value.trim().toUpperCase(), entry: {} });
    else if (name === "END") {
      const done = open.pop();
      if (done?.name === "VEVENT") {
        if (events.push(done.entry) > MOST_EVENTS) throw new AppError("ics_too_large");
      } else if (done?.name === "STANDARD" || done?.name === "DAYLIGHT") {
        const [zone] = open.at(-1)?.entry.TZID ?? [];
        const start = readTime(done.entry.DTSTART?.[0]?.value ?? "");
        const [before, after] = [offsetOf(done.entry.TZOFFSETFROM?.[0]?.value), offsetOf(done.entry.TZOFFSETTO?.[0]?.value)];
        const rule = done.entry.RRULE?.[0];
        if (zone && start && before !== null && after !== null) zones.set(zone.value, [...(zones.get(zone.value) ?? []), { start: start.time, before, after, rule: rule ? readRule(rule.value) : null }]);
      }
    } else if (inside && (inside.name === "VEVENT" ? OF_EVENTS : OF_ZONES).has(name)) (inside.entry[name] ??= []).push(prop);
  }
  return { events, zones };
}

const plain = (text: string): string => text.replaceAll(/\\([nN,;\\])/g, (_, letter: string) => (letter.toLowerCase() === "n" ? " " : letter)).replaceAll(/\s+/g, " ").trim();
const addressOf = ({ value }: Prop): string | null => /^mailto:\s*([^\s@]+@[^\s@]+\.[^\s@]+)$/i.exec(value.trim())?.[1]?.toLowerCase() ?? null;
const one = (entry: Entry, name: string): string => entry[name]?.[0]?.value.trim().toUpperCase() ?? "";

function isHidden(entry: Entry, me: string): boolean {
  const declined = (entry.ATTENDEE ?? []).some((guest) => addressOf(guest) === me && guest.params.PARTSTAT?.toUpperCase() === "DECLINED");
  return ["PRIVATE", "CONFIDENTIAL"].includes(one(entry, "CLASS")) || one(entry, "STATUS") === "CANCELLED" || one(entry, "X-MICROSOFT-CDO-ALLDAYEVENT") === "TRUE" || declined;
}
function guestsOf(entry: Entry, me: string, own: ReadonlySet<string>): string[] {
  const coming = (entry.ATTENDEE ?? []).filter(({ params }) => params.PARTSTAT?.toUpperCase() !== "DECLINED" && !["ROOM", "RESOURCE"].includes(params.CUTYPE?.toUpperCase() ?? ""));
  return [...new Set([...coming, ...(entry.ORGANIZER ?? [])].flatMap((guest) => addressOf(guest) ?? []))].filter((email) => email !== me && email.length <= 254 && !own.has(domainOf(email)));
}

type Options = { from: Date; to: Date; /** For times that name none. null: then nobody knows, and they are left out. */ zone: string | null; /** The address of whoever uploads it. */ me: string; own: ReadonlySet<string> };
type Found = { records: MeetingRecord[]; skipped: Skipped[]; /** All that the file holds, near or not. */ entries: number; /** Whether any of them names a guest. */ saysWho: boolean; /** How many near ones name nobody. */ nameless: number };
/** For a file that someone chose: says why when nothing in it can be used. */
export function readCalendar(text: string, options: Options): Pick<Found, "records" | "skipped"> {
  const { records, skipped, nameless } = readMeetings(text, options);
  if (records.length === 0) throw new AppError(nameless > 0 ? "ics_no_guests" : "ics_none_near");
  return { records, skipped };
}

export function readMeetings(text: string, { from, to, zone, me, own }: Options): Found {
  const { events, zones } = readParts(text);
  const records: MeetingRecord[] = [];
  const skipped: Skipped[] = [];
  const found = new Map<string | undefined, ToInstant | null>();
  const zoneFor = (name: string | undefined) => {
    if (!found.has(name)) found.set(name, name === undefined && zone === null ? null : zoneOf(name, zones, zone ?? "UTC"));
    return found.get(name)!;
  };
  /** The real moments in a property. null for one that can't be read, and nothing for whole days. */
  const instants = (prop: Prop): (number | null)[] => prop.value.split(",").flatMap((text) => {
    const read = readTime(text);
    const toInstant = zoneFor(prop.params.TZID);
    return !read || !toInstant ? [null] : read.isDay ? [] : [read.isInstant ? read.time : toInstant(read.time)];
  });

  // One time of a repeating meeting that was moved or canceled stands on its own, and names the time it replaces.
  const replaced = new Set<string>();
  for (const entry of events) for (const time of (entry["RECURRENCE-ID"] ?? []).flatMap(instants)) if (time !== null) replaced.add(`${entry.UID?.[0]?.value}|${time}`);

  let nameless = 0;
  events.forEach((entry, index) => {
    const skip = (why: string) => void skipped.push({ ref: `Entry ${index + 1}`, why });
    const [starts] = entry.DTSTART ?? [];
    const start = readTime(starts?.value ?? "");
    if (isHidden(entry, me) || start?.isDay) return;
    const toInstant = zoneFor(starts?.params.TZID);
    const uid = entry.UID?.[0]?.value.trim();
    if (!start || !uid || uid.length > 1000) return skip("Its ID or start time is missing or can't be read.");
    // Only if it is near: a calendar that is read each night would name an old one each night.
    if (!start.isInstant && !toInstant && !entry.RRULE && !entry.RDATE && (start.time < from.getTime() - 86_400_000 || start.time > to.getTime() + 86_400_000)) return;
    if (!start.isInstant && !toInstant) return skip("The file doesn't explain its time zone.");
    const real: ToInstant = start.isInstant ? (wall) => wall : toInstant!;

    const [repeats] = entry.RRULE ?? [];
    const [original] = (entry["RECURRENCE-ID"] ?? []).flatMap(instants);
    const rule = repeats && !original ? readRule(repeats.value) : null;
    if (repeats && !original && !rule) return skip("It repeats in a way that Groundroot doesn't know.");
    // A day more on each side, because wall times and real ones can be that far apart.
    const planned = rule ? occurrences(rule, start.time, from.getTime() - 86_400_000, to.getTime() + 86_400_000, real).map(real) : [real(start.time)];
    const added = (entry.RDATE ?? []).flatMap(instants).filter((time) => time !== null);
    const canceled = new Set((entry.EXDATE ?? []).flatMap(instants));
    const isSeries = rule !== null || added.length > 0;
    const times = [...new Set([...planned, ...added])].filter((time) => time >= from.getTime() && time < to.getTime() && !canceled.has(time) && (!isSeries || !replaced.has(`${uid}|${time}`)));
    if (times.length === 0) return;

    if (!entry.ATTENDEE && !entry.ORGANIZER) nameless++;
    const guests = guestsOf(entry, me, own).slice(0, MOST_GUESTS);
    if (guests.length === 0) return;
    const title = plain(entry.SUMMARY?.[0]?.value ?? "").slice(0, 500) || "Meeting without a title";
    for (const time of times) {
      const first = original ?? (isSeries ? time : undefined);
      records.push({ externalId: first ? `${uid}|${new Date(first).toISOString()}` : uid, title, startsAt: new Date(time).toISOString(), guests });
    }
  });
  return { records, skipped, entries: events.length, saysWho: events.some((entry) => entry.ATTENDEE), nameless };
}
