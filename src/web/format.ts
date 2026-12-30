// Dates and sizes as people read them. Times always name their zone.
const US = "en-US";

export const when = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat(US, { timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));

export const clock = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat(US, { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));

/** The calendar day of a moment, in a time zone. */
export const dayOf = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat(US, { timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));

/** A stored day, "2027-03-01", as "Mar 1, 2027". It has no time zone, so none may shift it. */
export const day = (date: string): string => dayOf(`${date}T00:00:00.000Z`, "UTC");

export const number = (value: number): string => new Intl.NumberFormat(US).format(value);
export const dollars = (value: number): string => new Intl.NumberFormat(US, { style: "currency", currency: "USD" }).format(value);

export function bytes(value: number): string {
  const units = ["bytes", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1000 && unit < units.length - 1) { size /= 1000; unit++; }
  return `${new Intl.NumberFormat(US, { maximumFractionDigits: size < 10 && unit > 0 ? 1 : 0 }).format(size)} ${units[unit]}`;
}

/** Turns an internal code into words: "backup.start" becomes "Backup start". */
export function words(code: string): string {
  const text = code.replace(/[._:/-]+/g, " ").trim();
  return (text.charAt(0).toUpperCase() + text.slice(1)).replace(/linkedin/gi, "LinkedIn").replace(/\bgoogle\b/gi, "Google").replace(/\bcrm\b/gi, "CRM");
}

export const plural = (count: number, one: string, many = `${one}s`): string => `${number(count)} ${count === 1 ? one : many}`;
/** A stretch of whole days, both ends included. */
export const days = ({ from, to }: { from: string; to: string }): string => (from === to ? day(from) : `${day(from)} to ${day(to)}`);
