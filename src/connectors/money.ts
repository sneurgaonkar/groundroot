// Amounts are kept as whole minor units, such as cents. The arithmetic is on
// digits, never on fractions, so 19.99 can't become 1998.
const decimals = (currency: string): number => new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** "1234.5" in USD is 123450, and in JPY 1235. Halves round away from zero. null if it isn't a plain number. */
export function minorUnits(text: string, currency: string): number | null {
  const match = /^([+-]?)(\d{1,18})(?:\.(\d*))?$/.exec(text.trim());
  if (!match || !/^[A-Z]{3}$/.test(currency)) return null;
  const places = decimals(currency);
  const fraction = (match[3] ?? "").padEnd(places + 1, "0");
  let units = BigInt(match[2]! + fraction.slice(0, places));
  if (fraction[places]! >= "5") units += 1n;
  const amount = Number(units);
  if (!Number.isSafeInteger(amount)) return null;
  return match[1] === "-" && amount !== 0 ? -amount : amount;
}
