// How a number reads, the same on every screen and in every answer. The
// screens import it too, so it must not reach the database.
import type { Unit } from "./types.ts";

const US = "en-US";
export const digitsOf = (currency: string): number => new Intl.NumberFormat(US, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** Whole dollars, as people type them, in the cents we save. */
export const minorUnits = (whole: number, currency: string): number => whole * 10 ** digitsOf(currency);

/** "$12,400", "37" or "24%". Cents show only where they matter, below $100. */
export function formatValue(value: number, unit: Unit, currency: string | null): string {
  if (unit === "count") return new Intl.NumberFormat(US, { maximumFractionDigits: 1 }).format(value);
  if (unit === "rate") return new Intl.NumberFormat(US, { style: "percent", maximumFractionDigits: Math.abs(value) < 0.1 ? 1 : 0 }).format(value);
  const code = currency ?? "USD";
  const digits = digitsOf(code);
  const whole = value / 10 ** digits;
  const cents = Math.abs(whole) < 100 && !Number.isInteger(whole) ? digits : 0;
  return new Intl.NumberFormat(US, { style: "currency", currency: code, minimumFractionDigits: cents, maximumFractionDigits: cents }).format(whole);
}

/** Every cent, for a price that someone may quote: "$1,188.50". */
export function formatExact(value: number, currency: string): string {
  const digits = digitsOf(currency);
  const whole = value / 10 ** digits;
  const cents = Number.isInteger(whole) ? 0 : digits;
  return new Intl.NumberFormat(US, { style: "currency", currency, minimumFractionDigits: cents, maximumFractionDigits: cents }).format(whole);
}

/** "$1,200.50" in cents, digit by digit, so that nothing is rounded. null if it can't be read, or has parts of a cent. */
export function readMoney(typed: string, currency: string): number | null {
  const match = /^\p{Sc}?\s*(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/u.exec(typed.trim());
  const digits = digitsOf(currency);
  if (!match || (match[2] ?? "").replace(/0+$/, "").length > digits) return null;
  const minor = Number(match[1]!.replaceAll(",", "") + (match[2] ?? "").slice(0, digits).padEnd(digits, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

const many = (count: number, one: string): string => `${new Intl.NumberFormat(US).format(count)} ${count === 1 ? one : `${one}s`}`;
/** Less than an hour is said in minutes. */
const hours = (value: number): string => { const minutes = Math.round(value * 60); return minutes < 60 ? many(minutes, "minute") : many(Math.round(value * 10) / 10, "hour"); };
/** One number of a report. "–" if nobody knows it. */
export const formatCell = (value: number | null, unit: Unit | "days" | "hours" | "place" | "change", currency: string | null): string =>
  value === null ? "–" : unit === "days" ? many(value, "day") : unit === "hours" ? hours(value) : unit === "place" ? value.toFixed(1)
    : unit === "change" ? `${value > 0 ? "+" : ""}${formatValue(value, "count", null)}` : formatValue(value, unit, currency);
