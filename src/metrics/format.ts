// How a number reads, the same on every screen and in every answer. The
// screens import it too, so it must not reach the database.
import type { Unit } from "./types.ts";

const US = "en-US";
const digitsOf = (currency: string): number => new Intl.NumberFormat(US, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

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
