// Reads dates, amounts and yes or no the way a US spreadsheet writes them.
// Where a value could mean two things, it says so and never picks one.
import { addDays, instantOf, localDay } from "../../core/dates.ts";

/** Each reader gives the value, or a reason in our own words. A reason never repeats the value. */
export type Reading<T> = { value: T } | { why: string };
const bad = (why: string) => ({ why });

// --- Dates ---

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const ISO = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ]+(.+))?$/i;
const COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const SLASHES = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?:,? +(.+))?$/;
const WEEKDAY = /^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\.?,? +/i;
const NAMED = new RegExp(`^${MONTH} +(\\d{1,2})(?:st|nd|rd|th)?,? +(\\d{4})(?:,?(?: at)? +(.+))?$`, "i");
const DAY_NAMED = new RegExp(`^(\\d{1,2})[ -]${MONTH},?[ -](\\d{4})(?:,? +(.+))?$`, "i");
const MILLISECONDS = /^\d{12,13}$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)? *(?:([ap])\.?m\.?)?(?: *(z|utc|gmt|[+-]\d{2}:?\d{2}))?$/i;

type Written = { day: string; seconds: number; /** Minutes ahead of UTC, if the value names a zone. */ offset: number | null };

function dayOf(year: string, month: number, day: string): string | null {
  const full = Number(year.length === 2 ? `20${year}` : year);
  const wanted = `${full}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  // A day that doesn't exist, such as Feb 30, moves on to the next month here.
  const real = new Date(Date.UTC(full, month - 1, Number(day))).toISOString().slice(0, 10);
  return full >= 1970 && full <= 2100 && real === wanted ? wanted : null;
}

function clockOf(text: string | undefined): Omit<Written, "day"> | null {
  if (text === undefined) return { seconds: 0, offset: null };
  const found = CLOCK.exec(text.trim());
  if (!found) return null;
  const [, hourText, minutes, seconds = "0", half, zone] = found;
  let hour = Number(hourText);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  }
  if (hour > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
  const parts = zone && /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  const offset = parts ? (parts[1] === "-" ? -1 : 1) * (Number(parts[2]) * 60 + Number(parts[3])) : zone ? 0 : null;
  return { seconds: hour * 3600 + Number(minutes) * 60 + Number(seconds), offset };
}

const tidyDate = (text: string) => text.replaceAll(/[\s\u202f\u00a0]+/g, " ").trim().replace(WEEKDAY, "");
const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function readWritten(text: string): Written | null {
  const plain = tidyDate(text);
  let day: string | null = null;
  let clock: string | undefined;
  let found: RegExpExecArray | null;
  if ((found = ISO.exec(plain))) [day, clock] = [dayOf(found[1]!, Number(found[2]), found[3]!), found[4]];
  else if ((found = COMPACT.exec(plain))) day = dayOf(found[1]!, Number(found[2]), found[3]!);
  else if ((found = SLASHES.exec(plain))) [day, clock] = [found[2] === "." ? null : dayOf(found[4]!, Number(found[1]), found[3]!), found[5]];
  else if ((found = NAMED.exec(plain))) [day, clock] = [dayOf(found[3]!, monthNumber(found[1]!), found[2]!), found[4]];
  else if ((found = DAY_NAMED.exec(plain))) [day, clock] = [dayOf(found[3]!, monthNumber(found[2]!), found[1]!), found[4]];
  const time = clockOf(clock);
  return day && time ? { day, ...time } : null;
}

/** True for a date that only makes sense with the day first, such as 25/12/2026 or 25.12.2026. */
export function isDayFirst(text: string): boolean {
  const found = SLASHES.exec(tidyDate(text));
  if (!found) return false;
  return Number(found[1]) <= 31 && Number(found[3]) <= 12 && (found[2] === "." || Number(found[1]) > 12);
}

const UNREADABLE_DATE = "we couldn't read this as a date. Use a form such as 2027-03-01, 3/1/2027 or Mar 1, 2027";

/** Reads dates for one workspace. It remembers when each day starts, because working that out is slow. */
export function dateReader(zone: string) {
  const starts = new Map<string, number>();
  const start = (day: string): number => {
    let found = starts.get(day);
    if (found === undefined) starts.set(day, (found = instantOf(day, "00:00", zone).getTime()));
    return found;
  };
  const instant = ({ day, seconds, offset }: Written): Date => {
    if (offset !== null) return new Date(Date.parse(`${day}T00:00:00Z`) + (seconds - offset * 60) * 1000);
    if (seconds === 0 || start(addDays(day, 1)) - start(day) === 86_400_000) return new Date(start(day) + seconds * 1000);
    // The clocks change on this day.
    const minutes = Math.floor(seconds / 60);
    const clock = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    return new Date(instantOf(day, clock, zone).getTime() + (seconds % 60) * 1000);
  };
  return {
    /** The moment, in UTC. A date without a time is the start of that day in the workspace's zone. */
    instant(text: string): Reading<string> {
      if (MILLISECONDS.test(text)) return { value: new Date(Number(text)).toISOString() };
      const written = readWritten(text);
      return written ? { value: instant(written).toISOString() } : bad(UNREADABLE_DATE);
    },
    /** The day as written. Only a value that names its own zone is moved to the workspace's. */
    day(text: string): Reading<string> {
      if (MILLISECONDS.test(text)) return { value: localDay(new Date(Number(text)), zone) };
      const written = readWritten(text);
      if (!written) return bad(UNREADABLE_DATE);
      return { value: written.offset === null ? written.day : localDay(instant(written), zone) };
    },
  };
}
export type DateReader = ReturnType<typeof dateReader>;

// --- Numbers ---

const SYMBOLS: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₪": "ILS", "₺": "TRY", "₽": "RUB", "₴": "UAH" };
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const digitsOf = new Map<string, number>();
/** How many digits the smallest unit has: 2 for dollars, 0 for yen. */
export function minorDigits(currency: string): number {
  let digits = digitsOf.get(currency);
  if (digits === undefined) digitsOf.set(currency, (digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2));
  return digits;
}

export function readCurrency(text: string): Reading<string> {
  const code = text.trim().toUpperCase();
  return CURRENCIES.has(code) ? { value: code } : bad("this isn't a three-letter currency code, such as USD");
}

/** The number without its currency and spaces, and the currency if the text names one. */
function bare(text: string): { number: string; currency: string | null; negative: boolean } {
  let number = text.replaceAll(/[\s\u00a0\u202f]/g, "").replaceAll("−", "-");
  let currency: string | null = null;
  let negative = false;
  if (/^\(.*\)$/.test(number)) [number, negative] = [number.slice(1, -1), true];
  const code = /^-?([A-Z]{3})(?=[\d$.-])|(?<=\d)([A-Z]{3})$/.exec(number);
  const name = code && (code[1] ?? code[2]!);
  if (name && CURRENCIES.has(name)) [currency, number] = [name, number.replace(name, "")];
  for (const [symbol, its] of Object.entries(SYMBOLS)) if (number.includes(symbol)) [currency, number] = [its, number.replace(symbol, "")];
  number = number.replace(/^(-?)(?:US)?\$/, "$1");
  if (number.startsWith("-")) [number, negative] = [number.slice(1), !negative];
  return { number, currency, negative };
}

/** Google Ads and others write "--" where there is no number. */
const STATUSES: [RegExp, "running" | "paused" | "ended"][] = [
  [/^(enabled|active|on|running|live|eligible|delivering|serving|learning)$/, "running"],
  [/^(paused|inactive|off|disabled)$/, "paused"],
  [/^(ended|completed|finished|removed|deleted|archived|canceled|cancelled)$/, "ended"],
];
/** What an ad platform calls the state of a campaign, in our words. */
export function readStatus(text: string): Reading<"running" | "paused" | "ended"> {
  const word = text.trim().toLowerCase();
  const known = STATUSES.find(([rule]) => rule.test(word));
  return known ? { value: known[1] } : bad("we don't know this status. Use Running, Paused or Ended");
}

export const isNoNumber = (text: string): boolean => /^(-+|–|—|n\/a)?$/i.test(text.trim());

const US_NUMBER = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$|^\.\d+$/;

/**
 * What a value says about how its column writes numbers. "comma": only a
 * decimal comma fits, as in 12.400,00. "point": only a decimal point fits.
 * "either": 12.400 could be twelve or twelve thousand.
 */
export function numberStyle(text: string): "comma" | "point" | "either" | null {
  const { number } = bare(text);
  if (/^\d{1,3}(\.\d{3})+,\d+$|^\d+,(\d{1,2}|\d{4,})$|^\d{1,3}(\.\d{3}){2,}$/.test(number)) return "comma";
  if (/^[1-9]\d{0,2}\.\d{3}$/.test(number)) return "either";
  return US_NUMBER.test(number) && number.includes(".") ? "point" : null;
}

const UNREADABLE_NUMBER = "we couldn't read this as a number. Use a form such as 12400 or 12,400.00";

/** Whole minor units, worked out on the digits themselves, so nothing is lost to rounding on the way. */
export function readMoney(text: string, fallback: string): Reading<{ amount: number; currency: string }> {
  const { number, currency: named, negative } = bare(text);
  if (!US_NUMBER.test(number)) return bad(UNREADABLE_NUMBER);
  const currency = named ?? fallback;
  const digits = minorDigits(currency);
  const [whole = "", part = ""] = number.replaceAll(",", "").split(".");
  if (whole.length > 16) return bad("this number is too large");
  let amount = BigInt(whole + part.slice(0, digits).padEnd(digits, "0"));
  if (Number(part[digits] ?? 0) >= 5) amount += 1n; // some ad platforms give fractions of a cent
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) return bad("this number is too large");
  return { value: { amount: amount === 0n ? 0 : Number(negative ? -amount : amount), currency } };
}

export function readCount(text: string, whole = true): Reading<number> {
  const { number, negative } = bare(text);
  const value = US_NUMBER.test(number) && !negative ? Number(number.replaceAll(",", "")) : NaN;
  if (!(value <= Number.MAX_SAFE_INTEGER)) return bad(UNREADABLE_NUMBER);
  return whole && !Number.isInteger(value) ? bad("this isn't a whole number") : { value };
}

// --- Yes or no, and won or lost ---

export function readYesNo(text: string): Reading<boolean> {
  const word = text.trim().toLowerCase();
  if (["yes", "y", "true", "1", "x"].includes(word)) return { value: true };
  if (["no", "n", "false", "0"].includes(word)) return { value: false };
  return bad("we couldn't read this as yes or no");
}

/** What a stage's own words say. null for a stage that is closed without saying which way. */
export function stageOutcome(stage: string): "open" | "won" | "lost" | null {
  const words = stage.toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();
  if (/\blost\b|^closedlost|\b(not|un) ?won\b|\bdisqualified\b/.test(words)) return "lost";
  if (/\bwon\b|^closedwon/.test(words)) return "won";
  return /^(closed|closed deal|deal closed)$/.test(words) ? null : "open";
}

/** Spreadsheet programs shorten long numbers to this, which loses the ID for good. */
export const isShortenedNumber = (text: string): boolean => /^\d(\.\d+)?e\+?\d+$/i.test(text.trim());
