// The lists people choose from, in words.
import type { Option, OptionGroup } from "./form.tsx";

export const ROLE_CHOICES = [
  { value: "reader", label: "Reader", hint: "Can open pages and read them. Can't change anything." },
  { value: "editor", label: "Editor", hint: "Everything a reader can do, plus editing and approving content. Needs an authenticator app on their phone." },
  { value: "owner", label: "Owner", hint: "Everything, including people, settings, backups and the activity log. Needs an authenticator app too." },
];
export const roleName = (role: string): string => ROLE_CHOICES.find((choice) => choice.value === role)?.label ?? role;

export const MONTHS: Option[] = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2027, i, 1))),
}));
export const WEEKDAYS: Option[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, i) => ({ value: String(i), label }));

const COMMON_ZONES: Option[] = [
  { value: "America/New_York", label: "Eastern (New York)" },
  { value: "America/Chicago", label: "Central (Chicago)" },
  { value: "America/Denver", label: "Mountain (Denver)" },
  { value: "America/Phoenix", label: "Arizona (Phoenix)" },
  { value: "America/Los_Angeles", label: "Pacific (Los Angeles)" },
  { value: "America/Anchorage", label: "Alaska (Anchorage)" },
  { value: "Pacific/Honolulu", label: "Hawaii (Honolulu)" },
];
const zoneLabel = (zone: string): string => zone.replaceAll("_", " ").replaceAll("/", ", ");
export const zoneName = (zone: string): string => COMMON_ZONES.find((choice) => choice.value === zone)?.label ?? zoneLabel(zone);
export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";

/** US zones first. `current` is always in the list, even if this browser doesn't name it. */
export function zoneChoices(current: string): OptionGroup[] {
  const others = new Set([...Intl.supportedValuesOf("timeZone"), current]);
  for (const zone of COMMON_ZONES) others.delete(zone.value);
  return [
    { label: "United States", options: COMMON_ZONES },
    { label: "Everywhere else", options: [...others].sort().map((zone) => ({ value: zone, label: zoneLabel(zone) })) },
  ];
}

export function currencyChoices(current: string): Option[] {
  const names = new Intl.DisplayNames("en-US", { type: "currency" });
  return [...new Set(["USD", "CAD", "EUR", "GBP", "AUD", current])].map((code) => ({ value: code, label: `${names.of(code)} (${code})` }));
}

const KINDS: Record<string, string> = {
  companies: "companies", leads: "leads", deals: "deals", daily_metrics: "daily web, search and ad numbers",
  calls: "calls", meetings: "meetings", campaigns: "campaigns", facts: "approved facts",
};
/** ["deals", "leads"] becomes "deals and leads". */
export const kindsInWords = (kinds: string[]): string => new Intl.ListFormat("en-US", { type: "conjunction" }).format(kinds.map((kind) => KINDS[kind] ?? kind));
